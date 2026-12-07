// AWStats NG server: JSON API on top of AWStats data files + static web UI.
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const { listSites, load } = require('./datafile');
const { forecast } = require('./forecast');
const { logFileFromConf, logFiles, searchIp } = require('./logsearch');
const L = require('./labels.json');
const mcp = require('./mcp');
const { flag, audit, principal, rateLimited, secure } = require('./guard');
const OPENAPI = require('./openapi.json');

const DATA_DIR = process.env.AWSTATS_DATA_DIR || path.join(__dirname, '../testdata/data');
const CONF_DIR = process.env.AWSTATS_CONF_DIR || '/etc/awstats';
const WEB_DIR = path.join(__dirname, '../web/dist');
const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1'; // the UI shows visitor IPs: keep it local, publish via reverse proxy with auth
// Switches: the web interface reads everything through the API, and the API docs describe it,
// so both go off with the API.
const API = flag('AWSTATS_API', true);
const WEBUI = API && flag('AWSTATS_WEBUI', true);
const API_DOCS = API && flag('AWSTATS_API_DOCS', true);
const MCP = flag('AWSTATS_MCP', false); // the MCP endpoint calls the API functions directly, so it works without AWSTATS_API
// Host names the API answers to besides localhost and IP addresses. Blocks DNS rebinding:
// a foreign web page whose name resolves to 127.0.0.1 still sends its own name as Host.
const ALLOWED_HOSTS = (process.env.AWSTATS_ALLOWED_HOSTS || '').toLowerCase().split(',').map(h => h.trim()).filter(Boolean);
function hostAllowed(header = '') {
  const h = header.toLowerCase().replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1');
  return h === 'localhost' || net.isIP(h) !== 0 || ALLOWED_HOSTS.includes(h);
}

// ---- labels --------------------------------------------------------------------------------
const browserKeys = Object.keys(L.browsers).sort((a, b) => b.length - a.length);
// Families as AWStats grouped them: an id belongs to the first family key it starts with.
const familyOf = (id, fam) => Object.keys(fam).find(k => id.toLowerCase().startsWith(k)) || null;
function browserLabel(id) {
  const k = browserKeys.find(k => id.startsWith(k));
  const family = familyOf(id, L.browserFamily);
  if (!k) return { label: id, group: id, family };
  const ver = id.slice(k.length).replace(/^_/, '');
  return { label: ver ? `${L.browsers[k]} ${ver}` : L.browsers[k], group: L.browsers[k], family, grabber: Object.hasOwn(L.grabbers, k) };
}
function osLabel(id) {
  const family = familyOf(id, L.osFamily);
  return { label: L.os[id] || id, family, familyLabel: family ? L.osFamily[family] : null };
}
// Labels are English; the interface translates ids it knows (origins, countries, misc keys).
const LABEL = {
  OS: osLabel,
  BROWSER: browserLabel,
  ROBOT: id => ({ label: L.robots[id] || id }),
  WORMS: id => ({ label: L.worms[id] || id }),
  SEREFERRALS: id => ({ label: L.searchEngines[id] || id.replace(/_/g, '.') }),
  DOMAIN: id => ({ label: L.domains[id] || id }),
  ERRORS: id => ({ label: L.http[id] || '' }),
  FILETYPES: id => ({ label: L.mime[String(id).toLowerCase()] || '' }),
};

// ---- aggregation over months -----------------------------------------------------------------
const MAX_KEYS = ['lastVisit'];
const LATEST_KEYS = ['startLastVisit', 'lastPage', 'referrer'];

function aggregate(months) {
  const general = { TotalVisits: 0, TotalUniqueSum: 0, MonthHostsKnown: 0, MonthHostsUnknown: 0, months: months.length, FirstTime: null, LastTime: null, LastUpdate: null };
  const sections = {};
  const index = {};
  for (const m of months) {
    const g = m.data.general;
    general.TotalVisits += g.TotalVisits || 0;
    general.TotalUniqueSum += g.TotalUnique || 0; // AWStats' year view shows this sum as an upper bound
    general.MonthHostsKnown += g.MonthHostsKnown || 0;
    general.MonthHostsUnknown += g.MonthHostsUnknown || 0;
    general.FirstTime ??= g.FirstTime;
    if (g.LastTime) general.LastTime = g.LastTime;
    if (g.LastUpdate) general.LastUpdate = Array.isArray(g.LastUpdate) ? g.LastUpdate[0] : g.LastUpdate;
    if (months.length === 1) general.TotalUnique = g.TotalUnique;
    for (const [name, rows] of Object.entries(m.data.sections)) {
      const out = (sections[name] ||= []);
      if (name === 'DAY') { out.push(...rows); continue; }
      const idx = (index[name] ||= new Map());
      for (const r of rows) {
        if (Array.isArray(r)) { out.push(r); continue; } // unknown section layout
        const key = Object.values(r)[0];
        const cur = idx.get(key);
        if (!cur) { const c = { ...r }; idx.set(key, c); out.push(c); continue; }
        for (const [k, v] of Object.entries(r)) {
          if (k === Object.keys(r)[0]) continue;
          if (MAX_KEYS.includes(k)) cur[k] = Math.max(cur[k] || 0, v || 0);
          else if (LATEST_KEYS.includes(k)) cur[k] = v;
          else if (typeof v === 'number') cur[k] = (cur[k] || 0) + v;
        }
      }
    }
  }
  if (sections.DAY) sections.DAY.sort((a, b) => a.date.localeCompare(b.date));
  // Distinct hosts over the whole range (AWStats' own "unique visitors" is per month only).
  general.DistinctHosts = sections.VISITOR ? sections.VISITOR.length : 0;
  for (const [name, fn] of Object.entries(LABEL)) for (const r of sections[name] || []) Object.assign(r, fn(Object.values(r)[0]));
  return { general, sections };
}

const SORT_COL = r => r.pages ?? r.hits ?? r.count ?? r.visits ?? 0;
const UNSORTED = new Set(['DAY', 'TIME', 'SESSION', 'FILESIZE', 'REQUESTTIME', 'ORIGIN', 'MISC']);
const TOP = 100;

// Aggregates are cached per range and reused while no data file changed (load() returns the same objects).
const aggCache = new Map();
function aggregateCached(site, months) {
  const key = site + '|' + months.map(m => m.ym).join(',');
  const hit = aggCache.get(key);
  if (hit && hit.refs.length === months.length && hit.refs.every((r, i) => r === months[i].data)) return hit.agg;
  const agg = aggregate(months);
  if (aggCache.size > 50) aggCache.clear(); // shortcut: crude bound, fine for a handful of sites
  aggCache.set(key, { refs: months.map(m => m.data), agg });
  return agg;
}

function rangeMonths(site, q, sites) {
  const all = sites[site];
  const to = q.get('to') || all[all.length - 1];
  const from = q.get('from') || to;
  if (!/^\d{6}$/.test(from) || !/^\d{6}$/.test(to)) throw httpError(400, 'from/to must be YYYYMM');
  return all.filter(ym => ym >= from && ym <= to).map(ym => ({ ym, data: load(DATA_DIR, site, ym) }));
}

// Monthly history as AWStats shows it: every month of the years the range touches.
function history(site, q, sites) {
  const all = sites[site];
  const to = q.get('to') || all[all.length - 1];
  const from = q.get('from') || to;
  const years = new Set();
  for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) years.add(String(y));
  return all.filter(ym => years.has(ym.slice(0, 4))).map(ym => {
    const d = load(DATA_DIR, site, ym);
    const sum = k => (d.sections.TIME || []).reduce((a, r) => a + (r[k] || 0), 0);
    return { ym, unique: d.general.TotalUnique || 0, visits: d.general.TotalVisits || 0, pages: sum('pages'), hits: sum('hits'), bandwidth: sum('bandwidth') };
  });
}

// ---- routes ---------------------------------------------------------------------------------
function httpError(status, message) { return Object.assign(new Error(message), { status }); }

// Every query parameter an endpoint takes, with its format. Anything else is refused.
const PARAMS = {
  from: [/^\d{6}$/, 'from/to must be YYYYMM'], to: [/^\d{6}$/, 'from/to must be YYYYMM'],
  q: [/^[^\0]{0,255}$/, 'q must be at most 255 characters'], only: [/^ip$/, 'only must be ip'],
  sort: [/^[A-Za-z]{1,32}$/, 'bad sort column'], offset: [/^\d{1,7}$/, 'offset must be 0 to 9999999'],
  limit: [/^(1000|[1-9]\d{0,2})$/, 'limit must be 1 to 1000'], days: [/^(36[0-5]|3[0-5]\d|[12]\d\d|[1-9]\d?)$/, 'days must be 1 to 365'],
  metric: [/^(visits|pages|hits|bandwidth)$/, 'bad metric'],
};
const ENDPOINTS = { // action: [path segments, query parameters]
  sites: [1, []], summary: [2, ['from', 'to']], list: [3, ['from', 'to', 'q', 'only', 'sort', 'offset', 'limit']],
  forecast: [2, ['metric', 'days']], ip: [3, []],
};
function checkRequest(parts, q) {
  const [segments, allowed] = ENDPOINTS[parts[0] === 'sites' ? 'sites' : parts[1]] || [];
  if (!segments || parts.length !== segments) throw httpError(404, 'unknown endpoint');
  for (const k of new Set(q.keys())) {
    if (!allowed.includes(k)) throw httpError(400, `unknown parameter ${k}`);
    if (q.getAll(k).length > 1) throw httpError(400, `${k} given more than once`);
    if (!PARAMS[k][0].test(q.get(k))) throw httpError(400, PARAMS[k][1]);
  }
}

async function api(parts, q) {
  checkRequest(parts, q);
  const sites = listSites(DATA_DIR);
  if (parts[0] === 'sites') return sites;
  const [site, action, arg] = parts;
  if (!Object.hasOwn(sites, site)) throw httpError(404, `unknown site ${site}`);

  if (action === 'summary') {
    // Top lists only, so a busy site's 100k hosts do not end up in the browser at once.
    const { general, sections } = aggregateCached(site, rangeMonths(site, q, sites));
    const out = {};
    for (const [name, rows] of Object.entries(sections)) {
      if (UNSORTED.has(name)) { out[name] = rows; continue; }
      const sum = {}; // column sums over all rows, so shares stay right although only the top rows are sent
      for (const r of rows) for (const [k, v] of Object.entries(r)) if (typeof v === 'number' && !MAX_KEYS.includes(k)) sum[k] = (sum[k] || 0) + v;
      out[name] = { total: rows.length, sum, rows: [...rows].sort((a, b) => SORT_COL(b) - SORT_COL(a)).slice(0, TOP) };
    }
    return { general, sections: out, history: history(site, q, sites) };
  }

  if (action === 'list') {
    // Full, searchable, paged list of one section, e.g. /api/site/list/VISITOR?q=84.1&offset=0&limit=50
    if (!/^[A-Za-z_0-9]+$/.test(arg || '')) throw httpError(400, 'bad section');
    const { sections } = aggregateCached(site, rangeMonths(site, q, sites));
    const needle = (q.get('q') || '').toLowerCase();
    const sort = q.get('sort');
    let rows = sections[arg] || [];
    if (needle) rows = rows.filter(r => Object.values(r).some(v => String(v).toLowerCase().includes(needle)));
    if (q.get('only') === 'ip') rows = rows.filter(r => net.isIP(String(Object.values(r)[0])) !== 0); // unresolved IP addresses
    rows = [...rows].sort(sort ? (a, b) => (+b[sort] || 0) - (+a[sort] || 0) : (a, b) => SORT_COL(b) - SORT_COL(a));
    const offset = +q.get('offset') || 0, limit = +q.get('limit') || 50;
    const sum = {}; // column sums over the whole section, for percentages
    for (const r of sections[arg] || []) for (const [k, v] of Object.entries(r)) if (typeof v === 'number' && !MAX_KEYS.includes(k)) sum[k] = (sum[k] || 0) + v;
    return { total: rows.length, sum, rows: rows.slice(offset, offset + limit) };
  }

  if (action === 'forecast') {
    const metric = q.get('metric') || 'visits';
    const h = +q.get('days') || 30;
    const days = aggregateCached(site, sites[site].map(ym => ({ ym, data: load(DATA_DIR, site, ym) }))).sections.DAY || [];
    // Fill missing days with 0 and drop the last (possibly incomplete) day.
    const series = [];
    if (days.length) {
      const byDate = new Map(days.map(d => [d.date, d[metric] || 0]));
      const d = toDate(days[0].date), end = toDate(days[days.length - 1].date);
      for (; d < end; d.setUTCDate(d.getUTCDate() + 1)) series.push({ date: fmt(d), value: byDate.get(fmt(d)) || 0 });
    }
    const f = forecast(series.map(s => s.value), h);
    if (!f) return { history: series, forecast: null, note: 'At least 14 days of history are needed' };
    const last = toDate(series[series.length - 1].date);
    const dates = f.mean.map((_, i) => { const d = new Date(last); d.setUTCDate(d.getUTCDate() + i + 1); return fmt(d); });
    return { history: series, forecast: { dates, ...f } };
  }

  if (action === 'ip') {
    const ip = arg || '';
    if (!/^[\w.:-]{1,255}$/.test(ip)) throw httpError(400, 'bad ip/host');
    const months = sites[site].map(ym => {
      const r = (load(DATA_DIR, site, ym).sections.VISITOR || []).find(v => v.host === ip);
      return r && { month: ym, ...r };
    }).filter(Boolean);
    let log = { hits: [], truncated: false, files: [], note: null };
    const configured = process.env.AWSTATS_LOG_FILES ? process.env.AWSTATS_LOG_FILES.split(',') : null;
    const lf = configured ? null : logFileFromConf(CONF_DIR, site);
    const files = configured || (lf ? logFiles(lf) : []);
    if (!files.length) log.note = 'No readable log files found (set LogFile in the AWStats config or AWSTATS_LOG_FILES)';
    else log = { ...(await searchIp(files, ip)), files: files.map(f => path.basename(f)), note: null };
    return { host: ip, months, log };
  }

  throw httpError(404, 'unknown endpoint');
}

const toDate = s => new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)));
const fmt = d => d.toISOString().slice(0, 10).replace(/-/g, '');

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon', '.png': 'image/png' };

// Path for the access log, without the host a request asks about (personal data).
const route = p => p.replace(/^(\/api(?:\/v1)?\/[^/]+\/ip\/).*/, '$1{host}');

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  // /api itself is the API reference; /api/... the data (/api/v1/... versioned)
  const isApi = url.pathname.startsWith('/api/') && url.pathname !== '/api/';
  secure(res, isApi || url.pathname === '/mcp' ? 'data' : url.pathname.startsWith('/assets/') ? 'asset' : 'page');
  if (isApi) {
    const t0 = Date.now(), who = principal(req);
    res.on('finish', () => audit('api.request', { method: req.method, route: route(url.pathname), status: res.statusCode, ms: Date.now() - t0, principal: who }));
  }
  try {
    if (isApi || url.pathname === '/mcp') {
      const wait = rateLimited(principal(req));
      if (wait) { res.setHeader('retry-after', String(wait)); throw httpError(429, 'too many requests'); }
    }
    if (url.pathname === '/healthz') { // container health check: the data directory must be readable
      fs.accessSync(DATA_DIR, fs.constants.R_OK);
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end('ok');
    }
    if (url.pathname === '/mcp') {
      if (!MCP) throw httpError(404, 'MCP server switched off (AWSTATS_MCP)');
      return await mcp.handleHttp(req, res, hostAllowed);
    }
    if (isApi) {
      if (!API) throw httpError(404, 'API switched off (AWSTATS_API)');
      if (!hostAllowed(req.headers.host)) throw httpError(403, 'host not allowed: add it to AWSTATS_ALLOWED_HOSTS');
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('allow', 'GET, HEAD'); throw httpError(405, 'read-only API: use GET'); }
      const rest = url.pathname.replace(/^\/api(\/v1)?\/?/, ''); // /api/v1/... is the versioned base, /api/... the same
      if (rest === 'openapi.json') {
        if (!API_DOCS) throw httpError(404, 'API docs switched off (AWSTATS_API_DOCS)');
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(OPENAPI));
      }
      let parts;
      try { parts = rest.split('/').map(decodeURIComponent); } catch { throw httpError(400, 'bad url encoding'); }
      const body = JSON.stringify(await api(parts, url.searchParams));
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(body);
    }
    // API reference (Scalar) at /api. Without a trailing slash, so its relative asset and API URLs also work under a path prefix.
    if (url.pathname === '/api/') { res.writeHead(301, { location: '../api' }); return res.end(); }
    // static files of the built web UI, SPA fallback to index.html
    let file = path.normalize(path.join(WEB_DIR, url.pathname === '/api' ? 'api.html' : url.pathname));
    if (!file.startsWith(WEB_DIR + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(WEB_DIR, 'index.html');
    const page = path.relative(WEB_DIR, file);
    if (page === 'index.html' && !WEBUI) throw httpError(404, 'web interface switched off (AWSTATS_WEBUI or AWSTATS_API)');
    if (page === 'api.html' && !API_DOCS) throw httpError(404, 'API docs switched off (AWSTATS_API_DOCS or AWSTATS_API)');
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end('web UI not built: run "npm run build"'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    res.writeHead(e.status || 500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.status ? e.message : 'internal error' }));
    if (!e.status) console.error(e);
  }
});

if (require.main === module) server.listen(PORT, HOST, () => console.log(`AWStats on http://${HOST}:${PORT}  data: ${DATA_DIR}  web interface: ${WEBUI ? 'on' : 'off'}  API: ${API ? 'on' : 'off'}  API docs: ${API_DOCS ? 'on' : 'off'}  MCP: ${MCP ? 'on' : 'off'}`));
module.exports = { api, aggregate, server, hostAllowed };

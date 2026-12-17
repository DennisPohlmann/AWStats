// AWStats NG server: JSON API on top of AWStats data files + static web UI.
const http = require('http');
const net = require('net');
const { Worker } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const { listSites, load, mergeRows, MAX_KEYS } = require('./datafile');
const { forecast } = require('./forecast');
const { logFileFromConf, logFiles, searchIp } = require('./logsearch');
const L = require('./labels.json');
const { report, views } = require('./reports');
const mcp = require('./mcp');
const years = require('./years');
const { flag, int, audit, principal, rateLimited, secure } = require('./guard');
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
const MCP = flag('AWSTATS_MCP', true); // the MCP endpoint calls the API functions directly, so it works without AWSTATS_API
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
// Merged sections stay in memory while they fit in AWSTATS_CACHE_MB (default 256), least recently used out first.
// Data files are not kept: parsed rows take several times the memory of the files, more than a small server has.
const BUDGET = int('AWSTATS_CACHE_MB', 256) * 1024 * 1024;
const ROW_BYTES = 200; // measured heap of a merged row
const cache = new Map(); // key -> { value, size }, least recently used first
let cached = 0;
function cacheGet(key) {
  const c = cache.get(key);
  if (c) { cache.delete(key); cache.set(key, c); }
  return c?.value;
}
function cachePut(key, value, size) {
  cache.set(key, { value, size });
  cached += size;
  for (const [k, e] of cache) {
    if (cached <= BUDGET || k === key) break;
    cache.delete(k);
    cached -= e.size;
  }
  return value;
}

// Rows of one section summed over its sources (data files and merged years), labelled.
function mergeSection(sources, name) {
  const out = mergeRows(name, sources);
  if (name === 'DAY') out.sort((a, b) => a.date.localeCompare(b.date));
  if (LABEL[name]) for (const r of out) Object.assign(r, LABEL[name](Object.values(r)[0]));
  return out;
}

// months: every month ({ ym, site, data }, oldest first) of one site or, for all sites, of several; sources: what
// their sections are merged from (data files, or years merged before, see readMonths).
// Each section is merged on first access only: a request for one report does not pay for the host list.
let aggregates = 0;
function aggregate(months, sources = months.map(m => m.data)) {
  const id = ++aggregates; // its merged sections live in the cache above, merged again when evicted
  const general = { TotalVisits: 0, TotalUniqueSum: 0, MonthHostsKnown: 0, MonthHostsUnknown: 0, months: new Set(months.map(m => m.ym)).size, sites: new Set(months.map(m => m.site)).size, FirstTime: null, LastTime: null, LastUpdate: null };
  const max = (a, b) => (b && (a == null || b > a) ? b : a), min = (a, b) => (b && (a == null || b < a) ? b : a);
  const sections = {};
  for (const m of months) {
    const g = m.data.general;
    general.TotalVisits += g.TotalVisits || 0;
    general.TotalUniqueSum += g.TotalUnique || 0; // AWStats' year view shows this sum as an upper bound
    general.MonthHostsKnown += g.MonthHostsKnown || 0;
    general.MonthHostsUnknown += g.MonthHostsUnknown || 0;
    general.FirstTime = min(general.FirstTime, g.FirstTime);
    general.LastTime = max(general.LastTime, g.LastTime);
    general.LastUpdate = max(general.LastUpdate, Array.isArray(g.LastUpdate) ? g.LastUpdate[0] : g.LastUpdate);
    // exact only for one data file: a visitor counts once per month and per site
    if (months.length === 1) general.TotalUnique = g.TotalUnique;
    for (const name in m.data.sections) {
      if (Object.hasOwn(sections, name)) continue;
      Object.defineProperty(sections, name, {
        enumerable: true,
        get() {
          const key = `agg${id}|${name}`, hit = cacheGet(key);
          if (hit) return hit;
          const rows = mergeSection(sources, name);
          return cachePut(key, rows, rows.length * ROW_BYTES);
        },
      });
    }
  }
  // Distinct hosts over the whole range and all its sites (AWStats' own "unique visitors" is per month and site).
  // Counted from the keys alone unless the host list is merged anyway.
  let distinct;
  Object.defineProperty(general, 'DistinctHosts', {
    enumerable: true,
    get() {
      if (distinct === undefined) {
        const merged = cacheGet(`agg${id}|VISITOR`);
        if (merged) distinct = merged.length;
        else { const keys = new Set(); for (const src of sources) for (const k of src.keys('VISITOR')) keys.add(k); distinct = keys.size; }
      }
      return distinct;
    },
  });
  return { general, sections };
}

const METRICS = ['unique', 'visits', 'pages', 'hits', 'bandwidth', 'count'];
const SORT_COL = r => r.pages ?? r.hits ?? r.count ?? r.visits ?? 0;
// Row order for ?sort=&order=: numbers by value, text alphabetically; descending unless order=asc.
const byColumn = (col, order) => {
  const dir = order === 'asc' ? 1 : -1;
  const val = col ? r => r[col] : SORT_COL;
  return (a, b) => {
    const x = val(a), y = val(b);
    return dir * (typeof x === 'number' || typeof y === 'number' ? (+x || 0) - (+y || 0) : String(x ?? '').localeCompare(String(y ?? ''), 'en', { numeric: true }));
  };
};
const UNSORTED = new Set(['DAY', 'TIME', 'SESSION', 'FILESIZE', 'REQUESTTIME', 'ORIGIN', 'MISC']);
const TOP = 100;

// Aggregates are cached per range and reused while no data file changed (load() returns the same objects).
const aggCache = new Map();
function aggregateCached(site, { months, sources }) {
  const key = site + '|' + months.map(m => m.site + m.ym).join(',');
  const hit = aggCache.get(key);
  if (hit && hit.refs.length === sources.length && hit.refs.every((r, i) => r === sources[i])) return hit.agg;
  const agg = aggregate(months, sources);
  if (aggCache.size > 50) aggCache.clear(); // shortcut: crude bound, fine for a handful of sites
  aggCache.set(key, { refs: sources, agg });
  return agg;
}

// The site "*" is every site at once: its reports sum those of all sites month by month.
const ALL = '*';
const siteNames = (site, sites) => (site === ALL ? Object.keys(sites).filter(s => s !== ALL) : [site]);
// The data files of a site (all sites: of each) whose month passes keep, oldest month first.
const dataFiles = (site, sites, keep = () => true) => siteNames(site, sites)
  .flatMap(s => sites[s].filter(keep).map(ym => ({ ym, site: s, data: load(DATA_DIR, s, ym) })))
  .sort((a, b) => a.ym.localeCompare(b.ym));

// The same months, read from the year cache where a year has all its months in the range (see years.js).
// Sources are ordered by their newest month, so the latest values (lastPage, ...) come from the newest file.
function readMonths(site, sites, keep) {
  const months = [], sources = [];
  for (const [y, all] of years.byYear(sites, siteNames(site, sites))) {
    let kept = all.filter(([, ym]) => keep(ym));
    const done = years.closed(all);
    const year = done.length && done.every(e => kept.includes(e)) && years.year(DATA_DIR, site, y, done);
    if (year) { months.push(...year.months); sources.push({ ym: year.ym, data: year }); kept = kept.filter(e => !done.includes(e)); }
    for (const [s, ym] of kept) { const m = { ym, site: s, data: load(DATA_DIR, s, ym) }; months.push(m); sources.push(m); }
  }
  const byYm = (a, b) => a.ym.localeCompare(b.ym);
  return { months: months.sort(byYm), sources: sources.sort(byYm).map(x => x.data) };
}

// The months of a request: period (the interface's time picker: cm, lm, 3m, 12m, cy, 3y, all, yYYYY, mYYYYMM,
// rYYYYMM-YYYYMM; quick ranges follow the server's calendar) or from/to; default the newest month with data.
const shift = (m, k) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(4, 6) - 1 + k, 1)).toISOString().slice(0, 7).replace('-', '');
function range(site, q, sites, now = new Date()) {
  const all = sites[site];
  const p = q.get('period');
  if (!p) {
    const to = q.get('to') || all[all.length - 1];
    return { from: q.get('from') || to, to };
  }
  if (q.has('from') || q.has('to')) throw httpError(400, 'give period or from/to, not both');
  const cm = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`, y = now.getFullYear();
  const r = /^r(\d{6})-(\d{6})$/.exec(p);
  if (r) { const [from, to] = [r[1], r[2]].sort(); return { from, to }; }
  if (/^m\d{6}$/.test(p)) return { from: p.slice(1), to: p.slice(1) };
  if (/^y\d{4}$/.test(p)) return { from: `${p.slice(1)}01`, to: `${p.slice(1)}12` };
  return {
    cm: { from: cm, to: cm }, lm: { from: shift(cm, -1), to: shift(cm, -1) }, '3m': { from: shift(cm, -2), to: cm }, '12m': { from: shift(cm, -11), to: cm },
    cy: { from: `${y}01`, to: `${y}12` }, '3y': { from: `${y - 2}01`, to: `${y}12` }, all: { from: all[0], to: all[all.length - 1] },
  }[p];
}

const rangeMonths = (site, { from, to }, sites) => readMonths(site, sites, ym => ym >= from && ym <= to);

// Monthly history as AWStats shows it: every month of the years the range touches.
// All sites: the sum of the sites, so unique is an upper bound (a visitor of two sites counts twice).
function history(site, { from, to }, sites) {
  const touched = new Set();
  for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) touched.add(String(y));
  const out = new Map();
  for (const { ym, data: d } of readMonths(site, sites, ym => touched.has(ym.slice(0, 4))).months) {
    const h = out.get(ym) || out.set(ym, { ym, unique: 0, visits: 0, pages: 0, hits: 0, bandwidth: 0 }).get(ym);
    h.unique += d.general.TotalUnique || 0;
    h.visits += d.general.TotalVisits || 0;
    for (const r of d.sections.TIME || []) for (const k of ['pages', 'hits', 'bandwidth']) h[k] += r[k] || 0;
  }
  return [...out.values()];
}

// ---- routes ---------------------------------------------------------------------------------
function httpError(status, message) { return Object.assign(new Error(message), { status }); }

// Every query parameter an endpoint takes, with its format. Anything else is refused.
const PARAMS = {
  from: [/^\d{6}$/, 'from/to must be YYYYMM'], to: [/^\d{6}$/, 'from/to must be YYYYMM'],
  q: [/^[^\0]{0,255}$/, 'q must be at most 255 characters'], only: [/^ip$/, 'only must be ip'],
  sort: [/^[A-Za-z]{1,32}$/, 'bad sort column'], order: [/^(asc|desc)$/, 'order must be asc or desc'], offset: [/^\d{1,7}$/, 'offset must be 0 to 9999999'],
  limit: [/^(1000|[1-9]\d{0,2})$/, 'limit must be 1 to 1000'], days: [/^(36[0-5]|3[0-5]\d|[12]\d\d|[1-9]\d?)$/, 'days must be 1 to 365'],
  metric: [/^(visits|pages|hits|bandwidth)$/, 'bad metric'],
  period: [/^(cm|lm|3m|12m|cy|3y|all|y\d{4}|m\d{6}|r\d{6}-\d{6})$/, 'period must be cm, lm, 3m, 12m, cy, 3y, all, yYYYY, mYYYYMM or rYYYYMM-YYYYMM'],
};
const RANGE = ['period', 'from', 'to'];
const ENDPOINTS = { // action: [path segments, query parameters]
  sites: [1, []], summary: [2, RANGE], list: [3, [...RANGE, 'q', 'only', 'sort', 'order', 'offset', 'limit']],
  report: [3, [...RANGE, 'q', 'sort', 'order', 'offset', 'limit']], reports: [2, RANGE],
  forecast: [2, [...RANGE, 'metric', 'days']], ip: [3, RANGE],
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

// Internal options of the MCP server: sections false leaves the top lists out of the summary, personal false
// the reports with personal data out of the report list (it would otherwise merge every host of the period).
async function api(parts, q, opts = {}) {
  checkRequest(parts, q);
  const sites = listSites(DATA_DIR);
  if (parts[0] === 'sites') return sites;
  const [site, action, arg] = parts;
  if (site === ALL) sites[ALL] = [...new Set(Object.values(sites).flat())].sort(); // shortcut: shadows a config named "*", rename it if one ever exists
  else if (!Object.hasOwn(sites, site)) throw httpError(404, `unknown site ${site}`);

  const period = range(site, q, sites);
  const ranged = RANGE.some(k => q.has(k)); // forecast and host detail use the whole history unless a range is given
  const inRange = ym => !ranged || (ym >= period.from && ym <= period.to);
  if (action === 'summary') {
    // Top lists only, so a busy site's 100k hosts do not end up in the browser at once.
    const { general, sections } = aggregateCached(site, rangeMonths(site, period, sites));
    if (opts.sections === false) return { period, general, history: history(site, period, sites) };
    const out = {};
    for (const [name, rows] of Object.entries(sections)) {
      if (UNSORTED.has(name)) { out[name] = rows; continue; }
      const sum = {}; // column sums over all rows, so shares stay right although only the top rows are sent
      for (const r of rows) for (const [k, v] of Object.entries(r)) if (typeof v === 'number' && !MAX_KEYS.includes(k)) sum[k] = (sum[k] || 0) + v;
      out[name] = { total: rows.length, sum, rows: [...rows].sort((a, b) => SORT_COL(b) - SORT_COL(a)).slice(0, TOP) };
    }
    return { period, general, sections: out, history: history(site, period, sites) };
  }

  if (action === 'list') {
    // Full, searchable, paged list of one section, e.g. /api/site/list/VISITOR?q=84.1&offset=0&limit=50
    if (!/^[A-Za-z_0-9]+$/.test(arg || '')) throw httpError(400, 'bad section');
    const { sections } = aggregateCached(site, rangeMonths(site, period, sites));
    const needle = (q.get('q') || '').toLowerCase();
    const sort = q.get('sort');
    let rows = sections[arg] || [];
    if (needle) rows = rows.filter(r => Object.values(r).some(v => String(v).toLowerCase().includes(needle)));
    if (q.get('only') === 'ip') rows = rows.filter(r => net.isIP(String(Object.values(r)[0])) !== 0); // unresolved IP addresses
    rows = [...rows].sort(byColumn(sort, q.get('order')));
    const offset = +q.get('offset') || 0, limit = +q.get('limit') || 50;
    const sum = {}; // column sums over the whole section, for percentages
    for (const r of sections[arg] || []) for (const [k, v] of Object.entries(r)) if (typeof v === 'number' && !MAX_KEYS.includes(k)) sum[k] = (sum[k] || 0) + v;
    return { period, total: rows.length, sum, rows: rows.slice(offset, offset + limit) };
  }

  if (action === 'reports' || action === 'report') {
    const agg = aggregateCached(site, rangeMonths(site, period, sites));
    const ctx = { history: () => history(site, period, sites) };
    if (action === 'reports') return { period, reports: views(agg.sections).filter(id => opts.personal !== false || !report(id).personal).map(id => ({ id, title: report(id).title, rows: report(id).rows(agg, ctx).length })) };
    const def = report(arg);
    if (!def) throw httpError(404, `unknown report ${arg}: see /api/v1/{site}/reports`);
    let rows = def.rows(agg, ctx);
    const sum = {}; // sums of the metric columns over all rows, and each row's share of them in percent
    for (const r of rows) for (const k of METRICS) if (typeof r[k] === 'number') sum[k] = (sum[k] || 0) + r[k];
    const needle = (q.get('q') || '').toLowerCase();
    if (needle) rows = rows.filter(r => Object.values(r).some(v => String(v).toLowerCase().includes(needle)));
    const sort = q.get('sort') || def.sort;
    if (sort || !def.ordered) rows = [...rows].sort(byColumn(sort, q.get('order')));
    const offset = +q.get('offset') || 0, limit = +q.get('limit') || 50, total = rows.length;
    rows = rows.slice(offset, offset + limit).map(r => {
      const percent = {};
      for (const k of Object.keys(sum)) if (sum[k]) percent[k] = Math.round(((r[k] || 0) / sum[k]) * 10000) / 100;
      if (arg === 'misc') percent.count = r.of ? Math.round((r.count / r.of) * 10000) / 100 : 0; // misc: share of its own base
      return { ...r, percent };
    });
    return { period, report: arg, title: def.title, total, sum, rows };
  }

  if (action === 'forecast') {
    const metric = q.get('metric') || 'visits';
    const h = +q.get('days') || 30;
    const days = aggregateCached(site, readMonths(site, sites, inRange)).sections.DAY || [];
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
    const months = dataFiles(site, sites, inRange).map(({ ym, site: s, data }) => {
      const r = (data.sections.VISITOR || []).find(v => v.host === ip);
      return r && { month: ym, ...(site === ALL && { site: s }), ...r };
    }).filter(Boolean);
    let log = { hits: [], truncated: false, files: [], note: null };
    const configured = process.env.AWSTATS_LOG_FILES ? process.env.AWSTATS_LOG_FILES.split(',') : null;
    const files = configured || [...new Set(siteNames(site, sites).flatMap(s => { const lf = logFileFromConf(CONF_DIR, s); return lf ? logFiles(lf) : []; }))];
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

const ROUTE = /^\/(api|assets|mcp|healthz)(\/|$)|^\/favicon\.svg$/; // top-level paths this server answers

const server = http.createServer((req, res) => handle(req, res).catch(e => { // an unexpected throw answers 500 instead of ending the process
  console.error(e);
  if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: 'internal error' }));
}));

async function handle(req, res) {
  let url;
  // Leading slashes collapse to one: a proxy_pass with a trailing slash sends /stats/?x as //?x, and // must never read as a host.
  try { url = new URL(req.url.replace(/^\/+/, '/'), 'http://x'); } catch { res.writeHead(400, { 'content-type': 'text/plain' }); return res.end('bad request'); }
  // Behind a proxy that passes a path prefix on unchanged (/stats/...), leading segments are dropped until a
  // route of this server starts. /stats itself falls through to the interface; /stats/ redirects to /stats.
  let p = url.pathname;
  while (!ROUTE.test(p) && p.indexOf('/', 1) > 0) p = p.slice(p.indexOf('/', 1));
  const toPrefix = !ROUTE.test(p) && url.pathname.length > 1 && url.pathname.endsWith('/');
  if (ROUTE.test(p)) url.pathname = p;
  // /api itself is the API reference; /api/... the data (/api/v1/... versioned)
  const isApi = url.pathname.startsWith('/api/') && url.pathname !== '/api/';
  secure(res, isApi || url.pathname === '/mcp' ? 'data' : url.pathname.startsWith('/assets/') ? 'asset' : 'page');
  if (toPrefix) { res.writeHead(301, { location: '/' + url.pathname.replace(/^\/+|\/+$/g, '') + url.search }); return res.end(); } // one leading slash: never //host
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
}

// Months that are over are merged per year in the background after the start, and again when data files change (checked hourly).
let building = null;
function refreshYears() {
  if (building) return;
  building = new Worker(path.join(__dirname, 'years.js'), { workerData: { yearsOf: DATA_DIR } });
  building.on('error', e => console.error('year cache:', e.message)).on('exit', () => { building = null; });
}
if (require.main === module) { setTimeout(refreshYears, 1000).unref(); setInterval(refreshYears, 3600000).unref(); }
if (require.main === module) server.listen(PORT, HOST, () => console.log(`AWStats on http://${HOST}:${PORT}  data: ${DATA_DIR}  web interface: ${WEBUI ? 'on' : 'off'}  API: ${API ? 'on' : 'off'}  API docs: ${API_DOCS ? 'on' : 'off'}  MCP: ${MCP ? 'on' : 'off'}`));
module.exports = { api, aggregate, server, hostAllowed };

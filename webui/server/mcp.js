// MCP server: read-only tools on top of the API, without an SDK.
// Transports: Streamable HTTP at POST /mcp (stateless, JSON responses; wired in index.js) and stdio
// (`node server/mcp.js`). It serves only the protocol revisions in AWSTATS_MCP_PROTOCOL_VERSIONS: the
// stateless 2026-07-28 (server/discover, per-request _meta) and/or the initialize handshake of
// 2025-11-25 and 2025-06-18, without sessions. Hardened along the CIS MCP Server Benchmark 1.0.0.
const crypto = require('crypto');
const fs = require('fs');
const readline = require('readline');
const { flag, int, audit, principal } = require('./guard');
const { report } = require('./reports');

const MODERN = '2026-07-28';
const KNOWN = [MODERN, '2025-11-25', '2025-06-18']; // not older: 2025-06-18 brought the MCP-Protocol-Version header
const VERSIONS = (process.env.AWSTATS_MCP_PROTOCOL_VERSIONS || KNOWN.join(',')).split(',').map(v => v.trim()).filter(Boolean);
for (const v of VERSIONS) if (!KNOWN.includes(v)) throw new Error(`AWSTATS_MCP_PROTOCOL_VERSIONS: ${v} is not one of ${KNOWN.join(', ')}`);
const LEGACY = VERSIONS.filter(v => v !== MODERN);
const PERSONAL = flag('AWSTATS_MCP_PERSONAL_DATA', false);
const MAX_RESULT = int('AWSTATS_MCP_MAX_RESULT', 512 * 1024); // bytes of one tool result
const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CLIENT = 'io.modelcontextprotocol/clientInfo';
const META_SERVER = 'io.modelcontextprotocol/serverInfo';
const SERVER_INFO = { name: 'awstats', title: 'AWStats', version: process.env.AWSTATS_VERSION || 'dev' };
const INSTRUCTIONS = 'Read-only web statistics from AWStats data files. Start with list_sites, then get_summary for '
  + 'totals of a period, list_views for the reports a period has and get_view for one report as the web interface shows it '
  + '(countries, pages, browsers, referrers, days of week, ...); get_report reads a raw data file section. A period is '
  + 'either period (cm current month, lm last month, 3m, 12m, cy current year, 3y, all, yYYYY, mYYYYMM, rYYYYMM-YYYYMM) '
  + 'or from/to months YYYYMM; without either the newest month is used. The site * is all sites together: the reports '
  + 'of every site summed. Bandwidth is in bytes, times are YYYYMMDDhhmmss.';

const site = { type: 'string', minLength: 1, maxLength: 255, description: 'Site name from list_sites, or * for all sites together' };
const month = { type: 'string', pattern: '^\\d{6}$' };
const period = {
  period: { type: 'string', pattern: '^(cm|lm|3m|12m|cy|3y|all|y\\d{4}|m\\d{6}|r\\d{6}-\\d{6})$', description: 'Quick range instead of from/to: cm, lm, 3m, 12m, cy, 3y, all, yYYYY, mYYYYMM, rYYYYMM-YYYYMM' },
  from: { ...month, description: 'First month YYYYMM (default: to)' },
  to: { ...month, description: 'Last month YYYYMM (default: the newest month)' },
};
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const tool = (name, title, description, properties, required, run) => ({
  def: { name, title, description, inputSchema: { type: 'object', properties, required, additionalProperties: false }, annotations: { title, ...READ_ONLY } },
  run,
});
const qs = o => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== false).map(([k, v]) => [k, String(v)]));

const TOOLS = [
  tool('list_sites', 'List sites', 'Sites with statistics and the months (YYYYMM) each has data for.', {}, [],
    (api) => api(['sites'], qs({}))),
  tool('get_summary', 'Summary of a period',
    'Totals of a period (visits, unique visitors for a single month of one site, distinct hosts, first and last visit) and the '
    + 'monthly history (unique, visits, pages, hits, bandwidth) of the years the period touches.',
    { site, ...period }, ['site'],
    async (api, a) => { const { period: p, general, history } = await api([a.site, 'summary'], qs({ period: a.period, from: a.from, to: a.to })); return { period: p, general, history }; }),
  tool('list_views', 'Reports of a period',
    'The reports (views of the web interface) of a site with their row count for the period, e.g. daysofweek, hours, '
    + 'countries, cities, os, browsers, sessions, filetypes, urls, referer, refererse, keyphrases, errors, errors404, misc.',
    { site, ...period }, ['site'],
    async (api, a) => {
      const r = await api([a.site, 'reports'], qs({ period: a.period, from: a.from, to: a.to }));
      return { ...r, reports: r.reports.filter(v => PERSONAL || !report(v.id).personal) };
    }),
  tool('get_view', 'One report as the web interface shows it',
    'Rows of one report of the web interface over a period: labels resolved, OS and browsers grouped into families '
    + '(osdetail, browserdetail for versions), days of week averaged, origins and visit durations in order; every row has '
    + 'its share of the column sums in percent. Filterable, sortable and paged; list_views names the reports.',
    {
      site, ...period,
      view: { type: 'string', pattern: '^[a-z0-9]{1,32}$', description: 'Report id from list_views, e.g. browsers' },
      query: { type: 'string', maxLength: 255, description: 'Keep rows where any value contains this text' },
      sort: { type: 'string', pattern: '^[A-Za-z]+$', maxLength: 32, description: 'Column to sort by (numbers by value, text alphabetically), e.g. hits' },
      order: { type: 'string', enum: ['asc', 'desc'], description: 'Sort direction (default desc)' },
      offset: { type: 'integer', minimum: 0, maximum: 9999999 },
      limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Rows to return (default 25)' },
    }, ['site', 'view'],
    (api, a) => report(a.view)?.personal && !PERSONAL
      ? Promise.reject(Object.assign(new Error(`report ${a.view} holds personal data and is switched off (AWSTATS_MCP_PERSONAL_DATA)`), { status: 403 }))
      : api([a.site, 'report', a.view], qs({ period: a.period, from: a.from, to: a.to, q: a.query, sort: a.sort, order: a.order, offset: a.offset, limit: a.limit ?? 25 }))),
  tool('get_report', 'One report of a period',
    'Rows of one AWStats report section over a period, sorted by pages (or hits, count) descending, filterable and paged. '
    + 'Sections: DAY days, TIME hours, SESSION visit durations, VISITOR hosts, DOMAIN countries, LOGIN users, ROBOT robots, '
    + 'WORMS, SIDER pages (entry/exit), DOWNLOADS, FILETYPES, OS operating systems, BROWSER browsers, SCREENSIZE, ORIGIN '
    + 'origin of visits, SEREFERRALS search engines, PAGEREFS referring pages, SEARCHWORDS keyphrases, KEYWORDS, ERRORS '
    + 'HTTP status codes, SIDER_404 not found URLs, MISC, CLUSTER, FILESIZE, REQUESTTIME. total is the row count and sum '
    + 'the column sums of the whole section, for shares.',
    {
      site, ...period,
      section: { type: 'string', pattern: '^[A-Za-z_0-9]+$', maxLength: 64, description: 'Section name, e.g. DOMAIN' },
      query: { type: 'string', maxLength: 255, description: 'Keep rows where any value contains this text' },
      only_ip: { type: 'boolean', description: 'Keep only rows whose key is an IP address' },
      sort: { type: 'string', pattern: '^[A-Za-z]+$', maxLength: 32, description: 'Column to sort by (numbers by value, text alphabetically), e.g. hits or bandwidth' },
      order: { type: 'string', enum: ['asc', 'desc'], description: 'Sort direction (default desc)' },
      offset: { type: 'integer', minimum: 0, maximum: 9999999 },
      limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Rows to return (default 25)' },
    }, ['site', 'section'],
    (api, a) => PERSONAL_SECTIONS.has(a.section.toUpperCase()) && !PERSONAL
      ? Promise.reject(Object.assign(new Error(`section ${a.section} holds personal data and is switched off (AWSTATS_MCP_PERSONAL_DATA)`), { status: 403 }))
      : api([a.site, 'list', a.section], qs({ period: a.period, from: a.from, to: a.to, q: a.query, only: a.only_ip && 'ip', sort: a.sort, order: a.order, offset: a.offset, limit: a.limit ?? 25 }))),
  tool('lookup_host', 'One host in detail',
    'Monthly values of one visitor host (IP address or name) and its newest 100 requests from the raw web server logs '
    + '(log.total counts all), when the logs are readable. Personal data: use it only for a specific host.',
    { site, host: { type: 'string', pattern: '^[\\w.:-]{1,255}$', description: 'IP address or host name' } }, ['site', 'host'],
    async (api, a) => {
      const r = await api([a.site, 'ip', a.host], qs({}));
      const hits = r.log.hits || [];
      return { ...r, log: { ...r.log, hits: hits.slice(-100), truncated: r.log.truncated || hits.length > 100 } }; // newest 100 requests
    }),
  tool('get_forecast', 'Daily forecast',
    'Forecast of a daily metric from the whole history, or from the period if one is given (Holt-Winters with trend and '
    + 'weekly pattern, 95 % band). Needs at least 14 days of data.',
    { site, ...period, metric: { type: 'string', enum: ['visits', 'pages', 'hits', 'bandwidth'], description: 'Default visits' }, days: { type: 'integer', minimum: 1, maximum: 365, description: 'Days ahead (default 30)' } },
    ['site'],
    async (api, a) => { const r = await api([a.site, 'forecast'], qs({ period: a.period, from: a.from, to: a.to, metric: a.metric, days: a.days })); return { ...r, history: r.history.slice(-60) }; }),
];
// Hosts, user names and mail addresses are personal data: the AI provider would receive them.
// They stay out unless AWSTATS_MCP_PERSONAL_DATA=true.
const PERSONAL_SECTIONS = new Set(['VISITOR', 'LOGIN', 'EMAILSENDER', 'EMAILRECEIVER']);
const ACTIVE = TOOLS.filter(t => PERSONAL || t.def.name !== 'lookup_host');
if (!PERSONAL) {
  const r = ACTIVE.find(t => t.def.name === 'get_report');
  r.def.description = r.def.description.replace(' VISITOR hosts,', '').replace(' LOGIN users,', '')
    + ' The sections VISITOR, LOGIN, EMAILSENDER and EMAILRECEIVER (personal data) are not available.';
  delete r.def.inputSchema.properties.only_ip;
}
const BY_NAME = new Map(ACTIVE.map(t => [t.def.name, t]));

// Checks arguments against the small JSON Schema subset the tools use.
function invalidArgs(schema, args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return 'arguments must be an object';
  for (const k of schema.required) if (args[k] === undefined) return `${k} is required`;
  for (const [k, v] of Object.entries(args)) {
    const s = schema.properties[k];
    if (!s) return `unknown argument ${k}`;
    if (s.type === 'string') {
      if (typeof v !== 'string') return `${k} must be a string`;
      if (v.length < (s.minLength || 0) || v.length > s.maxLength) return `${k} has a bad length`;
      if (s.pattern && !new RegExp(s.pattern).test(v)) return `${k} does not match ${s.pattern}`;
      if (s.enum && !s.enum.includes(v)) return `${k} must be one of ${s.enum.join(', ')}`;
    } else if (s.type === 'integer') {
      if (!Number.isInteger(v) || v < s.minimum || v > s.maximum) return `${k} must be an integer from ${s.minimum} to ${s.maximum}`;
    } else if (s.type === 'boolean' && typeof v !== 'boolean') return `${k} must be true or false`;
  }
  return null;
}

async function callTool(params) {
  const t = BY_NAME.get(params?.name);
  if (!t) throw rpcError(-32602, `unknown tool ${params?.name}`);
  const args = params.arguments ?? {};
  const bad = invalidArgs(t.def.inputSchema, args);
  const fail = text => ({ content: [{ type: 'text', text }], isError: true });
  if (bad) return fail(bad);
  try {
    const out = await t.run(require('./index').api, args); // lazy: index.js requires this file
    const text = JSON.stringify(out);
    if (Buffer.byteLength(text) > MAX_RESULT) return fail(`result larger than ${MAX_RESULT} bytes: narrow it with limit, query or a shorter period`);
    return { content: [{ type: 'text', text }], structuredContent: out };
  } catch (e) {
    if (e.status) return fail(e.message); // 400/403/404 from the API: bad site, month or section
    console.error(e);
    return fail('internal error');
  }
}

// A JSON-RPC error; http is the status the Streamable HTTP transport answers it with.
const rpcError = (code, message, data, http = 200) => Object.assign(new Error(message), { http, rpc: { code, message, ...(data && { data }) } });
const unsupported = requested => rpcError(-32022, 'unsupported protocol version', { supported: VERSIONS, requested }, 400);

// Name and version as the peer reports them (self-asserted, for the audit log only).
function identity(info) {
  if (info === undefined) return undefined;
  const ok = info && typeof info === 'object' && typeof info.name === 'string' && typeof info.version === 'string'
    && info.name.length <= 128 && info.version.length <= 64;
  return ok ? { name: info.name, version: info.version } : { malformed: true };
}

// One JSON-RPC message in; returns { out, http } (out null for notifications and responses).
// ctx: transport, headerVersion (HTTP), state (stdio: the version and client agreed by initialize).
async function handle(msg, ctx = {}) {
  const t0 = Date.now();
  const id = msg && typeof msg === 'object' && ['string', 'number'].includes(typeof msg.id) ? msg.id : null;
  const params = msg?.params && typeof msg.params === 'object' ? msg.params : {};
  const meta = params._meta && typeof params._meta === 'object' ? params._meta : {};
  const log = { transport: ctx.transport, principal: ctx.principal, id, method: typeof msg?.method === 'string' ? msg.method.slice(0, 64) : undefined };
  if (log.method === 'tools/call') { log.tool = String(params.name).slice(0, 64); log.args = Object.keys(params.arguments || {}).slice(0, 20); } // names only, values may be personal
  let version = meta[META_VERSION];
  const finish = (out, http = 200) => {
    audit('mcp.request', { ...log, protocolVersion: version, client: identity(meta[META_CLIENT]) ?? log.client ?? ctx.state?.client, server: { name: SERVER_INFO.name, version: SERVER_INFO.version },
      outcome: out?.error ? 'error' : out?.result?.isError ? 'tool_error' : 'ok', code: out?.error?.code, ms: Date.now() - t0 });
    return { out, http };
  };
  const reply = result => ({ jsonrpc: '2.0', id, result });
  try {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0') throw rpcError(-32600, 'invalid request', null, 400);
    if (typeof msg.method !== 'string') return { out: null, http: 202 }; // a response from the client: nothing asked for it
    if (!('id' in msg)) return { out: null, http: 202 }; // notification
    if (id === null) throw rpcError(-32600, 'id must be a string or an integer', null, 400);
    if (typeof id === 'number' && !Number.isInteger(id)) throw rpcError(-32600, 'id must be a string or an integer', null, 400);
    if (ctx.state?.inflight.has(id)) throw rpcError(-32600, `id ${id} is still in use`, null, 400);
    ctx.state?.inflight.add(id);
    try {
      if (version !== undefined) { // stateless protocol: every request names its version
        if (version !== MODERN || !VERSIONS.includes(MODERN)) throw unsupported(version);
        const done = r => reply({ resultType: 'complete', ...r, _meta: { [META_SERVER]: SERVER_INFO } });
        if (msg.method === 'server/discover') return finish(done({ supportedVersions: VERSIONS, capabilities: { tools: {} }, instructions: INSTRUCTIONS, ttlMs: 3600000, cacheScope: 'public' }));
        if (msg.method === 'tools/list') return finish(done({ tools: ACTIVE.map(t => t.def), ttlMs: 3600000, cacheScope: 'private' }));
        if (msg.method === 'tools/call') return finish(done(await callTool(params)));
        throw rpcError(-32601, `method not found: ${msg.method}`, null, 404);
      }
      if (msg.method === 'initialize') { // older revisions: agree on a version first
        version = params.protocolVersion;
        if (!LEGACY.includes(version)) throw rpcError(-32602, 'unsupported protocol version', { supported: VERSIONS, requested: version }, 400);
        if (ctx.state) Object.assign(ctx.state, { version, client: identity(params.clientInfo) });
        log.client = identity(params.clientInfo);
        return finish(reply({ protocolVersion: version, capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS }));
      }
      // After initialize, HTTP requests carry the version in MCP-Protocol-Version; stdio keeps the agreed one.
      version = ctx.transport === 'stdio' ? ctx.state.version : ctx.headerVersion;
      if (version === undefined) throw rpcError(-32602, 'protocol version missing: send initialize first, or _meta with io.modelcontextprotocol/protocolVersion', { supported: VERSIONS }, 400);
      if (!LEGACY.includes(version)) throw unsupported(version);
      if (msg.method === 'ping') return finish(reply({}));
      if (msg.method === 'tools/list') return finish(reply({ tools: ACTIVE.map(t => t.def) }));
      if (msg.method === 'tools/call') return finish(reply(await callTool(params)));
      throw rpcError(-32601, `method not found: ${msg.method}`);
    } finally { ctx.state?.inflight.delete(id); }
  } catch (e) {
    if (!e.rpc) { console.error(e); e.rpc = { code: -32603, message: 'internal error' }; }
    return finish({ jsonrpc: '2.0', id, error: e.rpc }, e.http || 200);
  }
}

// ---- Streamable HTTP (POST /mcp) ------------------------------------------------------------------
// Bearer token from the environment or, better, a file (Docker/Podman secret).
const TOKEN = process.env.AWSTATS_MCP_TOKEN_FILE ? fs.readFileSync(process.env.AWSTATS_MCP_TOKEN_FILE, 'utf8').trim() : process.env.AWSTATS_MCP_TOKEN || '';
const sameSecret = (a, b) => { const x = crypto.createHash('sha256').update(a).digest(), y = crypto.createHash('sha256').update(b).digest(); return crypto.timingSafeEqual(x, y); };
// Origins a browser may call from: localhost and AWSTATS_MCP_ALLOWED_ORIGINS (e.g. https://app.example.com).
const ORIGINS = (process.env.AWSTATS_MCP_ALLOWED_ORIGINS || '').split(',').map(o => o.trim().toLowerCase().replace(/\/$/, '')).filter(Boolean);
function originAllowed(origin) {
  if (ORIGINS.includes(origin.toLowerCase())) return true;
  try { const u = new URL(origin); return ['http:', 'https:'].includes(u.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname); } catch { return false; }
}
// Header values that are not plain ASCII come as =?base64?...?=
const header = v => { const m = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(v || ''); return m ? Buffer.from(m[1], 'base64').toString('utf8') : v; };

async function handleHttp(req, res, hostAllowed) {
  const who = principal(req);
  const send = (status, body, headers = {}) => {
    res.writeHead(status, body === undefined ? headers : { 'content-type': 'application/json', ...headers });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const reject = (status, reason, body, headers) => { audit('mcp.reject', { transport: 'http', principal: who, status, reason }); send(status, body, headers); };
  const rpcFail = (status, code, message) => reject(status, message, { jsonrpc: '2.0', id: null, error: { code, message } });
  if (!hostAllowed(req.headers.host)) return reject(403, 'host not allowed', { error: 'host not allowed: add it to AWSTATS_ALLOWED_HOSTS' });
  // Browsers send Origin: refuse foreign pages (DNS rebinding, cross-site requests). Non-browser clients send none.
  if (req.headers.origin !== undefined && !originAllowed(req.headers.origin)) return reject(403, 'origin not allowed', { error: 'origin not allowed: add it to AWSTATS_MCP_ALLOWED_ORIGINS' });
  if (TOKEN && !sameSecret(String(req.headers.authorization || ''), `Bearer ${TOKEN}`)) {
    return reject(401, 'bad or missing token', { error: 'bearer token required (AWSTATS_MCP_TOKEN)' }, { 'www-authenticate': 'Bearer realm="awstats-mcp"' });
  }
  if (req.method !== 'POST') return reject(405, 'method not allowed', { error: 'use POST' }, { allow: 'POST' }); // no sessions, no resumable streams

  const chunks = [];
  let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 1e6) return rpcFail(413, -32600, 'request too large'); chunks.push(chunk); }
  let msg;
  try { msg = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return rpcFail(400, -32700, 'parse error'); }
  if (Array.isArray(msg)) return rpcFail(400, -32600, 'batches are not supported');

  const headerVersion = req.headers['mcp-protocol-version'];
  const version = msg?.params?._meta?.[META_VERSION];
  if (version !== undefined && msg.method !== undefined) { // stateless protocol: headers must repeat the body
    if (headerVersion !== version || header(req.headers['mcp-method']) !== msg.method
      || (msg.method === 'tools/call' && header(req.headers['mcp-name']) !== msg.params?.name)) {
      return rpcFail(400, -32020, 'MCP-Protocol-Version, Mcp-Method and Mcp-Name headers must match the request');
    }
  } else if (headerVersion !== undefined && !VERSIONS.includes(headerVersion)) {
    return rpcFail(400, -32022, `unsupported MCP-Protocol-Version ${headerVersion}`);
  }
  const { out, http } = await handle(msg, { transport: 'http', headerVersion, principal: who });
  if (!out) return send(202);
  send(http, out);
}

// ---- stdio (node server/mcp.js) ---------------------------------------------------------------------
// e.g. claude mcp add awstats -- docker exec -i awstats node server/mcp.js
if (require.main === module) {
  console.log = console.error; // stdout carries only MCP messages
  const state = { version: undefined, client: undefined, inflight: new Set() };
  const write = out => process.stdout.write(JSON.stringify(out) + '\n');
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async line => {
    if (!line.trim()) return;
    if (line.length > 1e6) return write({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'request too large' } });
    let msg;
    try { msg = JSON.parse(line); } catch { return write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); }
    const { out } = await handle(msg, { transport: 'stdio', principal: `uid:${process.getuid?.()}`, state });
    if (out) write(out);
  });
}

module.exports = { handle, handleHttp, TOOLS: ACTIVE };

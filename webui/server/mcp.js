// MCP server: read-only tools on top of the API, without an SDK.
// Transports: Streamable HTTP at POST /mcp (stateless, JSON responses; wired in index.js) and stdio
// (`node server/mcp.js`). It answers both the stateless protocol (2026-07-28, server/discover and
// per-request _meta) and the older initialize handshake, without sessions.
const crypto = require('crypto');
const readline = require('readline');

const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const SERVER_INFO = { name: 'awstats', title: 'AWStats', version: process.env.AWSTATS_VERSION || 'dev' };
const INSTRUCTIONS = 'Read-only web statistics from AWStats data files. Start with list_sites, then get_summary for '
  + 'totals of a period and get_report for one report (countries, pages, browsers, referrers, days, ...). Periods are '
  + 'months YYYYMM; without from/to the newest month is used. Bandwidth is in bytes, times are YYYYMMDDhhmmss.';

const site = { type: 'string', minLength: 1, maxLength: 255, description: 'Site name from list_sites' };
const month = { type: 'string', pattern: '^\\d{6}$' };
const period = {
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
    'Totals of a period (visits, unique visitors for a single month, distinct hosts, first and last visit) and the '
    + 'monthly history (unique, visits, pages, hits, bandwidth) of the years the period touches.',
    { site, ...period }, ['site'],
    async (api, a) => { const { general, history } = await api([a.site, 'summary'], qs({ from: a.from, to: a.to })); return { general, history }; }),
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
      sort: { type: 'string', pattern: '^[A-Za-z]+$', maxLength: 32, description: 'Numeric column to sort by, e.g. hits or bandwidth' },
      offset: { type: 'integer', minimum: 0, maximum: 10000000 },
      limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Rows to return (default 25)' },
    }, ['site', 'section'],
    (api, a) => api([a.site, 'list', a.section], qs({ from: a.from, to: a.to, q: a.query, only: a.only_ip && 'ip', sort: a.sort, offset: a.offset, limit: a.limit ?? 25 }))),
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
    'Forecast of a daily metric from the whole history (Holt-Winters with trend and weekly pattern, 95 % band). '
    + 'Needs at least 14 days of data.',
    { site, metric: { type: 'string', enum: ['visits', 'pages', 'hits', 'bandwidth'], description: 'Default visits' }, days: { type: 'integer', minimum: 1, maximum: 365, description: 'Days ahead (default 30)' } },
    ['site'],
    async (api, a) => { const r = await api([a.site, 'forecast'], qs({ metric: a.metric, days: a.days })); return { ...r, history: r.history.slice(-60) }; }),
];
const BY_NAME = new Map(TOOLS.map(t => [t.def.name, t]));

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
    return { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out };
  } catch (e) {
    if (e.status) return fail(e.message); // 400/404 from the API: bad site, month or section
    console.error(e);
    return fail('internal error');
  }
}

const rpcError = (code, message, data) => Object.assign(new Error(message), { rpc: { code, message, ...(data && { data }) } });

// One JSON-RPC message in, the response out (null for notifications and responses).
async function handle(msg) {
  const id = msg && typeof msg === 'object' && ['string', 'number'].includes(typeof msg.id) ? msg.id : null;
  const reply = result => ({ jsonrpc: '2.0', id, result });
  try {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0') throw rpcError(-32600, 'invalid request');
    if (typeof msg.method !== 'string') return null; // a response from the client: nothing asked for it
    if (msg.method.startsWith('notifications/') || !('id' in msg)) return null;
    if (id === null) throw rpcError(-32600, 'id must be a string or number');
    const version = msg.params?._meta?.[META_VERSION];
    if (version === undefined) { // legacy clients: initialize first, then plain requests
      if (msg.method === 'initialize') {
        const asked = msg.params?.protocolVersion;
        return reply({ protocolVersion: LEGACY.includes(asked) ? asked : LEGACY[0], capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
      }
      if (msg.method === 'ping') return reply({});
      if (msg.method === 'tools/list') return reply({ tools: TOOLS.map(t => t.def) });
      if (msg.method === 'tools/call') return reply(await callTool(msg.params));
      throw rpcError(-32601, `method not found: ${msg.method}`);
    }
    if (version !== MODERN) throw rpcError(-32022, 'unsupported protocol version', { supported: [MODERN], requested: version });
    const done = r => reply({ resultType: 'complete', ...r });
    if (msg.method === 'server/discover') {
      return done({ supportedVersions: [MODERN], capabilities: { tools: {} }, instructions: INSTRUCTIONS, _meta: { 'io.modelcontextprotocol/serverInfo': SERVER_INFO } });
    }
    if (msg.method === 'tools/list') return done({ tools: TOOLS.map(t => t.def), ttlMs: 3600000, cacheScope: 'private' });
    if (msg.method === 'tools/call') return done(await callTool(msg.params));
    throw rpcError(-32601, `method not found: ${msg.method}`);
  } catch (e) {
    if (!e.rpc) { console.error(e); e.rpc = { code: -32603, message: 'internal error' }; }
    return { jsonrpc: '2.0', id, error: e.rpc };
  }
}

// ---- Streamable HTTP (POST /mcp) ------------------------------------------------------------------
const TOKEN = process.env.AWSTATS_MCP_TOKEN || '';
const sameSecret = (a, b) => { const x = crypto.createHash('sha256').update(a).digest(), y = crypto.createHash('sha256').update(b).digest(); return crypto.timingSafeEqual(x, y); };

async function handleHttp(req, res, hostAllowed) {
  const send = (status, body, headers = {}) => {
    res.writeHead(status, body === undefined ? headers : { 'content-type': 'application/json', ...headers });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const rpcFail = (status, code, message) => send(status, { jsonrpc: '2.0', id: null, error: { code, message } });
  if (!hostAllowed(req.headers.host)) return send(403, { error: 'host not allowed: add it to AWSTATS_ALLOWED_HOSTS' });
  // Browsers send Origin: only pages on an allowed host may call (DNS rebinding, cross-site requests).
  if (req.headers.origin !== undefined) {
    let ok = false;
    try { ok = hostAllowed(new URL(req.headers.origin).host); } catch { /* "null" or garbage */ }
    if (!ok) return send(403, { error: 'origin not allowed' });
  }
  if (TOKEN && !sameSecret(String(req.headers.authorization || ''), `Bearer ${TOKEN}`)) {
    return send(401, { error: 'bearer token required (AWSTATS_MCP_TOKEN)' }, { 'www-authenticate': 'Bearer realm="awstats-mcp"' });
  }
  if (req.method !== 'POST') return send(405, { error: 'use POST' }, { allow: 'POST' });

  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 1e6) return rpcFail(413, -32600, 'request too large'); }
  let msg;
  try { msg = JSON.parse(body); } catch { return rpcFail(400, -32700, 'parse error'); }
  if (Array.isArray(msg)) return rpcFail(400, -32600, 'batches are not supported');

  const headerVersion = req.headers['mcp-protocol-version'];
  const version = msg?.params?._meta?.[META_VERSION];
  if (version !== undefined) { // stateless protocol: headers must repeat the body
    if (headerVersion !== version || req.headers['mcp-method'] !== msg.method
      || (msg.method === 'tools/call' && req.headers['mcp-name'] !== msg.params?.name)) {
      return rpcFail(400, -32020, 'MCP-Protocol-Version, Mcp-Method and Mcp-Name headers must match the request');
    }
  } else if (headerVersion !== undefined && ![MODERN, ...LEGACY].includes(headerVersion)) {
    return rpcFail(400, -32600, `unsupported MCP-Protocol-Version ${headerVersion}`);
  }
  const out = await handle(msg);
  if (!out) return send(202);
  send(version !== undefined && out.error?.code === -32601 ? 404 : 200, out);
}

// ---- stdio (node server/mcp.js) ---------------------------------------------------------------------
// e.g. claude mcp add awstats -- docker exec -i awstats node server/mcp.js
if (require.main === module) {
  console.log = console.error; // stdout carries only MCP messages
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async line => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n'); }
    const out = await handle(msg);
    if (out) process.stdout.write(JSON.stringify(out) + '\n');
  });
}

module.exports = { handle, handleHttp, TOOLS };

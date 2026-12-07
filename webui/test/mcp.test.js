// MCP server: protocol handling, argument checks and the HTTP endpoint, with the API switched off.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
process.env.AWSTATS_DATA_DIR = path.join(__dirname, '../testdata/data');
process.env.AWSTATS_CONF_DIR = path.join(__dirname, '../testdata/conf');
process.env.AWSTATS_MCP = 'true';
process.env.AWSTATS_API = 'false';
process.env.AWSTATS_AUDIT_LOG = 'false';
process.env.AWSTATS_MCP_ALLOWED_ORIGINS = 'https://app.example.com';
const { server } = require('../server/index.js');
const { handle } = require('../server/mcp.js');

const V = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': V };
const stdio = () => ({ transport: 'stdio', state: { inflight: new Set() } });
const http = (headerVersion = V) => ({ transport: 'http', headerVersion });
const rpc = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, params });
const call = async (name, args, ctx = http()) => (await handle(rpc('tools/call', { _meta: META, name, arguments: args }), ctx)).out;

test('legacy handshake: only allowed versions, then the agreed version', async () => {
  const ctx = stdio();
  assert.strictEqual((await handle(rpc('tools/list', {}), ctx)).out.error.code, -32602); // before initialize
  const old = await handle(rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {} }), ctx);
  assert.strictEqual(old.out.error.code, -32602);
  assert.ok(old.out.error.data.supported.includes(V));
  const init = (await handle(rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }), ctx)).out;
  assert.strictEqual(init.result.protocolVersion, '2025-06-18');
  assert.deepStrictEqual(init.result.capabilities, { tools: {} });
  assert.strictEqual((await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx)).out, null);
  const list = (await handle(rpc('tools/list', {}), ctx)).out;
  assert.deepStrictEqual(list.result.tools.map(t => t.name), ['list_sites', 'get_summary', 'list_views', 'get_view', 'get_report', 'get_forecast']); // lookup_host: personal data, off
  assert.ok(list.result.tools.every(t => t.annotations.readOnlyHint && t.inputSchema.type === 'object'));
  // HTTP is stateless: the version comes with every request in MCP-Protocol-Version
  assert.strictEqual((await handle(rpc('tools/list', {}), http(undefined))).http, 400);
  assert.ok((await handle(rpc('tools/list', {}), http('2025-11-25'))).out.result.tools);
});

test('stateless protocol: discover, resultType, server identity and version check', async () => {
  const d = (await handle(rpc('server/discover', { _meta: META }), http())).out.result;
  assert.ok(d.supportedVersions.includes(V));
  assert.strictEqual(d.resultType, 'complete');
  assert.strictEqual(d._meta['io.modelcontextprotocol/serverInfo'].name, 'awstats');
  assert.strictEqual((await handle(rpc('tools/list', { _meta: META }), http())).out.result.cacheScope, 'private');
  const v = await handle(rpc('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } }), http());
  assert.deepStrictEqual([v.http, v.out.error.code], [400, -32022]);
  assert.strictEqual((await handle(rpc('nope', { _meta: META }), http())).http, 404);
});

test('JSON-RPC ids: not null, not reused while in flight', async () => {
  const n = await handle({ jsonrpc: '2.0', id: null, method: 'tools/list', params: { _meta: META } }, http());
  assert.deepStrictEqual([n.http, n.out.error.code], [400, -32600]);
  assert.strictEqual((await handle({ jsonrpc: '2.0', id: 1.5, method: 'tools/list', params: { _meta: META } }, http())).out.error.code, -32600);
  const ctx = stdio();
  ctx.state.inflight.add(7);
  assert.strictEqual((await handle(rpc('tools/list', { _meta: META }, 7), ctx)).out.error.code, -32600);
});

test('tools return the API data; personal data stays out', async () => {
  const sites = (await call('list_sites', {})).result.structuredContent;
  assert.ok(sites.apache.length > 1);
  const s = (await call('get_summary', { site: 'apache', from: sites.apache[0], to: sites.apache.at(-1) })).result.structuredContent;
  assert.ok(s.general.TotalVisits > 0 && s.history.length === sites.apache.length);
  assert.strictEqual((await call('get_summary', { site: '*', period: 'all' })).result.structuredContent.general.sites, 2);
  const r = (await call('get_report', { site: 'apache', section: 'BROWSER', limit: 2 })).result;
  assert.strictEqual(r.structuredContent.rows.length, 2);
  assert.deepStrictEqual(JSON.parse(r.content[0].text), r.structuredContent);
  assert.match((await call('get_report', { site: 'apache', section: 'VISITOR' })).result.content[0].text, /personal data/);
  assert.strictEqual((await call('lookup_host', { site: 'apache', host: '1.2.3.4' })).error.code, -32602);
  const views = (await call('list_views', { site: 'apache', period: 'all' })).result.structuredContent;
  assert.ok(views.reports.some(v => v.id === 'browsers') && !views.reports.some(v => v.id === 'visitors'));
  const v = (await call('get_view', { site: 'apache', view: 'daysofweek', period: 'all' })).result.structuredContent;
  assert.strictEqual(v.rows.length, 7);
  assert.match((await call('get_view', { site: 'apache', view: 'visitors' })).result.content[0].text, /personal data/);
  assert.strictEqual((await call('get_summary', { site: 'apache', period: 'nope' })).result.isError, true);
});

test('arguments are checked', async () => {
  for (const args of [{}, { site: 'apache', section: 'x;y' }, { site: 'apache', section: 'DAY', limit: 0 }, { site: 'apache', section: 'DAY', limit: 1.5 },
    { site: 'apache', section: 'DAY', extra: 1 }, { site: 1, section: 'DAY' }, { site: 'apache', section: 'DAY', from: '2026' }, { site: 'apache', section: 'DAY', only_ip: true }]) {
    assert.strictEqual((await call('get_report', args)).result.isError, true, JSON.stringify(args));
  }
  assert.match((await call('get_summary', { site: 'nope' })).result.content[0].text, /unknown site/);
  assert.strictEqual((await call('rm_rf', {})).error.code, -32602);
});

test('HTTP endpoint: POST only, origin and header checks; API off', async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body, headers = {}) => fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const modern = (method, params = {}, extra = {}) => post(rpc(method, { _meta: META, ...params }), { 'mcp-protocol-version': V, 'mcp-method': method, ...extra });
  try {
    const ok = await modern('tools/call', { name: 'list_sites', arguments: {} }, { 'mcp-name': 'list_sites' });
    assert.strictEqual(ok.status, 200);
    assert.ok((await ok.json()).result.structuredContent.nginx);
    assert.strictEqual(ok.headers.get('cache-control'), 'no-store');
    // the name may come Base64-encoded
    assert.strictEqual((await modern('tools/call', { name: 'list_sites', arguments: {} }, { 'mcp-name': `=?base64?${Buffer.from('list_sites').toString('base64')}?=` })).status, 200);
    assert.strictEqual((await modern('tools/call', { name: 'list_sites', arguments: {} }, { 'mcp-name': 'get_summary' })).status, 400);
    assert.strictEqual((await post(rpc('tools/list', { _meta: META }))).status, 400); // headers missing
    assert.strictEqual((await modern('tools/list', {}, { 'mcp-protocol-version': '2025-11-25' })).status, 400); // header and body disagree
    assert.strictEqual((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
    assert.strictEqual((await fetch(base + '/mcp')).status, 405);
    assert.strictEqual((await fetch(base + '/mcp', { method: 'DELETE' })).status, 405);
    assert.strictEqual((await modern('tools/list', {}, { origin: 'https://evil.example' })).status, 403);
    assert.strictEqual((await modern('tools/list', {}, { origin: 'http://203.0.113.5' })).status, 403); // an IP origin is no exception
    assert.strictEqual((await modern('tools/list', {}, { origin: 'https://app.example.com' })).status, 200);
    assert.strictEqual((await modern('tools/list', {}, { origin: 'http://localhost:5173' })).status, 200);
    assert.strictEqual((await fetch(base + '/mcp', { method: 'POST', body: '{' })).status, 400);
    assert.strictEqual((await fetch(base + '/api/sites')).status, 404); // AWSTATS_API=false
    assert.strictEqual((await fetch(base + '/')).status, 404); // the web interface goes off with the API
  } finally { server.close(); }
});

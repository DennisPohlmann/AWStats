// MCP server: protocol handling, argument checks and the HTTP endpoint, with the API switched off.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
process.env.AWSTATS_DATA_DIR = path.join(__dirname, '../testdata/data');
process.env.AWSTATS_CONF_DIR = path.join(__dirname, '../testdata/conf');
process.env.AWSTATS_MCP = 'true';
process.env.AWSTATS_API = 'false';
const { server } = require('../server/index.js');
const { handle } = require('../server/mcp.js');

const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' };
const call = (name, args, id = 1) => handle({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });

test('legacy handshake and tool list', async () => {
  const init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } });
  assert.strictEqual(init.result.protocolVersion, '2025-06-18');
  assert.deepStrictEqual(init.result.capabilities, { tools: {} });
  assert.strictEqual((await handle({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } })).result.protocolVersion, '2025-11-25');
  assert.strictEqual(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  const list = await handle({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  assert.deepStrictEqual(list.result.tools.map(t => t.name), ['list_sites', 'get_summary', 'get_report', 'lookup_host', 'get_forecast']);
  assert.ok(list.result.tools.every(t => t.annotations.readOnlyHint && t.inputSchema.type === 'object'));
});

test('stateless protocol: discover, resultType and version check', async () => {
  const d = await handle({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: META } });
  assert.deepStrictEqual(d.result.supportedVersions, ['2026-07-28']);
  assert.strictEqual(d.result.resultType, 'complete');
  const l = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: META } });
  assert.strictEqual(l.result.cacheScope, 'private');
  const v = await handle({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } } });
  assert.strictEqual(v.error.code, -32022);
  assert.strictEqual((await handle({ jsonrpc: '2.0', id: 4, method: 'nope' })).error.code, -32601);
});

test('tools return the API data', async () => {
  const sites = (await call('list_sites', {})).result.structuredContent;
  assert.ok(sites.apache.length > 1);
  const s = (await call('get_summary', { site: 'apache', from: sites.apache[0], to: sites.apache.at(-1) })).result.structuredContent;
  assert.ok(s.general.TotalVisits > 0 && s.history.length === sites.apache.length);
  const r = (await call('get_report', { site: 'apache', section: 'BROWSER', limit: 2 })).result;
  assert.strictEqual(r.structuredContent.rows.length, 2);
  assert.deepStrictEqual(JSON.parse(r.content[0].text), r.structuredContent);
});

test('arguments are checked', async () => {
  for (const args of [{}, { site: 'apache', section: 'x;y' }, { site: 'apache', section: 'DAY', limit: 0 }, { site: 'apache', section: 'DAY', limit: 1.5 },
    { site: 'apache', section: 'DAY', extra: 1 }, { site: 1, section: 'DAY' }, { site: 'apache', section: 'DAY', from: '2026' }]) {
    const r = (await call('get_report', args)).result;
    assert.strictEqual(r.isError, true, JSON.stringify(args));
  }
  assert.match((await call('lookup_host', { site: 'apache', host: '../etc/passwd' })).result.content[0].text, /does not match/);
  assert.match((await call('get_summary', { site: 'nope' })).result.content[0].text, /unknown site/);
  assert.strictEqual((await call('rm_rf', {})).error.code, -32602);
});

test('HTTP endpoint: POST only, origin and header checks; API off', async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body, headers = {}) => fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try {
    const ok = await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_sites', arguments: {} } });
    assert.strictEqual(ok.status, 200);
    assert.ok((await ok.json()).result.structuredContent.nginx);
    assert.strictEqual((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
    assert.strictEqual((await fetch(base + '/mcp')).status, 405);
    assert.strictEqual((await post({}, { origin: 'https://evil.example' })).status, 403);
    assert.strictEqual((await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } })).status, 400); // headers missing
    const m = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } }, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/list' });
    assert.strictEqual((await m.json()).result.resultType, 'complete');
    assert.strictEqual((await fetch(base + '/mcp', { method: 'POST', body: '{' })).status, 400);
    assert.strictEqual((await fetch(base + '/api/sites')).status, 404); // AWSTATS_API=false
    assert.strictEqual((await fetch(base + '/')).status, 404); // the web interface goes off with the API
  } finally { server.close(); }
});

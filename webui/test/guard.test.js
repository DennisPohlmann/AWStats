// Rate limit, principal and audit log.
const test = require('node:test');
const assert = require('node:assert');
process.env.AWSTATS_RATE_LIMIT = '2';
process.env.AWSTATS_MCP_TOKEN = 'good';
delete process.env.AWSTATS_MCP_TOKEN_FILE;
const { rateLimited, principal, audit } = require('../server/guard.js');

test('rate limit per principal and one-minute window', () => {
  const t = 1e12;
  assert.strictEqual(rateLimited('a', t), 0);
  assert.strictEqual(rateLimited('a', t + 1), 0);
  assert.ok(rateLimited('a', t + 2) > 0);
  assert.strictEqual(rateLimited('b', t + 3), 0);
  assert.strictEqual(rateLimited('a', t + 60000), 0); // next window
});

test('principal from basic auth, bearer token or address', () => {
  const req = authorization => ({ headers: { authorization }, socket: { remoteAddress: '127.0.0.1' } });
  assert.strictEqual(principal(req(`Basic ${Buffer.from('admin:secret').toString('base64')}`)), 'user:admin');
  assert.match(principal(req('Bearer good')), /^token:[0-9a-f]{12}$/);
  assert.strictEqual(principal(req('Bearer abc')), 'addr:127.0.0.1'); // not the token
  assert.strictEqual(principal(req(undefined)), 'addr:127.0.0.1');
});

test('made-up bearer tokens share the address limit', () => {
  const req = i => ({ headers: { authorization: `Bearer fake${i}` }, socket: { remoteAddress: '192.0.2.1' } });
  const t = 2e12; // a fresh window
  assert.strictEqual(rateLimited(principal(req(1)), t), 0);
  assert.strictEqual(rateLimited(principal(req(2)), t), 0);
  assert.ok(rateLimited(principal(req(3)), t) > 0); // 429
});

test('audit lines are JSON with ISO timestamps that never go back', () => {
  const lines = [];
  const write = process.stderr.write;
  process.stderr.write = l => lines.push(l);
  try { audit('x', { a: 1 }); audit('y', {}); } finally { process.stderr.write = write; }
  const [a, b] = lines.map(l => JSON.parse(l));
  assert.strictEqual(a.event, 'x');
  assert.match(a.ts, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.ok(b.ts >= a.ts);
});

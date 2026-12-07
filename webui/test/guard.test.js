// Rate limit, principal and audit log.
const test = require('node:test');
const assert = require('node:assert');
process.env.AWSTATS_RATE_LIMIT = '2';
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
  assert.match(principal(req('Bearer abc')), /^token:[0-9a-f]{12}$/);
  assert.strictEqual(principal(req(undefined)), 'addr:127.0.0.1');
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

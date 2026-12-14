// Shared by the HTTP server and the MCP server: switches, the audit log and the rate limit.
const crypto = require('crypto');
const fs = require('fs');

function flag(name, def) {
  const v = (process.env[name] || '').trim().toLowerCase();
  if (!v) return def;
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  throw new Error(`${name} must be true or false, not "${process.env[name]}"`);
}
function int(name, def) {
  const v = (process.env[name] || '').trim();
  if (!v) return def;
  if (!/^\d{1,9}$/.test(v)) throw new Error(`${name} must be a whole number, not "${v}"`);
  return +v;
}

// Structured audit log: one JSON line per request on stderr (stdout carries the MCP stdio stream).
const AUDIT = flag('AWSTATS_AUDIT_LOG', true);
let lastTs = 0;
function audit(event, fields) {
  if (!AUDIT) return;
  const now = Math.max(Date.now(), lastTs); // non-decreasing within the stream, even if the clock steps back
  lastTs = now;
  process.stderr.write(JSON.stringify({ ts: new Date(now).toISOString(), event, ...fields }) + '\n');
}

// MCP bearer token from the environment or, better, a file (Docker/Podman secret).
const TOKEN = process.env.AWSTATS_MCP_TOKEN_FILE ? fs.readFileSync(process.env.AWSTATS_MCP_TOKEN_FILE, 'utf8').trim() : process.env.AWSTATS_MCP_TOKEN || '';
const sameSecret = (a, b) => { const x = crypto.createHash('sha256').update(a).digest(), y = crypto.createHash('sha256').update(b).digest(); return crypto.timingSafeEqual(x, y); };

// Who is asking: the user of the proxy's basic auth or the valid MCP bearer token (as a hash), else the address.
// A bearer that is not the token counts as the address, so made-up tokens cannot open new rate limit buckets.
function principal(req) {
  const [scheme, value = ''] = String(req.headers.authorization || '').split(' ');
  if (/^basic$/i.test(scheme)) {
    const user = Buffer.from(value, 'base64').toString('utf8').split(':')[0];
    if (/^[\w.@-]{1,64}$/.test(user)) return `user:${user}`;
  }
  if (/^bearer$/i.test(scheme) && TOKEN && sameSecret(value, TOKEN)) return `token:${crypto.createHash('sha256').update(value).digest('hex').slice(0, 12)}`;
  return `addr:${req.socket.remoteAddress}`;
}

// Fixed one-minute window per principal; 0 switches it off.
const LIMIT = int('AWSTATS_RATE_LIMIT', 300);
let windowStart = 0;
const counts = new Map();
function rateLimited(who, now = Date.now()) {
  if (!LIMIT) return 0;
  if (now - windowStart >= 60000) { windowStart = now; counts.clear(); }
  const n = (counts.get(who) || 0) + 1;
  counts.set(who, n);
  return n > LIMIT ? Math.ceil((windowStart + 60000 - now) / 1000) : 0; // seconds until the next window
}

// Hash of the inline script in web/index.html that sets <base> under a path prefix opened
// without a trailing slash; test/server.test.js checks that it matches.
const BASE_SCRIPT = "'sha256-MlSqPM94a1WDC6qWNtrxwKmjxeyC2JNdObn4XrkLRgo='";

// Headers for every response; pages get a Content Security Policy, data no caching.
function secure(res, kind) {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-frame-options', 'DENY');
  if (kind === 'page') {
    res.setHeader('content-security-policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
      + `script-src 'self' ${BASE_SCRIPT}; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'`);
    res.setHeader('cache-control', 'no-cache');
  } else if (kind === 'asset') res.setHeader('cache-control', 'public, max-age=31536000, immutable'); // file names carry a content hash
  else res.setHeader('cache-control', 'no-store');
}

module.exports = { flag, int, audit, TOKEN, sameSecret, principal, rateLimited, secure };

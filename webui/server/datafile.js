// Reader for AWStats text data files (awstatsMMYYYY[.config].txt), as written by awstats.pl 7.x/8.x.
const fs = require('fs');
const path = require('path');

// Column names per section, taken from the writer in awstats.pl (the comment lines in the file are not
// always accurate, e.g. OS has Hits and Pages). Unknown sections keep generic column names.
const SCHEMA = {
  GENERAL: null, // key/value, handled separately
  MISC: ['id', 'pages', 'hits', 'bandwidth'],
  TIME: ['hour', 'pages', 'hits', 'bandwidth', 'nvPages', 'nvHits', 'nvBandwidth'],
  VISITOR: ['host', 'pages', 'hits', 'bandwidth', 'lastVisit', 'startLastVisit', 'lastPage'],
  DAY: ['date', 'pages', 'hits', 'bandwidth', 'visits'],
  DOMAIN: ['id', 'pages', 'hits', 'bandwidth'],
  CLUSTER: ['id', 'pages', 'hits', 'bandwidth'],
  LOGIN: ['id', 'pages', 'hits', 'bandwidth', 'lastVisit'],
  ROBOT: ['id', 'hits', 'bandwidth', 'lastVisit', 'robotsTxtHits'],
  WORMS: ['id', 'hits', 'bandwidth', 'lastVisit'],
  EMAILSENDER: ['id', 'hits', 'bandwidth', 'lastVisit'],
  EMAILRECEIVER: ['id', 'hits', 'bandwidth', 'lastVisit'],
  SESSION: ['range', 'visits'],
  SIDER: ['url', 'pages', 'bandwidth', 'entry', 'exit'],
  FILETYPES: ['id', 'hits', 'bandwidth', 'bwWithoutCompression', 'bwAfterCompression'],
  DOWNLOADS: ['url', 'hits', 'hits206', 'bandwidth'],
  OS: ['id', 'hits', 'pages'],
  BROWSER: ['id', 'hits', 'pages'],
  SCREENSIZE: ['id', 'hits'],
  UNKNOWNREFERER: ['id', 'lastVisit'],
  UNKNOWNREFERERBROWSER: ['id', 'lastVisit'],
  ORIGIN: ['id', 'pages', 'hits'],
  SEREFERRALS: ['id', 'pages', 'hits'],
  PAGEREFS: ['url', 'pages', 'hits'],
  SEARCHWORDS: ['phrase', 'count'],
  KEYWORDS: ['word', 'count'],
  ERRORS: ['code', 'hits', 'bandwidth'],
  FILESIZE: ['range', 'count'],
  REQUESTTIME: ['range', 'count'],
};
const SIDER_ERR = ['url', 'hits', 'referrer']; // SIDER_404, SIDER_400, SIDER_403
// Regions and cities written by the GeoIP plugins of awstats.pl (e.g. PLUGIN_geoip2_city): key - pages - hits - bandwidth - last access.
const GEO = ['id', 'pages', 'hits', 'bandwidth', 'lastVisit'];
const isGeo = name => /^PLUGIN_geoip\w*_(city|region)/.test(name);

// Search keys are stored URL-encoded. Shown like the decodeutfkeys plugin of awstats.pl does:
// %NN and \xNN bytes as UTF-8 (as Latin-1 when they are not valid UTF-8), + and ; as spaces.
const KEY_SECTIONS = new Set(['SEARCHWORDS', 'KEYWORDS']);
const utf8 = new TextDecoder('utf-8', { fatal: true });
function decodeKey(s) {
  const bytes = Buffer.concat(String(s).replace(/[+;]/g, ' ').split(/(%[0-9a-f]{2}|\\x[0-9a-f]{2})/i)
    .map((p, i) => (i % 2 ? Buffer.from([parseInt(p.slice(-2), 16)]) : Buffer.from(p))));
  try { return utf8.decode(bytes); } catch { return bytes.toString('latin1'); }
}

// Numbers as numbers; the first-character check skips the regular expression for most text fields.
const num = v => {
  if (v === undefined) return v;
  const c = v.charCodeAt(0);
  return (c === 45 || (c >= 48 && c <= 57)) && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v;
};

const columns = name => (SCHEMA[name] !== undefined ? SCHEMA[name] : name.startsWith('SIDER_') ? SIDER_ERR : isGeo(name) ? GEO : null);

// Calls fn with the fields of each line of a section (between BEGIN_ and END_).
function eachLine(body, fn) {
  for (let line of body.split('\n')) {
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (!line || line[0] === '#') continue;
    fn(line.split(' ').filter(Boolean)); // fields are space separated; values never contain spaces
  }
}

function toRow(name, cols, f) {
  if (name === 'GENERAL') return f;
  if (!cols) return f.map(num);
  const r = {};
  for (let i = 0; i < cols.length && i < f.length; i++) r[cols[i]] = i === 0 ? f[i] : num(f[i]);
  if (KEY_SECTIONS.has(name)) r[cols[0]] = decodeKey(r[cols[0]]);
  return r;
}

function parseRows(name, body) {
  const cols = columns(name), rows = [];
  eachLine(body, f => rows.push(toRow(name, cols, f)));
  return rows;
}

// One section summed over data files (oldest first): rows with the same key (first column) are merged, numbers
// added, lastVisit the latest and startLastVisit, lastPage and referrer from the newest file. Works on the
// lines, so a key seen before costs no row object: a long range has millions of host lines.
const MAX_KEYS = ['lastVisit'];
const LATEST_KEYS = ['startLastVisit', 'lastPage', 'referrer'];
function mergeRows(name, files) {
  const cols = columns(name), out = [], idx = new Map(), decode = KEY_SECTIONS.has(name);
  const ops = cols && cols.map(k => (MAX_KEYS.includes(k) ? 1 : LATEST_KEYS.includes(k) ? 2 : 0));
  const add = (cur, k, op, v) => {
    if (op === 1) cur[k] = Math.max(cur[k] || 0, v || 0);
    else if (op === 2) cur[k] = v;
    else if (typeof v === 'number') cur[k] = (cur[k] || 0) + v;
  };
  for (const d of files) {
    if (d.rows) { // a year merged before (years.js): rows with decoded keys
      for (const r of d.rows(name)) {
        if (!cols) { out.push(r); continue; }
        const cur = idx.get(r[cols[0]]);
        if (!cur) { const c = { ...r }; idx.set(r[cols[0]], c); out.push(c); continue; }
        for (let i = 1; i < cols.length; i++) if (r[cols[i]] !== undefined) add(cur, cols[i], ops[i], r[cols[i]]);
      }
      continue;
    }
    d.lines(name, f => {
      if (!cols) { out.push(f.map(num)); return; } // unknown section layout
      const key = decode ? decodeKey(f[0]) : f[0];
      const cur = idx.get(key);
      if (!cur) { const r = toRow(name, cols, f); idx.set(key, r); out.push(r); return; }
      for (let i = 1; i < cols.length && i < f.length; i++) add(cur, cols[i], ops[i], num(f[i]));
    });
  }
  return out;
}

// Where each section's lines are in a data file (byte offsets), and its GENERAL section. Jumps from BEGIN_ to
// END_ without reading the lines between, so a whole data directory is indexed quickly.
function scan(buf) {
  const m = /^AWSTATS DATA FILE (\S+)/.exec(buf.toString('latin1', 0, 256));
  if (!m) throw new Error('not an AWStats text data file (XML data files are not supported)');
  const out = { version: m[1], general: {}, ranges: new Map() };
  let pos = 0;
  while (pos < buf.length) {
    let eol = buf.indexOf(10, pos);
    if (eol < 0) eol = buf.length;
    const b = buf[pos] === 66 && /^BEGIN_(\S+)/.exec(buf.toString('latin1', pos, Math.min(eol, pos + 256))); // 66: B
    pos = eol + 1;
    if (!b) continue;
    const name = b[1];
    let end = pos - 2; // the END_ line, alone on its line (as awstats.pl and the updater write it)
    do end = buf.indexOf(`\nEND_${name}`, end + 1, 'latin1');
    while (end >= 0 && !/^(\r?\n|$)/.test(buf.toString('latin1', end + 5 + name.length, end + 7 + name.length)));
    if (end < 0) break; // unterminated section: ignored, like everything after it
    if (name === 'GENERAL') for (const [k, ...v] of parseRows(name, buf.toString('utf8', pos, end))) out.general[k] = v.length > 1 ? v.map(num) : num(v[0]);
    else if (name !== 'MAP') out.ranges.set(name, [pos, Math.max(pos, end)]); // empty: END_ right after BEGIN_
    pos = buf.indexOf(10, end + 1) + 1 || buf.length;
  }
  return out;
}

// A whole data file, every section parsed.
function parse(text) {
  const buf = Buffer.from(text);
  const { version, general, ranges } = scan(buf);
  const sections = {};
  for (const [name, [a, b]] of ranges) sections[name] = parseRows(name, buf.toString('utf8', a, b));
  return { version, general, sections };
}

// awstatsMMYYYY.config.txt  (or awstatsMMYYYY.txt for the default config)
const FILE_RE = /^awstats(\d{2})(\d{4})(?:\.(.+))?\.txt$/;

// Lists { site: [ 'YYYYMM', ... ] } found in a data directory.
function listSites(dir) {
  const sites = {};
  for (const f of fs.readdirSync(dir)) {
    const m = FILE_RE.exec(f);
    if (!m) continue;
    const site = m[3] || 'default';
    (sites[site] ||= []).push(m[2] + m[1]);
  }
  for (const s in sites) sites[s].sort();
  return sites;
}

const fileFor = (dir, site, ym) =>
  path.join(dir, `awstats${ym.slice(4)}${ym.slice(0, 4)}${site === 'default' ? '' : '.' + site}.txt`);

// Lines of one section, read from the file the index was made from (the updater replaces files by renaming,
// so an open file never changes; a newer file is indexed again).
function readRange(file, meta, name) {
  const fd = fs.openSync(file, 'r');
  try {
    if (fs.fstatSync(fd).mtimeMs !== meta.mtimeMs) Object.assign(meta, scan(fs.readFileSync(fd)), { mtimeMs: fs.fstatSync(fd).mtimeMs });
    const r = meta.ranges.get(name);
    if (!r) return '';
    const buf = Buffer.allocUnsafe(r[1] - r[0]);
    fs.readSync(fd, buf, 0, buf.length, r[0]);
    return buf.toString('utf8');
  } finally { fs.closeSync(fd); }
}

// The index of every data file stays in memory (a few hundred bytes each); re-read when mtime changes.
const index = new Map();
function load(dir, site, ym) {
  const file = fileFor(dir, site, ym);
  const { mtimeMs } = fs.statSync(file);
  const hit = index.get(file);
  if (hit && hit.mtimeMs === mtimeMs) return hit.data;
  const meta = { ...scan(fs.readFileSync(file)), mtimeMs };
  // Sections are parsed on every access and not kept: callers merge them and keep only the result.
  const sections = {};
  for (const name of meta.ranges.keys()) Object.defineProperty(sections, name, { enumerable: true, get: () => parseRows(name, readRange(file, meta, name)) });
  const lines = (name, fn) => eachLine(readRange(file, meta, name), fn);
  const keys = name => { const out = []; lines(name, f => out.push(f[0])); return out; }; // first column as written
  const data = { version: meta.version, get general() { return meta.general; }, sections, lines, keys };
  index.set(file, { mtimeMs, data });
  return data;
}

module.exports = { parse, listSites, load, fileFor, decodeKey, mergeRows, columns, MAX_KEYS };

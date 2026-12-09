// Years merged once and kept on disk, so a long period merges a few year files instead of every month.
// Only months that are over count (the current year up to last month); a year is used while none of its data
// files changed since (the stamp lists their modification times) and built again in the background otherwise.
// Each site has its years, and so has * (all sites): merged month by month like a range, so the order of rows
// and the latest values (lastPage, ...) come out the same as from the data files.
// entries: the data files of a year as [site, YYYYMM], in site order.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { load, fileFor, mergeRows, columns } = require('./datafile');

const DIR = process.env.AWSTATS_CACHE_DIR || path.join(os.tmpdir(), 'awstats-years');
const safe = s => encodeURIComponent(s); // site names become file names
const dirOf = (site, year) => path.join(DIR, safe(site), year);

const stamp = (dataDir, entries) => entries.map(([s, ym]) => `${s}/${ym}:${fs.statSync(fileFor(dataDir, s, ym)).mtimeMs}`).join(',');

// Rows as arrays in the order of the section's columns, gzipped: about a quarter of the data files' size.
function write(file, name, rows) {
  const cols = columns(name);
  const arrays = cols ? rows.map(r => cols.map(c => r[c] ?? null)) : rows; // values are never null: null is a missing column
  fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(arrays), { level: 1 }));
}
function read(file, name) {
  const cols = columns(name), rows = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  if (!cols) return rows;
  return rows.map(a => { const r = {}; for (let i = 0; i < a.length; i++) if (a[i] !== null) r[cols[i]] = a[i]; return r; });
}

// Merges one year of a site (or of *) and writes it: one file per section, then meta.json, which marks the year
// as complete.
function build(dataDir, site, year, entries) {
  const sorted = [...entries].sort((a, b) => a[1].localeCompare(b[1])); // by month; stable, so in site order
  const files = sorted.map(([s, ym]) => load(dataDir, s, ym));
  const dir = dirOf(site, year);
  const tmp = `${dir}.tmp${process.pid}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });
  const names = [...new Set(files.flatMap(f => Object.keys(f.sections)))];
  for (const name of names) write(path.join(tmp, `${safe(name)}.json.gz`), name, mergeRows(name, files));
  const meta = { stamp: stamp(dataDir, entries), months: sorted.map(([s, ym], i) => ({ ym, site: s, general: files[i].general, names: Object.keys(files[i].sections), TIME: files[i].sections.TIME || [] })) };
  fs.writeFileSync(path.join(tmp, 'meta.json'), JSON.stringify(meta));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(tmp, dir);
}

// The merged year of a site, or null when it is not built or out of date. The same object is returned while it
// stays valid (index.js caches aggregates by the identity of their sources).
const open = new Map();
function year(dataDir, site, y, entries) {
  const key = `${site}|${y}`;
  let s;
  try { s = stamp(dataDir, entries); } catch { return null; } // a file went away
  const hit = open.get(key);
  if (hit && hit.stamp === s) return hit.source;
  let meta;
  try { meta = JSON.parse(fs.readFileSync(path.join(dirOf(site, y), 'meta.json'), 'utf8')); } catch { return null; }
  if (meta.stamp !== s) return null;
  const names = new Set(meta.months.flatMap(m => m.names));
  // a broken file fails the request rather than show wrong numbers
  const rows = name => (names.has(name) ? read(path.join(dirOf(site, y), `${safe(name)}.json.gz`), name) : []);
  const source = {
    ym: meta.months[meta.months.length - 1].ym, site, rows, // its newest month: sources are ordered by it
    keys: name => rows(name).map(r => (Array.isArray(r) ? r[0] : Object.values(r)[0])),
    // what index.js needs of each month without reading it: GENERAL, the section names and TIME (history)
    months: meta.months.map(m => ({ ym: m.ym, site: m.site, data: { general: m.general, sections: Object.fromEntries(m.names.map(n => [n, n === 'TIME' ? m.TIME : null])) } })),
  };
  open.set(key, { stamp: s, source });
  return source;
}

// Map year -> entries of the given sites.
function byYear(sites, names) {
  const out = new Map();
  for (const s of names) for (const ym of sites[s]) (out.get(ym.slice(0, 4)) || out.set(ym.slice(0, 4), []).get(ym.slice(0, 4))).push([s, ym]);
  return out;
}

// The entries of months that are over (before the current month of the server's calendar).
const closed = (entries, now = new Date()) => {
  const cm = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  return entries.filter(([, ym]) => ym < cm);
};

// Builds the missing and outdated years, one after the other.
let running = false;
async function refresh(dataDir, sites, now = new Date()) {
  if (running) return;
  running = true;
  try {
    const names = Object.keys(sites);
    for (const site of names.length > 1 ? ['*', ...names] : names) { // * first: all sites over years is the slowest request
      for (const [y, all] of byYear(sites, site === '*' ? names : [site])) {
        const entries = closed(all, now);
        if (!entries.length || year(dataDir, site, y, entries)) continue;
        try { build(dataDir, site, y, entries); } catch (e) { console.error(`year cache ${site} ${y}:`, e.message); }
        await new Promise(r => setImmediate(r));
      }
    }
  } finally { running = false; }
}

// Run as a worker thread (index.js), so building does not hold up requests.
const { isMainThread, workerData } = require('worker_threads');
if (!isMainThread && workerData?.yearsOf) refresh(workerData.yearsOf, require('./datafile').listSites(workerData.yearsOf));

module.exports = { year, refresh, build, byYear, closed, DIR };

// Data files are read section by section and merged without keeping them; merged sections are evicted
// when the cache is full. With a cache of 0 every answer must still be the same.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const DATA = path.join(__dirname, '../testdata/data');
process.env.AWSTATS_DATA_DIR = DATA;
process.env.AWSTATS_AUDIT_LOG = 'false';
process.env.AWSTATS_CACHE_MB = '0';
const { api } = require('../server/index.js');
const { parse, load, mergeRows } = require('../server/datafile.js');
const q = s => new URLSearchParams(s);

test('sections read from disk match the whole file parsed', () => {
  const whole = parse(fs.readFileSync(path.join(DATA, 'awstats102026.nginx.txt'), 'utf8'));
  const d = load(DATA, 'nginx', '202610');
  assert.deepStrictEqual(Object.keys(d.sections), Object.keys(whole.sections));
  for (const name of Object.keys(whole.sections)) assert.deepStrictEqual(d.sections[name], whole.sections[name], name);
  assert.deepStrictEqual(d.general, whole.general);
  assert.deepStrictEqual(d.keys('VISITOR'), whole.sections.VISITOR.map(r => r.host));
});

test('merging from the lines sums like the rows', () => {
  const files = ['202609', '202610', '202611'].map(ym => load(DATA, 'nginx', ym));
  const hits = files.flatMap(f => f.sections.BROWSER).reduce((s, r) => s + r.hits, 0);
  const merged = mergeRows('BROWSER', files);
  assert.strictEqual(merged.reduce((s, r) => s + r.hits, 0), hits);
  assert.strictEqual(new Set(merged.map(r => r.id)).size, merged.length);
});

test('answers stay the same when merged sections are evicted', async () => {
  const a = await api(['*', 'summary'], q('period=all'));
  const b = await api(['*', 'summary'], q('period=all'));
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.general.DistinctHosts, (await api(['*', 'list', 'VISITOR'], q('period=all'))).total);
});

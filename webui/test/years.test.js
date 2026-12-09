// The year cache (server/years.js) must give the same answers as the data files, and be ignored once a
// data file of its year changed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'awstats-years-test-'));
const DATA = path.join(tmp, 'data');
fs.cpSync(path.join(__dirname, '../testdata/data'), DATA, { recursive: true });
process.env.AWSTATS_DATA_DIR = DATA;
process.env.AWSTATS_CACHE_DIR = path.join(tmp, 'cache');
process.env.AWSTATS_AUDIT_LOG = 'false';
const { api } = require('../server/index.js');
const years = require('../server/years.js');
const { listSites } = require('../server/datafile.js');
const q = s => new URLSearchParams(s);
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const answers = async () => {
  const out = [];
  for (const site of ['apache', 'nginx', '*']) {
    out.push(await api([site, 'summary'], q('period=all')));
    for (const view of ['urls', 'browsers', 'daysofmonth', 'misc', 'sessions']) out.push(await api([site, 'report', view], q('period=all&limit=1000')));
    out.push(await api([site, 'list', 'VISITOR'], q('period=all&limit=1000')));
  }
  return out;
};

test('the year cache answers like the data files', async () => {
  const before = await answers();
  const sites = listSites(DATA);
  await years.refresh(DATA, sites, new Date(2100, 0, 1)); // every month of the test data is over then
  const all = years.byYear(sites, Object.keys(sites)).get('2026');
  assert.ok(years.year(DATA, '*', '2026', all), 'built for all sites');
  assert.ok(years.year(DATA, 'nginx', '2026', years.byYear(sites, ['nginx']).get('2026')), 'built per site');
  assert.deepStrictEqual(await answers(), before);
});

test('a changed data file makes its year fall back to the data files', () => {
  const sites = listSites(DATA);
  const entries = years.byYear(sites, ['apache']).get('2026');
  const f = path.join(DATA, 'awstats102026.apache.txt');
  const t = new Date(Date.now() + 60000);
  fs.utimesSync(f, t, t);
  assert.strictEqual(years.year(DATA, 'apache', '2026', entries), null);
});

// Every interface text must have a translation, and translations must not keep texts the interface no longer uses.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, '../web/src');
const keys = new Set();
for (const f of fs.readdirSync(src).filter(f => /\.jsx?$/.test(f))) {
  for (const m of fs.readFileSync(path.join(src, f), 'utf8').matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)) keys.add(m[1]);
}
// notes the server sends, shown through t()
for (const m of fs.readFileSync(path.join(__dirname, '../server/index.js'), 'utf8').matchAll(/note = '([^']+)'|note: '([^']+)'/g)) keys.add(m[1] || m[2]);

for (const file of fs.readdirSync(path.join(src, 'locales'))) {
  test(`translation ${file} covers the interface`, () => {
    const dict = JSON.parse(fs.readFileSync(path.join(src, 'locales', file), 'utf8'));
    const missing = [...keys].filter(k => !dict[k]);
    const stale = Object.keys(dict).filter(k => !keys.has(k));
    assert.deepStrictEqual(missing, [], 'missing');
    assert.deepStrictEqual(stale, [], 'no longer used');
    for (const [k, v] of Object.entries(dict)) {
      const vars = s => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
      assert.deepStrictEqual(vars(v), vars(k), `placeholders of "${k}"`);
    }
  });
}

test('every language of the menu has a translation', () => {
  const codes = [...fs.readFileSync(path.join(src, 'i18n.js'), 'utf8').matchAll(/\{ code: '([\w-]+)'/g)].map(m => m[1]).filter(c => c !== 'en');
  const files = fs.readdirSync(path.join(src, 'locales')).map(f => f.replace(/\.json$/, '')).sort();
  assert.deepStrictEqual([...codes].sort(), files);
});

// The interface uses images for icons (web/src/img/*.webp), never emoji or symbol characters, which every font draws differently.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const glyph = /[\p{Extended_Pictographic}←-⇿⋯⌀-⏿①-➿⤀-⯿️]/u;
const src = path.join(__dirname, '../web/src');

test('no emoji or symbol characters in the interface', () => {
  const found = [];
  for (const f of fs.readdirSync(src, { recursive: true }).filter(f => /\.(jsx?|css|html|json)$/.test(f))) {
    fs.readFileSync(path.join(src, f), 'utf8').split('\n').forEach((l, i) => {
      const m = l.match(glyph);
      if (m) found.push(`${f}:${i + 1} ${m[0]}`);
    });
  }
  assert.deepStrictEqual(found, []);
});

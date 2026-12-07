// Builds the world map of the country report (web/src/world.json) from Natural Earth (public domain).
// Usage (in webui/): node tools/build-world-map.js > web/src/world.json
// Each feature keeps only its ISO 3166-1 alpha-2 code (lower case, as AWStats stores countries) and
// coordinates rounded to 0.01°, which is plenty for a map a few hundred pixels wide.
const SRC = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson';
const round = (c) => (typeof c[0] === 'number' ? c.map((v) => Math.round(v * 100) / 100) : c.map(round));

(async () => {
  const res = await fetch(SRC);
  if (!res.ok) throw new Error(`${SRC}: ${res.status}`);
  const src = await res.json();
  const features = src.features
    .map((f) => ({ code: f.properties.ISO_A2_EH, f }))
    .filter(({ code }) => /^[A-Z]{2}$/.test(code) && code !== 'AQ') // no code (N. Cyprus, Somaliland) or Antarctica
    .map(({ code, f }) => ({ type: 'Feature', properties: { name: code.toLowerCase() }, geometry: { type: f.geometry.type, coordinates: round(f.geometry.coordinates) } }));
  process.stdout.write(JSON.stringify({ type: 'FeatureCollection', features }) + '\n');
})().catch((e) => { console.error(e.message); process.exit(1); });

// World map of the country report, loaded on demand (the map data is ~160 KB).
import { useMemo, useState } from 'react';
import world from './world.json';
import { echarts, EChart, mapOption } from './ui.jsx';
import { t, n, bytes, country } from './i18n.js';

echarts.registerMap('world', world);

export default function WorldMap({ rows, c }) {
  const [metric, setMetric] = useState('pages');
  const option = useMemo(() => {
    const data = rows.filter(r => /^[a-z]{2}$/.test(r.id) && r[metric] > 0)
      .map(r => ({ name: r.id === 'uk' ? 'gb' : r.id, value: r[metric], label: country(r.id, r.label) }));
    return mapOption(c, { data, name: metric === 'pages' ? t('Pages') : metric === 'hits' ? t('Hits') : t('Bandwidth'), fmt: metric === 'bandwidth' ? bytes : n });
  }, [rows, c, metric]);
  return (
    <div className="mapwrap">
      <div className="seg" role="group" aria-label={t('Metric')}>
        {[['pages', t('Pages')], ['hits', t('Hits')], ['bandwidth', t('Bandwidth')]].map(([k, l]) =>
          <button key={k} aria-pressed={metric === k} onClick={() => setMetric(k)}>{l}</button>)}
      </div>
      <EChart className="chart map" label={t('World map of visitors by country')} option={option} />
    </div>
  );
}

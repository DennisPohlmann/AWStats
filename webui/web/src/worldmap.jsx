// World map of the country report, loaded on demand (the map data is ~160 KB).
import { useEffect, useMemo, useRef, useState } from 'react';
import world from './world.json';
import { echarts, EChart, mapOption, touch } from './ui.jsx';
import { t, n, bytes, country } from './i18n.js';

echarts.registerMap('world', world);
const ZOOM = { start: 1.15, min: 1, max: 8, step: 1.5 }; // matches the map series in mapOption

export default function WorldMap({ rows, c }) {
  const [metric, setMetric] = useState('pages');
  const [zoom, setZoom] = useState(ZOOM.start);
  const chart = useRef(null);
  const option = useMemo(() => {
    const data = rows.filter(r => /^[a-z]{2}$/.test(r.id) && r[metric] > 0)
      .map(r => ({ name: r.id === 'uk' ? 'gb' : r.id, value: r[metric], label: country(r.id, r.label) }));
    return mapOption(c, { data, name: metric === 'pages' ? t('Pages') : metric === 'hits' ? t('Hits') : t('Bandwidth'), fmt: metric === 'bandwidth' ? bytes : n });
  }, [rows, c, metric]);
  // a new option resets the map, so the buttons follow; wheel and pinch zoom are tracked through georoam
  useEffect(() => {
    const ch = chart.current, sync = () => setZoom(ch.getOption().series[0].zoom);
    if (ch.getWidth() <= 520) ch.setOption({ series: [{ zoom: ZOOM.min }] }); // narrow maps start with the whole world
    sync();
    ch.on('georoam', sync);
    return () => ch.off('georoam', sync);
  }, [option]);
  // on touch screens a drag pans the map only while it is zoomed in, so the page still scrolls over it
  const panning = touch && zoom > ZOOM.min + 0.01;
  useEffect(() => {
    if (!touch) return;
    chart.current.setOption({ series: [{ roam: panning ? 'move' : false }] });
  }, [panning]);
  const zoomBy = f => {
    const ch = chart.current; // zoom around the middle of the map, not its top left corner
    ch.dispatchAction({ type: 'geoRoam', componentType: 'series', seriesIndex: 0, zoom: f, originX: ch.getWidth() / 2, originY: ch.getHeight() / 2 });
  };
  return (
    <div className="mapwrap">
      <div className="seg" role="group" aria-label={t('Metric')}>
        {[['pages', t('Pages')], ['hits', t('Hits')], ['bandwidth', t('Bandwidth')]].map(([k, l]) =>
          <button key={k} aria-pressed={metric === k} onClick={() => setMetric(k)}>{l}</button>)}
      </div>
      <EChart className="chart map" label={t('World map of visitors by country')} option={option} chartRef={chart} />
      <div className="zoom">
        <button onClick={() => zoomBy(ZOOM.step)} disabled={zoom >= ZOOM.max - 0.01} aria-label={t('Zoom in')} title={t('Zoom in')}>+</button>
        <button onClick={() => zoomBy(1 / ZOOM.step)} disabled={zoom <= ZOOM.min + 0.01} aria-label={t('Zoom out')} title={t('Zoom out')}>−</button>
      </div>
    </div>
  );
}

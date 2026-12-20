import { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts/core';
import { LineChart, BarChart, PieChart, MapChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, TitleComponent, GeoComponent, VisualMapComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { t, n, pct, currentLang, country } from './i18n.js';
import { flagUrl } from './icons.jsx';

echarts.use([LineChart, BarChart, PieChart, MapChart, TitleComponent, GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, GeoComponent, VisualMapComponent, CanvasRenderer]);
export { echarts };

// The five AWStats metrics keep their classic colours (orange, yellow, blue, cyan, teal), refreshed.
export const METRIC_KEYS = ['unique', 'visits', 'pages', 'hits', 'bandwidth'];

// ---- theme-aware ECharts wrapper ------------------------------------------------------------------
export function css() {
  const s = getComputedStyle(document.documentElement);
  const v = k => s.getPropertyValue(k).trim();
  return {
    ink: v('--ink'), ink2: v('--ink-2'), muted: v('--muted'), grid: v('--grid'), axis: v('--axis'), surface: v('--surface'), other: v('--other'),
    series: ['--s1', '--s2', '--s3', '--s4', '--s5'].map(v), m: Object.fromEntries(METRIC_KEYS.map(k => [k, v(`--m-${k}`)])),
    mapRamp: v('--map-ramp').split(/\s*,\s*/), mapNone: v('--map-none'), weekend: v('--weekend'),
  };
}
// On touch screens one-finger drags must scroll the page, so charts do not pan or zoom on drag there.
export const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const esc = echarts.format.encodeHTML; // labels come from logs (URLs, referrers): never raw HTML

// Right-to-left languages read charts from the right: mirror the x axis, y axis labels on the right.
const mirror = o => (document.documentElement.dir !== 'rtl' || !o.xAxis ? o
  : { ...o, xAxis: { ...o.xAxis, inverse: !o.xAxis.inverse }, yAxis: { ...o.yAxis, position: 'right' } });

export function EChart({ option, className = 'chart', onClick, label, chartRef }) {
  const el = useRef(null), chart = useRef(null);
  useEffect(() => {
    chart.current = echarts.init(el.current);
    if (chartRef) chartRef.current = chart.current;
    const ro = new ResizeObserver(() => chart.current?.resize());
    ro.observe(el.current);
    return () => { ro.disconnect(); chart.current.dispose(); };
  }, []);
  useEffect(() => { if (option) chart.current.setOption(mirror(option), true); }, [option]);
  useEffect(() => {
    if (!onClick) return;
    chart.current.on('click', onClick);
    return () => chart.current.off('click', onClick);
  }, [onClick]);
  return <div ref={el} className={className} role="img" aria-label={label} />;
}

// A number that counts up from 0 when it first shows and runs from the old to the new value when it changes
// (period, site), in a short ease-out. Reduced motion shows the value at once.
const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
export function CountUp({ value, fmt = n, ms = 800 }) {
  const [shown, setShown] = useState(() => (still() ? value : 0));
  const from = useRef(shown);
  useEffect(() => {
    if (still() || !Number.isFinite(value)) { from.current = value; setShown(value); return; }
    const a = Number.isFinite(from.current) ? from.current : 0, start = performance.now();
    let raf;
    const step = now => {
      const p = Math.min(1, (now - start) / ms);
      from.current = a + (value - a) * (1 - (1 - p) ** 3);
      setShown(from.current);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return fmt(Number.isFinite(shown) ? Math.round(shown) : shown);
}

const tooltipBase = c => ({
  backgroundColor: c.surface, borderColor: c.axis, textStyle: { color: c.ink, fontFamily: 'inherit' }, confine: true,
});
const axisBase = c => ({
  axisLine: { lineStyle: { color: c.axis } }, axisTick: { show: false },
  axisLabel: { color: c.muted }, splitLine: { lineStyle: { color: c.grid } },
});
const dot = color => `<span style="display:inline-block;width:9px;height:9px;border-radius:3px;background:${color};margin-right:6px"></span>`;

// Line chart over time. series: [{ name, data, color?, dashed?, area?, band?: [[lo, hi]] }]
export function timeOption(c, { x, series, fmt = n, zoom = false }) {
  const s = [];
  series.forEach((ser, i) => {
    const color = ser.color || c.series[i];
    if (ser.band) {
      // confidence band as stacked area: invisible lower edge + visible (hi - lo)
      s.push({ name: '_lo', type: 'line', data: ser.band.map(b => b[0]), stack: 'band' + i, symbol: 'none', lineStyle: { opacity: 0 }, tooltip: { show: false }, silent: true });
      s.push({ name: '_band', type: 'line', data: ser.band.map(b => (b[1] == null ? null : b[1] - b[0])), stack: 'band' + i, symbol: 'none', lineStyle: { opacity: 0 }, areaStyle: { color, opacity: 0.15 }, tooltip: { show: false }, silent: true });
    }
    s.push({ name: ser.name, type: 'line', data: ser.data, symbol: 'circle', symbolSize: 8, showSymbol: false, connectNulls: false, lineStyle: { width: 2, color, type: ser.dashed ? 'dashed' : 'solid' }, itemStyle: { color }, areaStyle: ser.area ? { color, opacity: 0.08 } : undefined });
  });
  return {
    grid: { left: 8, right: 32, top: 30, bottom: zoom ? 56 : 8, containLabel: true },
    tooltip: {
      ...tooltipBase(c), trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: c.axis } },
      formatter: ps => `<div style="color:${c.muted}">${esc(ps[0].axisValueLabel)}</div>` + ps.filter(p => p.value != null && !p.seriesName.startsWith('_'))
        .map(p => `<div>${dot(p.color)}<b>${esc(fmt(p.value))}</b> <span style="color:${c.ink2}">${esc(p.seriesName)}</span></div>`).join(''),
    },
    legend: { show: series.length > 1, top: 0, left: 0, textStyle: { color: c.ink2 }, data: series.map(s => s.name) },
    xAxis: { type: 'category', data: x, boundaryGap: false, ...axisBase(c), splitLine: { show: false } },
    yAxis: { type: 'value', ...axisBase(c), axisLabel: { color: c.muted, formatter: v => fmt(v) } },
    dataZoom: zoom ? [...(touch ? [] : [{ type: 'inside' }]), { type: 'slider', height: 22, bottom: 8, borderColor: c.grid, textStyle: { color: c.muted } }] : [],
    series: s,
  };
}

// Grouped bars of several metrics on very different scales (visits vs. bytes), the way AWStats draws
// them: every metric is scaled to its own maximum, the tooltip shows the real values.
// metrics: [{ key, name, fmt }], rows: [{ ...values }], x: labels, mark: index -> true for shaded (weekend) columns
export function metricBarsOption(c, { x, rows, metrics, zoom = false, mark }) {
  const max = Object.fromEntries(metrics.map(m => [m.key, Math.max(1, ...rows.map(r => r[m.key] || 0))]));
  return {
    grid: { left: 4, right: 4, top: 34, bottom: zoom ? 50 : 4, containLabel: true },
    legend: { top: 0, left: 0, textStyle: { color: c.ink2 }, icon: 'roundRect', itemWidth: 10, itemHeight: 10 },
    tooltip: {
      ...tooltipBase(c), trigger: 'axis', axisPointer: { type: 'shadow', z: 0, shadowStyle: { color: c.grid, opacity: 0.5 } }, // z 0: the shadow lies behind the bars, not over them
      formatter: ps => `<div style="color:${c.muted}">${esc(ps[0].axisValueLabel)}</div>` +
        ps.map(p => { const m = metrics[p.seriesIndex]; return `<div>${dot(p.color)}<b>${esc(m.fmt(rows[p.dataIndex][m.key] || 0))}</b> <span style="color:${c.ink2}">${esc(m.name)}</span></div>`; }).join(''),
    },
    xAxis: { type: 'category', data: x, ...axisBase(c), axisLabel: { color: c.muted, hideOverlap: true, ...(mark ? { color: (v, i) => (mark(i) ? c.ink : c.muted), fontWeight: 400 } : {}) } },
    yAxis: { type: 'value', max: 100, show: false },
    dataZoom: zoom ? [...(touch ? [] : [{ type: 'inside' }]), { type: 'slider', height: 20, bottom: 6, borderColor: c.grid, textStyle: { color: c.muted } }] : [],
    series: metrics.map(m => ({
      type: 'bar', name: m.name, barGap: '10%', barMaxWidth: 14, itemStyle: { color: c.m[m.key], borderRadius: [3, 3, 0, 0] },
      // hover: every bar of the column keeps its full color (no default lightening) and glows in it
      emphasis: { itemStyle: { color: c.m[m.key], shadowBlur: 12, shadowColor: c.m[m.key] } },
      data: rows.map(r => Math.round(1000 * (r[m.key] || 0) / max[m.key]) / 10),
    })),
  };
}

// Single-series bar chart (one color: identity is the axis category, not the hue).
export function barOption(c, { x, y, name, fmt = n, horizontal = false, color }) {
  const cat = { type: 'category', data: x, ...axisBase(c), splitLine: { show: false }, axisLabel: { color: c.muted, width: horizontal ? 160 : undefined, overflow: 'truncate' } };
  const val = { type: 'value', ...axisBase(c), axisLabel: { color: c.muted, formatter: v => fmt(v) } };
  return {
    grid: { left: 8, right: 16, top: 12, bottom: 8, containLabel: true },
    tooltip: { ...tooltipBase(c), trigger: 'item', formatter: p => `<b>${esc(fmt(p.value))}</b> <span style="color:${c.ink2}">${esc(name)}</span><div style="color:${c.muted}">${esc(p.name)}</div>` },
    xAxis: horizontal ? val : cat, yAxis: horizontal ? { ...cat, inverse: true } : val,
    series: [{ type: 'bar', name, data: y, barMaxWidth: 28, itemStyle: { color: color || c.series[0], borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0] },
      emphasis: { focus: 'self' }, blur: { itemStyle: { opacity: 0.35 } } }],
  };
}

// Donut: top 5 + "Others" (part-to-whole stays readable with <= 6 segments).
// total: sum over the whole section when `rows` is only its top part; the remainder lands in "Others".
export function donutOption(c, rows, { label = r => r.label || r.id, value = r => r.hits, fmt = n, total: all } = {}) {
  const sorted = rows.filter(r => value(r) > 0).sort((a, b) => value(b) - value(a));
  const top = sorted.slice(0, 5).map((r, i) => ({ name: label(r), value: value(r), itemStyle: { color: c.series[i] } }));
  const rest = all != null ? all - top.reduce((s, d) => s + d.value, 0) : sorted.slice(5).reduce((s, r) => s + value(r), 0);
  if (rest > 0) top.push({ name: t('Other'), value: rest, itemStyle: { color: c.other } });
  const total = top.reduce((s, d) => s + d.value, 0);
  return { baseOption: {
    tooltip: { ...tooltipBase(c), trigger: 'item', formatter: p => `<b>${esc(fmt(p.value))}</b> (${esc(pct(p.value, total))})<div style="color:${c.ink2}">${esc(p.name)}</div>` },
    legend: { orient: 'vertical', right: 0, top: 'middle', textStyle: { color: c.ink2, width: 150, overflow: 'truncate' }, icon: 'roundRect', itemWidth: 10, itemHeight: 10,
      formatter: name => `${pct(top.find(d => d.name === name)?.value || 0, total)}  ${name}` }, // share first: a long name is truncated, the number never
    series: [{ type: 'pie', radius: ['50%', '76%'], center: ['24%', '50%'], data: top, label: { show: false }, itemStyle: { borderColor: c.surface, borderWidth: 2, borderRadius: 4 },
      // hover: the segment grows, the others fade back
      emphasis: { scaleSize: 8, focus: 'self' }, blur: { itemStyle: { opacity: 0.35 } } }],
  },
  // narrow (phone): donut on top, legend below it
  media: [{ query: { maxWidth: 520 }, option: {
    legend: { orient: 'horizontal', left: 'center', right: 'auto', top: 'auto', bottom: 0, textStyle: { width: 130 } },
    series: [{ center: ['50%', '38%'], radius: ['42%', '66%'] }],
  } }] };
}

// World map: countries shaded from light (few) to dark (many).
// Colors follow the logarithm of the value, so one big country does not wash out all others.
export function mapOption(c, { data, name, fmt = n }) {
  const vals = data.map(d => d.value), lo = Math.min(...vals, 1e15), hi = Math.max(...vals, 1);
  const max = Math.log10(hi), min = Math.min(Math.log10(Math.max(lo, 1)), max - 1);
  return { baseOption: {
    tooltip: { ...tooltipBase(c), trigger: 'item', formatter: p => {
      // every country gets its flag and name, also one without visits (it has no data item)
      const url = flagUrl(p.name);
      const flag = url ? `<img src="${esc(url)}" alt="" style="width:21px;height:15.75px;border-radius:3px;object-fit:cover;box-shadow:0 0 0 1px ${c.axis};flex:none">` : '';
      return `<div style="display:flex;align-items:center;gap:6px">${flag}<span>${esc(country(p.name, p.data?.label))}</span></div>`
        + `<div><b>${esc(fmt(p.data?.raw ?? 0))}</b> <span style="color:${c.ink2}">${esc(name)}</span></div>`;
    } },
    visualMap: { min, max, left: 8, bottom: 8, calculable: false, itemWidth: 10, itemHeight: 90, text: [fmt(hi), fmt(Math.round(10 ** min))], formatter: v => fmt(Math.round(10 ** v)), textStyle: { color: c.muted }, inRange: { color: c.mapRamp } },
    series: [{
      type: 'map', map: 'world', roam: !touch, zoom: 1.15, top: 8, bottom: 8, scaleLimit: { min: 1, max: 8 }, selectedMode: false,
      itemStyle: { areaColor: c.mapNone, borderColor: c.surface, borderWidth: 0.6 },
      // hover keeps the country's scale color (null areaColor and color) and outlines it instead
      emphasis: { label: { show: false }, itemStyle: { areaColor: null, color: null, borderColor: c.ink, borderWidth: 1.2 } },
      data: data.map(d => ({ ...d, raw: d.value, value: Math.log10(d.value) })),
    }],
  },
  media: [{ query: { maxWidth: 520 }, option: { visualMap: { itemHeight: 60, itemWidth: 8 } } }] };
}

// ---- tables -----------------------------------------------------------------------------------
// cols: [{ key, label, num?, fmt?, render?, wrap?, cls?, nosort?, sortKey?, sortVal? }]; foot: rows appended below (totals, "Others").
// A header click sorts by r[sortKey || key] (or sortVal(r)); numbers start descending, text ascending, a second click turns it.
// With onSort the parent sorts the rows (server lists, grouped tables) and the table only shows the headers.
export const canSort = c => !c.nosort && c.label !== '';
export function sortRows(rows, cols, sort) {
  const c = sort && cols.find(x => x.key === sort.key);
  if (!c) return rows;
  const val = c.sortVal || (r => r[c.sortKey || c.key]);
  const coll = new Intl.Collator(currentLang(), { numeric: true });
  return [...rows].sort((a, b) => {
    const x = val(a), y = val(b);
    return sort.dir * (typeof x === 'number' || typeof y === 'number' ? (+x || 0) - (+y || 0) : coll.compare(String(x ?? ''), String(y ?? '')));
  });
}
export function Table({ rows, cols, onRow, initialSort, sort: given, onSort, keyFn = (r, i) => i, max, foot, empty }) {
  const [own, setOwn] = useState(initialSort || null);
  const sort = onSort ? given : own;
  let list = onSort ? rows || [] : sortRows(rows || [], cols, own);
  if (max) list = list.slice(0, max);
  if (!list.length) return <p className="empty">{empty || t('No data for this period.')}</p>;
  const cell = (c, r) => (c.render ? c.render(r) : c.fmt ? c.fmt(r[c.key], r) : r[c.key]);
  const by = c => (onSort || setOwn)({ key: c.key, dir: sort?.key === c.key ? -sort.dir : c.num ? -1 : 1 });
  return (
    <div className="tablewrap">
      <table>
        <thead><tr>{cols.map(c => {
          const dir = sort?.key === c.key ? sort.dir : 0;
          return (
            <th key={c.key} className={`${c.num ? 'num' : ''} ${c.cls || ''}`} aria-sort={dir > 0 ? 'ascending' : dir < 0 ? 'descending' : undefined}>
              {canSort(c) ? <button type="button" className={`sort${dir ? ' on' : ''}`} onClick={() => by(c)}>{c.label}<span className={`ico sorticon ${dir > 0 ? 'ico-chevron up' : dir < 0 ? 'ico-chevron down' : 'ico-updown'}`} aria-hidden="true" /></button> : c.label}
            </th>);
        })}</tr></thead>
        <tbody>{list.map((r, i) => (
          <tr key={keyFn(r, i)} className={onRow ? 'click' : ''} onClick={onRow ? () => onRow(r) : undefined}
            tabIndex={onRow ? 0 : undefined} onKeyDown={onRow ? e => e.key === 'Enter' && onRow(r) : undefined}>
            {cols.map(c => <td key={c.key} className={`${c.num ? 'num' : ''} ${c.wrap ? 'wrap' : ''} ${c.cls || ''}`}>{cell(c, r)}</td>)}
          </tr>))}</tbody>
        {foot?.length > 0 && <tfoot>{foot.map((r, i) => (
          <tr key={i} className={r._cls}>{cols.map((c, j) => <td key={c.key} className={`${c.num ? 'num' : ''} ${c.cls || ''}`}>{j === 0 && r._label !== undefined ? r._label : r[c.key] === undefined ? '' : cell(c, r)}</td>)}</tr>
        ))}</tfoot>}
      </table>
    </div>
  );
}

// Thin horizontal bars per metric in one cell, like the bar column of the classic tables.
export function Bars({ r, keys, max }) {
  return (
    <div className="bars" aria-hidden="true">
      {keys.map(k => <span key={k} className={`bar m-${k}`} style={{ width: `${Math.max(r[k] ? 1.5 : 0, 100 * (r[k] || 0) / (max[k] || 1))}%` }} />)}
    </div>
  );
}
export const maxOf = (rows, keys) => Object.fromEntries(keys.map(k => [k, Math.max(0, ...rows.map(r => r[k] || 0))]));

// One report of the main page. id is the anchor the menu scrolls to; links: [{ label, onClick }]
export function Section({ id, title, links, sub, children, aside }) {
  return (
    <section className="report" id={id} aria-labelledby={`${id}-h`}>
      <header>
        <h2 id={`${id}-h`}>{title}</h2>
        {links?.length > 0 && <nav className="links">{links.map(l => <button key={l.label} className="link" onClick={l.onClick}>{l.label} <span className="ico ico-arrow arrow" aria-hidden="true" /></button>)}</nav>}
        {aside}
      </header>
      {sub && <p className="sub">{sub}</p>}
      {children}
    </section>
  );
}

// Metric column header with its colour key.
export const MH = ({ k, children }) => <span className="mh"><span className={`key m-${k}`} />{children}</span>;

export function useApi(url) {
  const [state, setState] = useState({ data: null, error: null, loading: !!url });
  useEffect(() => {
    if (!url) return;
    let live = true;
    setState(s => ({ ...s, loading: true }));
    fetch(url).then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.statusText); return j; })
      .then(data => live && setState({ data, error: null, loading: false }))
      .catch(error => live && setState(s => ({ ...s, error, loading: false })));
    return () => { live = false; };
  }, [url]);
  return state;
}

// True once `on` has lasted `ms`: a fast load shows no spinner and no dimming, so nothing flickers.
export function useSlow(on, ms = 200) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!on) return;
    const id = setTimeout(() => setSlow(true), ms);
    return () => clearTimeout(id);
  }, [on, ms]);
  return on && slow;
}

// Wraps content that is being fetched. A slow first load shows grey placeholder bars that "breathe";
// a reload keeps the old content, dimmed. Screen readers hear the status text, outside the aria-busy part.
export function Loading({ on, has, rows = 12, label, as: Tag = 'div', className = '', children }) {
  const slow = useSlow(on);
  return (
    <>
      <div className="sr-only" role="status">{slow ? label || t('Loading data …') : ''}</div>
      <Tag className={`${className} ${slow && has ? 'loading' : ''}`.trim() || undefined} aria-busy={slow || undefined}>
        {slow && !has ? <div className="skeleton" aria-hidden="true">{Array.from({ length: rows }, (_, i) => <span key={i} className="skel-line" />)}</div> : children}
      </Tag>
    </>
  );
}

// Small spinner ring next to a control whose data is loading.
export function Pending({ on }) {
  return useSlow(on) ? <span className="pending" aria-hidden="true" /> : null;
}

// A button that opens a searchable list (the site picker and the language menu). The focus stays in
// the search field; the arrow keys move through the matches, Enter picks one, Escape closes.
// items: [{ value, label, sub?, lang? }]; trigger: the button's content.
export function Picker({ items, value, onPick, label, trigger, className = '' }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const box = useRef(null);
  const id = `picker-${className}`;
  const needle = q.trim().toLocaleLowerCase();
  const shown = needle ? items.filter(i => [i.label, i.sub, i.value].some(s => s && String(s).toLocaleLowerCase().includes(needle))) : items;
  const show = on => { setQ(''); setActive(Math.max(0, items.findIndex(i => i.value === value))); setOpen(on); };
  const close = refocus => { setOpen(false); if (refocus) box.current.querySelector('button').focus(); };
  const pick = i => { if (!i) return; close(true); if (i.value !== value) onPick(i.value); };
  useEffect(() => {
    if (!open) return;
    box.current.querySelector('input').focus();
    const away = e => { if (!box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  useEffect(() => { if (open) box.current.querySelector(`#${id}-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [open, active, id]);
  const key = e => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && shown.length) { e.preventDefault(); setActive(a => (a + step + shown.length) % shown.length); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(shown[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'Tab') close(false);
  };
  return (
    <div className={`picker ${className}`} ref={box}>
      <button type="button" className="btn trigger" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${items.find(i => i.value === value)?.label ?? ''}`}
        onClick={() => (open ? close(false) : show(true))} onKeyDown={e => { if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); show(true); } }}>
        {trigger}
        <svg className="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5" /></svg>
      </button>
      {open && (
        <div className="pop">
          <div className="find">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
            <input type="search" role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list" aria-label={label}
              aria-activedescendant={shown.length ? `${id}-${active}` : undefined} placeholder={t('Search')} value={q} autoComplete="off" spellCheck="false"
              onChange={e => { setQ(e.target.value); setActive(0); }} onKeyDown={key} />
          </div>
          <ul role="listbox" id={`${id}-list`} aria-label={label}>
            {shown.map((i, k) => (
              <li key={i.value} id={`${id}-${k}`} role="option" aria-selected={i.value === value} className={k === active ? 'active' : undefined}
                onPointerMove={() => setActive(k)} onClick={() => pick(i)}>
                <svg className="check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                <span className="name" lang={i.lang}>{i.label}</span>
                {i.sub && <span className="sub">{i.sub}</span>}
              </li>
            ))}
          </ul>
          <p className="none" role="status">{shown.length ? '' : t('No matches')}</p>
        </div>
      )}
    </div>
  );
}

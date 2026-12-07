// The pages behind the "Full list", "Last visit", "Versions", "Unknown" … links of the classic menu.
import { useEffect, useMemo, useState } from 'react';
import { t, n, pct, bytes, date, ym, country } from './i18n.js';
import { EChart, Table, MH, useApi, barOption, timeOption, sortRows, Loading, Pending } from './ui.jsx';
import { Flag, OsIcon, BrowserIcon } from './icons.jsx';
import { countryCols, hostCols, loginCols, robotCols, downloadCols, pageCols, seCols, refCols, phraseCols, families, DbIp } from './reports.jsx';

const PAGE = 50;
const when = v => (v ? date(v) : '');
const s4 = (sum, rows) => ({ sum: sum || {}, rows, total: rows.length }); // a list page as a "section" for the shared column helpers

// id -> page. section: data file section; sort: server sort column; only: server filter; back: anchor on the main page
export const LISTS = {
  alldomains: { title: () => t('Visitors domains/countries'), sub: () => t('Full list'), section: 'DOMAIN', back: 'countries', cols: s => countryCols(s, null).filter(c => c.key !== '_bars') },
  regions: { title: () => t('Regions'), sub: () => t('Full list'), section: null, geo: 'region', back: 'countries' },
  cities: { title: () => t('Cities'), sub: () => t('Full list'), section: null, geo: 'city', back: 'countries' },
  allhosts: { title: () => t('Hosts'), sub: () => t('Full list'), section: 'VISITOR', back: 'visitors', cols: () => hostCols(null), host: true },
  lasthosts: { title: () => t('Hosts'), sub: () => t('Last visit'), section: 'VISITOR', sort: 'lastVisit', back: 'visitors', cols: () => hostCols(null), host: true },
  unknownip: { title: () => t('Hosts'), sub: () => t('Unresolved IP Address'), section: 'VISITOR', only: 'ip', back: 'visitors', cols: () => hostCols(null), host: true },
  alllogins: { title: () => t('Authenticated users'), sub: () => t('Full list'), section: 'LOGIN', back: 'logins', cols: () => loginCols(null) },
  lastlogins: { title: () => t('Authenticated users'), sub: () => t('Last visit'), section: 'LOGIN', sort: 'lastVisit', back: 'logins', cols: () => loginCols(null) },
  allrobots: { title: () => t('Robots/Spiders visitors'), sub: () => t('Full list'), section: 'ROBOT', back: 'robots', cols: s => robotCols(s, null) },
  lastrobots: { title: () => t('Robots/Spiders visitors'), sub: () => t('Last visit'), section: 'ROBOT', sort: 'lastVisit', back: 'robots', cols: s => robotCols(s, null) },
  downloads: { title: () => t('Downloads'), sub: () => t('Full list'), section: 'DOWNLOADS', back: 'downloads', cols: () => downloadCols(null) },
  urldetail: { title: () => t('Pages-URL'), sub: () => t('Full list'), section: 'SIDER', back: 'urls', cols: () => pageCols(null) },
  urlentry: { title: () => t('Pages-URL'), sub: () => t('Entry'), section: 'SIDER', sort: 'entry', back: 'urls', cols: () => pageCols(null) },
  urlexit: { title: () => t('Pages-URL'), sub: () => t('Exit'), section: 'SIDER', sort: 'exit', back: 'urls', cols: () => pageCols(null) },
  unknownos: { title: () => t('Operating Systems'), sub: () => t('Unknown OS (useragent field)'), section: 'UNKNOWNREFERER', sort: 'lastVisit', back: 'os', cols: () => agentCols() },
  unknownbrowser: { title: () => t('Browsers'), sub: () => t('Unknown browser (useragent field)'), section: 'UNKNOWNREFERERBROWSER', sort: 'lastVisit', back: 'browsers', cols: () => agentCols() },
  refererse: { title: () => t('Connect to site from'), sub: () => t('Referring search engines'), section: 'SEREFERRALS', back: 'referer', cols: s => seCols(s) },
  refererpages: { title: () => t('Connect to site from'), sub: () => t('Referring sites'), section: 'PAGEREFS', back: 'referer', cols: s => refCols(s) },
  keyphrases: { title: () => t('Search'), sub: () => t('Search Keyphrases'), section: 'SEARCHWORDS', back: 'keys', cols: s => phraseCols(s, 'phrase', t('Search Keyphrases')) },
  keywords: { title: () => t('Search'), sub: () => t('Search Keywords'), section: 'KEYWORDS', back: 'keys', cols: s => phraseCols(s, 'word', t('Search Keywords')) },
};
const agentCols = () => [{ key: 'id', label: t('User agent'), wrap: true, cls: 'mono', render: r => decodeURIComponent(String(r.id).replace(/%(?![0-9a-f]{2})/gi, '%25')) }, { key: 'lastVisit', label: t('Last visit'), fmt: when }];
const errCols = () => [{ key: 'url', label: t('URL'), wrap: true, cls: 'url' }, { key: 'hits', label: <MH k="hits">{t('Hits')}</MH>, num: true, fmt: n }, { key: 'referrer', label: t('Last referrer'), wrap: true, cls: 'url' }];
// Key of a GeoIP region or city: CC_City_Region (CC_Region for regions), names percent-encoded.
const geoName = r => {
  const [cc, ...names] = String(r.id).split('_').map(p => decodeURIComponent(p.replace(/%(?![0-9a-f]{2})/gi, '%25')));
  return <span className="named"><Flag id={cc.toLowerCase()} />{names.join(', ') || cc}<span className="muted"> · {country(cc.toLowerCase(), cc)}</span></span>;
};
export function listFor(view, d) {
  const m = /^errors(\d{3})$/.exec(view);
  if (m) return { title: () => t('HTTP Status codes'), sub: () => (m[1] === '404' ? t('Pages not found') : t('Error Hits ({code})', { code: m[1] })), section: `SIDER_${m[1]}`, back: 'errors', cols: errCols };
  const l = LISTS[view];
  if (l?.geo) {
    const section = Object.keys(d?.sections || {}).find(k => new RegExp(`^PLUGIN_geoip\\w*_${l.geo}`).test(k));
    return { ...l, section, cols: s => [{ key: 'id', label: l.title(), render: geoName }, { key: 'pages', label: <MH k="pages">{t('Pages')}</MH>, num: true, fmt: n }, { key: 'hits', label: <MH k="hits">{t('Hits')}</MH>, num: true, fmt: n }, { key: '_p', label: t('Percent'), num: true, sortKey: 'hits', render: r => pct(r.hits, s.sum.hits) }, { key: 'bandwidth', label: <MH k="bandwidth">{t('Bandwidth')}</MH>, num: true, fmt: bytes }] };
  }
  return l;
}

function useDebounced(v, ms = 250) {
  const [d, setD] = useState(v);
  useEffect(() => { const id = setTimeout(() => setD(v), ms); return () => clearTimeout(id); }, [v, ms]);
  return d;
}

// Searchable, paged, server-sorted list of one section.
export function FullList({ list, site, from, to, go }) {
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim());
  const [offset, setOffset] = useState(0);
  const [sort, setSort] = useState(list.sort ? { key: list.sort, dir: -1 } : null);
  useEffect(() => setOffset(0), [query, sort, site, from, to]);
  const cols0 = list.cols(s4({}, []));
  const field = c => c.sortKey || (!c.sortVal && !c.key.startsWith('_') && c.key); // the row field the server sorts by
  const by = sort && field(cols0.find(c => c.key === sort.key) || {});
  const url = list.section && `api/${encodeURIComponent(site)}/list/${list.section}?from=${from}&to=${to}&q=${encodeURIComponent(query)}&offset=${offset}&limit=${PAGE}${by ? `&sort=${by}&order=${sort.dir > 0 ? 'asc' : 'desc'}` : ''}${list.only ? `&only=${list.only}` : ''}`;
  const r = useApi(url);
  const total = r.data?.total || 0;
  const cols = useMemo(() => list.cols(s4(r.data?.sum, r.data?.rows || [])).map(c => ({ ...c, nosort: c.nosort || !field(c) })), [list, r.data]);
  const fullHost = list.host && /^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-f]*:[0-9a-f:]+$|^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(q.trim()); // the log search matches whole IPs/hosts only
  return (
    <>
      <div className="tools">
        <input type="search" placeholder={list.host ? t('Search IP or host, e.g. 84.63.') : t('Filter')} value={q} onChange={e => setQ(e.target.value)} aria-label={t('Filter')} />
        {list.host && <button className="btn" onClick={() => go('host', { host: q.trim() })} disabled={!fullHost} title={t('Enter a complete IP address or host name')}>{t('Search this IP in the logs')}</button>}
        <span className="muted">{t('{count} entries', { count: n(total) })}</span>
        <Pending on={r.loading} />
      </div>
      {r.error && <p className="error">{r.error.message}</p>}
      {!list.section ? <p className="empty">{t('No data for this period.')}</p> : (
        <Loading on={r.loading} has={!!r.data} rows={30}>
          <Table rows={r.data?.rows} cols={cols} sort={sort || { key: cols.find(c => c.num && !c.nosort)?.key, dir: -1 }} onSort={setSort}
            keyFn={(x, i) => Object.values(x)[0] + i} onRow={list.host ? row => go('host', { host: row.host }) : undefined} />
        </Loading>
      )}
      {total > PAGE && (
        <div className="pager">
          <button className="btn" disabled={!offset} onClick={() => setOffset(o => Math.max(0, o - PAGE))}>{t('Previous')}</button>
          <span className="muted">{t('{from} to {to} of {total}', { from: n(offset + 1), to: n(Math.min(total, offset + PAGE)), total: n(total) })}</span>
          <button className="btn" disabled={offset + PAGE >= total} onClick={() => setOffset(o => o + PAGE)}>{t('Next')}</button>
        </div>
      )}
      {list.geo && list.section && <DbIp />}
    </>
  );
}

// All OS or browser versions under their families ("Versions" pages).
export function Versions({ kind, site, from, to }) {
  const section = kind === 'os' ? 'OS' : 'BROWSER';
  const r = useApi(`api/${encodeURIComponent(site)}/list/${section}?from=${from}&to=${to}&limit=1000`);
  const rows = r.data?.rows || [];
  const sum = r.data?.sum || {};
  const Icon = kind === 'os' ? OsIcon : BrowserIcon;
  const [sort, setSort] = useState(null);
  const cols = [
    { key: 'label', label: kind === 'os' ? t('Operating Systems') : t('Browsers'), render: x => (x._fam
      ? <span className="named fam"><Icon id={x.id} name={x.label} /><b>{x.label}</b></span>
      : <span className={`named ${x.family ? 'ver' : ''}`}><Icon id={x.id} name={x.label} />{x.label}</span>) },
    ...(kind === 'browser' ? [{ key: 'grabber', label: t('Grabber'), render: x => (x._fam ? '' : x.grabber ? t('Yes') : t('No')) }] : []),
    { key: 'pages', label: <MH k="pages">{t('Pages')}</MH>, num: true, render: x => (x._fam ? <b>{n(x.pages)}</b> : n(x.pages)) }, { key: 'pp', label: t('Percent'), num: true, sortKey: 'pages', render: x => pct(x.pages, sum.pages) },
    { key: 'hits', label: <MH k="hits">{t('Hits')}</MH>, num: true, render: x => (x._fam ? <b>{n(x.hits)}</b> : n(x.hits)) }, { key: 'hp', label: t('Percent'), num: true, sortKey: 'hits', render: x => pct(x.hits, sum.hits) }];
  // sorts the families, and the versions within each family, so they stay grouped
  const flat = sortRows(families(rows, kind), cols, sort).flatMap(f => {
    const members = sortRows(rows.filter(x => (x.family || x.id) === f.id).sort((a, b) => b.pages - a.pages || b.hits - a.hits), cols, sort);
    return f.members > 1 || members[0]?.family ? [{ ...f, _fam: true }, ...members] : members;
  });
  return (
    <>
      {r.error && <p className="error">{r.error.message}</p>}
      <Loading on={r.loading} has={!!r.data} rows={30}><Table rows={flat} keyFn={(x, i) => (x._fam ? 'f-' : '') + x.id + i} cols={cols} sort={sort} onSort={setSort} /></Loading>
    </>
  );
}

// One host: the monthly values from AWStats and every request found in the raw logs.
export function HostDetail({ site, host, c }) {
  const d = useApi(`api/${encodeURIComponent(site)}/ip/${encodeURIComponent(host)}`);
  const [filter, setFilter] = useState('');
  const [max, setMax] = useState(100);
  const hits = d.data?.log.hits || [];
  const f = filter.toLowerCase();
  const newestFirst = [...hits].reverse();
  const shown = f ? newestFirst.filter(h => Object.values(h).some(v => String(v).toLowerCase().includes(f))) : newestFirst;
  const perDay = Object.entries(hits.reduce((a, h) => { const k = h.time?.slice(0, 11); if (k) a[k] = (a[k] || 0) + 1; return a; }, {}));
  const status = Object.entries(hits.reduce((a, h) => { if (h.status) a[h.status] = (a[h.status] || 0) + 1; return a; }, {}));
  return (
    <>
      {d.error && <p className="error">{d.error.message}</p>}
      <Loading on={d.loading} has={!!d.data} label={t('Searching the log files …')}>
      {d.data && (
        <>
          <h3>{t('Monthly values (AWStats)')}</h3>
          <Table rows={d.data.months} keyFn={r => r.month + (r.site || '')} initialSort={{ key: 'month', dir: -1 }} cols={[
            { key: 'month', label: t('Month'), fmt: ym }, ...(site === '*' ? [{ key: 'site', label: t('Site') }] : []), { key: 'pages', label: <MH k="pages">{t('Pages')}</MH>, num: true, fmt: n }, { key: 'hits', label: <MH k="hits">{t('Hits')}</MH>, num: true, fmt: n },
            { key: 'bandwidth', label: <MH k="bandwidth">{t('Bandwidth')}</MH>, num: true, fmt: bytes }, { key: 'lastVisit', label: t('Last visit'), fmt: when }]} />
          <h3>{t('Requests in the logs')}</h3>
          {d.data.log.files.length > 0 && <p className="sub">{t('Log files: {files}', { files: d.data.log.files.join(', ') })}</p>}
          {d.data.log.note && <p className="note">{t(d.data.log.note)}</p>}
          {d.data.log.skipped?.length > 0 && <p className="note">{t('Not readable, skipped: {files}', { files: d.data.log.skipped.join(', ') })}</p>}
          {d.data.log.truncated && <p className="note">{t('{total} matches in the logs, showing the newest {shown}.', { total: n(d.data.log.total), shown: n(hits.length) })}</p>}
          {hits.length > 0 && (
            <div className="split">
              <div><p className="sub">{t('Requests per day')}</p><EChart label={t('Requests per day')} option={barOption(c, { x: perDay.map(p => p[0]), y: perDay.map(p => p[1]), name: t('Requests'), color: c.m.hits })} /></div>
              <div><p className="sub">{t('Status codes')}</p><EChart label={t('Status codes')} option={barOption(c, { x: status.map(s => s[0]), y: status.map(s => s[1]), name: t('Requests'), color: c.m.pages })} /></div>
            </div>
          )}
          {hits.length > 0 && <div className="tools"><input type="search" placeholder={t('Filter requests (URL, status, agent …)')} value={filter} onChange={e => setFilter(e.target.value)} aria-label={t('Filter requests (URL, status, agent …)')} /><span className="muted">{t('{shown} of {total}', { shown: n(shown.length), total: n(hits.length) })}</span></div>}
          <Table rows={shown} max={max} cols={hits[0]?.raw !== undefined ? [{ key: 'raw', label: t('Log line'), wrap: true, cls: 'mono' }] : [
            { key: 'time', label: t('Time') }, { key: 'method', label: t('Method') }, { key: 'url', label: t('URL'), wrap: true, cls: 'url' },
            { key: 'status', label: t('Status'), render: r => <span className={`status s${String(r.status)[0]}`}>{r.status}</span> }, { key: 'bytes', label: t('Bytes'), num: true, fmt: bytes },
            { key: 'referer', label: t('Referrer'), wrap: true, cls: 'url' }, { key: 'agent', label: t('User agent'), wrap: true }]} />
          {shown.length > max && <div className="pager"><span className="muted">{t('{shown} of {total}', { shown: n(max), total: n(shown.length) })}</span><button className="btn" onClick={() => setMax(m => m + 100)}>{t('Show 100 more')}</button></div>}
        </>
      )}
      </Loading>
    </>
  );
}

// Holt-Winters forecast of the daily values of a site.
export function Forecast({ site, c }) {
  const [metric, setMetric] = useState('visits');
  const [days, setDays] = useState(30);
  const f = useApi(`api/${encodeURIComponent(site)}/forecast?metric=${metric}&days=${days}`);
  const fmt = metric === 'bandwidth' ? bytes : n;
  const names = { visits: t('Number of visits'), pages: t('Pages'), hits: t('Hits'), bandwidth: t('Bandwidth') };
  const option = useMemo(() => {
    if (!f.data?.forecast) return null;
    const h = f.data.history, p = f.data.forecast;
    const x = [...h.map(r => r.date), ...p.dates].map(v => date(v, false));
    const pad = Array(h.length).fill(null);
    const last = h[h.length - 1].value;
    return timeOption(c, {
      x, fmt, zoom: true,
      series: [
        { name: t('Actual'), color: c.m[metric], data: [...h.map(r => r.value), ...Array(p.dates.length).fill(null)] },
        // starts at the last real value so both lines connect
        { name: t('Forecast'), dashed: true, color: c.ink2, data: [...pad.slice(1), last, ...p.mean.map(Math.round)],
          band: [...pad.slice(1).map(() => [null, null]), [last, last], ...p.lower.map((lo, i) => [lo, p.upper[i]])] },
      ],
    });
  }, [f.data, c, fmt, metric]);
  const sumFc = f.data?.forecast?.mean.reduce((a, b) => a + b, 0);
  const hist = f.data?.history || [];
  return (
    <>
      <div className="tools">
        <div className="seg" role="group" aria-label={t('Metric')}>{Object.entries(names).map(([k, v]) => <button key={k} aria-pressed={metric === k} onClick={() => setMetric(k)}>{v}</button>)}</div>
        <div className="seg" role="group" aria-label={t('Horizon')}>{[14, 30, 90].map(k => <button key={k} aria-pressed={days === k} onClick={() => setDays(k)}>{t('{count} days', { count: k })}</button>)}</div>
        <Pending on={f.loading} />
      </div>
      {f.error && <p className="error">{f.error.message}</p>}
      <Loading on={f.loading} has={!!f.data}>
      {f.data && !f.data.forecast && <p className="note">{t(f.data.note)}</p>}
      {option && (
        <>
          <div className="tiles three">
            <div className={`tile m-${metric}`}><div className="label">{t('Expected in the next {count} days', { count: days })}</div><div className="value">{fmt(Math.round(sumFc))}</div><div className="per">{names[metric]}</div></div>
            <div className={`tile m-${metric}`}><div className="label">{t('Average per day (forecast)')}</div><div className="value">{fmt(Math.round(sumFc / days))}</div></div>
            <div className={`tile m-${metric}`}><div className="label">{t('Average per day (last 28 days)')}</div><div className="value">{fmt(Math.round(hist.slice(-28).reduce((a, r) => a + r.value, 0) / Math.min(28, hist.length)))}</div></div>
          </div>
          <EChart className="chart tall" label={t('Forecast')} option={option} />
          <p className="foot">{t('Holt-Winters (trend and weekly pattern); the band is the 95 % range. Based on all daily values of this site.')}</p>
        </>
      )}
      </Loading>
    </>
  );
}

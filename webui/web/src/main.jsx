import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { css, useApi } from './ui.jsx';
import { t, ym, date, LANGS, currentLang, setLang } from './i18n.js';
import * as R from './reports.jsx';
import { listFor, FullList, Versions, HostDetail, Forecast } from './lists.jsx';

const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

function useTheme() {
  const [theme, setTheme] = useState(store.get('theme') || 'auto');
  const [, tick] = useState(0);
  useEffect(() => {
    if (theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme;
    store.set('theme', theme);
    tick(x => x + 1);
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const on = () => tick(x => x + 1);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [theme]);
  return [theme, setTheme];
}

// Period presets from the months available for a site.
function periods(months) {
  if (!months?.length) return [];
  const last = months[months.length - 1];
  const back = k => months[Math.max(0, months.length - k)];
  const years = [...new Set(months.map(m => m.slice(0, 4)))].reverse();
  // ids carry a preset name so presets covering the same months stay distinct entries
  return [
    { id: `cur:${last}-${last}`, label: t('Current month ({month})', { month: ym(last) }) },
    { id: `3m:${back(3)}-${last}`, label: t('Last 3 months') },
    { id: `12m:${back(12)}-${last}`, label: t('Last 12 months') },
    { id: `all:${months[0]}-${last}`, label: t('All time') },
    ...years.map(y => ({ id: `y:${y}01-${y}12`, label: t('Year {year}', { year: y }) })),
    ...[...months].reverse().map(m => ({ id: `m:${m}-${m}`, label: ym(m) })),
  ];
}

// Site, period and page live in the URL, so a view can be bookmarked or shared.
function useUrl() {
  const [q, setQ] = useState(() => new URLSearchParams(location.search));
  useEffect(() => {
    const on = () => setQ(new URLSearchParams(location.search));
    addEventListener('popstate', on);
    return () => removeEventListener('popstate', on);
  }, []);
  const update = (changes, push = false) => {
    const next = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(changes)) if (v) next.set(k, v); else next.delete(k);
    const url = `${location.pathname}${next.size ? '?' + next : ''}`;
    if (push) history.pushState(null, '', url); else history.replaceState(null, '', url + location.hash);
    setQ(next);
  };
  return [q, update];
}

// The menu of the classic AWStats page: groups, reports (anchors on the main page) and their sub pages.
function menu(d) {
  const s = d?.sections || {};
  const geo = Object.keys(s).filter(k => /^PLUGIN_geoip\w*_(region|city)/.test(k));
  const errs = R.errorPages(d || { sections: {} }).filter(k => k === 'SIDER_404' || R.has(s[k]));
  return [
    { items: [{ id: 'summary', label: t('Summary') }] },
    { group: t('When'), icon: '◷', items: [
      { id: 'month', label: t('Monthly history') }, { id: 'daysofmonth', label: t('Days of month') },
      { id: 'daysofweek', label: t('Days of week') }, { id: 'hours', label: t('Hours') }] },
    { group: t('Who'), icon: '◉', items: [
      { id: 'countries', label: t('Countries'), subs: [['alldomains', t('Full list')], ...geo.map(k => (/city/.test(k) ? ['cities', t('Cities')] : ['regions', t('Regions')]))] },
      { id: 'visitors', label: t('Hosts'), subs: [['allhosts', t('Full list')], ['lasthosts', t('Last visit')], ['unknownip', t('Unresolved IP Address')]] },
      { id: 'logins', label: t('Authenticated users'), subs: [['alllogins', t('Full list')], ['lastlogins', t('Last visit')]] },
      { id: 'robots', label: t('Robots/Spiders visitors'), subs: [['allrobots', t('Full list')], ['lastrobots', t('Last visit')]] },
      R.has(s.WORMS) && { id: 'worms', label: t('Worm/Virus attacks') },
      R.has(s.EMAILSENDER) && { id: 'emailsenders', label: t('Email senders') },
      R.has(s.EMAILRECEIVER) && { id: 'emailreceivers', label: t('Email receivers') }] },
    { group: t('Navigation'), icon: '⇢', items: [
      { id: 'sessions', label: t('Visits duration') },
      R.has(s.FILESIZE) && { id: 'filesizes', label: t('Request size') },
      R.has(s.REQUESTTIME) && { id: 'requesttimes', label: t('Request time') },
      { id: 'filetypes', label: t('File type') },
      { id: 'downloads', label: t('Downloads'), subs: [['downloads', t('Full list')]] },
      { id: 'urls', label: t('Pages-URL'), subs: [['urldetail', t('Full list')], ['urlentry', t('Entry')], ['urlexit', t('Exit')]] },
      { id: 'os', label: t('Operating Systems'), subs: [['osdetail', t('Versions')], ['unknownos', t('Unknown')]] },
      { id: 'browsers', label: t('Browsers'), subs: [['browserdetail', t('Versions')], ['unknownbrowser', t('Unknown')]] },
      { id: 'screensizes', label: t('Screen sizes') }] },
    { group: t('Referrers'), icon: '↩', items: [
      { id: 'referer', label: t('Origin'), subs: [['refererse', t('Referring search engines')], ['refererpages', t('Referring sites')]] },
      { id: 'keys', label: t('Search'), subs: [['keyphrases', t('Search Keyphrases')], ['keywords', t('Search Keywords')]] }] },
    { group: t('Others'), icon: '⋯', items: [
      { id: 'compression', label: t('Web compression') }, { id: 'misc', label: t('Miscellaneous') },
      { id: 'errors', label: t('HTTP Status codes'), subs: errs.map(k => [`errors${k.slice(6)}`, k === 'SIDER_404' ? t('Pages not found') : t('Error Hits ({code})', { code: k.slice(6) })]) },
      R.has(s.CLUSTER) && { id: 'clusters', label: t('Cluster') }] },
    { group: t('Extras'), icon: '✦', items: [{ view: 'forecast', label: t('Forecast') }] },
  ].map(g => ({ ...g, items: g.items.filter(Boolean) }));
}

function Menu({ groups, view, active, goto, go }) {
  return (
    <nav className="menu" aria-label={t('Reports')}>
      {groups.map((g, i) => (
        <div className="group" key={i}>
          {g.group && <div className="gtitle"><span aria-hidden="true">{g.icon}</span>{g.group}</div>}
          <ul>{g.items.map(it => (
            <li key={it.id || it.view}>
              <a href={`#${it.id || ''}`} aria-current={(it.view ? view === it.view : !view && active === it.id) ? 'true' : undefined}
                onClick={e => { e.preventDefault(); if (it.view) go(it.view); else goto(it.id); }}>{it.label}</a>
              {it.subs?.length > 0 && <ul className="subs">{it.subs.map(([v, label]) => (
                <li key={v}><a href={`?view=${v}`} aria-current={view === v ? 'true' : undefined} onClick={e => { e.preventDefault(); go(v); }}>{label}</a></li>
              ))}</ul>}
            </li>))}</ul>
        </div>
      ))}
    </nav>
  );
}

// Highlights the report in view.
function useActiveSection(ids, enabled) {
  const [active, setActive] = useState('summary');
  useEffect(() => {
    if (!enabled) return;
    const els = ids.map(id => document.getElementById(id)).filter(Boolean);
    const io = new IntersectionObserver(entries => {
      const vis = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (vis) setActive(vis.target.id);
    }, { rootMargin: '-10% 0px -70% 0px' });
    els.forEach(el => io.observe(el));
    return () => io.disconnect();
  }, [ids.join(), enabled]);
  return active;
}

function App() {
  const [theme, setTheme] = useTheme();
  const [, setLangTick] = useState(0);
  const c = useMemo(css, [theme, document.documentElement.dataset.theme, matchMedia('(prefers-color-scheme: dark)').matches]);
  const [q, update] = useUrl();
  const [open, setOpen] = useState(false);
  const sites = useApi('api/sites');
  const siteNames = Object.keys(sites.data || {});
  const site = q.get('site') || store.get('site') || '';
  const activeSite = siteNames.includes(site) ? site : siteNames[0];
  const ps = periods(sites.data?.[activeSite]);
  const period = q.get('period') || '';
  // After a site switch keep the same kind of period (e.g. "last 3 months") if the exact one does not exist there.
  const activePeriod = ps.find(p => p.id === period) || ps.find(p => p.id.split(':')[0] === period.split(':')[0] && !/^[ym]$/.test(period.split(':')[0])) || ps[0];
  const [from, to] = (activePeriod?.id || ':-').split(':')[1].split('-');
  const view = q.get('view') || '';
  const summary = useApi(activeSite && activePeriod ? `api/${encodeURIComponent(activeSite)}/summary?from=${from}&to=${to}` : null);
  const d = summary.data;
  const groups = menu(d);
  const ids = groups.flatMap(g => g.items.map(it => it.id)).filter(Boolean);
  const active = useActiveSection(ids, !view && !!d);

  const go = (v, params = {}) => { update({ view: v, host: params.host }, true); setOpen(false); scrollTo({ top: 0 }); };
  const goto = id => {
    setOpen(false);
    if (view) update({ view: '', host: '' }, true);
    history.replaceState(null, '', `${location.pathname}${location.search}#${id}`);
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: view ? 'auto' : 'smooth' })));
  };
  // a shared link with #anchor scrolls there once the data is in
  useEffect(() => { if (d && !view && location.hash.length > 1) document.getElementById(location.hash.slice(1))?.scrollIntoView(); }, [!!d]);
  useEffect(() => { document.title = activeSite ? `${t('Statistics for')} ${activeSite} · AWStats` : 'AWStats'; });

  if (sites.error) return <main className="solo"><p className="error">{t('API not reachable: {error}', { error: sites.error.message })}</p></main>;
  if (sites.data && !siteNames.length) return <main className="solo"><p className="note">{t('No AWStats data files found. Check AWSTATS_DATA_DIR.')}</p></main>;

  const detail = view && activeSite && (() => {
    if (view === 'forecast') return { title: t('Forecast'), sub: t('Daily values of the whole history'), body: <Forecast site={activeSite} c={c} /> };
    if (view === 'host') return { title: t('Hosts'), sub: q.get('host'), back: 'visitors', body: <HostDetail key={q.get('host')} site={activeSite} host={q.get('host')} c={c} /> };
    if (view === 'osdetail' || view === 'browserdetail') {
      const os = view === 'osdetail';
      return { title: os ? t('Operating Systems') : t('Browsers'), sub: t('Versions'), back: os ? 'os' : 'browsers', body: <Versions kind={os ? 'os' : 'browser'} site={activeSite} from={from} to={to} /> };
    }
    const l = listFor(view, d);
    return l && { title: l.title(), sub: l.sub(), back: l.back, body: <FullList key={view} list={l} site={activeSite} from={from} to={to} go={go} /> };
  })();

  return (
    <div className={`app ${open ? 'open' : ''}`}>
      <aside className="side">
        <a className="brand" href="#summary" onClick={e => { e.preventDefault(); goto('summary'); }}><img className="logo" src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" />AWStats</a>
        <label className="field"><span>{t('Statistics for')}</span>
          <select value={activeSite || ''} onChange={e => { update({ site: e.target.value }); store.set('site', e.target.value); }}>
            {siteNames.map(s => <option key={s}>{s}</option>)}
          </select>
        </label>
        <Menu groups={groups} view={view} active={active} goto={goto} go={go} />
      </aside>
      <button className="scrim" aria-label={t('Close menu')} onClick={() => setOpen(false)} />
      <div className="content">
        <header className="topbar">
          <button className="btn menu-btn" aria-label={t('Menu')} aria-expanded={open} onClick={() => setOpen(o => !o)}>☰</button>
          <div className="title">
            <h1>{activeSite}</h1>
            {d && <span className="muted">{t('Last update')}: {date(d.general.LastUpdate)}</span>}
          </div>
          <label className="field inline"><span>{t('Reported period')}</span>
            <select value={activePeriod?.id || ''} onChange={e => update({ period: e.target.value })}>
              {ps.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          <div className="seg small" role="group" aria-label={t('Language')}>
            {LANGS.map(l => <button key={l.code} aria-pressed={currentLang() === l.code} title={l.name} onClick={() => { setLang(l.code); setLangTick(x => x + 1); }}>{l.code.toUpperCase()}</button>)}
          </div>
          <select className="theme" aria-label={t('Theme')} value={theme} onChange={e => setTheme(e.target.value)}>
            <option value="auto">{t('Automatic')}</option><option value="light">{t('Light')}</option><option value="dark">{t('Dark')}</option>
          </select>
        </header>
        <main className={summary.loading ? 'loading' : ''}>
          {summary.error && <p className="error">{summary.error.message}</p>}
          {detail ? (
            <section className="report detail">
              <header>
                {detail.back && <button className="link back" onClick={() => goto(detail.back)}>← {t('Back to the main page')}</button>}
                <h2>{detail.title}{detail.sub && <span className="muted"> · {detail.sub}</span>}</h2>
              </header>
              {detail.body}
            </section>
          ) : d && (
            <>
              <R.Summary d={d} periodLabel={activePeriod?.label} />
              <R.MonthlyHistory d={d} c={c} />
              <R.DaysOfMonth d={d} c={c} />
              <R.DaysOfWeek d={d} c={c} />
              <R.Hours d={d} c={c} />
              <R.Countries d={d} c={c} go={go} />
              <R.Hosts d={d} go={go} />
              <R.Logins d={d} go={go} />
              <R.Robots d={d} go={go} />
              {R.has(d.sections.WORMS) && <R.Worms d={d} />}
              {R.has(d.sections.EMAILSENDER) && <R.Emails d={d} id="emailsenders" section="EMAILSENDER" title={t('Email senders')} />}
              {R.has(d.sections.EMAILRECEIVER) && <R.Emails d={d} id="emailreceivers" section="EMAILRECEIVER" title={t('Email receivers')} />}
              <R.Sessions d={d} c={c} />
              {R.has(d.sections.FILESIZE) && <R.RangeTable d={d} id="filesizes" section="FILESIZE" title={t('Request size')} />}
              {R.has(d.sections.REQUESTTIME) && <R.RangeTable d={d} id="requesttimes" section="REQUESTTIME" title={t('Request time')} />}
              <R.FileTypes d={d} c={c} />
              <R.Downloads d={d} go={go} />
              <R.PagesUrl d={d} go={go} />
              <R.OperatingSystems d={d} c={c} go={go} />
              <R.Browsers d={d} c={c} go={go} />
              <R.ScreenSizes d={d} />
              <R.Origin d={d} go={go} />
              <R.Search d={d} go={go} />
              <R.Compression d={d} />
              <R.Misc d={d} />
              <R.HttpStatus d={d} c={c} go={go} />
              {R.has(d.sections.CLUSTER) && <R.Clusters d={d} />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);

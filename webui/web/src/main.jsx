import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { css, useApi, useSlow, Loading, Pending } from './ui.jsx';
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

// Report period, picked like Grafana's time picker: a kind (month, year, custom range) and a range
// of that kind. Quick ranges follow the calendar, so a bookmarked "last 3 months" stays relative.
const shift = (m, k) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(4, 6) - 1 + k, 1)).toISOString().slice(0, 7).replace('-', '');
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`; };
const span = (from, to) => (from === to ? ym(from) : `${ym(from)} – ${ym(to)}`);

// Quick ranges and the single months or years with data, for the second dropdown.
function choices(kind, months, now) {
  const y = +now.slice(0, 4);
  if (kind === 'month') return [
    { id: 'cm', label: t('Current month'), from: now, to: now },
    { id: 'lm', label: t('Last month'), from: shift(now, -1), to: shift(now, -1) },
    { id: '3m', label: t('Last 3 months'), from: shift(now, -2), to: now },
    { id: '12m', label: t('Last 12 months'), from: shift(now, -11), to: now },
    ...[...months].reverse().map(m => ({ id: `m${m}`, label: ym(m), from: m, to: m, single: true })),
  ];
  return [
    { id: 'cy', label: t('Current year'), from: `${y}01`, to: `${y}12` },
    { id: '3y', label: t('Last 3 years'), from: `${y - 2}01`, to: `${y}12` },
    { id: 'all', label: t('All time'), from: months[0], to: months[months.length - 1] },
    ...[...new Set(months.map(m => m.slice(0, 4)))].reverse().map(yy => ({ id: `y${yy}`, label: yy, from: `${yy}01`, to: `${yy}12`, single: true })),
  ];
}

// The period in the URL (cm, 3m, y2025, m202610, r202601-202606, …); current month if unknown.
function resolvePeriod(id, months, now) {
  // ids of the earlier single dropdown: cur:…, 3m:…, 12m:…, all:…, y:YYYY01-…, m:YYYYMM-…
  const old = /^(cur|3m|12m|all|y|m):(\d{4})(\d\d)-\d{6}$/.exec(id);
  if (old) id = { cur: 'cm', y: `y${old[2]}`, m: `m${old[2]}${old[3]}` }[old[1]] || old[1];
  const r = /^r(\d{6})-(\d{6})$/.exec(id);
  if (r) { const [from, to] = [r[1], r[2]].sort(); return { kind: 'range', id: `r${from}-${to}`, from, to, label: span(from, to) }; }
  for (const kind of ['month', 'year']) {
    const c = choices(kind, months, now).find(c => c.id === id);
    if (c) return { kind, ...c, label: c.single ? c.label : `${c.label} (${span(c.from, c.to)})` };
  }
  return resolvePeriod('cm', months, now);
}

// The single month or year just before and just after the shown period, for the step buttons.
function neighbours(period, months, now) {
  if (period.kind === 'range') return {};
  const singles = choices(period.kind, months, now).filter(c => c.single); // newest first
  return { prev: singles.find(c => c.from < period.from), next: [...singles].reverse().find(c => c.to > period.to) };
}

function PeriodPicker({ months, period, set, busy }) {
  const slow = useSlow(busy);
  const now = thisMonth();
  const list = period.kind === 'range' ? [] : choices(period.kind, months, now);
  const opts = l => l.map(c => <option key={c.id} value={c.id}>{c.label}</option>);
  const avail = [...new Set([...months, period.from, period.to])].sort().reverse();
  const range = (from, to) => set(`r${[from, to].sort().join('-')}`);
  const { prev, next } = neighbours(period, months, now);
  const kinds = [['month', t('Month'), 'cm'], ['year', t('Year'), 'cy'], ['range', t('Custom range'), `r${period.from}-${period.to}`]];
  const step = (to, cls, label) => (
    <button className={`btn icon step ${cls}`} disabled={!to} aria-label={label} title={to ? `${label}: ${to.label}` : label} onClick={() => set(to.id)}>
      <span className="ico ico-chevron" aria-hidden="true" />
    </button>
  );
  return (
    <div className="period" role="group" aria-label={t('Reported period')} aria-busy={slow || undefined}>
      <div className="seg" role="group" aria-label={t('Period type')}>
        {kinds.map(([k, label, id]) => <button key={k} aria-pressed={period.kind === k} onClick={() => period.kind !== k && set(id)}>{label}</button>)}
      </div>
      {period.kind === 'range' ? (
        <>
          <select aria-label={t('From')} value={period.from} onChange={e => range(e.target.value, period.to)}>{avail.map(m => <option key={m} value={m}>{ym(m)}</option>)}</select>
          <span className="muted" aria-hidden="true">–</span>
          <select aria-label={t('To')} value={period.to} onChange={e => range(period.from, e.target.value)}>{avail.map(m => <option key={m} value={m}>{ym(m)}</option>)}</select>
        </>
      ) : (
        <span className="stepper">
          {step(prev, 'prev', t('Previous period'))}
          <select aria-label={t('Period')} value={period.id} onChange={e => set(e.target.value)}>
            <optgroup label={t('Quick ranges')}>{opts(list.filter(c => !c.single))}</optgroup>
            <optgroup label={period.kind === 'month' ? t('Months') : t('Years')}>{opts(list.filter(c => c.single))}</optgroup>
          </select>
          {step(next, 'next', t('Next period'))}
        </span>
      )}
      {period.kind !== 'range' && period.from !== period.to && <span className="muted span">{span(period.from, period.to)}</span>}
      <Pending on={busy} />
    </div>
  );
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
    { group: t('Over time'), icon: 'clock', items: [
      { id: 'month', label: t('Monthly history') }, { id: 'daysofmonth', label: t('Days of month') },
      { id: 'daysofweek', label: t('Days of week') }, { id: 'hours', label: t('Hours') }] },
    { group: t('Visitors'), icon: 'user', items: [
      { id: 'countries', label: t('Countries'), subs: [['alldomains', t('Full list')], ...geo.map(k => (/city/.test(k) ? ['cities', t('Cities')] : ['regions', t('Regions')]))] },
      { id: 'visitors', label: t('Hosts'), subs: [['allhosts', t('Full list')], ['lasthosts', t('Last visit')], ['unknownip', t('Unresolved IP addresses')]] },
      { id: 'logins', label: t('Authenticated users'), subs: [['alllogins', t('Full list')], ['lastlogins', t('Last visit')]] },
      { id: 'robots', label: t('Robots and spiders'), subs: [['allrobots', t('Full list')], ['lastrobots', t('Last visit')]] },
      R.has(s.WORMS) && { id: 'worms', label: t('Worm and virus attacks') },
      R.has(s.EMAILSENDER) && { id: 'emailsenders', label: t('Email senders') },
      R.has(s.EMAILRECEIVER) && { id: 'emailreceivers', label: t('Email receivers') }] },
    { group: t('Content'), icon: 'compass', items: [
      { id: 'sessions', label: t('Visit duration') },
      R.has(s.FILESIZE) && { id: 'filesizes', label: t('Request size') },
      R.has(s.REQUESTTIME) && { id: 'requesttimes', label: t('Request time') },
      { id: 'filetypes', label: t('File type') },
      { id: 'downloads', label: t('Downloads'), subs: [['downloads', t('Full list')]] },
      { id: 'urls', label: t('Pages'), subs: [['urldetail', t('Full list')], ['urlentry', t('Entry pages')], ['urlexit', t('Exit pages')]] }] },
    { group: t('Technology'), icon: 'screen', items: [
      { id: 'os', label: t('Operating systems'), subs: [['osdetail', t('Versions')], ['unknownos', t('Unknown')]] },
      { id: 'browsers', label: t('Browsers'), subs: [['browserdetail', t('Versions')], ['unknownbrowser', t('Unknown')]] },
      { id: 'screensizes', label: t('Screen sizes') }] },
    { group: t('Traffic sources'), icon: 'reply', items: [
      { id: 'referer', label: t('Channels'), subs: [['refererse', t('Search engines')], ['refererpages', t('Referring sites')]] },
      { id: 'keys', label: t('Search terms'), subs: [['keyphrases', t('Search phrases')], ['keywords', t('Keywords')]] }] },
    { group: t('More'), icon: 'more', items: [
      { id: 'compression', label: t('Compression') }, { id: 'misc', label: t('Miscellaneous') },
      { id: 'errors', label: t('HTTP status codes'), subs: errs.map(k => [`errors${k.slice(6)}`, k === 'SIDER_404' ? t('Pages not found') : t('Pages with status {code}', { code: k.slice(6) })]) },
      R.has(s.CLUSTER) && { id: 'clusters', label: t('Clusters') }] },
    { group: t('Extras'), icon: 'sparkle', items: [{ view: 'forecast', label: t('Forecast') }] },
  ].map(g => ({ ...g, items: g.items.filter(Boolean) }));
}

function Menu({ groups, view, active, goto, go }) {
  return (
    <nav className="menu" aria-label={t('Reports')}>
      {groups.map((g, i) => (
        <div className="group" key={i}>
          {g.group && <div className="gtitle"><span className={`ico ico-${g.icon}`} aria-hidden="true" />{g.group}</div>}
          <ul>{g.items.map(it => (
            <li key={it.id || it.view}>
              <a href={`${location.pathname}${location.search}#${it.id || ''}`} aria-current={(it.view ? view === it.view : !view && active === it.id) ? 'true' : undefined}
                onClick={e => { e.preventDefault(); if (it.view) go(it.view); else goto(it.id); }}>{it.label}</a>
              {it.subs?.length > 0 && <ul className="subs">{it.subs.map(([v, label]) => (
                <li key={v}><a href={`${location.pathname}?view=${v}`} aria-current={view === v ? 'true' : undefined} onClick={e => { e.preventDefault(); go(v); }}>{label}</a></li>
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

// Theme button: automatic (system setting), light, dark, in turn. The icon shows the current one.
const THEME_ICONS = {
  auto: <><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" /></>,
  light: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>,
  dark: <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.6 6.6 0 0 0 10.5 10.5z" />,
};
function ThemeButton({ theme, setTheme }) {
  const names = { auto: t('Automatic'), light: t('Light'), dark: t('Dark') };
  const order = ['auto', 'light', 'dark'];
  const label = `${t('Theme')}: ${names[theme] || names.auto}`;
  return (
    <button className="btn icon" aria-label={label} title={label} onClick={() => setTheme(order[(order.indexOf(theme) + 1) % order.length])}>
      <svg key={theme} className="swap" viewBox="0 0 24 24" aria-hidden="true">{THEME_ICONS[theme] || THEME_ICONS.auto}</svg>
    </button>
  );
}

// Copies the address of the current view (site, period, page and report are all in it).
function CopyLink({ toast }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(id);
  }, [done]);
  const copy = () => navigator.clipboard.writeText(location.href) // needs HTTPS or localhost
    .then(() => { setDone(true); toast(t('Link copied')); }, () => toast(t('Could not copy the link')));
  return (
    <button className="btn icon" aria-label={t('Copy link')} title={t('Copy link')} onClick={copy}>
      <svg key={done} className="swap" viewBox="0 0 24 24" aria-hidden="true">
        <path d={done ? 'M5 12.5l4.5 4.5L19 7.5' : 'M10 13.5a4.5 4.5 0 0 0 6.8.5l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.6 1.6M14 10.5a4.5 4.5 0 0 0-6.8-.5l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.6-1.6'} />
      </svg>
    </button>
  );
}

// Language menu: button with the current language, a list of all languages in their own names.
function LangMenu({ onChange }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const cur = LANGS.find(l => l.code === currentLang());
  useEffect(() => {
    if (!open) return;
    box.current.querySelector('[aria-checked=true]')?.focus();
    const away = e => { if (!box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  const key = e => {
    const items = [...box.current.querySelectorAll('[role=menuitemradio]')];
    const i = items.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); items[(to + items.length) % items.length].focus(); }
    if (e.key === 'Escape' || e.key === 'Tab') { setOpen(false); if (e.key === 'Escape') box.current.querySelector('button').focus(); }
  };
  return (
    <div className="langmenu" ref={box} onKeyDown={open ? key : undefined}>
      <button className="btn" aria-haspopup="menu" aria-expanded={open} aria-label={`${t('Language')}: ${cur.name}`} onClick={() => setOpen(o => !o)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h9M7.5 3v2M10.5 5c-.6 4-3 8-7 10M5 9c1.5 3 3.5 5 6 6M13 21l4-10 4 10M14.5 17.5h5" /></svg>
        <span lang={cur.intl}>{cur.name}</span>
      </button>
      {open && (
        <ul role="menu" aria-label={t('Language')}>
          {LANGS.map(l => (
            <li key={l.code} role="none">
              <button role="menuitemradio" aria-checked={l === cur} lang={l.intl} onClick={() => { setOpen(false); setLang(l.code); onChange(); box.current.querySelector('button').focus(); }}>{l.name}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function App() {
  const [theme, setTheme] = useTheme();
  const [, setLangTick] = useState(0);
  const c = useMemo(css, [theme, document.documentElement.dataset.theme, matchMedia('(prefers-color-scheme: dark)').matches]);
  const [q, update] = useUrl();
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState(null);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);
  const sites = useApi('api/sites');
  const siteNames = Object.keys(sites.data || {});
  const site = q.get('site') || store.get('site') || '';
  const ALL = '*'; // every site at once, summed by the server
  const activeSite = siteNames.includes(site) || (site === ALL && siteNames.length > 1) ? site : siteNames.length > 1 ? ALL : siteNames[0]; // no choice yet: all sites
  const months = activeSite === ALL ? [...new Set(Object.values(sites.data).flat())].sort() : sites.data?.[activeSite] || [];
  const siteLabel = activeSite === ALL ? t('All sites') : activeSite;
  const activePeriod = months.length ? resolvePeriod(q.get('period') || '', months, thisMonth()) : null;
  const { from, to } = activePeriod || {};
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
  useEffect(() => { document.title = activeSite ? `${t('Statistics for')} ${siteLabel} · AWStats` : 'AWStats'; });

  // Escape closes the menu drawer on phones and tablets; opening it moves the focus to its close button
  useEffect(() => {
    if (!open) return;
    document.querySelector('.close-btn')?.focus();
    const on = e => e.key === 'Escape' && setOpen(false);
    addEventListener('keydown', on);
    return () => {
      removeEventListener('keydown', on);
      if (document.querySelector('.side')?.contains(document.activeElement)) document.querySelector('.menu-btn')?.focus();
    };
  }, [open]);
  // the same site picker sits in the menu and, with more than one site, in place of the page title
  const siteSelect = label => (
    <select aria-label={label} value={activeSite || ''} onChange={e => { update({ site: e.target.value }); store.set('site', e.target.value); }}>
      {siteNames.length > 1 && <option value={ALL}>{t('All sites')}</option>}
      {siteNames.map(s => <option key={s}>{s}</option>)}
    </select>
  );

  if (sites.error) return <main className="solo"><p className="error">{t('API not reachable: {error}', { error: sites.error.message })}</p></main>;
  if (sites.data && !siteNames.length) return <main className="solo"><p className="note">{t('No AWStats data files found. Check AWSTATS_DATA_DIR.')}</p></main>;

  const detail = view && activeSite && (() => {
    if (view === 'forecast') return { title: t('Forecast'), sub: t('Daily values of the whole history'), body: <Forecast site={activeSite} c={c} /> };
    if (view === 'host') return { title: t('Hosts'), sub: q.get('host'), back: 'visitors', body: <HostDetail key={q.get('host')} site={activeSite} host={q.get('host')} c={c} /> };
    if (view === 'osdetail' || view === 'browserdetail') {
      const os = view === 'osdetail';
      return { title: os ? t('Operating systems') : t('Browsers'), sub: t('Versions'), back: os ? 'os' : 'browsers', body: <Versions kind={os ? 'os' : 'browser'} site={activeSite} from={from} to={to} /> };
    }
    const l = listFor(view, d);
    return l && { title: l.title(), sub: l.sub(), back: l.back, body: <FullList key={view} list={l} site={activeSite} from={from} to={to} go={go} /> };
  })();

  return (
    <div className={`app ${open ? 'open' : ''}`}>
      <aside className="side">
        <div className="side-head">
        <a className="brand" href={`${location.pathname}${location.search}#summary`} onClick={e => { e.preventDefault(); goto('summary'); }}><img className="logo" src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" />AWStats</a>
          <button className="btn icon close-btn" aria-label={t('Close menu')} onClick={() => setOpen(false)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <label className="field"><span>{t('Statistics for')}</span>
          {siteSelect()}
        </label>
        <Menu groups={groups} view={view} active={active} goto={goto} go={go} />
      </aside>
      <button className="scrim" aria-label={t('Close menu')} onClick={() => setOpen(false)} />
      <div className="content">
        <header className="topbar">
          <button className="btn icon menu-btn" aria-label={t('Menu')} aria-expanded={open} onClick={() => setOpen(o => !o)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          </button>
          <div className="title">
            <h1>{siteNames.length > 1 ? siteSelect(t('Statistics for')) : siteLabel}</h1>
            {d && <span className="muted">{t('Last update')}: {date(d.general.LastUpdate)}</span>}
          </div>
          {activePeriod && <PeriodPicker months={months} period={activePeriod} set={id => update({ period: id })} busy={summary.loading} />}
          <LangMenu onChange={() => setLangTick(x => x + 1)} />
          <CopyLink toast={text => setToast({ text, id: Date.now() })} />
          <ThemeButton theme={theme} setTheme={setTheme} />
        </header>
        <Loading as="main" on={sites.loading || summary.loading} has={!!d || !!detail} rows={20}>
          {summary.error && <p className="error">{summary.error.message}</p>}
          {detail ? (
            <section className="report detail">
              <header>
                {detail.back && <button className="link back" onClick={() => goto(detail.back)}><span className="ico ico-arrow arrow back" aria-hidden="true" /> {t('Back to the main page')}</button>}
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
        </Loading>
      </div>
      <div className="toast" role="status">{toast && <span key={toast.id}>{toast.text}</span>}</div>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);

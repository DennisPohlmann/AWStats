// Reports as the web interface shows them, one per view id (the interface's ?view=…), for /api/…/report/{view}.
// Each takes the aggregated sections of a period and returns its rows (in the interface's order when ordered).
const net = require('net');

const S = name => a => a.sections[name] || [];
const dow = s => (new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8))).getUTCDay() + 6) % 7; // 0 = Monday
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SESSIONS = ['0s-30s', '30s-2mn', '2mn-5mn', '5mn-15mn', '15mn-30mn', '30mn-1h', '1h+'];
const RANGES = ['0-44', '44-100', '100-500', '500-1K', '1K-2K', '2K-5K', '5K+'];
const ORIGINS = [
  ['From0', 'Direct address / Bookmark / Link in email…'], ['From2', 'Links from an Internet Search Engine'],
  ['From3', 'Links from an external page (other web sites except search engines)'], ['From4', 'Links from an internal page (other page on same site)'],
  ['From5', 'Links from a NewsGroup'], ['From1', 'Unknown Origin'],
];
const MISC = [
  ['AddToFavourites', 'Successful hits on favicon.ico'], ['JavascriptDisabled', 'Javascript disabled'], ['JavaEnabled', 'Browsers with Java support'],
  ['DirectorSupport', 'Browsers with Macromedia Director Support'], ['FlashSupport', 'Browsers with Flash Support'],
  ['RealPlayerSupport', 'Browsers with Real audio playing support'], ['QuickTimeSupport', 'Browsers with Quicktime audio playing support'],
  ['WindowsMediaPlayerSupport', 'Browsers with Windows Media audio playing support'], ['PDFSupport', 'Browsers with PDF support'],
];

// OS and browsers grouped into families, as AWStats' main tables do (the same as the interface).
function families(rows, kind) {
  const out = new Map();
  for (const r of rows) {
    const key = r.family || r.id;
    const f = out.get(key) || { id: key, label: r.family ? (kind === 'os' ? r.familyLabel : r.group) : r.label || r.id, pages: 0, hits: 0, members: 0 };
    f.pages += r.pages || 0; f.hits += r.hits || 0; f.members++;
    out.set(key, f);
  }
  return [...out.values()];
}
const geo = kind => a => a.sections[Object.keys(a.sections).find(k => new RegExp(`^PLUGIN_geoip\\w*_${kind}`).test(k))] || [];
const ranges = name => a => [...S(name)(a)].sort((x, y) => RANGES.indexOf(x.range) - RANGES.indexOf(y.range));

// view id: [title, rows(agg, ctx), options]. ordered: keep the order unless sort is given; sort/only: as the interface's list pages.
const R = (title, rows, o = {}) => ({ title, rows, ...o });
const REPORTS = {
  month: R('Monthly history', (a, c) => c.history(), { ordered: true }),
  daysofmonth: R('Days of month', S('DAY'), { ordered: true }),
  daysofweek: R('Days of week (average per day)', a => {
    const rows = WEEKDAYS.map((day, i) => ({ i, day, days: 0, pages: 0, hits: 0, bandwidth: 0 }));
    for (const r of S('DAY')(a)) { const w = rows[dow(r.date)]; w.days++; for (const k of ['pages', 'hits', 'bandwidth']) w[k] += r[k] || 0; }
    return rows.map(({ i, ...w }) => ({ ...w, pages: w.days ? Math.round(w.pages / w.days) : 0, hits: w.days ? Math.round(w.hits / w.days) : 0, bandwidth: w.days ? Math.round(w.bandwidth / w.days) : 0 }));
  }, { ordered: true }),
  hours: R('Hours (server time)', S('TIME'), { ordered: true }),
  countries: R('Countries', S('DOMAIN')),
  regions: R('Regions', geo('region')),
  cities: R('Cities', geo('city')),
  visitors: R('Hosts', S('VISITOR'), { personal: true }),
  lasthosts: R('Hosts, last visit', S('VISITOR'), { personal: true, sort: 'lastVisit' }),
  unknownip: R('Unresolved IP addresses', a => S('VISITOR')(a).filter(r => net.isIP(String(r.host)) !== 0), { personal: true }),
  logins: R('Authenticated users', S('LOGIN'), { personal: true }),
  lastlogins: R('Authenticated users, last visit', S('LOGIN'), { personal: true, sort: 'lastVisit' }),
  robots: R('Robots/Spiders visitors', S('ROBOT')),
  lastrobots: R('Robots/Spiders visitors, last visit', S('ROBOT'), { sort: 'lastVisit' }),
  worms: R('Worm/Virus attacks', S('WORMS')),
  emailsenders: R('Email senders', S('EMAILSENDER'), { personal: true }),
  emailreceivers: R('Email receivers', S('EMAILRECEIVER'), { personal: true }),
  sessions: R('Visits duration', a => {
    const by = Object.fromEntries(S('SESSION')(a).map(r => [r.range, r.visits || 0]));
    const rows = SESSIONS.map(range => ({ range, visits: by[range] || 0 }));
    const unknown = (a.general.TotalVisits || 0) - rows.reduce((s, r) => s + r.visits, 0);
    return unknown > 0 ? [...rows, { range: 'Unknown', visits: unknown }] : rows;
  }, { ordered: true }),
  filesizes: R('Request size', ranges('FILESIZE'), { ordered: true }),
  requesttimes: R('Request time', ranges('REQUESTTIME'), { ordered: true }),
  filetypes: R('File type', S('FILETYPES')),
  compression: R('Web compression', a => S('FILETYPES')(a).filter(r => r.bwWithoutCompression > 0)
    .map(r => ({ id: r.id, hits: r.hits, bwWithoutCompression: r.bwWithoutCompression, bwAfterCompression: r.bwAfterCompression, saved: r.bwWithoutCompression - r.bwAfterCompression })), { sort: 'saved' }),
  downloads: R('Downloads', S('DOWNLOADS')),
  urls: R('Pages-URL', S('SIDER')),
  urlentry: R('Pages-URL, entry', S('SIDER'), { sort: 'entry' }),
  urlexit: R('Pages-URL, exit', S('SIDER'), { sort: 'exit' }),
  os: R('Operating Systems', a => families(S('OS')(a), 'os')),
  osdetail: R('Operating Systems, versions', S('OS')),
  unknownos: R('Unknown OS (user agent)', S('UNKNOWNREFERER'), { sort: 'lastVisit' }),
  browsers: R('Browsers', a => families(S('BROWSER')(a), 'browser')),
  browserdetail: R('Browsers, versions', S('BROWSER')),
  unknownbrowser: R('Unknown browser (user agent)', S('UNKNOWNREFERERBROWSER'), { sort: 'lastVisit' }),
  screensizes: R('Screen sizes', S('SCREENSIZE')),
  referer: R('Connect to site from', a => {
    const by = Object.fromEntries(S('ORIGIN')(a).map(r => [r.id, r]));
    return ORIGINS.map(([id, label]) => ({ id, label, pages: by[id]?.pages || 0, hits: by[id]?.hits || 0 }));
  }, { ordered: true }),
  refererse: R('Referring search engines', S('SEREFERRALS')),
  refererpages: R('Referring sites', S('PAGEREFS')),
  keyphrases: R('Search keyphrases', S('SEARCHWORDS')),
  keywords: R('Search keywords', S('KEYWORDS')),
  misc: R('Miscellaneous', a => {
    const by = Object.fromEntries(S('MISC')(a).map(r => [r.id, r.hits || 0]));
    const unique = a.general.months === 1 ? a.general.TotalUnique : a.general.TotalUniqueSum;
    // favicon hits count against visitors, the browser features against the hits AWStats' JavaScript tracker counted
    return MISC.map(([id, label]) => ({ id, label, count: by[id] || 0, of: (id === 'AddToFavourites' ? unique : by.TotalMisc) || 0 }));
  }, { ordered: true }),
  errors: R('HTTP status codes', S('ERRORS')),
  clusters: R('Cluster', S('CLUSTER')),
};
// errorsNNN: the URLs that got status NNN (errors404: pages not found), as the interface's view ids
function report(view) {
  const m = /^errors(\d{3})$/.exec(view);
  return m ? R(m[1] === '404' ? 'Pages not found' : `Error hits (${m[1]})`, S(`SIDER_${m[1]}`)) : Object.hasOwn(REPORTS, view) ? REPORTS[view] : null;
}
const views = sections => [...Object.keys(REPORTS), ...Object.keys(sections).filter(k => /^SIDER_\d{3}$/.test(k)).sort().map(k => `errors${k.slice(6)}`)];

module.exports = { REPORTS, report, views, families };

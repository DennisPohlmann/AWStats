// Interface text and formats. The English text is the key; a translation maps it to its own text.
// Placeholders like {count} are filled from vars.
import de from './locales/de.json';

// code: BCP 47 tag for <html lang>; intl: locale for numbers and dates (English uses day/month/year, 24 h).
export const LANGS = [
  { code: 'en', intl: 'en-GB', name: 'English', dict: {} },
  { code: 'de', intl: 'de-DE', name: 'Deutsch', dict: de },
];

const saved = (() => { try { return localStorage.getItem('lang'); } catch { return null; } })();
const browser = (navigator.languages || []).map(l => l.slice(0, 2));
let lang = LANGS.find(l => l.code === saved) || LANGS.find(l => browser.includes(l.code)) || LANGS[0];
let nf, cn;
function apply() {
  document.documentElement.lang = lang.code;
  nf = new Intl.NumberFormat(lang.intl);
  try { cn = new Intl.DisplayNames([lang.intl], { type: 'region', fallback: 'none' }); } catch { cn = null; }
}
apply();

export const currentLang = () => lang.code;
export function setLang(code) {
  lang = LANGS.find(l => l.code === code) || LANGS[0];
  try { localStorage.setItem('lang', lang.code); } catch { /* private mode */ }
  apply();
}

export function t(s, vars) {
  const out = lang.dict[s] || s;
  return vars ? out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : out;
}

// ---- formats -------------------------------------------------------------------------------------
export const n = v => (v == null || v === '' ? '' : nf.format(v));
export const dec = (v, d = 1) => (v == null || !isFinite(v) ? '' : v.toLocaleString(lang.intl, { maximumFractionDigits: d, minimumFractionDigits: d }));
export const pct = (v, total) => (total ? `${(100 * (v || 0) / total).toLocaleString(lang.intl, { maximumFractionDigits: 1, minimumFractionDigits: 1 })} %` : '');
export function bytes(v) {
  if (!v) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toLocaleString(lang.intl, { maximumFractionDigits: i ? 2 : 0 })} ${u[i]}`;
}
const utc = s => new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8) || 1, +s.slice(8, 10) || 0, +s.slice(10, 12) || 0));
// AWStats dates are numbers like 20261031222426 or strings like 20261031
export function date(v, withTime = true) {
  const s = String(v || '');
  if (s.length < 8) return s;
  return utc(s).toLocaleString(lang.intl, { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric', ...(withTime && s.length >= 12 ? { hour: '2-digit', minute: '2-digit' } : {}) });
}
export const ym = s => utc(s).toLocaleDateString(lang.intl, { timeZone: 'UTC', month: 'short', year: 'numeric' });
export const monthShort = s => utc(s).toLocaleDateString(lang.intl, { timeZone: 'UTC', month: 'short' });
// i: 0 = Monday … 6 = Sunday (2024-01-01 was a Monday)
export const weekday = (i, style = 'short') => new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(lang.intl, { timeZone: 'UTC', weekday: style });
export const dayLabel = s => utc(s).toLocaleDateString(lang.intl, { timeZone: 'UTC', day: '2-digit', month: 'short' });

// Country name for an AWStats domain id (a country code or a top-level domain like "com").
export function country(id, fallback) {
  const code = id === 'uk' ? 'GB' : String(id).toUpperCase();
  if (/^[A-Z]{2}$/.test(code) && cn) { const name = cn.of(code); if (name) return name; }
  return id === 'ip' ? t('Unknown (IP address only)') : fallback || id;
}

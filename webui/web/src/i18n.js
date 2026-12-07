// Interface text and formats. The English text is the key; a translation maps it to its own text.
// Placeholders like {count} are filled from vars.
const dicts = import.meta.glob('./locales/*.json', { eager: true, import: 'default' });

// code: language selector and locales/<code>.json; intl: BCP 47 tag for <html lang>, numbers and dates
// (English uses day/month/year, 24 h; Arabic keeps Western digits like the charts); dir: text direction.
export const LANGS = [
  { code: 'en', intl: 'en-GB', name: 'English' },
  { code: 'de', intl: 'de-DE', name: 'Deutsch' },
  { code: 'ru', intl: 'ru-RU', name: 'Русский' },
  { code: 'es', intl: 'es-ES', name: 'Español' },
  { code: 'fr', intl: 'fr-FR', name: 'Français' },
  { code: 'pt', intl: 'pt-PT', name: 'Português' },
  { code: 'nl', intl: 'nl-NL', name: 'Nederlands' },
  { code: 'da', intl: 'da-DK', name: 'Dansk' },
  { code: 'pl', intl: 'pl-PL', name: 'Polski' },
  { code: 'pt-br', intl: 'pt-BR', name: 'Português (Brasil)' },
  { code: 'sr', intl: 'sr-Cyrl-RS', name: 'Српски' },
  { code: 'zh-tw', intl: 'zh-TW', name: '繁體中文' },
  { code: 'zh-cn', intl: 'zh-CN', name: '简体中文' },
  { code: 'ja', intl: 'ja-JP', name: '日本語' },
  { code: 'ko', intl: 'ko-KR', name: '한국어' },
  { code: 'ar', intl: 'ar-u-nu-latn', name: 'العربية', dir: 'rtl' },
  { code: 'tr', intl: 'tr-TR', name: 'Türkçe' },
  { code: 'it', intl: 'it-IT', name: 'Italiano' },
  { code: 'uk', intl: 'uk-UA', name: 'Українська' },
  { code: 'cs', intl: 'cs-CZ', name: 'Čeština' },
  { code: 'sv', intl: 'sv-SE', name: 'Svenska' },
].map(l => ({ ...l, dict: dicts[`./locales/${l.code}.json`] || {} }));

// Browser language tags like "pt-BR", "zh-Hant-HK" or "de-AT" to one of ours.
export function match(tag) {
  const t = String(tag).toLowerCase();
  const zh = t.startsWith('zh') && (/-(hant|tw|hk|mo)\b/.test(t) ? 'zh-tw' : 'zh-cn');
  return LANGS.find(l => l.code === t) || LANGS.find(l => l.code === zh) || LANGS.find(l => l.code === t.split('-')[0]);
}

const saved = (() => { try { return localStorage.getItem('lang'); } catch { return null; } })();
let lang = LANGS.find(l => l.code === saved) || (navigator.languages || []).map(match).find(Boolean) || LANGS[0];
let nf, cn;
function apply() {
  document.documentElement.lang = lang.intl;
  document.documentElement.dir = lang.dir || 'ltr';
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
// Right-to-left text would show "12.5 MB" as "MB 12.5": keep a number with its unit together.
const iso = s => (lang.dir === 'rtl' ? `\u2066${s}\u2069` : s);
export const pct = (v, total) => (total ? iso(`${(100 * (v || 0) / total).toLocaleString(lang.intl, { maximumFractionDigits: 1, minimumFractionDigits: 1 })} %`) : '');
export function bytes(v) {
  if (!v) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  const out = `${v.toLocaleString(lang.intl, { maximumFractionDigits: i ? 2 : 0 })} ${u[i]}`;
  return iso(out);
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

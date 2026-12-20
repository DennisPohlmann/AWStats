// Flags, operating system and browser icons.
// Flags: flag-icons (MIT). Brand icons: simple-icons (CC0); brands it does not carry get a letter badge.
import {
  siAndroid, siApple, siBlackberry, siCentos, siCurl, siDebian, siFedora, siFirefoxbrowser, siFreebsd, siGentoo, siGnome, siGnu,
  siGo, siGooglechrome, siItunes, siJetbrains, siKde, siLg, siLinux, siMotorola, siNetbsd, siNokia, siOpenbsd, siOpensuse, siOpera,
  siPerl, siPhp, siPlaystation, siPython, siRedhat, siRss, siRuby, siSafari, siSamsung, siSony, siUbuntu, siVivaldi, siVodafone, siWinamp,
} from 'simple-icons';

const flagUrls = import.meta.glob('../../node_modules/flag-icons/flags/4x3/*.svg', { eager: true, query: '?url', import: 'default' });
// key: the file name (de, gb-sct, pt-20); a pattern on it stopped the whole interface when flag-icons added digits
const flags = Object.fromEntries(Object.entries(flagUrls).map(([p, url]) => [p.split('/').pop().slice(0, -4), url]));

export const flagUrl = id => flags[id === 'uk' ? 'gb' : String(id).toLowerCase()];

export function Flag({ id }) {
  const url = flagUrl(id);
  if (url) return <img className="flag" src={url} alt="" />;
  if (id === 'ip') return <span className="flag none" aria-hidden="true">?</span>;
  return <span className="flag none" aria-hidden="true"><span className="ico ico-globe" /></span>;
}

// Four panes, drawn here: simple-icons does not carry Microsoft logos.
const windows = { hex: '0078D4', path: 'M1 1h10.4v10.4H1zM12.6 1H23v10.4H12.6zM1 12.6h10.4V23H1zM12.6 12.6H23V23H12.6z' };

const OS = [
  [/^win/, windows], [/^(mac|ios)/, siApple], [/^(linux)?android/, siAndroid], [/^linuxubuntu/, siUbuntu], [/^linuxdebian/, siDebian],
  [/^linuxfedora/, siFedora], [/^linuxredhat/, siRedhat], [/^linuxcentos/, siCentos], [/^linuxsuse/, siOpensuse], [/^linuxgentoo/, siGentoo],
  [/^linux/, siLinux], [/^(bsd(k)?)?freebsd/, siFreebsd], [/^(bsd)?openbsd/, siOpenbsd], [/^(bsd)?netbsd/, siNetbsd], [/^bsd/, siFreebsd],
  [/^blackberry/, siBlackberry], [/^symbian/, siNokia], [/^psp/, siPlaystation], [/^gnu/, siGnu],
];
const BROWSER = [
  [/^chrome/, siGooglechrome], [/^(firefox|firebird|phoenix|iceweasel|minefield|granparadiso|bonecho)/, siFirefoxbrowser], [/^safari/, siSafari],
  [/^opera/, siOpera], [/^samsung/, siSamsung], [/^vivaldi/, siVivaldi], [/^curl/, siCurl], [/^wget/, siGnu], [/^(python|urllib)/, siPython],
  [/^go[-_]http/, siGo], [/^php/, siPhp], [/^(lwp|libwww)/, siPerl], [/^ruby/, siRuby], [/^konqueror/, siKde], [/^(epiphany|gnome)/, siGnome],
  [/^itunes/, siItunes], [/^(applesyndication|iphone)/, siApple], [/^android/, siAndroid], [/^blackberry/, siBlackberry], [/^nokia/, siNokia],
  [/^(sonyericsson|sony)/, siSony], [/^lg-/, siLg], [/^mot-/, siMotorola], [/^vodafone/, siVodafone], [/^winamp/, siWinamp], [/^jetbrains/, siJetbrains],
  [/rss|feed|news|syndi|reader/, siRss], [/^(msie|edge|mspie|windows-media)/, null],
];

function Glyph({ icon, name }) {
  if (!icon) return <span className="glyph letter" aria-hidden="true">{String(name || '?').trim()[0]?.toUpperCase()}</span>;
  // near-black brand colours (Apple, Linux, …) would vanish in dark mode: those follow the text colour
  const dark = parseInt(icon.hex.slice(0, 2), 16) + parseInt(icon.hex.slice(2, 4), 16) + parseInt(icon.hex.slice(4, 6), 16) < 120;
  return (
    <span className="glyph" aria-hidden="true">
      <svg viewBox="0 0 24 24"><path d={icon.path} fill={dark ? 'currentColor' : `#${icon.hex}`} /></svg>
    </span>
  );
}
const find = (list, id) => list.find(([re]) => re.test(String(id).toLowerCase()))?.[1] ?? null;
export const OsIcon = ({ id, name }) => <Glyph icon={find(OS, id)} name={name} />;
export const BrowserIcon = ({ id, name }) => <Glyph icon={find(BROWSER, id)} name={name} />;

# Accessibility

The web interface in `webui/` should be usable by everyone, including people
who use a keyboard instead of a mouse, a screen reader, zoom or a high
contrast setting, and on small phone screens.

## Goals

- Work in current desktop and mobile browsers, from about 360 px wide, on
  phones and tablets with touch-sized controls and without zooming in.
- Follow the [Web Content Accessibility Guidelines (WCAG) 2.2](https://www.w3.org/TR/WCAG22/)
  at level AA: enough color contrast in light and dark mode, a visible
  keyboard focus, labelled controls, and no content that works only on hover.
- Sortable tables: each column header is a button that works with the
  keyboard, and the sorted column carries `aria-sort`, so screen readers
  announce the order.
- Loading: a slow load is announced through a `role="status"` region
  ("Loading data …" in the interface language), and the part being
  replaced carries `aria-busy`. With reduced motion the placeholder bars
  and the spinner ring do not move.
- Motion: icons that change (theme, link copied), the share rings and the
  notices slide or turn in only without reduced motion; notices are read
  out through a `role="status"` region. The summary numbers count up (for
  0.8 seconds) only without reduced motion, and the hover effects of
  tiles, charts and table bars are only decoration: they stay off on touch
  devices and with reduced motion. The map tooltip names the country and
  its value, which the countries table also shows.
- Icon buttons (menu, close, period steps, copy link, theme) carry an
  `aria-label` that names what they do, and the theme button names the
  current theme. Opening the menu drawer moves the focus to its close
  button, and closing it gives the focus back to the menu button.
- Site picker and language menu: the button opens a list with a search
  field (a `combobox` with a `listbox`) that takes the focus. Typing
  filters the list, the arrow keys move through the matches, Enter picks
  one, Escape closes the list and gives the focus back to the button; an
  empty result is announced through a `role="status"` region.
- Charts never carry information alone: every chart has a table with the same
  values, and colors are not the only way to tell series apart.

The interface has not had a formal accessibility audit.

## Reporting a problem

Accessibility problems are bugs. Please open a
[bug report](https://github.com/DennisPohlmann/AWStats/issues/new?template=bug_report.yml) and tell us:

- the report or page and the period you looked at;
- the browser, the operating system and the assistive technology you use
  (for example NVDA, VoiceOver or TalkBack), with versions;
- what you expected and what happened.

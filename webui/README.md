# AWStats web interface

A modern web interface for AWStats. The updater (`cmd/awstats`, or
`awstats.pl` as before) writes the data files; the interface reads them (`awstatsMMYYYY.<site>.txt`) directly, so
existing history works without any migration and no extra database is needed.

```
web server logs ──► awstats -config=<site> (cron)        ──► data files ──► Node.js server (API + web UI)
                                                                  ▲
                    raw logs (also .gz) ── only for the IP detail search ┘
```

Screenshots of the interface, the API reference and the MCP server: [README.md](../README.md#screenshots).

## Features

The interface has every report of the classic AWStats page, in the same
order and in a menu on the left like the classic one, with a fresh design and
clearer names for the menu groups and reports:

- **Summary:** reported period, first and last visit, unique visitors, visits, pages, hits and bandwidth with the per-visit ratios, and the "not viewed" traffic (robots, worms, special status codes) with a small ring showing its share of all traffic.
- **Over time:** monthly history (always the whole year; for more than one year one row per year that opens to its months), days of month, days of week and hours, each as chart and table.
- **Visitors:** countries with flags and a world map shaded by visitors (pale yellow for few, dark red for the most, in both themes) with +/- zoom buttons; hovering a country shows its flag, its name in the interface language and its value (0 for countries without visits); a switch hides the map for the table only (full list; cities when the updater has an IP geolocation database, see [IP geolocation](../README.md#ip-geolocation), and regions and cities from the GeoIP plugins of `awstats.pl`), hosts (full list, last visit, unresolved IP addresses), authenticated users, robots and spiders, and worms and mail senders/receivers when the data has them.
- **Content:** visit duration, request size and request time (when recorded), file types, downloads, pages (full list, entry pages, exit pages).
- **Technology:** operating systems and browsers grouped into families with icons (versions, unknown user agents), screen sizes.
- **Traffic sources:** channels (direct access, search engines, other websites, pages of the same site) with the top search engines and referring sites, search terms as phrases and keywords (each with its full list).
- **More:** compression, miscellaneous, HTTP status codes and the pages behind 404 (and 400/403 when they occur), clusters.
- **Hosts in detail:** a click on a host shows its monthly values from AWStats and every single request from the raw logs, rotated `.gz` files included.
- **Forecast:** Holt-Winters with trend and weekly pattern, 14, 30 or 90 days ahead, with a 95 % band.
- Every table, the full lists included, sorts by a click on a column header (or Enter/Space on it): numbers start with the largest, text from A to Z, and a second click turns the order; an arrow marks the sorted column. Full lists are sorted on the server, so the order covers every entry, not just the page shown; there, countries sort by their English name.
- Periods are picked like Grafana's time picker: first Month, Year or Custom range (a segmented switch), then a quick range (current month, last month, last 3 or 12 months; current year, last 3 years, all time), a single month or year, or any from–to range of months. Quick ranges follow the calendar, so a bookmarked "last 3 months" stays relative (`?period=3m`). Arrow buttons beside it step to the month or year just before or after the shown period. Every page and report has its own URL (`?view=…`, `#…`); a button in the header copies it, and a short notice confirms it (copying needs HTTPS or localhost).
- While data loads for longer than a moment (long periods, All sites, full lists, the log search), grey placeholder bars that slowly "breathe" stand in for content that is not there yet, and a reload (other period, site or filter) keeps the old values dimmed and breathing the same way until the new ones are in; a small spinner ring next to the period picker or the list filter shows that it is working. Fast answers show none of this, so nothing flickers.
- 21 languages (the browser language decides, the language menu in the header overrides it and lists every language in its own name and in the current language, with a search field; Arabic is laid out right to left, and browsers do not offer to machine-translate the page), light and dark mode (a header button switches between light and dark; the device setting picks the start), phone and tablet layout (menu as a drawer with its own close button, tables that scroll sideways under a fixed first column, touch-sized controls).
- Several sites: every config with data files shows up in the site selector, which with more than one site is the page title in the header; its search field filters the sites as you type, so long lists stay quick to use. "All sites" sums the reports of every site and is shown until another site is picked (see [All sites](#all-sites)).
- Motion: the summary numbers count up on the first load and run from the old to the new value when the site or period changes; summary tiles lift and take on their metric color on hover, chart columns and donut segments stand out while the others fade, and the bars in table rows grow on row hover. With reduced motion the numbers show their final value at once, and on touch devices or with reduced motion the hover effects stay off.
- **API:** the read-only JSON API behind the interface, described as OpenAPI 3.1 and browsable at `/api` (see [API](#api)).
- **MCP server:** lets an AI assistant such as Claude query the statistics (see [MCP server](#mcp-server)); on by default, without personal data.

Labels (browsers, operating systems and their families, robots, search
engines, countries, HTTP codes, file types) come from the AWStats tables in
`cmd/awstats/lib.json`, exported to `server/labels.json` with
`node tools/export-labels.js > server/labels.json`. Country names are
translated by the browser (`Intl.DisplayNames`). The world map
(`web/src/world.json`) is made from Natural Earth with
`node tools/build-world-map.js > web/src/world.json`.

### Icons

Interface icons (menu groups, arrows, sort order, the placeholder for a
country without a flag) are small WebP images in `web/src/img/`, used as a
CSS mask so they take the text colour of the light or dark theme. The
interface uses no emoji or symbol characters as icons, because every font
draws them differently; `npm test` fails when one comes back.

### Translations

The interface text is English in the code (`t('…')`); a translation is a
file `web/src/locales/<lang>.json` that maps each English text to its own,
listed in `LANGS` in `web/src/i18n.js` with its own name, its locale for
numbers and dates and, for a right-to-left language, `dir: 'rtl'`. `npm test`
fails when a translation misses a text, keeps one the interface no longer uses,
or a language in the menu has no file.

Texts use the common terms of web analytics (unique visitors, entry pages,
channels, search terms) rather than literal translations of the English; as
the English text is the key, changing it means renaming the key in every
translation.

Languages: English, Deutsch, Русский, Español, Français, Português, Nederlands,
Dansk, Polski, Português (Brasil), Српски, 繁體中文, 简体中文, 日本語, 한국어,
العربية, Türkçe, Italiano, Українська, Čeština, Svenska. Labels the server
takes from the AWStats tables (operating systems, browsers, file types, HTTP
status texts, duration and size ranges) stay English.

## Requirements

- **Node.js 22.12 or newer.** The server itself has no npm dependencies; npm is only needed to build the interface.
- **The updater** (`cmd/awstats`, also in the container image) or `awstats.pl` to create the data files.

## Running it in a container

The image contains only the web interface. Mount your existing AWStats data
directory (the `DirData` of your configs) read-only:

```sh
docker run -d --name awstats -p 127.0.0.1:3000:3000 \
  -v /var/lib/awstats:/var/lib/awstats:ro \
  ghcr.io/dennispohlmann/awstats:latest
# -> http://127.0.0.1:3000
```

or, from the repository root, `docker compose up -d web` (see
`docker-compose.yml`, which also has the updater; `AWSTATS_DATA=/path/to/data` picks another directory).
For the IP search, also mount the configs at `/etc/awstats` and the logs at
the path their `LogFile` names. The container listens on all interfaces
inside the container; the port mapping above keeps it on the host's
loopback, ready for a reverse proxy. `GET /healthz` answers `ok` while the
data directory is readable.

Images: `edge` follows `main`, releases are tagged `<version>`,
`<major>.<minor>` and `latest`. Every week `edge` and the latest release are
rebuilt; the latest release is rebuilt from its tag with the Dockerfile of
`main`, so both get the current Debian, Go and Node.js fixes. The image is
distroless: only Node.js, CA certificates and time zone data, no shell,
package manager, `wget` or `curl`.

## Running it without a container

Each release has the built interface as `awstats-web-<version>.tar.gz`
(`server/` and `web/dist/`, no npm needed):

```sh
mkdir -p /opt/awstats-webui
tar xzf awstats-web-<version>.tar.gz --strip-components=1 -C /opt/awstats-webui
AWSTATS_DATA_DIR=/var/lib/awstats node /opt/awstats-webui/server/index.js
```

Or from the repository:

```sh
cd webui
npm ci
npm run build            # builds the interface into web/dist
AWSTATS_DATA_DIR=/var/lib/awstats AWSTATS_CONF_DIR=/etc/awstats npm start
# -> http://127.0.0.1:3000
```

| Variable | Default | Meaning |
|---|---|---|
| `AWSTATS_DATA_DIR` | `testdata/data` | Directory with the data files (`DirData` of the AWStats config). It is only read, never written. |
| `AWSTATS_CONF_DIR` | `/etc/awstats` | Directory with `awstats.<site>.conf`; `LogFile` is read from there for the IP search. |
| `AWSTATS_LOG_FILES` | – | Optional: comma-separated log files for the IP search, when `LogFile` is a pipe or uses `%YYYY` tags. |
| `AWSTATS_CACHE_MB` | `256` | Memory for merged report data of recent periods. Data files are read from disk per request and not kept, so memory stays bounded however many files there are; a repeated period is answered from this cache. |
| `AWSTATS_CACHE_DIR` | system temp folder, `awstats-years` | Where months that are over are kept merged per year (per site and for all sites), gzipped, about a third of the data files' size. Built in the background after the start and checked hourly, so long periods such as all sites over all years read a few year files instead of every month; a year whose data files changed is read from the data files until it is built again. Keep it on a volume to skip the rebuild after a new container, and in a folder only this server can write. |
| `PORT` / `HOST` | `3000` / `127.0.0.1` | Listen address. |
| `AWSTATS_WEBUI` | `true` | `false` switches the web interface off (the API can stay on). |
| `AWSTATS_API` | `true` | `false` switches the API off, and with it the web interface and the API docs, which need it. |
| `AWSTATS_API_DOCS` | `true` | `false` switches the API reference `/api` and `/api/openapi.json` off. |
| `AWSTATS_MCP` | `true` | `false` switches the MCP endpoint `/mcp` off. It works without the API. |
| `AWSTATS_MCP_TOKEN` | – | Optional: `/mcp` then requires `Authorization: Bearer <token>`. |
| `AWSTATS_MCP_TOKEN_FILE` | – | The same token read from a file, e.g. a Docker or Podman secret (preferred over the variable). |
| `AWSTATS_MCP_PROTOCOL_VERSIONS` | `2026-07-28,2025-11-25,2025-06-18` | MCP protocol revisions the server serves; nothing older than `2025-06-18` is possible. |
| `AWSTATS_MCP_ALLOWED_ORIGINS` | – | Comma-separated browser origins allowed to call `/mcp`, e.g. `https://app.example.com`; besides them only `localhost`. |
| `AWSTATS_MCP_PERSONAL_DATA` | `false` | `true` lets the MCP tools return hosts, user names and mail addresses (`lookup_host`, sections `VISITOR`, `LOGIN`, `EMAILSENDER`, `EMAILRECEIVER`). |
| `AWSTATS_MCP_MAX_RESULT` | `524288` | Largest tool result in bytes; larger ones are refused with a hint to narrow the request. |
| `AWSTATS_RATE_LIMIT` | `300` | Requests a minute to `/api` and `/mcp` per user (basic auth user or valid MCP bearer token, else address); more get 429. `0` switches it off. |
| `AWSTATS_AUDIT_LOG` | `true` | One JSON line per API and MCP request on stderr (see [Security](#security)). |
| `AWSTATS_ALLOWED_HOSTS` | – | Comma-separated host names the API answers to, besides `localhost` and IP addresses, e.g. `stats.example.com`. Other `Host` headers get 403, which blocks DNS rebinding. |

### Behind a reverse proxy

The interface shows IP addresses and single requests, which is personal data.
The server therefore listens on `127.0.0.1` by default. Publish it only through
a reverse proxy with authentication, either on its own host name or under a
path prefix such as `/stats` (the interface loads its assets and `api/...`
relative to the page URL). Under a prefix the
interface is at the prefix itself, without a trailing slash: opened as
`/stats`, a small script in the page points relative URLs into `/stats/`.

nginx:

```nginx
server {
    server_name stats.example.com;
    location / {
        auth_basic "Statistics";
        auth_basic_user_file /etc/nginx/htpasswd-stats;
        proxy_pass http://127.0.0.1:3000;
    }
}
```

nginx sends `127.0.0.1:3000` as `Host` here, so nothing else is needed.

Under a path prefix on an existing nginx server, pass the path on unchanged;
the server finds its routes after any prefix by itself, serves the interface
at `/stats` and redirects `/stats/` to `/stats`. Any prefix works the same
way. The client's `Host` is passed on, so set `AWSTATS_ALLOWED_HOSTS`:

```nginx
location /stats {
    auth_basic "Statistics";
    auth_basic_user_file /etc/nginx/htpasswd-stats;
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Leave the trailing slash off `proxy_pass` here: with `proxy_pass
http://127.0.0.1:3000/;` nginx sends `/stats/?site=x` as `//?site=x`. The
server serves such paths like `/?site=x`, but the prefix is then lost.

HAProxy passes the client's `Host` header on, so set
`AWSTATS_ALLOWED_HOSTS=stats.example.com` (in the container with
`-e AWSTATS_ALLOWED_HOSTS=stats.example.com`):

```haproxy
userlist stats_users
    user admin password <crypt(3) hash, e.g. from: mkpasswd -m sha-512>

frontend https
    bind :443 ssl crt /etc/haproxy/certs/
    acl is_stats hdr(host) -i stats.example.com
    http-request auth realm Statistics if is_stats !{ http_auth(stats_users) }
    use_backend stats if is_stats

backend stats
    server webui 127.0.0.1:3000 check
```

A systemd unit for running it without a container:

```ini
[Service]
ExecStart=/usr/bin/node /opt/awstats-webui/server/index.js
Environment=AWSTATS_DATA_DIR=/var/lib/awstats AWSTATS_CONF_DIR=/etc/awstats
User=www-data
Restart=on-failure
```

The user needs read access to the data files and, for the IP search, to the
logs (often `root:adm`). Unreadable log files are skipped and named in the
interface.

## API

The interface reads everything through a JSON API under `api/`, and scripts
can use it the same way. The versioned base is `api/v1/` (`api/` answers the
same, the interface uses it). It only reads (GET and HEAD; other methods get
405), has no login of its own and sits behind the same reverse proxy and login
as the interface; under a path prefix it is at `/stats/api/v1/...`. Each
endpoint takes only its own query parameters, each once and in its format;
anything else gets 400.

Every endpoint of a site takes a period like the time picker of the
interface: `period=` `cm` (current month), `lm` (last month), `3m`, `12m`,
`cy` (current year), `3y`, `all`, `y2026`, `m202610` or `r202601-202606`, or
`from=` and `to=` months (`YYYYMM`), not both. Without one it is the newest
month with data; the forecast and the host detail then use the whole
history. Answers name the months they cover in `period`.

The site `*` is all sites together (`api/v1/*/summary?period=3m`); see [All sites](#all-sites).

| Endpoint | Returns |
|---|---|
| `GET api/v1/sites` | Sites and the months (`YYYYMM`) each has data for |
| `GET api/v1/<site>/summary?period=` | Totals, monthly history and every data file section of the period (lists cut to their top 100) |
| `GET api/v1/<site>/reports?period=` | The reports of the interface for the period, with their row counts |
| `GET api/v1/<site>/report/<view>?period=&q=&sort=&order=&offset=&limit=` | One report as the interface shows it, with shares in percent, filtered, sorted and paged |
| `GET api/v1/<site>/list/<SECTION>?period=&q=&only=ip&sort=&order=&offset=&limit=` | One raw data file section in full, e.g. `DOMAIN`, `SIDER`, `BROWSER` |
| `GET api/v1/<site>/ip/<host>?period=` | One host: its monthly values and its requests from the raw logs |
| `GET api/v1/<site>/forecast?period=&metric=&days=` | Daily forecast with a 95 % band |

`sort=` names any column of the rows (numbers sort by value, text alphabetically), `order=asc` or `desc` (the default) its direction.

The views of `report/<view>` are the ids of the interface (`?view=…`):
`month`, `daysofmonth`, `daysofweek`, `hours`; `countries`, `regions`,
`cities`, `visitors`, `lasthosts`, `unknownip`, `logins`, `lastlogins`,
`robots`, `lastrobots`, `worms`, `emailsenders`, `emailreceivers`; `sessions`,
`filesizes`, `requesttimes`, `filetypes`, `compression`, `downloads`, `urls`,
`urlentry`, `urlexit`, `os`, `osdetail`, `unknownos`, `browsers`,
`browserdetail`, `unknownbrowser`, `screensizes`; `referer`, `refererse`,
`refererpages`, `keyphrases`, `keywords`; `misc`, `errors`, `errors404` (and
`errorsNNN` for other codes), `clusters`. Operating systems and browsers come
grouped into families like in the interface (`osdetail`, `browserdetail` for
the versions), days of week as averages.

```sh
curl -u admin 'https://stats.example.com/api/v1/example.com/report/browsers?period=3m'
curl -u admin 'https://stats.example.com/api/v1/example.com/report/countries?period=y2026&limit=10'
```

The full description is the OpenAPI 3.1 document at `api/openapi.json`
([`server/openapi.json`](server/openapi.json)); `/api` shows it with
[Scalar](https://github.com/scalar/scalar), including a "Test request" button.
The page is part of the built interface and loads nothing from other servers
(no fonts, telemetry, request proxy or AI agent of Scalar). `AWSTATS_API_DOCS=false`
switches both off, `AWSTATS_API=false` the whole API; the interface needs the
API, so it goes off with it.

## All sites

"All sites" in the site selector in the page title, the site `*` in the API and the MCP tools,
sums the reports of every site month by month: visits, pages, hits,
bandwidth, countries, pages, browsers and every other list add up, rows
with the same key (the same country, browser, URL ...) become one row, and the
period covers the months of all sites. AWStats stores the URLs of pages
as paths without the host name, so the same path on two sites (`/`) becomes
one row.

Unique visitors cannot be added up exactly, because a visitor of two sites
counts once in each. The summary therefore shows the sum of the sites as an
upper bound (`≤`), as it does for more than one month, and the monthly history
shows the sum per month. The hosts report counts every host once over all
sites (`DistinctHosts`). The host detail lists the site of every month, and its
log search reads the logs of every site.

## MCP server

The [Model Context Protocol](https://modelcontextprotocol.io) server lets an AI
assistant query the statistics with read-only tools:

| Tool | Does |
|---|---|
| `list_sites` | Sites and their months |
| `get_summary` | Totals and monthly history of a period |
| `list_views` | The reports of the interface for a period |
| `get_view` | One report as the interface shows it (countries, browsers, days of week, origins, status codes, ...), with shares, sorted, filtered and paged |
| `get_report` | One raw data file section, sorted, filtered and paged |
| `lookup_host` | One host: monthly values and its newest 100 requests from the raw logs (only with `AWSTATS_MCP_PERSONAL_DATA=true`) |
| `get_forecast` | Daily forecast of visits, pages, hits or bandwidth |

Every tool with a period takes `period` (as the API) or `from` and `to`, and
`site` can be `*` for all sites together.
Every argument is checked (types, ranges, `YYYYMM`, section and host names)
before a tool runs, and the tools only read. The assistant's provider receives
every answer, so personal data stays out by default: `lookup_host` and the
sections and views with hosts, user names and mail addresses only come with
`AWSTATS_MCP_PERSONAL_DATA=true`. Results are capped at
`AWSTATS_MCP_MAX_RESULT` bytes.

It speaks MCP over two transports, both without an SDK or extra dependency:

- **stdio:** `node server/mcp.js`, in the container
  `docker exec -i awstats node server/mcp.js`. It needs no setting and no
  open port; access is whoever may run the command. With Claude Code on
  another machine, over SSH:

  ```sh
  claude mcp add awstats -- ssh stats-host docker exec -i awstats node server/mcp.js
  ```

- **Streamable HTTP** at `POST /mcp`, on unless `AWSTATS_MCP=false`
  (stateless: no sessions, no resumable streams, JSON answers; GET and
  DELETE get 405). It checks `Host` like the API, refuses any `Origin` other
  than `localhost` and `AWSTATS_MCP_ALLOWED_ORIGINS`, requires the
  `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers to match the
  request and, with a token set, refuses requests without it. Prefer stdio
  where it fits. Behind the reverse proxy with basic auth from above:

  ```sh
  claude mcp add --transport http awstats https://stats.example.com/mcp \
    --header "Authorization: Basic $(printf 'admin:password' | base64)"
  ```

  With a token instead of the proxy login (a client that cannot send basic
  auth), give `/mcp` its own nginx location without `auth_basic`; an exact
  location wins over the `/stats` one:

  ```nginx
  location = /stats/mcp {
      proxy_pass http://127.0.0.1:3000/mcp;
  }
  ```

  and run the container with the token as a secret,
  e.g. `openssl rand -hex 32 | podman secret create awstats-mcp-token -` and
  `--secret awstats-mcp-token -e AWSTATS_MCP_TOKEN_FILE=/run/secrets/awstats-mcp-token`
  (or `-e AWSTATS_MCP_TOKEN=...`), then
  `claude mcp add --transport http awstats https://stats.example.com/stats/mcp --header "Authorization: Bearer <token>"`.

Protocol versions: the stateless `2026-07-28` (`server/discover`) and, with the
`initialize` handshake, `2025-11-25` and `2025-06-18`; `AWSTATS_MCP_PROTOCOL_VERSIONS`
narrows that list, e.g. to `2026-07-28` once all clients speak it. A request with
another version, without one, or whose header and body disagree is refused with
400. Over stdio the version agreed by `initialize` holds for the connection;
over HTTP every request names it.

## Security

The API and the MCP server follow the
[CIS API Security Guide 1.0.0](https://www.cisecurity.org/) and the
[CIS MCP Server Benchmark 1.0.0](https://www.cisecurity.org/) where the
server itself can meet them; the rest is the job of the reverse proxy and the
container:

| Control | Where |
|---|---|
| TLS 1.2 or 1.3 only, HTTP redirected, login (basic auth or OIDC) | Reverse proxy (see [Behind a reverse proxy](#behind-a-reverse-proxy)) |
| Read-only API, documented as OpenAPI, versioned (`api/v1`) | Server |
| Strict input checks: known parameters only, formats and ranges, path segments | Server (API and MCP) |
| Malformed request paths: leading slashes collapse to one (`//x` is `/x`, never a host), an unreadable path gets 400, an unexpected error 500; a request never ends the process | Server |
| `Host` check (DNS rebinding), `Origin` allowlist for `/mcp` | Server |
| MCP protocol version allowlist (not below `2025-06-18`), header and body must agree, JSON-RPC ids not null and not reused while in flight | Server |
| No sessions, no resumable streams; GET and DELETE on `/mcp` get 405 | Server |
| Personal data kept from the AI provider unless switched on | Server (`AWSTATS_MCP_PERSONAL_DATA`) |
| Request body limit (1 MB), result limit, rate limit per user | Server; add `client_max_body_size 1m;` and `limit_req` in nginx as a second layer |
| `Cache-Control: no-store` for data, `nosniff`, `Referrer-Policy`, Content Security Policy and `frame-ancestors 'none'` for the pages | Server |
| Audit log: one JSON line per request on stderr with an ISO 8601 time (never going back), event, method, route or tool, status or outcome, duration and user; for MCP also the JSON-RPC id, protocol version and the client and server name and version. Argument values and the host of `api/.../ip/<host>` are left out. | Server; ship stderr (`docker logs`, journald) to your log store |
| Token from a secret file instead of the environment | `AWSTATS_MCP_TOKEN_FILE` |
| Non-root user, read-only root file system, no capabilities, no new privileges, data mounted read-only | Container (`docker-compose.yml`, `podman run --read-only --cap-drop=ALL --security-opt=no-new-privileges`) |

Not covered by the server: OAuth 2.1 / OIDC with short-lived tokens for `/mcp`
(CIS MCP 3.1.2). The bearer token is a static secret; for remote access use
stdio over SSH, or a proxy that does OIDC (for example oauth2-proxy) in front
of `/mcp`.

## Development and tests

```sh
cd webui
sh testdata/build.sh                      # test logs (Apache + nginx) and data files made with the Go updater (needs Go)
npm test                                  # reader, API, MCP server, IP search, forecast, translations and icons
npm start & npm run dev                   # Vite dev server with a proxy to the API
```

## Known limits

- Only text data files are read; XML data files (`BuildHistoryFormat=xml`) are not supported.
- AWStats keeps unique visitors per month only. For periods longer than a month the interface shows the number of distinct hosts/IPs instead.
- AWStats does not store visits per hour, so the hour chart shows pages, hits or bandwidth.
- The IP detail search reads the raw logs on every request and shows the newest 2,000 matches, so it takes a while on very large logs.
- Structured fields in the IP search are only parsed for the "combined" format (Apache/nginx); other formats are shown as raw lines.

# AWStats web interface

A modern web interface for AWStats. The updater (`cmd/awstats`, or
`awstats.pl` as before) writes the data files; the interface reads them (`awstatsMMYYYY.<site>.txt`) directly, so
existing history works without any migration and no extra database is needed.

```
web server logs ──► awstats -config=<site> (cron)        ──► data files ──► Node.js server (API + web UI)
                                                                  ▲
                    raw logs (also .gz) ── only for the IP detail search ┘
```

## Features

The interface has every report of the classic AWStats page, in the same
order and under the same menu on the left, with a fresh design:

- **Summary:** reported period, first and last visit, unique visitors, visits, pages, hits and bandwidth with the per-visit ratios, and the "not viewed" traffic (robots, worms, special status codes).
- **When:** monthly history (always the whole year), days of month, days of week and hours, each as chart and table.
- **Who:** countries with flags and a world map shaded by visitors (full list; cities when the updater has an IP geolocation database, see [IP geolocation](../README.md#ip-geolocation), and regions and cities from the GeoIP plugins of `awstats.pl`), hosts (full list, last visit, unresolved IP addresses), authenticated users, robots/spiders, and worms and mail senders/receivers when the data has them.
- **Navigation:** visits duration, request size and request time (when recorded), file types, downloads, pages-URL (full list, entry, exit), operating systems and browsers grouped into families with icons (versions, unknown user agents), screen sizes.
- **Referrers:** origin with the top referring search engines and sites, search keyphrases and keywords (each with its full list).
- **Others:** web compression, miscellaneous, HTTP status codes and the pages behind 404 (and 400/403 when they occur), clusters.
- **Hosts in detail:** a click on a host shows its monthly values from AWStats and every single request from the raw logs, rotated `.gz` files included.
- **Forecast:** Holt-Winters with trend and weekly pattern, 14, 30 or 90 days ahead, with a 95 % band.
- Periods: current month, last 3 or 12 months, all time, single years and months. Every page and report has its own URL (`?view=…`, `#…`).
- English and German (the browser language decides, the switch in the header overrides it), light and dark mode, phone layout.
- Several sites: every config with data files shows up in the site selector.
- **API:** the read-only JSON API behind the interface, described as OpenAPI 3.1 and browsable at `/api-docs` (see [API](#api)).
- **MCP server:** lets an AI assistant such as Claude query the statistics (see [MCP server](#mcp-server)); off by default.

Labels (browsers, operating systems and their families, robots, search
engines, countries, HTTP codes, file types) come from the AWStats tables in
`cmd/awstats/lib.json`, exported to `server/labels.json` with
`node tools/export-labels.js > server/labels.json`. Country names are
translated by the browser (`Intl.DisplayNames`). The world map
(`web/src/world.json`) is made from Natural Earth with
`node tools/build-world-map.js > web/src/world.json`.

### Translations

The interface text is English in the code (`t('…')`); a translation is a
file `web/src/locales/<lang>.json` that maps each English text to its own,
registered in `web/src/i18n.js`. `npm test` fails when a translation misses a
text or keeps one the interface no longer uses.

## Requirements

- **Node.js 20 or newer.** The server itself has no npm dependencies; npm is only needed to build the interface.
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
`<major>.<minor>` and `latest`.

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
| `PORT` / `HOST` | `3000` / `127.0.0.1` | Listen address. |
| `AWSTATS_WEBUI` | `true` | `false` switches the web interface off (the API can stay on). |
| `AWSTATS_API` | `true` | `false` switches the API off, and with it the web interface and the API docs, which need it. |
| `AWSTATS_API_DOCS` | `true` | `false` switches the API reference `/api-docs` and `/api/openapi.json` off. |
| `AWSTATS_MCP` | `false` | `true` switches the MCP endpoint `/mcp` on. It works without the API. |
| `AWSTATS_MCP_TOKEN` | – | Optional: `/mcp` then requires `Authorization: Bearer <token>`. |
| `AWSTATS_ALLOWED_HOSTS` | – | Comma-separated host names the API answers to, besides `localhost` and IP addresses, e.g. `stats.example.com`. Other `Host` headers get 403, which blocks DNS rebinding. |

### Behind a reverse proxy

The interface shows IP addresses and single requests, which is personal data.
The server therefore listens on `127.0.0.1` by default. Publish it only through
a reverse proxy with authentication, either on its own host name or under a
path prefix such as `/stats/` (the interface loads its assets and `api/...`
relative to the page URL; the proxy strips the prefix).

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

Under a path prefix on an existing nginx server (the trailing slashes make
nginx strip `/stats/` before passing the request on):

```nginx
location = /stats { return 301 /stats/; }
location /stats/ {
    auth_basic "Statistics";
    auth_basic_user_file /etc/nginx/htpasswd-stats;
    proxy_pass http://127.0.0.1:3000/;
}
```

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
can use it the same way. It only reads (GET and HEAD; other methods get 405),
has no login of its own and sits behind the same reverse proxy and login as
the interface; under a path prefix it is at `/stats/api/...`.

| Endpoint | Returns |
|---|---|
| `GET api/sites` | Sites and the months (`YYYYMM`) each has data for |
| `GET api/<site>/summary?from=&to=` | Totals, monthly history and every report of the period (lists cut to their top 100) |
| `GET api/<site>/list/<SECTION>?from=&to=&q=&only=ip&sort=&offset=&limit=` | One report in full, filtered and paged, e.g. `DOMAIN` (countries), `SIDER` (pages), `BROWSER` |
| `GET api/<site>/ip/<host>` | One host: its monthly values and its requests from the raw logs |
| `GET api/<site>/forecast?metric=&days=` | Daily forecast with a 95 % band |

```sh
curl -u admin 'https://stats.example.com/api/example.com/list/DOMAIN?from=202609&to=202611&limit=10'
```

The full description is the OpenAPI 3.1 document at `api/openapi.json`
([`server/openapi.json`](server/openapi.json)); `/api-docs` shows it with
[Scalar](https://github.com/scalar/scalar), including a "Test request" button.
The page is part of the built interface and loads nothing from other servers
(no fonts, telemetry, request proxy or AI agent of Scalar). `AWSTATS_API_DOCS=false`
switches both off, `AWSTATS_API=false` the whole API; the interface needs the
API, so it goes off with it.

## MCP server

The [Model Context Protocol](https://modelcontextprotocol.io) server lets an AI
assistant query the statistics with read-only tools:

| Tool | Does |
|---|---|
| `list_sites` | Sites and their months |
| `get_summary` | Totals and monthly history of a period |
| `get_report` | One report (countries, pages, browsers, referrers, days, hours, status codes, ...), sorted, filtered and paged |
| `lookup_host` | One host: monthly values and its newest 100 requests from the raw logs |
| `get_forecast` | Daily forecast of visits, pages, hits or bandwidth |

Every argument is checked (types, ranges, `YYYYMM`, section and host names)
before a tool runs, and the tools only read. The answers contain IP addresses
and, from `lookup_host`, single requests: the assistant's provider receives
them, so connect it only where that is acceptable.

It speaks MCP over two transports, both without an SDK or extra dependency:

- **stdio:** `node server/mcp.js`, in the container
  `docker exec -i awstats node server/mcp.js`. It needs no setting and no
  open port; access is whoever may run the command. With Claude Code on
  another machine, over SSH:

  ```sh
  claude mcp add awstats -- ssh stats-host docker exec -i awstats node server/mcp.js
  ```

- **Streamable HTTP** at `POST /mcp`, switched on with `AWSTATS_MCP=true`
  (stateless: no sessions, JSON answers). It checks `Host` like the API,
  refuses foreign `Origin` headers and, with `AWSTATS_MCP_TOKEN` set, a missing
  bearer token. Behind the reverse proxy with basic auth from above:

  ```sh
  claude mcp add --transport http awstats https://stats.example.com/mcp \
    --header "Authorization: Basic $(printf 'admin:password' | base64)"
  ```

  With a token instead of the proxy login (a client that cannot send basic
  auth), give `/mcp` its own nginx location without `auth_basic`; an exact
  location wins over the `/stats/` prefix:

  ```nginx
  location = /stats/mcp {
      proxy_pass http://127.0.0.1:3000/mcp;
  }
  ```

  and run the container with `-e AWSTATS_MCP=true -e AWSTATS_MCP_TOKEN=<long random string>`
  (e.g. `openssl rand -hex 32`), then
  `claude mcp add --transport http awstats https://stats.example.com/stats/mcp --header "Authorization: Bearer <token>"`.

Protocol versions: the stateless `2026-07-28` (`server/discover`) and, with the
`initialize` handshake, `2025-11-25`, `2025-06-18`, `2025-03-26` and `2024-11-05`.

## Development and tests

```sh
cd webui
sh testdata/build.sh                      # test logs (Apache + nginx) and data files made with the Go updater (needs Go)
npm test                                  # reader, API, MCP server, IP search and forecast against those files
npm start & npm run dev                   # Vite dev server with a proxy to the API
```

## Known limits

- Only text data files are read; XML data files (`BuildHistoryFormat=xml`) are not supported.
- AWStats keeps unique visitors per month only. For periods longer than a month the interface shows the number of distinct hosts/IPs instead.
- AWStats does not store visits per hour, so the hour chart shows pages, hits or bandwidth.
- The IP detail search reads the raw logs on every request and shows the newest 2,000 matches, so it takes a while on very large logs.
- Structured fields in the IP search are only parsed for the "combined" format (Apache/nginx); other formats are shown as raw lines.

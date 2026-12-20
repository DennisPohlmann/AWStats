<p align="center"><img src="webui/web/public/favicon.svg" alt="AWStats logo" width="96" height="96"></p>

# AWStats - Advanced Web Statistics

AWStats is a log file analyzer for web servers. The updater `awstats`
(written in Go, in [`cmd/awstats`](cmd/awstats)) reads the access logs of
Apache, nginx, IIS and other web servers and stores the results in monthly
data files, in the same format as the original `awstats.pl`. A web interface
in [`webui/`](webui/README.md) shows those data files with charts, IP search
and forecasts, for several sites and on the phone.

## Features

### Log analysis

- Visits, unique visitors, visit duration and last visits
- Authenticated users
- Days of week and hours (pages, hits, bytes)
- Domains/countries of hosts, hosts list; countries and cities of IP addresses
  with the free DB-IP database (see [IP geolocation](#ip-geolocation))
- Most viewed, entry and exit pages, file types, downloads
- Browsers, operating systems, screen sizes
- Robots and worms
- Search engines, keyphrases and keywords, referring sites
- HTTP errors with the last referrer
- Cluster report for load balanced servers
- Incremental updates: each run continues after the last line of the last run
- Configs of `awstats.pl` keep working (`awstats.<site>.conf`, `Include`, `__ENV__`)
- Logs as plain files, `.gz` files or the output of a command (`LogFile="cmd |"`)
- Reverse DNS lookup (`DNSLookup=1`)
- Time zones like the `timezone` plugin of `awstats.pl`: with `LoadPlugin="timezone"`
  the log times are moved from the offset in the log (GMT if the log has none) to the
  local zone, with `LoadPlugin="timezone Europe/Berlin"` or `"timezone +2"` to that zone.
  Without it the times are counted as they are logged.

Not supported (any more): `LogFormat` 2, 3 and 5, mail and ftp logs
(`LogType` M and F), plugins (`LoadPlugin`) other than `timezone` (the GeoIP lookup is built in, and the web
interface decodes search keys like `decodeutfkeys`), `ExtraSection`s, and the HTML/CGI reports of
`awstats.pl` (the web interface replaces them).

### Web interface

- Reads the data files directly (also those of `awstats.pl`): all existing history works, no extra database.
- Every report of the classic AWStats page in its menu structure (When, Who, Navigation, Referrers, Others) with the full lists behind it, plus a forecast.
- Country flags, a world map of the countries, operating system and browser icons; 21 languages, Arabic right to left.
- IP search across the raw logs, rotated `.gz` files included.
- Every table sorts by a click on its column headers, ascending or descending.
- Several sites, each on its own or all together, light and dark mode, phone and tablet layout.
- A documented read-only JSON API (OpenAPI, browsable at `/api`) with every report of the interface for any period, and an MCP server, so scripts and AI assistants such as Claude can query the statistics; each can be switched off.
- Runs as a container (`ghcr.io/dennispohlmann/awstats`) or with Node.js behind a reverse proxy.

Details: [webui/README.md](webui/README.md).

### Screenshots

The images show the test data of `webui/testdata`.

| | |
|---|---|
| ![Summary of a month](docs/screenshots/ui-1-summary.png) | ![Browsers and referrers](docs/screenshots/ui-2-browsers.png) |
| Summary of the last month | Browsers and where visitors came from |
| ![Days of the month in dark mode](docs/screenshots/ui-3-days-dark.png) | ![Forecast in German](docs/screenshots/ui-4-forecast-de.png) |
| Days of the month, dark mode | Forecast, German interface |
| ![The interface on a phone](docs/screenshots/ui-5-phone.png) | ![API reference](docs/screenshots/api-1-reference.png) |
| On a phone | API reference at `/api` |
| ![An endpoint in the API reference](docs/screenshots/api-2-endpoint.png) | ![Test request in the API reference](docs/screenshots/api-3-test-request.png) |
| One endpoint with parameters and an example answer | A test request from the API reference |
| ![MCP Inspector connected](docs/screenshots/mcp-1-connected.png) | ![get_report over MCP](docs/screenshots/mcp-2-get-report.png) |
| MCP Inspector connected over Streamable HTTP | The `get_report` tool |
| ![get_summary over MCP](docs/screenshots/mcp-3-get-summary.png) |  |
| The `get_summary` tool |  |

## Requirements

- **Updater:** the `awstats` binary from the release (Linux amd64/arm64), or
  Go 1.26 or newer to build it, or the container image `awstats-updater`.
  It needs read access to the web server logs.
- **Web interface:** the container image `awstats`, or Node.js 22.12 or newer.

## Quick start

AWStats has two parts that share one data directory (`DirData`):

- the **updater** `awstats` reads the logs and writes the data files, and
- the **web interface** reads the data files and shows them.

Each part runs either as a container or directly on the host, in any
combination. First create a config for each site from
[`conf/awstats.model.conf`](conf/awstats.model.conf), for example
`/etc/awstats/awstats.example.com.conf`, and set `LogFile`, `LogFormat`,
`SiteDomain` and `DirData` (limits of the updater: see above).

### Both in containers

```sh
AWSTATS_LOGS=/var/log/nginx docker compose up -d     # -> http://127.0.0.1:3000
```

[`docker-compose.yml`](docker-compose.yml) starts the web interface and the
updater, which updates every config in `/etc/awstats` once an hour. In the
configs, `DirData` must be `/var/lib/awstats` and `LogFile` a path under
`AWSTATS_LOGS`; the data directory must be writable for uid 1000. The
updater image is distroless (the static binary, CA certificates and time zone
data, no shell): `LogFile` must be a plain or `.gz` file there, because
`LogFile="cmd |"` needs a shell.
`docker compose run --rm updater -config=example.com` updates one site now.

### Both without containers

The updater from a systemd timer (or cron), the web interface with Node.js:

```sh
tar xzf awstats-updater-<version>-linux-amd64.tar.gz
sudo install awstats-updater-<version>-linux-amd64/awstats /usr/local/bin/
sudo cp awstats-updater-<version>-linux-amd64/awstats-update.* /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now awstats-update.timer
# or in crontab: 0 * * * * /usr/local/bin/awstats -all
```

`awstats -config=example.com` updates one site, `awstats -all` every config
in `/etc/awstats` (or `-configdir`). Building it yourself: `go build -o awstats
./cmd/awstats`. The web interface: unpack `awstats-web-<version>.tar.gz` to
`/opt/awstats-webui` and start `node server/index.js` (systemd unit and
settings in [webui/README.md](webui/README.md)).

### Mixed

- Updater on the host, web interface in a container: install the updater as
  above, then `docker compose up -d web`.
- Updater in a container, web interface on the host: `docker compose up -d
  updater`, and the web interface as above.

The web interface listens on `http://127.0.0.1:3000`. Publish it only through
a reverse proxy with a login, because it shows IP addresses; see
[webui/README.md](webui/README.md) for nginx and HAProxy.

## IP geolocation

Without help, the updater knows the country of a visitor only from the
top-level domain of its host name, so with `DNSLookup=0` (the default) every
visitor is "Unknown (IP address only)". With an MMDB database it looks up
the country, and the city with its region, of each IP address. The countries
report then shows real countries, and the web interface gets a "Cities" list.

The database is DB-IP's free
[IP to City Lite](https://db-ip.com/db/download/ip-to-city-lite)
(about 120 MB as `.mmdb.gz`, a new file every month), licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): the web interface
shows the required link "IP Geolocation by DB-IP" below the countries and the
cities. Other files with the GeoIP2 City or Country layout work too, but the
web interface always credits DB-IP.

| Flag | Environment variable | Meaning |
|------|----------------------|---------|
| `-geoipdb=PATH` | `AWSTATS_GEOIP_DB` | The MMDB file. Not set: no lookup, as before. Set but missing: a warning, no lookup. |
| `-geoipdownload` | `AWSTATS_GEOIP_DOWNLOAD=1` | Download `dbip-city-lite-YYYY-MM.mmdb.gz` from `download.db-ip.com` to that path when the file is missing or was built in an earlier month. Without a file of this month, it tries again at most once a day while the updater runs (`-every`); without any file it takes last month's. |

The updater opens a changed file before each round. Without the download
option, fetch the file yourself once a month, for example:

```sh
curl -fsSL https://download.db-ip.com/free/dbip-city-lite-$(date +%Y-%m).mmdb.gz \
  | gunzip > /var/lib/awstats/dbip-city-lite.mmdb.tmp \
  && mv /var/lib/awstats/dbip-city-lite.mmdb.tmp /var/lib/awstats/dbip-city-lite.mmdb
```

In the containers, uncomment the two variables in
[`docker-compose.yml`](docker-compose.yml); the file then lives in the data
directory (the web interface ignores it). For the systemd unit, see the
comment in `contrib/systemd/awstats-update.service`.

Cities go into the section `PLUGIN_geoip2_city` of the data files, in the
format of the `geoip2_city` plugin of `awstats.pl` (`CC_City_Region`), with
pages, hits, bandwidth and last access. Only lines read after the database
is set get a country from it. For the months before, recompute the
countries and cities once from the hosts that every data file keeps:

```sh
awstats -all -geoipdb=/var/lib/awstats/dbip-city-lite.mmdb -geoipbackfill
docker compose run --rm updater -all -geoipbackfill    # in the container
```

It rewrites only the countries and the cities of each data file and keeps
the original as `<file>.bak` (the first time). The current database is used
for all months, and IP addresses move: for old months the countries are
mostly right, the cities often not. Hosts that were stored as DNS names keep
the country of their top-level domain.

## Windows 11

Windows 11 sends `Windows NT 10.0` in its user agent like Windows 10, so the
user agent alone cannot tell them apart and counts both as "Windows 10/11". Chromium browsers (Chrome, Edge,
Opera ...) tell the difference in the client hint `Sec-CH-UA-Platform-Version`
(13 and higher is Windows 11), but only over HTTPS and only after the site
asked for it. To use it with nginx, ask for the hint, log it as the last field
and add `%platformversionquot` to `LogFormat`:

```nginx
# http { ... }
log_format awstats '$remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent '
                   '"$http_referer" "$http_user_agent" "$http_sec_ch_ua_platform_version"';
# server { ... }
add_header Accept-CH "Sec-CH-UA-Platform-Version" always;
access_log /var/log/nginx/example.com.access.log awstats;
```

```
LogFormat="%host %other %logname %time1 %methodurl %code %bytesd %refererquot %uaquot %platformversionquot"
```

The field is optional: lines logged before it was added still parse. Firefox
and Safari do not send the hint, and Chromium sends it only on requests after
it got `Accept-CH`, so the first request of a new visitor still counts as
Windows 10/11. Months analyzed before stay as they are.

## Upgrading to 11.0

Version 11 keeps the data files, the configs, the container mounts and the
data API of 10.x. Two things change:

- **API reference at `/api`.** The Scalar page moved from `/api-docs` to
  `/api` (`/api/` redirects there); `/api-docs` is gone. Update bookmarks
  and reverse proxy rules that name `/api-docs`. The data stays under
  `api/v1/` (and `api/`), `AWSTATS_API_DOCS=false` still switches the page
  off.
- **MCP server on by default.** `/mcp` now answers without setting
  `AWSTATS_MCP`, behind the same reverse proxy and login as the interface and
  without personal data (`AWSTATS_MCP_PERSONAL_DATA` stays `false`). Set
  `AWSTATS_MCP=false` to keep it off as in 10.x.

New and optional: every API endpoint takes `period` like the time picker,
and `api/v1/<site>/report/<view>` returns each report as the interface shows
it; see [webui/README.md](webui/README.md#api).

## Upgrading to 10.0

Version 10 keeps the data files, the configs and the container mounts of
9.x. What changes for scripts and setups around the web interface:

- **Stricter API.** Every endpoint accepts only its own query parameters,
  each once and in its documented format; unknown or repeated parameters get
  400, extra path segments 404, methods other than GET and HEAD 405, and
  `limit` must be at least 1. Check scripts against the OpenAPI document at
  `/api` (`/api-docs` in 10.0). Prefer the versioned base `api/v1/`; `api/` answers the same.
- **Rate limit.** `/api` and `/mcp` answer 429 after 300 requests a minute
  per user. Raise it with `AWSTATS_RATE_LIMIT`, or set `0` to switch it off.
- **No German labels in the API.** 9.x sent German texts for the origin of
  visits and for unresolved IP addresses ("Unbekannt (nur IP)"). Now the
  labels come in English from the AWStats tables (the raw key where there is
  none, e.g. `ip`), and the interface translates them. Scripts that matched
  the German texts must match the keys instead.
- **No framing.** Pages are sent with `frame-ancestors 'none'` and
  `X-Frame-Options`, so the interface can no longer be embedded in an
  `<iframe>` of another page; link to it instead.
- **Audit log on stderr.** One JSON line per API and MCP request; set
  `AWSTATS_AUDIT_LOG=false` if you do not want it.

IP geolocation is optional; see [IP geolocation](#ip-geolocation).

## Documentation

- [conf/awstats.model.conf](conf/awstats.model.conf): all config options, with comments
- [webui/README.md](webui/README.md): the web interface, its settings and the container
- [CHANGELOG.md](CHANGELOG.md): changes per release
- [CONTRIBUTING.md](CONTRIBUTING.md): development, commits and releases
- [SECURITY.md](SECURITY.md): reporting a vulnerability
- [ACCESSIBILITY.md](ACCESSIBILITY.md): accessibility goals and reporting problems

## Files

	README.md                 This file
	LICENSE                   GNU General Public Licence
	CHANGELOG.md              Changes per release
	cmd/awstats               The updater (Go): logs -> data files
	cmd/awstats/lib.json      Detection tables (browsers, OS, robots, search engines...)
	conf/awstats.model.conf   A model configuration file
	webui                     The web interface (Node.js)
	docs/awstats_changelog.txt Changes up to version 8.0 (awstats.pl)
	contrib/systemd           systemd service and timer for the updater
	Dockerfile                Container images: web interface and updater
	docker-compose.yml        Both containers with their mounts

## Credits

AWStats was created by Laurent Destailleur.

## License

Copyright (C) 2000-2025 - Laurent Destailleur - eldy@users.sourceforge.net - <https://www.dolicloud.com>

This program is free software; you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation; either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

Third-party components of the web interface: [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md).

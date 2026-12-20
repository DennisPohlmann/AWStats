# Third-party licenses

This fork of AWStats is licensed under GPL-3.0-or-later (see [LICENSE](LICENSE)).
It ships or uses the third-party components below. All of them are
compatible with GPL-3.0-or-later.

## AWStats

The detection tables in `cmd/awstats/lib.json`, the model config
`conf/awstats.model.conf`, the change history in `docs/awstats_changelog.txt`
and the data file format come from `awstats.pl`, written by Laurent Destailleur and
contributors of [eldy/awstats](https://github.com/eldy/awstats),
GPL-3.0-or-later. The updater in `cmd/awstats` is a port of the update part
of `awstats.pl`. The web interface reads labels from those tables
(`webui/server/labels.json`, made by `webui/tools/export-labels.js`).

## Go modules of the updater

The `awstats` binary includes these Go modules (versions as pinned in
`go.sum`; license texts in the Go module cache after `go mod download`):

| Module | License | Project |
|--------|---------|---------|
| github.com/oschwald/maxminddb-golang/v2 (reads MMDB files) | ISC | https://github.com/oschwald/maxminddb-golang |
| golang.org/x/sys | BSD-3-Clause | https://go.googlesource.com/sys |

## IP geolocation data

Neither the repository nor the images contain a geolocation database. When
the updater is given one (see "IP geolocation" in README.md), the intended
database is DB-IP's IP to City Lite, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) by
[DB-IP](https://db-ip.com); the web interface shows the attribution
"IP Geolocation by DB-IP" with the countries and cities.

## Browser bundle of the web interface

The interface in `webui/web/dist` (in the container image under
`/app/web/dist`) bundles these npm packages. The license texts are in each
package (`webui/node_modules/<package>/LICENSE` after `npm ci`). Versions as
pinned in `webui/package-lock.json`.

| Package | Version | License | Project |
|---------|---------|---------|---------|
| react | 19.3.1 | MIT | https://github.com/facebook/react |
| react-dom | 19.3.1 | MIT | https://github.com/facebook/react |
| scheduler | 0.28.0 | MIT | https://github.com/facebook/react |
| echarts | 6.1.0 | Apache-2.0 | https://github.com/apache/echarts |
| zrender | 6.1.0 | BSD-3-Clause | https://github.com/ecomfe/zrender |
| tslib | 2.3.0 | 0BSD | https://github.com/microsoft/tslib |
| flag-icons (country flags) | 7.9.0 | MIT | https://github.com/lipis/flag-icons |
| simple-icons (operating system and browser icons) | 16.41.0 | CC0-1.0 | https://github.com/simple-icons/simple-icons |

The API reference page (`/api`) bundles
[@scalar/api-reference](https://github.com/scalar/scalar) 1.89.0 (MIT) and the
packages it depends on, among them Vue (MIT); their licenses are MIT, Apache-2.0,
ISC, BSD-2-Clause, BSD-3-Clause, AFL-2.1 or BSD-3-Clause (json-schema) and MIT or
CC0-1.0 (type-fest), see `webui/package-lock.json`.

The brand icons are trademarks of their owners and are used only to name the
operating system or browser. The world map (`webui/web/src/world.json`) is
derived from [Natural Earth](https://www.naturalearthdata.com/) 1:110m
countries, which is in the public domain.

The Node.js server in `webui/server/` has no npm dependencies. Build-only
tools (Vite and its plugins) are not shipped.

## Container image

The web interface image is based on the distroless
`gcr.io/distroless/nodejs26-debian13` image: Node.js (MIT and the licenses
listed in its `LICENSE` file) with the Debian libraries it needs. The updater
image is based on `gcr.io/distroless/static-debian13` and adds only the
`awstats` binary. The distroless images are Apache-2.0; the Debian packages
in them carry their own licenses (in `/usr/share/doc/*/copyright` of the
image). The SBOM attached
to every release lists all packages of the image.

## Release and CI tooling

semantic-release (its core and plugins, MIT) is used only in CI
(`.github/release/`) and are not shipped.

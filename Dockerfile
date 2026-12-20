# AWStats - two container images from one Dockerfile:
#
#   web      (default target, ghcr.io/dennispohlmann/awstats): the web
#            interface. It only reads the data directory (mounted read-only).
#   updater  (--target updater, ghcr.io/dennispohlmann/awstats-updater): reads
#            the configs and the logs and writes the data files.
#
#   docker build -t awstats .
#   docker build --target updater -t awstats-updater .
#
#   docker run -d --name awstats -p 127.0.0.1:3000:3000 \
#     -v /var/lib/awstats:/var/lib/awstats:ro awstats
#   docker run -d --name awstats-updater \
#     -v /etc/awstats:/etc/awstats:ro -v /var/log/nginx:/var/log/nginx:ro \
#     -v /var/lib/awstats:/var/lib/awstats awstats-updater
#
# The updater updates every /etc/awstats/awstats.<site>.conf once an hour
# (default command "-all -every=1h"); "docker run --rm awstats-updater
# -config=example.com" updates one site once. DirData in the configs must be
# /var/lib/awstats, LogFile a path mounted into the container, and the data
# directory writable for uid 1000. For the IP search in the raw logs, mount
# the configs and logs into the web container too (or set
# AWSTATS_LOG_FILES). Countries and cities of IP addresses: set
# AWSTATS_GEOIP_DB (and AWSTATS_GEOIP_DOWNLOAD=1) for the updater, see the
# section "IP geolocation" in README.md. The web image also serves the API,
# its reference at /api and an MCP server at /mcp (-e AWSTATS_MCP=false
# switches it off; stdio: docker exec -i awstats node server/mcp.js). See README.md and
# webui/README.md.

# Base images pinned by digest, so Dependabot can update them (a new digest
# behind the same tag is a Debian, Node or Go patch). Both run-time images are
# distroless: no shell, no package manager, no wget or other tools, only the
# program, CA certificates and time zone data. LogFile="command |" therefore
# needs the updater outside a container; .gz logs are read directly.
FROM golang:1.27-alpine@sha256:5f45016684b61f62471a0fb44e9f5db16a4583df2cd2897c8e601123415c124d AS go
ARG VERSION=dev
WORKDIR /src
COPY go.mod go.sum ./
COPY cmd/ ./cmd/
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /awstats ./cmd/awstats

FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5 AS updater
ARG VERSION=dev
LABEL org.opencontainers.image.title="awstats-updater" \
      org.opencontainers.image.description="AWStats updater: web server logs to AWStats data files" \
      org.opencontainers.image.licenses="GPL-3.0-or-later" \
      org.opencontainers.image.version="${VERSION}"
COPY --from=go /awstats /usr/local/bin/awstats
COPY LICENSE /usr/share/licenses/awstats/LICENSE
USER 1000:1000
ENTRYPOINT ["/usr/local/bin/awstats"]
CMD ["-all", "-every=1h"]

FROM node:26-alpine@sha256:df75aada7d777a1df91caffb68473c444bd6c9704280d878e6d66b4f638a58d3 AS build
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /src
COPY webui/package.json webui/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY webui/ ./
RUN npm run build

# web: the last stage, so a plain "docker build" gives the web interface.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:1999add58ac3e8267655ac284abb7a518edd4bc39c2d41fa77beb50844421661 AS web
ARG VERSION=dev
LABEL org.opencontainers.image.title="awstats" \
      org.opencontainers.image.description="AWStats web interface for AWStats data files" \
      org.opencontainers.image.licenses="GPL-3.0-or-later" \
      org.opencontainers.image.version="${VERSION}"
WORKDIR /app
# PATH: "docker exec -i awstats node server/mcp.js" finds node.
ENV PATH=/nodejs/bin:/usr/local/bin:/usr/bin:/bin \
    NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    AWSTATS_DATA_DIR=/var/lib/awstats \
    AWSTATS_CONF_DIR=/etc/awstats \
    AWSTATS_VERSION=${VERSION}
COPY --from=build /src/server ./server
COPY --from=build /src/web/dist ./web/dist
COPY LICENSE ./
USER 1000:1000
EXPOSE 3000
# Exec form: there is no shell to run a command string.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["node"]
CMD ["server/index.js"]

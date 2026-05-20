# syntax=docker/dockerfile:1.7
# boxai spreadsheet-mcp: TypeScript MCP server (stdio) wrapped by mcpo
# (https://github.com/open-webui/mcpo) so Open WebUI can register it as an
# OpenAPI tool server. Also runs a small Express sidecar on :8090 that n8n
# calls to parse uploaded xlsx into JSON.

FROM node:20-bookworm-slim AS build
WORKDIR /app
COPY package.json tsconfig.json ./
RUN npm install --no-audit --no-fund
COPY src ./src
RUN npm run build

FROM node:20-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    PYTHONUNBUFFERED=1

# Python + mcpo (the OpenAPI-over-MCP gateway recommended by Open WebUI).
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-pip tini \
    && rm -rf /var/lib/apt/lists/* \
    && pip3 install --no-cache-dir --break-system-packages "mcpo>=0.0.10"

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY --from=build /app/dist ./dist
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 8000 8090
ENTRYPOINT ["/usr/bin/tini", "--", "/entrypoint.sh"]

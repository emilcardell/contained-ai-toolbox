#!/bin/sh
set -e

# Patch baseUrl in quartz.config.ts so internal links resolve correctly.
# QUARTZ_BASE_URL should be the bare hostname, e.g. "my-slug.research.example.com"
if [ -n "${QUARTZ_BASE_URL:-}" ]; then
    sed -i "s|baseUrl:.*|baseUrl: \"${QUARTZ_BASE_URL}\",|" /app/quartz.config.ts
fi

exec env CHOKIDAR_USEPOLLING=true npx quartz build --serve --port 8080

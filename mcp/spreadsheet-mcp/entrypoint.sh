#!/bin/bash
# Run the parser sidecar (REST for n8n) in the background, and the MCP server
# (stdio) in the foreground wrapped by mcpo so Open WebUI can call it as an
# OpenAPI tool server.
set -euo pipefail

: "${MCPO_API_KEY:?must be set}"

# Background: REST parser on :8090 for n8n
node /app/dist/parse-server.js &
PARSE_PID=$!

# Forward signals
trap 'kill -TERM "$PARSE_PID" 2>/dev/null || true; exit 0' TERM INT

# Foreground: mcpo wraps the stdio MCP server and exposes it as OpenAPI on :8000
exec mcpo --host 0.0.0.0 --port 8000 --api-key "$MCPO_API_KEY" -- node /app/dist/mcp.js

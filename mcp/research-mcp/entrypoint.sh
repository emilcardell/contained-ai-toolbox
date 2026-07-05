#!/bin/bash
# Wrap the stdio MCP server with mcpo so Open WebUI can register it as an
# OpenAPI tool server.
set -euo pipefail

: "${MCPO_API_KEY:?must be set}"

exec mcpo --host 0.0.0.0 --port 8000 --api-key "$MCPO_API_KEY" -- node /app/dist/mcp.js

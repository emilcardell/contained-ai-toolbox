#!/usr/bin/env bash
# Build the Quartz preview-server image used by research collections.
# Run once before starting the stack (or after updates to docker/quartz/).
set -euo pipefail
cd "$(dirname "$0")/.."
docker build -t containedai/quartz:latest ./docker/quartz/
echo "containedai/quartz:latest built."

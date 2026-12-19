#!/bin/sh
set -eu

# When the container starts as root (the default for Docker, Compose, Render, etc.),
# make sure the mounted storage volume is writable by the unprivileged "node" user,
# then drop privileges for the application process.
if [ "$(id -u)" = "0" ]; then
  STORAGE_DIR="${STORAGE_DIR:-/data}"
  mkdir -p "$STORAGE_DIR"
  chown -R node:node "$STORAGE_DIR" 2>/dev/null || true
  exec gosu node "$@"
fi

exec "$@"

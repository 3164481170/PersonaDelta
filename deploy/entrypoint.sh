#!/bin/sh
set -eu
umask 077
: "${ADMIN_TOKEN:?Set ADMIN_TOKEN in .env}"
: "${MCP_TOKEN:?Set MCP_TOKEN in .env}"
# Docker may create the bind mount as root. Never recursively chown host files.
if [ "$(id -u)" = 0 ]; then
    mkdir -p /app/data
    chown node:node /app/data
    for file in /app/data/personadelta.db /app/data/personadelta.db-*; do
        if [ -f "$file" ]; then chown -h node:node "$file"; fi
    done
    exec setpriv --reuid=node --regid=node --clear-groups --no-new-privs "$@"
fi
exec "$@"

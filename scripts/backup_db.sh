#!/bin/sh
# No arguments: running Compose app. With a path: local SQLite via Python 3.
set -eu
umask 077
if [ "$#" -gt 1 ]; then
    echo "Usage: $0 [local-db-path]" >&2
    exit 2
fi
root=$(CDPATH="" cd -- "$(dirname -- "$0")/.." && pwd)
mkdir -p "$root/backups"
tmp=$(mktemp "$root/backups/.snapshot.XXXXXXXX")
trap 'rm -f "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
dest="$root/backups/personadelta-$(date -u +%Y%m%dT%H%M%SZ)-${tmp##*.}.db"
if [ "$#" -eq 1 ]; then
    python3 - "$1" "$tmp" <<'PY'
import pathlib, sqlite3, sys
from contextlib import closing
source = pathlib.Path(sys.argv[1]).resolve(strict=True).as_uri() + "?mode=ro"
with closing(sqlite3.connect(source, uri=True)) as db, closing(sqlite3.connect(sys.argv[2])) as out:
    db.execute("SELECT 1 FROM profiles LIMIT 1")
    db.backup(out)
    if out.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
        raise SystemExit("SQLite quick_check failed")
PY
else
    cd "$root"
    docker compose exec -T --user node app node -e '
      const fs = require("node:fs");
      const Database = require("better-sqlite3");
      async function backup() {
        const db = new Database(process.env.DB_PATH, {readonly:true, fileMustExist:true});
        const dir = fs.mkdtempSync("/tmp/personadelta-");
        const file = dir + "/snapshot.db";
        try {
          db.prepare("SELECT 1 FROM profiles LIMIT 1").get();
          await db.backup(file);
          const snapshot = new Database(file, {readonly:true});
          try {
            if (snapshot.pragma("quick_check", {simple:true}) !== "ok")
              throw new Error("SQLite quick_check failed");
          } finally { snapshot.close(); }
          await require("node:stream/promises").pipeline(fs.createReadStream(file),process.stdout);
        } finally {
          db.close();
          fs.rmSync(dir, {recursive:true,force:true});
        }
      }
      backup().catch(err=>{ console.error(err.message);process.exitCode=1; });
    ' > "$tmp"
fi
test -s "$tmp"
mv "$tmp" "$dest"
printf '%s\n' "$dest"

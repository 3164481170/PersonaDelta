import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { databasePath } from "../src/config.js";
import { closeDatabase, openDatabase } from "../src/database.js";
import { store } from "../src/services/store.js";
import { emptyProfile } from "../src/services/profile.js";
import { setup } from "./mock.js";

test("DB_PATH, nested WAL persistence and online snapshots", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pd-backup-"));
  const saved = { ...process.env };
  t.after(() => {
    process.env = saved;
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.DB_PATH = join(dir, "nested", "personadelta.db");
  const db = openDatabase(databasePath());
  try {
    assert.equal(db.pragma("journal_mode", { simple: true }), "wal");
    const p = emptyProfile("snapshot-test");
    store(db).create(p);
    mkdirSync(join(dir, "scripts"));
    const script = join(dir, "scripts/backup_db.sh");
    copyFileSync(
      new URL("../../../scripts/backup_db.sh", import.meta.url),
      script,
    );
    const backup = execFileSync("sh", [script, databasePath()], {
      encoding: "utf8",
    }).trim();
    assert.equal(statSync(backup).mode & 0o077, 0);
    const copy = openDatabase(backup);
    try {
      assert.deepEqual(store(copy).get(p.id), p);
    } finally {
      closeDatabase(copy);
    }
  } finally {
    closeDatabase(db);
  }
  const reopened = openDatabase(databasePath());
  try {
    assert.equal(store(reopened).list().length, 1);
  } finally {
    closeDatabase(reopened);
  }
});

test("management forms accept URL-encoded input and reject JSON above 25 MiB", async (t) => {
  const { api } = await setup(t, "test-admin");
  const url = api + "/api/profiles";
  const headers = { "x-admin-token": "test-admin" };
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: new URLSearchParams({ alias: "form" }),
  });
  assert.equal(res.status, 201);
  const large = await fetch(url, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ alias: "x".repeat(25 * 1024 * 1024) }),
  });
  assert.equal(large.status, 413);
});

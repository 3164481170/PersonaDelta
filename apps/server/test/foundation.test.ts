import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/database.js";

test("SQLite tables, foreign keys, scores and deletion", (t) => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .pluck()
    .all();
  assert.deepEqual(tables, [
    "ingest_events",
    "predictions",
    "profiles",
    "quiz_sessions",
  ]);
  const insert = db.prepare(
    "INSERT INTO predictions(profile_id,id,profile_version,question,prediction,actual_answer,score) VALUES ('x','test',1,'q','p','a',?)",
  );
  assert.throws(() => insert.run(1), /FOREIGN KEY/);
  db.prepare("INSERT INTO profiles(id, document) VALUES ('x', ?)").run(
    JSON.stringify({
      id: "x",
      alias: "test",
      version: 1,
      updated_at: "2026-01-01T00:00:00Z",
    }),
  );
  assert.throws(() => insert.run(0.3), /CHECK/);
  insert.run(0.5);
  db.exec("DELETE FROM profiles");
  assert.equal(db.prepare("SELECT count(*) FROM predictions").pluck().get(), 0);
});

test("health reflects database availability without exposing errors", async (t) => {
  const db = openDatabase(":memory:");
  const server = createApp(db).listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
    if (db.open) db.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/health`;
  const ok = await fetch(url);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { status: "ok" });
  db.close();
  const failed = await fetch(url);
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { status: "unavailable" });
});

test("legacy predictions survive an idempotent schema upgrade", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "personadelta-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "legacy.sqlite");
  const db = openDatabase(file);
  db.exec("ALTER TABLE predictions DROP COLUMN details");
  db.prepare("INSERT INTO profiles(id,document) VALUES ('test',?)").run(
    JSON.stringify({
      id: "test",
      alias: "synthetic",
      version: 1,
      updated_at: "2026-01-01T00:00:00Z",
    }),
  );
  db.exec(
    "INSERT INTO predictions(id,profile_id,profile_version,question,prediction) VALUES ('old','test',1,'q','p')",
  );
  db.close();
  for (let i = 0; i < 2; i++) {
    const upgraded = openDatabase(file);
    try {
      assert.deepEqual(
        upgraded.prepare("SELECT id,details FROM predictions").get(),
        { id: "old", details: null },
      );
    } finally {
      upgraded.close();
    }
  }
});

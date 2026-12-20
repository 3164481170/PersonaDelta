import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const schema = `
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  document TEXT NOT NULL CHECK (json_valid(document)),
  alias TEXT GENERATED ALWAYS AS (json_extract(document, '$.alias')) STORED NOT NULL,
  version INTEGER GENERATED ALWAYS AS (json_extract(document, '$.version')) STORED NOT NULL CHECK (version >= 1),
  updated_at TEXT GENERATED ALWAYS AS (json_extract(document, '$.updated_at')) STORED NOT NULL,
  CHECK (json_extract(document, '$.id') IS id)
) STRICT;

CREATE TABLE IF NOT EXISTS ingest_events (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN (
    'calibrated_truth', 'chat_log', 'stealth_probe', 'self_quiz', 'observer_intake'
  )),
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE IF NOT EXISTS quiz_sessions (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  answers TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(answers)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS predictions (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  profile_version INTEGER NOT NULL CHECK (profile_version >= 1),
  question TEXT NOT NULL,
  prediction TEXT NOT NULL,
  actual_answer TEXT,
  score REAL CHECK (score IN (0, 0.5, 1)),
  weight REAL NOT NULL DEFAULT 1 CHECK (weight >= 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  calibrated_at TEXT,
  CHECK (score IS NULL OR actual_answer IS NOT NULL)
) STRICT;

CREATE INDEX IF NOT EXISTS ingest_profile ON ingest_events(profile_id, created_at);
CREATE INDEX IF NOT EXISTS quiz_profile ON quiz_sessions(profile_id, created_at);
CREATE INDEX IF NOT EXISTS prediction_profile ON predictions(profile_id, created_at);
`;

export function openDatabase(filename: string) {
  if (filename !== ":memory:") {
    mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
  }
  const db = new Database(filename);
  try {
    db.pragma("foreign_keys = ON");
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = FULL");
    db.transaction(() => {
      db.exec(schema);
      const columns = db.pragma("table_info(predictions)") as {
        name: string;
      }[];
      if (!columns.some((column) => column.name === "details")) {
        db.exec(
          "ALTER TABLE predictions ADD COLUMN details TEXT CHECK (details IS NULL OR json_valid(details))",
        );
      }
    }).immediate();
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function closeDatabase(db: Database.Database) {
  if (!db.open) return;
  try {
    // PASSIVE leaves frames needed by other readers (e.g. Stdio) intact.
    db.pragma("wal_checkpoint(PASSIVE)");
  } finally {
    db.close();
  }
}

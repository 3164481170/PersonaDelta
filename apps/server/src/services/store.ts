import { Ajv } from "ajv";
import type Database from "better-sqlite3";
import type { Profile, CalibratedAnchor } from "@personadelta/shared";
import schema from "@personadelta/shared/profile.schema.json" with { type: "json" };
import { ApiError } from "./llm.js";
import { calibrate, type Forecast } from "./prediction.js";

const validate = new Ajv({
  formats: { "date-time": (s: string) => Number.isFinite(Date.parse(s)) },
}).compile<Profile>(schema);

function serialize(p: Profile) {
  if (!validate(p)) throw new ApiError(500, "画像结构无效");
  return JSON.stringify(p);
}

export function store(db: Database.Database) {
  function get(id: string): Profile {
    const document = db
      .prepare("SELECT document FROM profiles WHERE id=?")
      .pluck()
      .get(id);
    if (typeof document !== "string") throw new ApiError(404, "人物不存在");
    const p: unknown = JSON.parse(document);
    if (!validate(p)) throw new ApiError(500, "画像结构无效");
    return p;
  }

  function stats(id: string) {
    return db
      .prepare(
        `
      SELECT count(*) AS total, avg(score) AS hit_rate,
        count(*) FILTER (WHERE json_extract(details,'$.confidence')='high') AS high_confidence_total,
        avg(score) FILTER (WHERE json_extract(details,'$.confidence')='high') AS high_confidence_hit_rate
      FROM predictions WHERE profile_id=? AND score IS NOT NULL
    `,
      )
      .get(id);
  }

  function update(p: Profile) {
    const expected = p.version++;
    p.updated_at = new Date().toISOString();
    const result = db
      .prepare("UPDATE profiles SET document=? WHERE id=? AND version=?")
      .run(serialize(p), p.id, expected);
    if (!result.changes) throw new ApiError(409, "画像已变化，请重试");
  }

  return {
    get,
    stats,
    update,
    create(p: Profile) {
      db.prepare("INSERT INTO profiles (id,document) VALUES (?,?)").run(
        p.id,
        serialize(p),
      );
    },
    list() {
      return db
        .prepare(
          "SELECT id,alias,version,updated_at FROM profiles ORDER BY updated_at DESC",
        )
        .all();
    },
    remove(id: string) {
      if (!db.prepare("DELETE FROM profiles WHERE id=?").run(id).changes)
        throw new ApiError(404, "人物不存在");
    },
    record: db.transaction(
      (p: Profile, eventId: string, source: string, payload: object) => {
        update(p);
        db.prepare(
          "INSERT INTO ingest_events (id,profile_id,source,payload) VALUES (?,?,?,?)",
        ).run(eventId, p.id, source, JSON.stringify(payload));
      },
    ),
    savePredictions: db.transaction((p: Profile, items: Forecast[]) => {
      if (get(p.id).version !== p.version)
        throw new ApiError(409, "画像已变化，请重试");
      const insert = db.prepare(
        "INSERT INTO predictions (id,profile_id,profile_version,question,prediction,details) VALUES (?,?,?,?,?,?)",
      );
      return items.map((f) => {
        const id = crypto.randomUUID();
        insert.run(
          id,
          p.id,
          p.version,
          f.natural_question,
          f.prediction,
          JSON.stringify(f),
        );
        return { id, ...f };
      });
    }),
    feedback: db.transaction(
      (
        id: string,
        input: Pick<CalibratedAnchor, "actual_answer" | "score">,
      ) => {
        const row = db
          .prepare(
            `UPDATE predictions SET actual_answer=?,score=?,weight=1,calibrated_at=CURRENT_TIMESTAMP
        WHERE id=? AND score IS NULL RETURNING profile_id,details`,
          )
          .get(input.actual_answer, input.score, id) as
          { profile_id: string; details: string | null } | undefined;
        if (!row) {
          if (!db.prepare("SELECT 1 FROM predictions WHERE id=?").get(id))
            throw new ApiError(404, "预测不存在");
          throw new ApiError(409, "该预测已校准");
        }
        if (!row.details) throw new ApiError(409, "旧版预测缺少维度信息");
        const p = get(row.profile_id);
        const f: Forecast = JSON.parse(row.details);
        const anchor = {
          question: f.natural_question,
          prediction: f.prediction,
          ...input,
          weight: 1,
        };
        calibrate(p, f, anchor);
        update(p);
        return { profile: p, anchor, stats: stats(p.id) };
      },
    ),
  };
}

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

  const metrics = `
    count(*) AS total, avg(score) AS hit_rate,
    count(*) FILTER (WHERE json_extract(details,'$.confidence')='high') AS high_confidence_total,
    avg(score) FILTER (WHERE json_extract(details,'$.confidence')='high') AS high_confidence_hit_rate`;
  function stats(id: string) {
    return db
      .prepare(
        `SELECT ${metrics} FROM predictions WHERE profile_id=? AND score IS NOT NULL`,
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
          `
        SELECT p.id,p.alias,p.version,p.updated_at,
          json_array_length(p.document,'$.blind_spots.missing_contexts') +
          json_array_length(p.document,'$.blind_spots.low_confidence_axes') +
          coalesce(json_array_length(p.document,'$.blind_spots.uncovered'),0) AS blind_count,
          coalesce(s.total,0) AS total,s.hit_rate,
          coalesce(s.high_confidence_total,0) AS high_confidence_total,s.high_confidence_hit_rate
        FROM profiles p LEFT JOIN (
          SELECT profile_id,${metrics} FROM predictions WHERE score IS NOT NULL GROUP BY profile_id
        ) s ON p.id=s.profile_id ORDER BY p.updated_at DESC
      `,
        )
        .all();
    },
    pending(id: string) {
      get(id);
      const rows = db
        .prepare(
          "SELECT id,details FROM predictions WHERE profile_id=? AND score IS NULL AND details IS NOT NULL ORDER BY rowid DESC",
        )
        .all(id) as { id: string; details: string }[];
      return rows.map(({ id, details }) => ({ id, ...JSON.parse(details) }));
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
        input: Pick<CalibratedAnchor, "actual_answer" | "score" | "root_cause">,
        expectedProfile?: string,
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
        if (expectedProfile !== undefined && row.profile_id !== expectedProfile)
          throw new ApiError(404, "预测不属于该人物");
        if (!row.details) throw new ApiError(409, "旧版预测缺少维度信息");
        const p = get(row.profile_id);
        const f: Forecast = JSON.parse(row.details);
        if (
          expectedProfile !== undefined &&
          !input.root_cause &&
          (input.score === 0 ||
            (input.score === 0.5 && f.confidence === "high"))
        )
          throw new ApiError(400, "本次校准需指定 --root-cause");
        const anchor = {
          verified_at: new Date().toISOString(),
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

import { workbench, quizOptions, probeOptions } from "../services/workbench.js";
import { Router } from "express";
import type Database from "better-sqlite3";
import { z } from "zod";
import { ApiError, llmFor, type Complete } from "../services/llm.js";
import { store } from "../services/store.js";
import { contexts, markColdGaps, mergeAxes } from "../services/profile.js";
import {
  firstQuestions,
  subtitle,
  scoreRound1,
  readAnswers,
  generateRound2,
  conclude,
  mergeQuiz,
  observations,
  distinctAxes,
  type Analysis,
  type Question,
} from "../services/quizEngine.js";

type Session = { title: string } & (
  | { round: 1 }
  | {
      round: 2;
      first: Record<string, string>;
      analysis: Analysis;
      questions: Question[];
    }
);
const changed = () => new ApiError(409, "本轮已提交，请刷新问卷");

export function guestQuiz(db: Database.Database) {
  const router = Router();
  const repo = store(db);
  const busy = new Set<string>();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  function load(code: string) {
    const row = db
      .prepare(
        "SELECT profile_id,answers,completed_at FROM quiz_sessions WHERE id=?",
      )
      .get(code) as
      | { profile_id: string; answers: string; completed_at: string | null }
      | undefined;
    if (!row || !/^[A-Za-z0-9_-]{16}$/.test(code))
      throw new ApiError(404, "问卷不存在");
    if (row.completed_at) throw changed();
    const session: Session = JSON.parse(row.answers);
    return { session, profileId: row.profile_id, previous: row.answers };
  }

  router.get("/:shareCode", (req, res) => {
    const { session } = load(req.params.shareCode);
    res.json({
      title: session.title,
      subtitle,
      round: session.round,
      questions: session.round === 1 ? firstQuestions : session.questions,
    });
  });

  router.post("/:shareCode/:step", async (req, res, next) => {
    const { shareCode, step } = req.params;
    if (step !== "round1" && step !== "round2") return next();
    const { session, previous, profileId } = load(shareCode);
    if (step !== "round" + session.round || busy.has(shareCode))
      throw changed();
    busy.add(shareCode);
    try {
      // Guests cannot redirect provider requests or supply their own model.
      if (session.round === 1) {
        const first = readAnswers(req.body, firstQuestions);
        const analysis = scoreRound1(first);
        const questions = await generateRound2(llmFor(), analysis);
        const next: Session = {
          round: 2,
          title: session.title,
          first,
          analysis,
          questions,
        };
        const updated = db
          .prepare(
            "UPDATE quiz_sessions SET answers=? WHERE id=? AND answers=? AND completed_at IS NULL",
          )
          .run(JSON.stringify(next), shareCode, previous);
        if (!updated.changes) throw changed();
        res.json({ round: 2, questions });
        return;
      }
      const second = readAnswers(req.body, session.questions);
      const result = await conclude(
        llmFor(),
        session.analysis,
        session.questions,
        second,
      );
      db.transaction(() => {
        const done = db
          .prepare(
            "UPDATE quiz_sessions SET answers=?,completed_at=CURRENT_TIMESTAMP WHERE id=? AND answers=? AND completed_at IS NULL",
          )
          .run(JSON.stringify({ ...session, second }), shareCode, previous);
        if (!done.changes) throw changed();
        const p = repo.get(profileId);
        const eventId = crypto.randomUUID();
        mergeQuiz(p, session.analysis, result.analysis, eventId);
        repo.record(p, eventId, "self_quiz", {
          context_tag: "quiz",
          ...result.analysis,
          summary: p.quiz_summary,
        });
      }).immediate();
      res.json({ card: result.card });
    } finally {
      busy.delete(shareCode);
    }
  });
  return router;
}

const fragment = z.union([
  z.string().trim().min(1).max(1000),
  z.array(z.string().trim().min(1).max(100)).min(1).max(20),
]);
const observer = z
  .strictObject({
    social_style: fragment.optional(),
    reply_rhythm: fragment.optional(),
    aesthetic_style: fragment.optional(),
    hobbies: fragment.optional(),
    impressions: fragment.optional(),
  })
  .refine((v) => Object.keys(v).length > 0);
const probe = z.strictObject({
  question: z.string().trim().min(1).max(500),
  reply: z.string().trim().min(1).max(3000),
  context_tag: z.enum(contexts).optional(),
});

export function coldStart(db: Database.Database) {
  const router = Router();
  const repo = store(db);

  const service = workbench(db);
  router.post("/profiles/:id/quiz/create", (req, res) => {
    const { title } = quizOptions.parse(req.body ?? {});
    res.status(201).json(service.createQuiz(req.params.id, title));
  });
  router.post("/profiles/:id/probes/generate", async (req, res) => {
    const { count } = probeOptions.parse(req.body ?? {});
    res.json(await service.probes(llmFor(req), req.params.id, count));
  });

  async function collect(
    complete: Complete,
    id: string,
    source: "observer_intake" | "stealth_probe",
    data: object,
    context?: (typeof contexts)[number],
  ) {
    const p = repo.get(id);
    const result = await complete(
      "仅据这次材料提炼非识别性行为摘要与有支持的维度，每维一次。观察印象是低可信假设，禁止将观察者的措辞当成本人的语言指纹。请勿逐字复述。",
      { source_type: source, material: data },
      observations,
      undefined,
      distinctAxes,
    );
    const eventId = crypto.randomUUID();
    mergeAxes(p, result.axes, source, eventId);
    if (context) {
      p.context_deltas.push({
        context,
        baseline: "自然问答",
        observed_difference: result.behavior,
      });
      p.blind_spots.missing_contexts = p.blind_spots.missing_contexts.filter(
        (c) => c !== context,
      );
    }
    markColdGaps(p);
    repo.record(p, eventId, source, { context_tag: context, ...result });
    return p;
  }
  router.post("/profiles/:id/probes/intake", async (req, res) => {
    const input = probe.parse(req.body);
    res.json(
      await collect(
        llmFor(req),
        req.params.id,
        "stealth_probe",
        input,
        input.context_tag,
      ),
    );
  });
  router.post("/profiles/:id/intake/observer", async (req, res) => {
    const input = observer.parse(req.body);
    res.json(
      await collect(llmFor(req), req.params.id, "observer_intake", input),
    );
  });
  return router;
}

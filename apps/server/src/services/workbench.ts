import { randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import { store } from "./store.js";
import {
  emptyProfile,
  axes,
  contexts,
  allContexts,
  compact,
  ingest,
  sources,
} from "./profile.js";
import { predict } from "./prediction.js";
import { defaultTitle, publicText } from "./quizEngine.js";
import type { Complete } from "./llm.js";

export const alias = z.strictObject({
  alias: z.string().trim().min(1).max(100),
});
export const materialFields = {
  context_tag: z.enum(contexts),
  source_type: z.enum(sources),
  text: z.string().trim().min(1).max(30000),
};
export const probeOptions = z.strictObject({
  count: z.number().int().min(5).max(8).default(6),
});
export const quizOptions = z.strictObject({
  title: publicText.default(defaultTitle),
});
export const question = z.strictObject({
  question: z.string().trim().min(1).max(1000),
  context_tag: z.enum(allContexts).optional(),
  axis: z.enum(axes).optional(),
});
export const grading = z.strictObject({
  root_cause: z
    .enum([
      "stereotype_overfit",
      "single_context_bias",
      "beauty_filter_noise",
      "blind_spot_violation",
    ])
    .optional(),
  actual_answer: z.string().trim().min(1).max(2000),
  score: z.union([z.literal(0), z.literal(0.5), z.literal(1)]),
});

export function workbench(db: Database.Database) {
  const repo = store(db);
  return {
    create(name: string) {
      const p = emptyProfile(name);
      repo.create(p);
      return p;
    },
    async ingest(
      complete: Complete,
      profileId: string,
      input: {
        context_tag: z.infer<typeof materialFields.context_tag>;
        source_type: z.infer<typeof materialFields.source_type>;
        text?: string | undefined;
      },
      images?: string[],
    ) {
      const p = repo.get(profileId);
      const id = crypto.randomUUID();
      const payload = await ingest(
        complete,
        p,
        input.context_tag,
        input.source_type,
        id,
        input.text,
        images,
      );
      repo.record(p, id, input.source_type, payload);
      return p;
    },
    async predict(
      complete: Complete,
      profileId: string,
      input: z.infer<typeof question>,
    ) {
      const p = repo.get(profileId);
      const f = await predict(complete, p, input);
      return repo.savePredictions(p, [f])[0]!;
    },
    createQuiz(profileId: string, title: string) {
      const p = repo.get(profileId);
      const shareCode = randomBytes(12).toString("base64url");
      db.prepare(
        "INSERT INTO quiz_sessions(id,profile_id,answers) VALUES (?,?,?)",
      ).run(shareCode, p.id, JSON.stringify({ title, round: 1 }));
      return { shareCode, title, path: "/q/" + shareCode };
    },
    async probes(complete: Complete, profileId: string, count: number) {
      const p = repo.get(profileId);
      const gaps = p.blind_spots;
      const targets = [
        ...gaps.missing_contexts,
        ...gaps.low_confidence_axes,
        ...(gaps.uncovered ?? []),
      ];
      return complete(
        "围绕 targets 生成不同角度的日常聊天破冰问句。每句是自然、轻松、无评判、可跳过的小场景，不带分析术语，不索取身份信息。",
        {
          targets: targets.length
            ? targets
            : [
                "社交电量",
                "个人边界",
                "情绪表达",
                "冲突沟通",
                "审美取舍",
                "相处节奏",
              ],
          profile: compact(p),
          count,
        },
        z.object({ probes: z.array(publicText).length(count) }),
        undefined,
        (r) => new Set(r.probes).size === count,
      );
    },
    calibrate(
      predictionId: string,
      { root_cause, ...feedback }: z.infer<typeof grading>,
      profileId?: string,
    ) {
      return repo.feedback(
        predictionId,
        root_cause ? { ...feedback, root_cause } : feedback,
        profileId,
      );
    },
  };
}

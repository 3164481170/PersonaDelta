import { z } from "zod";
import type { Profile } from "@personadelta/shared";
import seed from "@personadelta/shared/seed_questions.json" with { type: "json" };
import { ApiError, type Complete } from "./llm.js";
import {
  axisUpdates,
  feature,
  markColdGaps,
  mergeAxes,
  updateBlindSpot,
} from "./profile.js";

type Answers = Record<string, string>;
type Summary = NonNullable<Profile["quiz_summary"]>;
type Flag = Summary["flags"][number];
type ScoreKey = keyof Summary["scores"];
export const defaultTitle = seed.public_title_default;
export const subtitle = seed.public_subtitle_default;
const keys = ["A", "B", "C", "D"] as const;
export const firstQuestions = seed.questions.map(
  ({ order, prompt, options }) => ({
    id: "q" + order,
    order,
    prompt,
    options: options.map(({ key, label }) => ({ key, label })),
  }),
);
export type Question = (typeof firstQuestions)[number];

export function readAnswers(body: unknown, questions: Question[]) {
  const parsed = z
    .strictObject({ answers: z.record(z.string(), z.enum(keys)) })
    .safeParse(body);
  if (!parsed.success) throw new ApiError(400, "答题格式无效");
  const { answers } = parsed.data;
  if (
    Object.keys(answers).length !== questions.length ||
    questions.some((q) => !Object.hasOwn(answers, q.id))
  )
    throw new ApiError(400, "请完整回答本轮问题");
  return answers;
}

// Rules are conjunctions, with optional nested disjunctions.
function matches(condition: object, answers: Answers): boolean {
  return Object.entries(condition).every(([key, values]) => {
    if (!Array.isArray(values)) return false;
    if (key === "any_of")
      return values.some((child) => matches(child, answers));
    return values.includes(answers[key]);
  });
}

export function scoreRound1(answers: Answers) {
  if (Object.keys(answers).length !== seed.questions.length)
    throw new ApiError(400, "答题数量不符");
  const canonical: Answers = {};
  const scores = Object.fromEntries(
    Object.keys(seed.axes_catalog).map((k) => [k, 50]),
  ) as Summary["scores"];
  const selected = seed.questions.map((q) => {
    const key = answers[q.id] ?? answers["q" + q.order];
    const option = q.options.find((o) => o.key === key);
    if (!option) throw new ApiError(400, "选项无效");
    canonical[q.id] = option.key;
    for (const [axis, delta] of Object.entries(option.axis_deltas))
      scores[axis as ScoreKey] += delta;
    return option;
  });
  for (const key of Object.keys(scores) as ScoreKey[])
    scores[key] = Math.max(0, Math.min(100, scores[key]));
  const rules = seed.masking_detection_rules
    .filter((r) => matches(r.condition, canonical))
    .map(({ flag, profile_note, round2_focus }) => ({
      flag: flag as Flag,
      profile_note,
      round2_focus,
    }));
  return {
    scores,
    traits: [...new Set(selected.flatMap((o) => o.traits))],
    defense_signals: selected.map((o) => o.defense_signal),
    disambiguation_hints: selected.map((o) => o.disambiguation_hint),
    rules,
  };
}
export type Analysis = ReturnType<typeof scoreRound1>;

const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[\s\p{P}\p{Cf}]/gu, "")
    .toLowerCase();
const privatePhrases = [
  ...Object.values(seed.axes_catalog),
  ...seed.questions.flatMap((q) => [
    q.anti_filter_note,
    ...q.options.flatMap((o) => [o.defense_signal, o.disambiguation_hint]),
  ]),
  ...seed.masking_detection_rules.flatMap((r) => [
    r.description,
    r.profile_note,
    r.round2_focus,
  ]),
].map(normalize);

const internal =
  /[<>_]|masking|防御|防卫|盲区|美颜|滤镜|面具|伪装|表里|反证|探测|受试者|维度|评分|识微|personadelta|画像|侧写|分析|隐藏指数|置信度|权重|防备度|人格分型|defen[sc]e|axis|traits|blindspot|profile|weight|filter|score|flag|rule|hint|analysis/i;
export const publicText = feature.refine((s) => {
  const clean = normalize(s);
  return (
    clean.length > 0 &&
    !internal.test(s.normalize("NFKC")) &&
    !internal.test(clean) &&
    !privatePhrases.some((phrase) => clean.includes(phrase))
  );
});
const followUps = z.object({
  questions: z
    .array(
      z.object({
        topic: z.enum(["experience", "boundary", "other"]),
        prompt: publicText,
        options: z.array(publicText).length(keys.length),
      }),
    )
    .length(seed.round2_generation_hints.question_count),
});

export async function generateRound2(
  complete: Complete,
  analysis: Analysis,
): Promise<Question[]> {
  const boundary = analysis.rules.some(
    (r) => r.flag === "possible_beauty_filter",
  );
  const result = await complete(
    "请设计三个不同的中文日常场景，每题给四个自然且同样体面的选项。topic=experience 对照想象联想和具体感官，boundary 指熟人越界后的沟通，other 用于其余线索。必须有 experience，按命中规则安排其他题。题干和选项不得提及测评原理、内部标签、英文代码、分数或复述分析文字。",
    {
      analysis,
      axes_catalog: seed.axes_catalog,
      round2_generation_hints: seed.round2_generation_hints,
    },
    followUps,
    undefined,
    ({ questions }) =>
      questions.some((q) => q.topic === "experience") &&
      (!boundary || questions.some((q) => q.topic === "boundary")) &&
      new Set(questions.map((q) => q.prompt)).size === questions.length &&
      questions.every(
        (q) =>
          new Set(q.options).size === keys.length &&
          !firstQuestions.some((f) => f.prompt === q.prompt),
      ),
  );
  return result.questions.map(({ prompt, options }, i) => ({
    id: "q" + (7 + i),
    order: 7 + i,
    prompt,
    options: keys.map((key, j) => ({ key, label: options[j]! })),
  }));
}

// The public result can only contain reviewed phrases, never free-form model output.
const card = z.object({
  title: z.enum(["月光充电站", "人群里的小太阳", "自在漫游家", "细节收藏家"]),
  recharge: z.enum([
    "独处一会儿，就是你的迷你假期。",
    "和熟悉的人聊聊天，电量就慢慢回来了。",
    "新鲜的小体验是你的随身充电宝。",
  ]),
  comfort: z.enum([
    "把一天交给喜欢的节奏，平凡也有趣。",
    "你善于在小细节里找到快乐。",
    "你喜欢和懂你的人分享奇思妙想。",
    "一步步把想法变成现实，是你的拿手好戏。",
  ]),
});
export const observations = z.object({
  behavior: feature,
  axes: axisUpdates.min(1),
});
export type Observations = z.infer<typeof observations>;
const dual = z.object({ card, analysis: observations });
export const distinctAxes = (a: Observations) =>
  new Set(a.axes.map((i) => i.axis)).size === a.axes.length;
export async function conclude(
  complete: Complete,
  analysis: Analysis,
  questions: Question[],
  answers: Answers,
) {
  const responses = questions.map((q) => ({
    prompt: q.prompt,
    answer: q.options.find((o) => o.key === answers[q.id])!.label,
  }));
  return complete(
    "结合初测和三次追问选择最合适的温暖趣味卡片。另在 analysis 中提炼有直接支持的行为和画像维度，每维一次，描述具体偏好。分数是偏好方向而非置信度。把规则当作待验证线索，不推断真实语言指纹或深度亲密冲突处理。",
    { analysis, axes_catalog: seed.axes_catalog, responses },
    dual,
    undefined,
    (r) => distinctAxes(r.analysis),
  );
}

export function mergeQuiz(
  p: Profile,
  analysis: Analysis,
  observed: Observations,
  eventId: string,
) {
  const flags = analysis.rules.map((r) => r.flag);
  const flagged: Summary["flagged_axes"] = flags.includes(
    "possible_beauty_filter",
  )
    ? ["communication_style", "attachment_tendency"]
    : [];
  p.quiz_summary = {
    scores: analysis.scores,
    flags,
    profile_notes: analysis.rules.map((r) => r.profile_note),
    flagged_axes: flagged,
  };
  mergeAxes(p, observed.axes, "self_quiz", eventId);
  for (const name of flagged) {
    const axis = p.derived_axes[name];
    if (axis && axis.evidence.every((e) => e.weight <= seed.base_weight)) {
      axis.confidence = Math.min(49, axis.confidence);
      updateBlindSpot(p, name);
    }
  }
  p.context_deltas.push({
    context: "quiz",
    baseline: "自填问卷",
    observed_difference: observed.behavior,
  });
  p.blind_spots.missing_contexts = p.blind_spots.missing_contexts.filter(
    (c) => c !== "quiz",
  );
  markColdGaps(p);
}

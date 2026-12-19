import { z } from "zod";
import type { Context, Evidence, Profile } from "@personadelta/shared";
import type { Complete } from "./llm.js";

export const contexts = [
  "partner",
  "close_friend",
  "stranger",
  "public_social",
  "visual",
] as const;
export const allContexts = [...contexts, "quiz"] as const;
export const axes = [
  "communication_style",
  "attachment_tendency",
  "aesthetic_preference",
  "decision_weights",
  "social_energy_cost",
] as const;
export type AxisName = (typeof axes)[number];
export const sources = [
  "chat_log",
  "stealth_probe",
  "self_quiz",
  "observer_intake",
] as const;
type Source = (typeof sources)[number];

function evidence(source: Source, reference: string): Evidence {
  switch (source) {
    case "chat_log":
      return { source, weight: 0.85, reference };
    case "stealth_probe":
      return { source, weight: 0.75, reference };
    case "self_quiz":
      return { source, weight: 0.6, reference };
    case "observer_intake":
      return { source, weight: 0.4, reference };
  }
}

export function emptyProfile(alias: string): Profile {
  return {
    id: crypto.randomUUID(),
    alias,
    updated_at: new Date().toISOString(),
    version: 1,
    language_fingerprint: {
      average_sentence_length_chars: null,
      punctuation: [],
      tone_particles: [],
      reply_rhythm: null,
      frequent_expressions: [],
    },
    defense_and_triggers: {
      defense_mechanisms: [],
      emotional_pain_points: [],
      hard_boundaries: [],
    },
    context_deltas: [],
    calibrated_anchors: [],
    derived_axes: {
      communication_style: null,
      attachment_tendency: null,
      aesthetic_preference: null,
      decision_weights: null,
      social_energy_cost: null,
    },
    blind_spots: {
      missing_contexts: [...allContexts],
      low_confidence_axes: [...axes],
    },
  };
}

export function updateBlindSpot(p: Profile, name: AxisName) {
  const low = new Set(p.blind_spots.low_confidence_axes);
  if ((p.derived_axes[name]?.confidence ?? 0) < 50) low.add(name);
  else low.delete(name);
  p.blind_spots.low_confidence_axes = [...low];
}

export function compact(p: Profile) {
  const f = p.language_fingerprint;
  const d = p.defense_and_triggers;
  const recent = (items: string[]) => items.slice(-8);
  return {
    language_fingerprint: {
      ...f,
      punctuation: recent(f.punctuation),
      tone_particles: recent(f.tone_particles),
      frequent_expressions: recent(f.frequent_expressions),
    },
    defense_and_triggers: {
      defense_mechanisms: recent(d.defense_mechanisms),
      emotional_pain_points: recent(d.emotional_pain_points),
      hard_boundaries: recent(d.hard_boundaries),
    },
    context_deltas: allContexts.flatMap((c) =>
      p.context_deltas.filter((v) => v.context === c).slice(-6),
    ),
    derived_axes: Object.fromEntries(
      axes.map((name) => {
        const axis = p.derived_axes[name];
        return [
          name,
          axis && {
            value: axis.value,
            confidence: axis.confidence,
            sources: [...new Set(axis.evidence.map((e) => e.source))],
          },
        ];
      }),
    ),
    blind_spots: p.blind_spots,
    quiz_flags: p.quiz_summary?.flags,
    calibrated_anchors: p.calibrated_anchors.slice(-12).map((a) => ({
      question: a.question.slice(0, 160),
      actual_answer: a.actual_answer.slice(0, 160),
      score: a.score,
      weight: a.weight,
    })),
  };
}

export const feature = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(
    /^(?!.*(?:data:image|https?:|[\w.+-]+@[\w.-]+|[0-9]{7}|[A-Za-z0-9+/]{48})).*$/i,
  );
const list = z.array(feature).max(8);
export const axisUpdates = z
  .array(
    z.object({
      axis: z.enum(axes),
      value: feature,
      confidence: z.number().min(0).max(100),
    }),
  )
  .max(axes.length);

const extraction = z.object({
  language_fingerprint: z.object({
    average_sentence_length_chars: z
      .number()
      .nonnegative()
      .max(10000)
      .nullable(),
    punctuation: list,
    tone_particles: list,
    reply_rhythm: feature.nullable(),
    frequent_expressions: list,
  }),
  behavior: feature,
  comparisons: z
    .array(z.object({ baseline: z.enum(allContexts), difference: feature }))
    .max(5),
  defense_and_triggers: z.object({
    defense_mechanisms: list,
    emotional_pain_points: list,
    hard_boundaries: list,
  }),
  axes: axisUpdates,
});

const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];

export async function ingest(
  complete: Complete,
  p: Profile,
  context: Context,
  source: Source,
  eventId: string,
  text?: string,
  image?: string,
) {
  const other = [
    ...new Set(
      p.context_deltas.map((v) => v.context).filter((c) => c !== context),
    ),
  ];
  const delta = await complete(
    "先提取本次对象的语言指纹与可观察行为 behavior，然后逐一对照 compare_to 中每个其他场景，在 comparisons 写出具体落差。不可比时说明证据不足。只给本次有证据的维度，未知填空数组或 null。不推断身份，去除人名与地址，禁止复述原句。硬锚点优先。",
    {
      profile: compact(p),
      context_tag: context,
      source_type: source,
      compare_to: other,
      text,
    },
    extraction,
    image,
    (result) =>
      (!text ||
        text.length < 8 ||
        !JSON.stringify(result).includes(JSON.stringify(text).slice(1, -1))) &&
      result.comparisons.length === other.length &&
      other.every((c) => result.comparisons.some((v) => v.baseline === c)) &&
      new Set(result.axes.map((v) => v.axis)).size === result.axes.length,
  );

  // Merge only whitelisted feature fields. The model never writes anchors or evidence metadata.
  const old = p.language_fingerprint,
    next = delta.language_fingerprint;
  if (next.average_sentence_length_chars !== null) {
    const previous = old.average_sentence_length_chars;
    old.average_sentence_length_chars =
      previous === null
        ? next.average_sentence_length_chars
        : (previous + next.average_sentence_length_chars) / 2;
  }
  old.reply_rhythm = next.reply_rhythm ?? old.reply_rhythm;
  for (const k of [
    "punctuation",
    "tone_particles",
    "frequent_expressions",
  ] as const)
    old[k] = union(old[k], next[k]);
  for (const k of [
    "defense_mechanisms",
    "emotional_pain_points",
    "hard_boundaries",
  ] as const)
    p.defense_and_triggers[k] = union(
      p.defense_and_triggers[k],
      delta.defense_and_triggers[k],
    );

  p.context_deltas.push({
    context,
    baseline: "本场景观察",
    observed_difference: delta.behavior,
  });
  for (const comparison of delta.comparisons)
    p.context_deltas.push({
      context,
      baseline: comparison.baseline,
      observed_difference: comparison.difference,
    });

  mergeAxes(p, delta.axes, source, eventId);
  if (source === "chat_log" && p.blind_spots.uncovered) {
    if (
      next.average_sentence_length_chars !== null ||
      next.frequent_expressions.length > 0
    )
      p.blind_spots.uncovered = p.blind_spots.uncovered.filter(
        (g) => g !== "真实文字语言指纹",
      );
    if (
      context === "partner" &&
      /争执|争吵|冲突|吵架|冷战/.test(delta.behavior)
    )
      p.blind_spots.uncovered = p.blind_spots.uncovered.filter(
        (g) => g !== "深度亲密冲突处理",
      );
  }
  p.blind_spots.missing_contexts = p.blind_spots.missing_contexts.filter(
    (c) => c !== context,
  );
  return {
    context_tag: context,
    behavior: delta.behavior,
    comparisons: delta.comparisons,
  };
}

// Source priority decides conflicts. Confidence measures support within that tier.
export function mergeAxes(
  p: Profile,
  updates: z.infer<typeof axisUpdates>,
  source: Source,
  reference: string,
) {
  const ev = evidence(source, reference);
  for (const { axis: name, value, confidence } of updates) {
    const prior = p.derived_axes[name];
    const strength = Math.round(ev.weight * confidence);
    if (!prior) {
      p.derived_axes[name] = { value, confidence: strength, evidence: [ev] };
    } else {
      const best = prior.evidence.reduce((n, e) => Math.max(n, e.weight), 0);
      if (
        ev.weight > best ||
        (ev.weight === best &&
          prior.value !== value &&
          strength > prior.confidence)
      ) {
        prior.value = value;
        prior.confidence = strength;
      } else if (ev.weight === best && prior.value === value) {
        prior.confidence = Math.min(
          best * 100,
          Math.round(
            prior.confidence + ((100 - prior.confidence) * strength) / 100,
          ),
        );
      }
      prior.evidence.push(ev);
    }
    updateBlindSpot(p, name);
  }
}

export function markColdGaps(p: Profile) {
  const gaps = (p.blind_spots.uncovered ??= []);
  const f = p.language_fingerprint;
  if (
    f.average_sentence_length_chars === null &&
    !f.frequent_expressions.length &&
    !gaps.includes("真实文字语言指纹")
  )
    gaps.push("真实文字语言指纹");
  if (
    !p.context_deltas.some(
      (d) =>
        d.context === "partner" &&
        /争执|争吵|冲突|吵架|冷战/.test(d.observed_difference),
    ) &&
    !gaps.includes("深度亲密冲突处理")
  )
    gaps.push("深度亲密冲突处理");
}

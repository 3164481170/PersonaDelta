import { z } from "zod";
import type { CalibratedAnchor, Context, Profile } from "@personadelta/shared";
import {
  axes,
  allContexts,
  compact,
  updateBlindSpot,
  type AxisName,
} from "./profile.js";
import type { Complete } from "./llm.js";

const phrase = z.string().trim().min(2).max(300);
const forecast = z.object({
  natural_question: phrase,
  prediction: phrase,
  secondary_possibility: phrase,
  excluded: phrase,
  confidence: z.enum(["high", "medium", "low"]),
  reasoning: z.string().trim().min(2).max(600),
  contexts: z.array(z.enum(allContexts)).max(allContexts.length),
  affected_axes: z.array(z.enum(axes)).min(1).max(axes.length),
  insufficient_evidence: z.boolean(),
});
export type Forecast = z.infer<typeof forecast>;

const contextTerms: Record<Context, RegExp> = {
  partner:
    /伴侣|情侣|恋人|对象|男友|女友|爱人|恋爱|另一半|约会|老婆|老公|男女朋友|[男女]朋友|partner|spouse/i,
  close_friend: /好友|(?<![男女])朋友(?!圈)|闺蜜|死党|发小|知己|close.friend/i,
  stranger: /陌生|初次见面|初见|不认识|stranger/i,
  public_social: /公开|公众|聚会|群聊|当众|朋友圈|社交场合|public.social/i,
  visual: /照片|图片|头像|穿搭|配色|视觉|截图|visual/i,
  quiz: /问卷|测验|自测|quiz/i,
};
const axisTerms: Record<AxisName, RegExp> = {
  communication_style: /沟通|说话|回复|消息|表达|措辞|communication/i,
  attachment_tendency: /依恋|亲密|安全感|分离|冷战|attachment/i,
  aesthetic_preference: /审美|美感|配色|穿搭|风格|aesthetic/i,
  decision_weights: /决策|权衡|取舍|抉择|decision/i,
  social_energy_cost: /社交|耗能|独处|聚会|充电|social.energy/i,
};
const stereotype = /星座|MBTI|[EI][NS][TF][JP]\b|占星|血型|zodiac|horoscope/i;
const generic =
  /熬夜|晚睡|外卖|拖延症|刷短视频|stay(?:ing)?\s*up\s*late|take.?out/i;
const normalize = (s: string) => s.toLowerCase().replace(/[\s\p{P}]/gu, "");

function usable(f: Forecast) {
  const alternatives = [f.prediction, f.secondary_possibility, f.excluded].map(
    normalize,
  );
  return (
    alternatives.every(Boolean) &&
    new Set(alternatives).size === 3 &&
    !stereotype.test(
      [f.natural_question, ...alternatives, f.reasoning].join(" "),
    )
  );
}

function applyGuard(
  p: Profile,
  f: Forecast,
  question: string,
  context?: Context,
  axis?: AxisName,
) {
  const input = question + " " + f.natural_question;
  const relatedContexts = new Set(f.contexts);
  const relatedAxes = new Set(f.affected_axes);
  if (context) relatedContexts.add(context);
  if (axis) relatedAxes.add(axis);
  for (const c of allContexts)
    if (contextTerms[c].test(input)) relatedContexts.add(c);
  for (const a of axes) if (axisTerms[a].test(input)) relatedAxes.add(a);
  f.contexts = [...relatedContexts];
  f.affected_axes = [...relatedAxes];
  const gaps: string[] = [
    ...f.contexts.filter((c) => p.blind_spots.missing_contexts.includes(c)),
    ...f.affected_axes.filter(
      (a) =>
        (p.derived_axes[a]?.confidence ?? 0) < 50 ||
        p.blind_spots.low_confidence_axes.includes(a),
    ),
  ];
  for (const gap of p.blind_spots.uncovered ?? []) {
    if (
      gap === "真实文字语言指纹"
        ? /措辞|口头禅|语气词|句长|标点|打字|文字风格/.test(input)
        : relatedContexts.has("partner") &&
          /冲突|吵架|争吵|冷战|争执/.test(input)
    )
      gaps.push(gap);
  }
  if (gaps.length || f.insufficient_evidence || stereotype.test(question)) {
    f.confidence = "low";
    f.insufficient_evidence = true;
    f.reasoning =
      "依据不足" +
      (gaps.length ? "（" + gaps.join("、") + "）" : "") +
      "，仅作为待验证假设。";
  }
  return f;
}

const instruction = [
  "仅依据画像和已验证事实，硬锚点优先。把问题改为顺嘴、中性、不暗示答案的日常问法。",
  "给出可观察且互斥的首选行为、次选行为和明确排除行为，指定触发情境与可验证边界，避免两面讨好和泛泛人格描述。",
  "reasoning 只写简短证据摘要，标记所有相关 contexts 和 affected_axes。没有直接证据或命中盲区时 insufficient_evidence=true，置信度 low，给待验证假设。",
  "禁止依靠星座、MBTI、血型、群体刻板印象。",
].join("");

export async function predict(
  complete: Complete,
  p: Profile,
  input: {
    question: string;
    context_tag?: Context | undefined;
    axis?: AxisName | undefined;
  },
) {
  const f = await complete(
    instruction,
    { profile: compact(p), ...input },
    forecast,
    undefined,
    usable,
  );
  return applyGuard(p, f, input.question, input.context_tag, input.axis);
}

export async function batchTest(complete: Complete, p: Profile, count: number) {
  const batch = z.object({ predictions: z.array(forecast).length(count) });
  const result = await complete(
    instruction +
      "生成指定数量互不重复的盲测题，首选预测也不能重复。优先罕见、低基率、高方差的行为分叉，覆盖不同触发情境。排除熬夜、外卖纠结、刷短视频等大众习惯和已校准问题。",
    { profile: compact(p), count },
    batch,
    undefined,
    ({ predictions }) => {
      const answers = new Set<string>();
      const seen = new Set(
        p.calibrated_anchors.map((a) => normalize(a.question)),
      );
      return predictions.every((f) => {
        const q = normalize(f.natural_question);
        if (
          !q ||
          seen.has(q) ||
          answers.has(normalize(f.prediction)) ||
          !usable(f) ||
          generic.test(
            [q, f.prediction, f.secondary_possibility, f.excluded].join(" "),
          )
        )
          return false;
        seen.add(q);
        answers.add(normalize(f.prediction));
        return true;
      });
    },
  );
  return result.predictions.map((f) => applyGuard(p, f, f.natural_question));
}

export function calibrate(p: Profile, f: Forecast, anchor: CalibratedAnchor) {
  const index = p.calibrated_anchors.push(anchor) - 1;
  for (const name of new Set(f.affected_axes)) {
    const axis = p.derived_axes[name];
    const evidence = {
      source: "calibrated_truth",
      weight: 1,
      reference: "#/calibrated_anchors/" + index,
    } as const;
    if (axis) {
      // A partial hit slightly discounts the estimate. A miss is not proof of its opposite.
      const adjustment =
        anchor.score === 1 ? 10 : anchor.score === 0.5 ? -3 : -20;
      axis.confidence = Math.min(
        100,
        Math.max(0, axis.confidence + adjustment),
      );
      if (anchor.score !== 1 && axis.evidence.every((e) => e.weight <= 0.6)) {
        // Do not extrapolate an opposite trait from a single failed self-report.
        axis.value = "早期推断待修正，以实测锚点 #" + (index + 1) + " 为准";
      }
      axis.evidence.push(evidence);
    } else {
      p.derived_axes[name] = {
        value: "仅有单次实测，尚待归纳",
        confidence: 20,
        evidence: [evidence],
      };
    }
    updateBlindSpot(p, name);
    if (
      anchor.root_cause === "blind_spot_violation" &&
      !p.blind_spots.low_confidence_axes.includes(name)
    )
      p.blind_spots.low_confidence_axes.push(name);
  }
}

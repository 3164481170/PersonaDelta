import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import seed from "@personadelta/shared/seed_questions.json" with { type: "json" };
import { createGuestApp } from "../src/app.js";
import { scoreRound1 } from "../src/services/quizEngine.js";
import { setup, listen } from "./mock.js";

const answers = (s: string, start = 1) => ({
  answers: Object.fromEntries([...s].map((key, i) => ["q" + (start + i), key])),
});

test("seed scores clamp only after summing, and every rule matches its truth table", () => {
  assert.equal(seed.questions.length, 6);
  const example = scoreRound1(answers("AAAAAD").answers);
  assert.deepEqual(example.scores, {
    social_battery: 25,
    boundary_strictness: 100,
    emotional_openness: 35,
    conflict_directness: 25,
    aesthetic_emotion_weight: 80,
    intimacy_caution: 75,
    masking_index: 90,
  });
  assert.equal(example.defense_signals.length, 6);
  assert.equal(example.disambiguation_hints.length, 6);
  assert.ok(example.traits.includes("high_prep_cost"));
  for (let i = 0; i < 4096; i++) {
    const s = Array.from(
      { length: 6 },
      (_, j) => "ABCD"[(i >> (2 * j)) & 3],
    ).join("");
    const r = scoreRound1(answers(s).answers);
    const flags = r.rules.map((v) => v.flag);
    assert.equal(
      flags.includes("possible_beauty_filter"),
      s[5] === "D" && (s[2] === "A" || s[1] === "A"),
      s,
    );
    assert.equal(
      flags.includes("high_masking_delta"),
      s[2] === "A" && /[AB]/.test(s[5]!) && /[AB]/.test(s[4]!),
      s,
    );
    assert.equal(
      flags.includes("silent_resentment_risk"),
      s[0] === "B" && /[AB]/.test(s[1]!) && s[2] === "B",
      s,
    );
    assert.ok(
      Object.values(r.scores).every(
        (n) => Number.isInteger(n) && n >= 0 && n <= 100,
      ),
    );
  }
});

const followUps = {
  questions: [
    {
      topic: "experience",
      prompt: "旅途中会先收藏什么？",
      options: ["街上的香气", "山间的颜色", "脑海里的故事", "突然冒出的灵感"],
    },
    {
      topic: "boundary",
      prompt: "好友又放了鸽子，你会？",
      options: ["问下原因", "改天再约", "直接说感受", "先去散步"],
    },
    {
      topic: "other",
      prompt: "周末突然有空，你会？",
      options: ["读书", "散步", "听歌", "找人聊天"],
    },
  ].map((q) => ({
    ...q,
    axis_deltas: { secret: true },
    defense_signal: "机密",
  })),
};
const card = {
  title: "月光充电站",
  recharge: "独处一会儿，就是你的迷你假期。",
  comfort: "你善于在小细节里找到快乐。",
};
const observation = (value: string, confidence = 100) => ({
  behavior: "倾向独自散步",
  axes: [{ axis: "communication_style", value, confidence }],
});
const dual = {
  card: { ...card, flags: ["possible_beauty_filter"] },
  analysis: observation("先想再说"),
  profile_note: "机密",
};
const privateFields =
  /secret|机密|synthetic|masking|axis|defense|flags|profile|traits|topic|analysis|hint|score|防御|滤镜|盲区|_[a-z]/i;

test("visitor-only listener, adaptive flow, no private fields or BYOK overrides, single commit", async (t) => {
  const { request, path, replies, calls, db } = await setup(t);
  const { shareCode, title } = await request(path + "/quiz/create", {}, 201);
  assert.equal(title, seed.public_title_default);
  const guest = await listen(t, createServer(createGuestApp(db)));
  assert.equal((await fetch(guest + "/api/profiles")).status, 404);
  const route = "/quiz/" + shareCode;
  const first = await (await fetch(guest + "/api" + route)).json();
  assert.equal(first.questions.length, 6);
  assert.doesNotMatch(JSON.stringify(first), privateFields);
  for (const q of first.questions) {
    assert.deepEqual(Object.keys(q).sort(), [
      "id",
      "options",
      "order",
      "prompt",
    ]);
    assert.equal(q.options.length, 4);
    for (const o of q.options)
      assert.deepEqual(Object.keys(o).sort(), ["key", "label"]);
  }
  await request(route + "/round2", answers("ABC", 7), 409);
  await request(route + "/round1", answers("ABCDEA"), 400);
  assert.doesNotMatch(
    JSON.stringify(
      await request(
        route + "/round1",
        { answers: { masking_index: "X" } },
        400,
      ),
    ),
    privateFields,
  );
  await request(route + "/round1", answers("ABCD"), 400);
  assert.equal(calls.length, 0);
  replies.push(
    {
      ...followUps,
      questions: followUps.questions.map((q) => ({
        ...q,
        prompt: "暴露美颜滤镜",
      })),
    },
    {
      questions: followUps.questions.map((q, i) =>
        i === 0
          ? { ...q, prompt: seed.questions[0]!.options[0]!.defense_signal }
          : q,
      ),
    },
    followUps,
    dual,
  );
  const second = await request(route + "/round1", answers("AAAAAD"), 200, {
    "x-llm-base-url": "http://unused.invalid",
    "x-llm-api-key": "guest",
  });
  assert.equal(calls.length, 3);
  assert.equal(calls[0]!.auth, "Bearer default-secret");
  const payload = JSON.parse(JSON.parse(calls[0]!.body).messages[1].content);
  assert.equal(payload.analysis.rules[0].flag, "possible_beauty_filter");
  assert.equal(payload.analysis.scores.masking_index, 90);
  assert.deepEqual(
    payload.round2_generation_hints,
    seed.round2_generation_hints,
  );
  assert.equal(second.questions.length, 3);
  assert.doesNotMatch(JSON.stringify(second), privateFields);
  assert.deepEqual(
    (await request(route, {}, 200, {}, "GET")).questions,
    second.questions,
  );
  await request(route + "/round1", answers("AAAAAD"), 409);
  await request(route + "/round2", answers("ABC"), 400);
  const result = await request(route + "/round2", answers("ABC", 7));
  assert.deepEqual(result, { card });
  assert.doesNotMatch(JSON.stringify(result), privateFields);
  assert.ok(calls.every((call) => !call.body.includes("synthetic")));
  await request(route + "/round2", answers("ABC", 7), 409);
  await request(route, {}, 409, {}, "GET");
  const p = await request(path, {}, 200, {}, "GET");
  assert.equal(p.version, 2);
  assert.deepEqual(p.quiz_summary.flags, ["possible_beauty_filter"]);
  assert.ok(p.quiz_summary.flagged_axes.includes("communication_style"));
  assert.deepEqual(p.blind_spots.uncovered, [
    "真实文字语言指纹",
    "深度亲密冲突处理",
  ]);
  assert.ok(!p.blind_spots.missing_contexts.includes("quiz"));
  assert.equal(p.derived_axes.communication_style.evidence[0].weight, 0.6);
  assert.ok(p.derived_axes.communication_style.confidence < 50);
  assert.equal(
    db.prepare("SELECT count(*) FROM ingest_events").pluck().get(),
    1,
  );
  replies.push({
    ...observation("实测短句", 40),
    language_fingerprint: p.language_fingerprint,
    defense_and_triggers: p.defense_and_triggers,
    comparisons: [{ baseline: "quiz", difference: "实际回复更短" }],
  });
  const chat = await request(path + "/ingest", {
    text: "模拟文字记录",
    source_type: "chat_log",
    context_tag: "partner",
  });
  assert.equal(chat.derived_axes.communication_style.value, "实测短句");
  assert.equal(chat.derived_axes.communication_style.evidence[1].weight, 0.85);
});

test("invalid card fails closed and the same session can retry after failure", async (t) => {
  const { request, path, replies, db } = await setup(t);
  const { shareCode, title } = await request(
    path + "/quiz/create",
    { title: "日常小测试" },
    201,
  );
  assert.equal(title, "日常小测试");
  const route = "/quiz/" + shareCode;
  const leak = { ...dual, card: { ...card, title: "masking_index" } };
  replies.push(followUps, leak, leak, leak, dual);
  await request(route + "/round1", answers("AAAAAA"));
  const error = await request(route + "/round2", answers("ABC", 7), 502);
  assert.doesNotMatch(JSON.stringify(error), privateFields);
  assert.equal(db.prepare("SELECT version FROM profiles").pluck().get(), 1);
  assert.equal(
    db.prepare("SELECT completed_at FROM quiz_sessions").pluck().get(),
    null,
  );
  await request(route + "/round2", answers("ABC", 7));
  assert.equal(db.prepare("SELECT version FROM profiles").pluck().get(), 2);
});

test("observer and natural replies merge by source priority, not raw model confidence", async (t) => {
  const { request, path, replies, calls } = await setup(t);
  const initial = { hobbies: ["散步"], reply_rhythm: "间歇回复" };
  const probes = [
    "休假会去哪里？",
    "刚下班想做什么？",
    "你会选哪个杯子？",
    "旅行时喜欢拍什么？",
    "周末会看展吗？",
  ];
  await request(path + "/intake/observer", {}, 400);
  await request(path + "/probes/generate", { count: 9 }, 400);
  replies.push(
    observation("观察结论"),
    { probes },
    observation("自然回答", 35),
    observation("晚到的印象"),
  );
  const p = await request(path + "/intake/observer", initial);
  assert.equal(p.derived_axes.communication_style.confidence, 40);
  assert.equal(p.derived_axes.communication_style.evidence[0].weight, 0.4);
  assert.ok(p.blind_spots.low_confidence_axes.includes("communication_style"));
  assert.equal(p.language_fingerprint.reply_rhythm, null);
  assert.deepEqual(await request(path + "/probes/generate", { count: 5 }), {
    probes,
  });
  assert.match(calls[1]!.body, /communication_style/);
  await request(path + "/probes/intake", {
    question: probes[0],
    reply: "看情况",
    context_tag: "close_friend",
  });
  const updated = await request(path + "/intake/observer", initial);
  const axis = updated.derived_axes.communication_style;
  assert.equal(axis.value, "自然回答");
  assert.equal(axis.evidence[1].weight, 0.75);
  assert.equal(axis.evidence.length, 3);
});

test("real-world disconfirmation supersedes observer inference and survives lower-weight updates", async (t) => {
  const { request, path, replies } = await setup(t);
  replies.push(
    observation("通常委婉拒绝"),
    {
      natural_question: "好友临时改时间怎么办？",
      prediction: "委婉拒绝",
      secondary_possibility: "答应延期",
      excluded: "直接拒绝",
      confidence: "low",
      reasoning: "来自观察",
      contexts: ["close_friend"],
      affected_axes: ["communication_style"],
      insufficient_evidence: true,
    },
    observation("又一次代答"),
  );
  const input = { impressions: "测试印象" };
  await request(path + "/intake/observer", input);
  const { id } = await request(
    path + "/predict",
    { question: "临时改时间怎么办？" },
    201,
  );
  await request("/predictions/" + id + "/calibrate", {
    actual_answer: "直接说不行",
    score: 0,
  });
  const p = await request(path + "/intake/observer", input);
  assert.equal(p.calibrated_anchors[0].actual_answer, "直接说不行");
  assert.equal(p.derived_axes.communication_style.evidence[1].weight, 1);
  assert.match(p.derived_axes.communication_style.value, /实测锚点/);
});

test("admin and MCP tokens leave both guest rounds and health open", async (t) => {
  const { request, path, replies } = await setup(t, "workbench", "agent");
  assert.deepEqual(await request("/health", {}, 200, {}, "GET"), {
    status: "ok",
  });
  const { shareCode } = await request(path + "/quiz/create", {}, 201, {
    "x-admin-token": "workbench",
  });
  const url = "/quiz/" + shareCode;
  assert.equal((await request(url, {}, 200, {}, "GET")).questions.length, 6);
  replies.push(followUps, dual);
  assert.equal(
    (await request(url + "/round1", answers("AAAAAD"))).questions.length,
    3,
  );
  assert.deepEqual(await request(url + "/round2", answers("ABC", 7)), { card });
  await request(url + "/other", {}, 401);
});

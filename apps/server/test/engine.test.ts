import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import test, { type TestContext } from "node:test";
import type { Profile } from "@personadelta/shared";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/database.js";

async function listen(t: TestContext, server: Server) {
  server.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return "http://127.0.0.1:" + address.port;
}

async function setup(t: TestContext) {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const calls: {
    body: string;
    auth: string | undefined;
    path: string | undefined;
  }[] = [];
  const replies: unknown[] = [];
  const base = await listen(
    t,
    createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      calls.push({ body, auth: req.headers.authorization, path: req.url });
      const item = replies.shift();
      const reply = typeof item === "function" ? await item() : item;
      if (reply === undefined) {
        res.writeHead(401).end("private provider error");
        return;
      }
      if (reply === 400) {
        res.writeHead(400).end();
        return;
      }
      const content =
        typeof reply === "string"
          ? reply
          : "\x60\x60\x60json\n" + JSON.stringify(reply) + "\n\x60\x60\x60";
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    }),
  );
  const saved = { ...process.env };
  t.after(() => {
    process.env = saved;
  });
  process.env.LLM_BASE_URL = base + "/v1";
  process.env.LLM_MODEL = "mock";
  process.env.LLM_API_KEY = "default-secret";
  const api = await listen(t, createServer(createApp(db)));
  async function request(
    path: string,
    body: unknown = {},
    status = 200,
    headers: Record<string, string> = {},
    method = "POST",
  ) {
    const multipart = body instanceof FormData;
    const result = await fetch(api + "/api" + path, {
      method,
      headers: multipart
        ? headers
        : { "Content-Type": "application/json", ...headers },
      body:
        method === "GET" ? undefined : multipart ? body : JSON.stringify(body),
    });
    const output = await result.text();
    assert.equal(result.status, status, output);
    return output ? JSON.parse(output) : null;
  }
  const p: Profile = await request("/profiles", { alias: "synthetic" }, 201);
  return { db, base, replies, calls, request, path: "/profiles/" + p.id };
}

const delta = {
  language_fingerprint: {
    average_sentence_length_chars: 7,
    punctuation: ["！"],
    tone_particles: [],
    reply_rhythm: null,
    frequent_expressions: [],
  },
  defense_and_triggers: {
    defense_mechanisms: [],
    emotional_pain_points: [],
    hard_boundaries: [],
  },
  behavior: "先发一条短句",
  comparisons: [],
  axes: [{ axis: "communication_style", value: "短句", confidence: 95 }],
};
const material = {
  context_tag: "close_friend",
  source_type: "chat_log",
  text: "PRIVATE-INGEST-STRING",
};
const forecast = {
  natural_question: "好友突然取消双人旅行时会怎么回复？",
  prediction: "十分钟内发一条确认短句",
  secondary_possibility: "次日发语音追问",
  excluded: "立刻打电话质问",
  confidence: "high",
  reasoning: "此前场景中倾向短句",
  contexts: ["close_friend"],
  affected_axes: ["communication_style"],
  insufficient_evidence: false,
};
const image =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR9sAAAAASUVORK5CYII=";

test("BYOK isolation, compatible fallback, JSON recovery and sanitized failure", async (t) => {
  const { request, calls, base, replies } = await setup(t);
  replies.push(400, "not JSON", { ok: true }, { ok: true }, { ok: true });
  await request("/llm/test");
  assert.equal(calls[0]?.auth, "Bearer default-secret");
  assert.equal(calls[0]?.path, "/v1/chat/completions");
  assert.equal(JSON.parse(calls[1]!.body).response_format, undefined);
  await request("/llm/test", {}, 200, { "x-llm-base-url": base });
  assert.equal(calls[3]?.auth, "Bearer local");
  await request("/llm/test", {}, 200, {
    "x-llm-base-url": base + "/custom",
    "x-llm-api-key": "own",
    "x-llm-model": "other",
  });
  assert.equal(calls[4]?.auth, "Bearer own");
  assert.equal(calls[4]?.path, "/custom/chat/completions");
  assert.equal(JSON.parse(calls[4]!.body).model, "other");
  const err = await request("/llm/test", {}, 502);
  assert.doesNotMatch(err.error, /private|secret/);
});

test("incremental extraction protects anchors, compares contexts and discards images", async (t) => {
  const { request, path, calls, replies, db } = await setup(t);
  for (const bad of [
    { context_tag: "quiz" },
    { context_tag: undefined },
    { source_type: "calibrated_truth" },
    { source_type: "unknown" },
    { text: undefined },
  ])
    await request(path + "/ingest", { ...material, ...bad }, 400);
  assert.equal(calls.length, 0);
  replies.push(delta, forecast);
  await request(path + "/ingest", material);
  const f = await request(
    path + "/predict",
    { question: "好友取消行程会怎么回复？" },
    201,
  );
  assert.doesNotMatch(calls[1]!.body, /PRIVATE-INGEST-STRING/);
  const calibrated = await request("/predictions/" + f.id + "/calibrate", {
    score: 1,
    actual_answer: "先确认",
  });
  const comparison = { baseline: "close_friend", difference: "比好友场景更慢" };
  replies.push({
    ...delta,
    calibrated_anchors: [],
    comparisons: [comparison],
    language_fingerprint: {
      ...delta.language_fingerprint,
      punctuation: ["？"],
    },
  });
  const p: Profile = await request(path + "/ingest", {
    context_tag: "partner",
    source_type: "observer_intake",
    image_base64: image,
  });
  assert.deepEqual(p.calibrated_anchors, [calibrated.anchor]);
  assert.deepEqual(p.language_fingerprint.punctuation, ["！", "？"]);
  assert.equal(
    p.context_deltas.at(-1)?.observed_difference,
    comparison.difference,
  );
  assert.equal(p.derived_axes.communication_style?.evidence.length, 3);
  const form = new FormData();
  form.set("context_tag", "partner");
  form.set("source_type", "chat_log");
  form.set(
    "image",
    new Blob([Buffer.from(image, "base64")], { type: "image/png" }),
    "mock.png",
  );
  replies.push({ ...delta, comparisons: [comparison] });
  await request(path + "/ingest", form);
  for (const call of calls.slice(-2))
    assert.ok(call.body.includes("data:image/png;base64," + image));
  assert.ok(!db.serialize().includes(Buffer.from(image)));
  assert.ok(!db.serialize().includes(Buffer.from("PRIVATE-INGEST-STRING")));
});

test("blind context and weak axes override high model confidence", async (t) => {
  const { request, path, replies } = await setup(t);
  replies.push(delta, forecast, {
    ...forecast,
    affected_axes: ["decision_weights"],
  });
  await request(path + "/ingest", material);
  for (const question of ["伴侣取消旅行时会怎么回复？", "如何取舍？"]) {
    const result = await request(path + "/predict", { question }, 201);
    assert.equal(result.confidence, "low");
    assert.match(result.reasoning, /依据不足/);
  }
});

test("calibration is atomic, counted once and grouped by prediction-time confidence", async (t) => {
  const { request, path, replies } = await setup(t);
  replies.push(delta, forecast, forecast, {
    ...forecast,
    confidence: "medium",
  });
  const original = await request(path + "/ingest", material);
  const ids: string[] = [];
  for (let i = 0; i < 3; i++)
    ids.push(
      (
        await request(
          path + "/predict",
          { question: "好友突然取消行程怎么办？" },
          201,
        )
      ).id,
    );
  const endpoint = (i: number) => "/predictions/" + ids[i] + "/calibrate";
  await request(endpoint(0), { score: 0.7, actual_answer: "test" }, 400);
  for (const [i, score] of [1, 0.5, 0].entries()) {
    const input = { score, actual_answer: "合成反馈" + i };
    const result = await request(endpoint(i), input);
    assert.equal(result.anchor.weight, 1);
    await request(endpoint(i), input, 409);
  }
  const p = await request(path, {}, 200, {}, "GET");
  assert.deepEqual(p.stats, {
    total: 3,
    hit_rate: 0.5,
    high_confidence_total: 2,
    high_confidence_hit_rate: 0.75,
  });
  assert.equal(p.calibrated_anchors.length, 3);
  assert.equal(
    p.derived_axes.communication_style.confidence,
    original.derived_axes.communication_style.confidence - 13,
  );
  assert.equal(
    p.derived_axes.communication_style.evidence.at(-1).source,
    "calibrated_truth",
  );
});

test("batch rejects high-base-rate questions and commits only a valid set", async (t) => {
  const { request, path, replies, db } = await setup(t);
  const predictions = [
    "错过末班船",
    "借出的乐器损坏",
    "展览临时换馆",
    "合宿丢钥匙",
    "徒步遇到封路",
  ].map((q) => ({
    ...forecast,
    natural_question: q + "会怎么做？",
    prediction: q + "时十分钟内发消息确认",
  }));
  const invalid = {
    predictions: [
      { ...forecast, natural_question: "是否熬夜？" },
      ...predictions.slice(1),
    ],
  };
  replies.push(invalid, invalid, invalid, invalid, { predictions });
  await request(path + "/predictions/batch-test", { count: 4 }, 400);
  await request(path + "/predictions/batch-test", {}, 502);
  assert.equal(db.prepare("SELECT count(*) FROM predictions").pluck().get(), 0);
  const result = await request(path + "/predictions/batch-test", {}, 201);
  assert.equal(result.predictions.length, 5);
  assert.equal(
    new Set(result.predictions.map((f: { id: string }) => f.id)).size,
    5,
  );
  await request(path, { alias: "changed" }, 200, {}, "PATCH");
  assert.equal(
    (await request("/profiles", {}, 200, {}, "GET"))[0].alias,
    "changed",
  );
  await request(path, {}, 204, {}, "DELETE");
  await request(path, {}, 404, {}, "GET");
  assert.equal(db.prepare("SELECT count(*) FROM predictions").pluck().get(), 0);
});

test("slow material extraction cannot overwrite a concurrent calibration", async (t) => {
  const { request, path, replies, db } = await setup(t);
  replies.push(delta, forecast);
  await request(path + "/ingest", material);
  const f = await request(
    path + "/predict",
    { question: "好友取消旅行会如何回复？" },
    201,
  );
  let started!: () => void, release!: () => void;
  const pending = new Promise<void>((resolve) => {
    started = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  replies.push(async () => {
    started();
    await gate;
    return delta;
  });
  const slow = request(path + "/ingest", material, 409);
  await pending;
  try {
    await request("/predictions/" + f.id + "/calibrate", {
      actual_answer: "确认",
      score: 1,
    });
  } finally {
    release();
  }
  await slow;
  const p = await request(path, {}, 200, {}, "GET");
  assert.equal(p.calibrated_anchors.length, 1);
  assert.equal(
    db.prepare("SELECT count(*) FROM ingest_events").pluck().get(),
    1,
  );
});

test("reject verbatim material and malformed structured features before persistence", async (t) => {
  const { request, path, replies, db } = await setup(t);
  replies.push(
    { ...delta, behavior: material.text },
    { ...delta, behavior: "user@example.org" },
    { ...delta, axes: null },
  );
  await request(path + "/ingest", material, 502);
  assert.equal(
    db.prepare("SELECT count(*) FROM ingest_events").pluck().get(),
    0,
  );
  assert.equal(db.prepare("SELECT version FROM profiles").pluck().get(), 1);
});

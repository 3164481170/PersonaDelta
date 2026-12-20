import assert from "node:assert/strict";
import test from "node:test";
import type { Profile } from "@personadelta/shared";
import { setup, delta, forecast, material } from "./mock.js";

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

test("workbench summaries match detail and the pending queue survives reload until calibration", async (t) => {
  const { request, path, replies } = await setup(t);
  const get = (url: string) => request(url, {}, 200, {}, "GET");
  const [empty] = await get("/profiles");
  assert.equal(empty.hit_rate, null);
  assert.equal(empty.blind_count, 11);
  assert.equal("document" in empty, false);
  replies.push(delta, forecast);
  await request(path + "/ingest", material);
  const f = await request(
    path + "/predict",
    { question: "好友临时取消行程怎么办？" },
    201,
  );
  assert.deepEqual(await get(path + "/predictions"), [f]);
  await request("/predictions/" + f.id + "/calibrate", {
    actual_answer: "先确认",
    score: 0.5,
  });
  assert.deepEqual(await get(path + "/predictions"), []);
  const [summary] = await get("/profiles");
  assert.equal(summary.blind_count, 9);
  assert.equal(summary.hit_rate, 0.5);
  assert.equal(summary.high_confidence_hit_rate, 0.5);
  assert.equal(summary.total, 1);
});

test("multi-screen Base64 and multipart keep input order and omit original images from SQLite", async (t) => {
  const { request, path, replies, calls, db } = await setup(t);
  const fields = { context_tag: "visual", source_type: "chat_log" };
  // Exercise an encoded body larger than the old 8 MiB limit.
  const large = Buffer.concat([
    Buffer.from(image, "base64"),
    Buffer.alloc(3300000),
  ]).toString("base64");
  replies.push(delta, delta);
  await request(path + "/ingest", {
    ...fields,
    image_base64: [large, large, image],
  });
  const urls = (i: number) =>
    JSON.parse(calls[i]!.body)
      .messages[1].content.slice(1)
      .map((item: { image_url: { url: string } }) => item.image_url.url);
  const prefix = "data:image/png;base64,";
  assert.deepEqual(
    urls(0).map((url: string) => url.length),
    [large, large, image].map((v) => v.length + prefix.length),
  );
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  const screens = [
    image,
    Buffer.concat([Buffer.from(image, "base64"), Buffer.of(1)]).toString(
      "base64",
    ),
  ];
  for (const b64 of screens)
    form.append("image", new Blob([Buffer.from(b64, "base64")]), "screen.png");
  await request(path + "/ingest", form);
  assert.deepEqual(
    urls(1),
    screens.map((v) => prefix + v),
  );
  assert.equal(db.serialize().includes(Buffer.from(image)), false);
  await request(
    path + "/ingest",
    { ...fields, image_base64: [image, "invalid"] },
    400,
  );
  assert.equal(calls.length, 2);
});

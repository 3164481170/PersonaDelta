import assert from "node:assert/strict";
import test from "node:test";
import { Ajv } from "ajv";
import addFormats from "ajv-formats";
import schema from "../schemas/profile.schema.json" with { type: "json" };
import type { Profile } from "../index.js";

const ajv = new Ajv({ strict: true });
addFormats(ajv);
const validate = ajv.compile(schema);

const profile: Profile = {
  id: "test", alias: "synthetic", version: 1, updated_at: "2026-01-01T00:00:00Z",
  language_fingerprint: {
    average_sentence_length_chars: null, punctuation: [], tone_particles: [],
    reply_rhythm: null, frequent_expressions: [],
  },
  context_deltas: [],
  defense_and_triggers: { defense_mechanisms: [], emotional_pain_points: [], hard_boundaries: [] },
  derived_axes: {
    communication_style: null, attachment_tendency: null, aesthetic_preference: null,
    decision_weights: null, social_energy_cost: null,
  },
  blind_spots: { missing_contexts: ["quiz"], low_confidence_axes: [] },
  calibrated_anchors: [],
};

test("cold start and closed profile structure", () => {
  assert.ok(validate(profile));
  assert.ok(!validate({ ...profile, extra: true }));
  assert.ok(!validate({ ...profile, updated_at: "invalid" }));
  assert.ok(!validate({ ...profile, blind_spots: undefined }));
  assert.ok(!validate({ ...profile, context_deltas: [{ context: "other", baseline: "x", observed_difference: "y" }] }));
});

test("axes require confidence and matching evidence weights", () => {
  function check(confidence: number, evidence: unknown[]) {
    const axis = { value: "test", confidence, evidence };
    return validate({ ...profile, derived_axes: { ...profile.derived_axes, communication_style: axis } });
  }
  const weights = { calibrated_truth: 1, chat_log: 0.85, stealth_probe: 0.75, self_quiz: 0.6, observer_intake: 0.4 };
  for (const [source, weight] of Object.entries(weights)) {
    const evidence = [{ source, weight, reference: "test" }];
    assert.ok(check(100, evidence));
    assert.ok(check(0, evidence));
    assert.ok(!check(-1, evidence));
    assert.ok(!check(101, evidence));
    assert.ok(!check(50, [{ source, weight: 0, reference: "test" }]));
  }
  assert.ok(!check(50, []));
});

test("anchor scores are discrete", () => {
  for (const score of [0, 0.5, 1, 0.25]) {
    const anchor = { question: "q", prediction: "p", actual_answer: "a", score, weight: 1 };
    assert.equal(validate({ ...profile, calibrated_anchors: [anchor] }), score !== 0.25);
  }
});

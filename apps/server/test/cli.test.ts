import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/database.js";
import { store } from "../src/services/store.js";
import { emptyProfile } from "../src/services/profile.js";
import { listen } from "./mock.js";

const script = fileURLToPath(
  new URL(
    "../../../skill/persona-profiler/scripts/profile_store.py",
    import.meta.url,
  ),
);
const run = promisify(execFile);

for (const mode of ["db", "api-url"]) {
  test(
    "Skill CLI list / get / merge / calibrate / stats via --" + mode,
    async (t) => {
      const dir = mkdtempSync(join(tmpdir(), "personadelta-cli-"));
      const file = join(dir, "shared.sqlite");
      const input = join(dir, "patch.json");
      const db = openDatabase(file);
      t.after(() => {
        db.close();
        rmSync(dir, { recursive: true, force: true });
        assert.equal(existsSync(file), false);
      });
      const repo = store(db);
      const p = emptyProfile("合成测试");
      const other = emptyProfile("另一档案");
      repo.create(p);
      repo.create(other);
      const tokenFile = join(dir, "admin-token");
      if (mode === "api-url") {
        const saved = { ...process.env };
        t.after(() => {
          process.env = saved;
        });
        process.env.ADMIN_TOKEN = "cli-test";
        writeFileSync(tokenFile, "cli-test\n", { mode: 0o600 });
      }
      const url = await listen(t, createServer(createApp(db)));
      const invoke = async (...args: string[]) => {
        const { stdout, stderr } = await run("python3", [
          script,
          "--" + mode,
          mode === "db" ? file : url,
          ...(mode === "api-url" ? ["--admin-token-file", tokenFile] : []),
          ...args,
        ]);
        assert.equal(stderr, "");
        return JSON.parse(stdout);
      };
      const cli = (command: string, ...args: string[]) =>
        invoke(command, "--id", p.id, ...args);
      const merge = (patch: object) => {
        writeFileSync(input, JSON.stringify(patch));
        return cli("merge", "--input", input);
      };
      const fails = async (op: Promise<unknown>) =>
        assert.rejects(op, (err: { stdout: string; stderr: string }) => {
          assert.equal(err.stderr, "");
          assert.ok(JSON.parse(err.stdout).error);
          return true;
        });
      assert.deepEqual(await invoke("list"), repo.list());
      assert.equal((await cli("get")).id, p.id);
      assert.equal((await cli("stats")).hit_rate, null);
      const weak = {
        source_type: "observer_intake",
        derived_axes: {
          communication_style: { value: "长句", confidence: 100 },
        },
        defense_and_triggers: { hard_boundaries: ["不公开私人消息"] },
        calibrated_anchors: [{ score: 1 }],
      };
      await merge(weak);
      assert.equal(
        repo.get(p.id).derived_axes.communication_style?.confidence,
        40,
      );
      assert.equal(repo.get(p.id).calibrated_anchors.length, 0);
      await fails(merge({ ...weak, source_type: "calibrated_truth" }));
      await fails(
        merge({
          ...weak,
          language_fingerprint: { reply_rhythm: "data:image/png;base64,xx" },
        }),
      );
      await fails(merge({ ...weak, source_type: "chat_log" }));
      const strong = {
        source_type: "chat_log",
        context_tag: "close_friend",
        language_fingerprint: {
          punctuation: ["！"],
          average_sentence_length_chars: 7,
        },
        derived_axes: {
          communication_style: { value: "短句", confidence: 90 },
        },
        context_deltas: [
          {
            context: "close_friend",
            baseline: "初识",
            observed_difference: "更简短",
          },
        ],
      };
      const result = await merge(strong);
      assert.equal(result.derived_axes.communication_style.confidence, 77);
      assert.deepEqual(result.derived_axes.communication_style.sources, [
        "observer_intake",
        "chat_log",
      ]);
      assert.equal(result.version, 3);
      const updated = repo.get(p.id);
      assert.equal(updated.context_deltas.length, 1);
      assert.ok(!updated.blind_spots.missing_contexts.includes("close_friend"));
      const ids = repo
        .savePredictions(
          updated,
          (["high", "medium", "high", "high"] as const).map(
            (confidence, i) => ({
              confidence,
              natural_question: "合成问题" + i,
              prediction: "先确认",
              secondary_possibility: "稍后回复",
              excluded: "不回应",
              contexts: ["close_friend"],
              affected_axes: ["communication_style"],
              insufficient_evidence: false,
              reasoning: "模拟证据",
            }),
          ),
        )
        .map((f) => f.id);
      const grade = (i: number, score: string, ...cause: string[]) => [
        "--prediction-id",
        ids[i]!,
        "--score",
        score,
        "--actual",
        "合成回答",
        ...cause,
      ];
      await fails(invoke("calibrate", "--id", other.id, ...grade(0, "1")));
      await fails(cli("calibrate", ...grade(0, "0.5")));
      await fails(cli("calibrate", ...grade(0, "0.7")));
      assert.equal(repo.get(p.id).version, 3);
      const first = await cli("calibrate", ...grade(0, "1"));
      assert.equal(first.anchor.weight, 1);
      assert.ok(Number.isFinite(Date.parse(first.anchor.verified_at)));
      await fails(cli("calibrate", ...grade(0, "1")));
      await cli(
        "calibrate",
        ...grade(3, "0.5", "--root-cause", "stereotype_overfit"),
      );
      await cli(
        "calibrate",
        ...grade(1, "0", "--root-cause", "single_context_bias"),
      );
      await cli(
        "calibrate",
        ...grade(2, "0", "--root-cause", "blind_spot_violation"),
      );
      const snapshot = repo.get(p.id).calibrated_anchors;
      await merge({ ...weak, calibrated_anchors: [] });
      const after = repo.get(p.id);
      assert.deepEqual(after.calibrated_anchors, snapshot);
      assert.equal(snapshot[3]?.root_cause, "blind_spot_violation");
      assert.equal(after.derived_axes.communication_style?.value, "短句");
      assert.deepEqual((await cli("get")).needs_chat_log_or_probe, [
        "communication_style",
      ]);
      assert.deepEqual(await cli("stats"), {
        id: p.id,
        anchor_count: 4,
        total: 4,
        hit_rate: 1.5 / 4,
        high_confidence_total: 3,
        high_confidence_hit_rate: 0.5,
        blind_spots: after.blind_spots,
      });
      assert.deepEqual(await invoke("list"), repo.list());
    },
  );
}

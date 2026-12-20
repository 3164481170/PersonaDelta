import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { openDatabase } from "../src/database.js";
import { store } from "../src/services/store.js";
import { setup, delta, forecast, material } from "./mock.js";

const admin = { "x-admin-token": "workbench" };
const bearer = (token: string) => ({ Authorization: "Bearer " + token });
const makeClient = () => new Client({ name: "integration", version: "1.0.0" });

async function connect(t: TestContext, url: string, token: string) {
  const client = makeClient();
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: bearer(token) },
  });
  t.after(() => client.close());
  await client.connect(transport);
  return { client, transport };
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
) {
  const response = await client.callTool({ name, arguments: args });
  assert.ok(!response.isError, JSON.stringify(response.content));
  const [content] = response.content as { type: string; text: string }[];
  assert.equal(content?.type, "text");
  const data = JSON.parse(content!.text);
  assert.deepEqual(response.structuredContent, data);
  return data;
}

test("admin and MCP credentials are scoped, public status discloses only booleans", async (t) => {
  const { api, request, path } = await setup(t, "workbench", "agent");
  for (const [headers, authenticated] of [
    [{}, false],
    [bearer("agent"), false],
    [admin, true],
    [bearer("workbench"), true],
  ] as const) {
    assert.deepEqual(await request("/auth/status", {}, 200, headers, "GET"), {
      authEnabled: true,
      authenticated,
    });
    await request("/profiles", {}, authenticated ? 200 : 401, headers, "GET");
  }
  for (const route of [
    "/profiles",
    path + "/predict",
    path + "/quiz/create",
    "/predictions/id/calibrate",
    "/llm/test",
  ]) {
    await request(route, {}, 401);
  }
  const url = api + "/mcp";
  for (const headers of [
    new Headers(),
    bearer("bad"),
    bearer("workbench"),
    { "x-admin-token": "agent" },
  ] as const) {
    assert.equal((await fetch(url, { method: "POST", headers })).status, 401);
  }
  const origin = "https://allowed.example";
  const preflight = await fetch(url, {
    method: "OPTIONS",
    headers: { origin, "access-control-request-method": "POST" },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  assert.equal(
    (
      await fetch(url, {
        headers: { ...bearer("agent"), origin: "https://unknown.example" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await fetch(url, {
        headers: { ...bearer("agent"), "mcp-session-id": "missing" },
      })
    ).status,
    404,
  );
});

test("open local workbench does not enable unauthenticated HTTP MCP", async (t) => {
  const { api, request } = await setup(t);
  assert.deepEqual(await request("/auth/status", {}, 200, {}, "GET"), {
    authEnabled: false,
    authenticated: true,
  });
  assert.equal((await fetch(api + "/mcp", { method: "POST" })).status, 401);
});

test("stateless MCP accepts ADMIN_TOKEN fallback as Bearer only", async (t) => {
  const { api } = await setup(t, "workbench");
  assert.equal(
    (await fetch(api + "/mcp", { method: "POST", headers: admin })).status,
    401,
  );
  const { client, transport } = await connect(
    t,
    api + "/mcp?stateless=1",
    "workbench",
  );
  assert.equal(transport.sessionId, undefined);
  assert.equal((await call(client, "list_profiles")).profiles.length, 1);
});

test("session MCP tools use Web storage, mock model, blind-spot breaker and immutable anchors", async (t) => {
  const { api, request, replies, calls } = await setup(t, "workbench", "agent");
  const { client, transport } = await connect(t, api + "/mcp", "agent");
  assert.ok(transport.sessionId);
  assert.equal(
    (
      await fetch(api + "/mcp", {
        headers: { "mcp-session-id": transport.sessionId },
      })
    ).status,
    401,
  );
  assert.deepEqual((await client.listTools()).tools.map((x) => x.name).sort(), [
    "calibrate_prediction",
    "create_profile",
    "create_quiz_session",
    "generate_probes",
    "get_profile",
    "ingest_context",
    "list_profiles",
    "predict_question",
  ]);
  const resources = await client.listResources();
  assert.deepEqual(resources.resources.map((r) => r.uri).sort(), [
    "persona://rules/anti-barnum",
    "persona://rules/calibration",
  ]);
  for (const { uri } of resources.resources) {
    const result = await client.readResource({ uri });
    const content = result.contents[0];
    assert.ok(content && "text" in content);
    assert.match(content.text, /^# /);
  }
  const { id: profileId } = await call(client, "create_profile", {
    alias: "合成样例",
  });
  const { profiles } = await call(client, "list_profiles");
  assert.ok(
    profiles.some(
      (p: { id: string; blind_count: number }) =>
        p.id === profileId && p.blind_count > 0,
    ),
  );
  const profile = await call(client, "get_profile", { profileId });
  assert.ok(profile.blind_spots.missing_contexts.includes("partner"));
  assert.equal(profile.stats.total, 0);
  replies.push(forecast);
  const f = await call(client, "predict_question", {
    profileId,
    question: "伴侣取消行程时会怎么回复？",
    context_tag: "partner",
  });
  assert.equal(f.confidence, "low");
  const grade = {
    predictionId: f.id,
    actual_answer: "先问是否需要帮助",
    score: 0.5,
    root_cause: "single_context_bias",
  };
  assert.equal(
    (
      await client.callTool({
        name: "calibrate_prediction",
        arguments: { ...grade, score: 0.7 },
      })
    ).isError,
    true,
  );
  const { anchor, stats } = await call(client, "calibrate_prediction", grade);
  assert.equal(anchor.weight, 1);
  assert.equal(anchor.root_cause, grade.root_cause);
  assert.equal(stats.hit_rate, 0.5);
  assert.equal(stats.high_confidence_hit_rate, null);
  assert.equal(
    (await client.callTool({ name: "calibrate_prediction", arguments: grade }))
      .isError,
    true,
  );
  assert.equal(
    (
      await client.callTool({
        name: "ingest_context",
        arguments: { profileId, ...material, source_type: "calibrated_truth" },
      })
    ).isError,
    true,
  );
  const probes = [
    "一起去看展吗？",
    "周末想去哪？",
    "假期去海边吗？",
    "最近爱听什么歌？",
    "今晚想散步吗？",
  ];
  replies.push(delta, { probes });
  const ingested = await call(client, "ingest_context", {
    profileId,
    ...material,
  });
  assert.equal(
    ingested.calibrated_anchors[0].actual_answer,
    grade.actual_answer,
  );
  assert.deepEqual(
    (await call(client, "generate_probes", { profileId, count: 5 })).probes,
    probes,
  );
  assert.doesNotMatch(calls.at(-1)!.body, /PRIVATE-INGEST-STRING/);
  const session = await call(client, "create_quiz_session", {
    profileId,
    title: "周末小测",
  });
  assert.equal(session.path, "/q/" + session.shareCode);
  assert.equal(
    (await request("/quiz/" + session.shareCode, {}, 200, {}, "GET")).title,
    session.title,
  );
  const web = await request("/profiles/" + profileId, {}, 200, admin, "GET");
  assert.deepEqual(web.stats, stats);
  assert.deepEqual(web.calibrated_anchors, [anchor]);
  const id = transport.sessionId;
  await transport.terminateSession();
  assert.equal(
    (
      await fetch(api + "/mcp", {
        headers: { ...bearer("agent"), "mcp-session-id": id },
      })
    ).status,
    404,
  );
});

test("stdio entry points to the same SQLite file and emits only protocol messages", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "personadelta-stdio-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const cwd = join(dir, "apps/server");
  for (const file of ["src", "package.json"])
    cpSync(join(root, "apps/server", file), join(cwd, file), {
      recursive: true,
    });
  symlinkSync(
    join(root, "node_modules"),
    join(dir, "node_modules"),
    "junction",
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "src/mcp/stdio.ts"],
    cwd,
    stderr: "pipe",
  });
  const client = makeClient();
  const errors: Error[] = [];
  client.onerror = (err) => errors.push(err);
  try {
    await client.connect(transport);
    const p = await call(client, "create_profile", { alias: "本地样例" });
    const db = openDatabase(join(cwd, "data/personadelta.db"));
    try {
      assert.equal(store(db).get(p.id).alias, p.alias);
    } finally {
      db.close();
    }
    assert.deepEqual(errors, []);
  } finally {
    await client.close();
  }
});

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { TestContext } from "node:test";
import type { Profile } from "@personadelta/shared";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/database.js";

export async function listen(t: TestContext, server: Server) {
  server.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return "http://127.0.0.1:" + address.port;
}

export async function setup(t: TestContext, admin = "", mcp = "") {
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
  process.env.ADMIN_TOKEN = admin;
  process.env.MCP_TOKEN = mcp;
  process.env.MCP_ALLOWED_ORIGINS = "https://allowed.example";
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
  const p: Profile = await request("/profiles", { alias: "synthetic" }, 201, {
    "x-admin-token": admin,
  });
  return { api, db, base, replies, calls, request, path: "/profiles/" + p.id };
}

export const delta = {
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
export const material = {
  context_tag: "close_friend",
  source_type: "chat_log",
  text: "PRIVATE-INGEST-STRING",
};
export const forecast = {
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

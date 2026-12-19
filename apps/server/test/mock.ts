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

export async function setup(t: TestContext) {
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

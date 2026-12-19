import express, { type RequestHandler } from "express";
import type Database from "better-sqlite3";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { createMcpServer } from "./server.js";

function cors(requireMcp: RequestHandler): RequestHandler {
  const allowed = new Set(
    (process.env.MCP_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean),
  );
  return (req, res, next) => {
    const origin = req.get("origin");
    res.vary("Origin");
    if (origin) {
      if (
        origin !== req.protocol + "://" + req.get("host") &&
        !allowed.has(origin)
      ) {
        const deny = () => {
          res.status(403).json({ error: "Origin denied" });
        };
        if (req.method === "OPTIONS") return deny();
        return requireMcp(req, res, deny);
      }
      res.set({
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers":
          "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
        "Access-Control-Expose-Headers":
          "Mcp-Session-Id, Mcp-Protocol-Version, WWW-Authenticate",
      });
      if (
        req.method === "OPTIONS" &&
        req.get("access-control-request-method")
      ) {
        res.sendStatus(204);
        return;
      }
    }
    return requireMcp(req, res, next);
  };
}

type Session = {
  transport: StreamableHTTPServerTransport;
  timer: NodeJS.Timeout;
};

export function mcpHttp(db: Database.Database, requireMcp: RequestHandler) {
  const sessions = new Map<string, Session>();
  const handle: RequestHandler = async (req, res) => {
    const id = req.get("mcp-session-id");
    if (id) {
      const session = sessions.get(id);
      if (!session) {
        res
          .status(404)
          .json({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32001, message: "Session not found" },
          });
        return;
      }
      session.timer.refresh();
      await session.transport.handleRequest(req, res, req.body);
      return;
    }
    if (req.method !== "POST") {
      res.set("Allow", "POST").sendStatus(405);
      return;
    }
    const stateful =
      req.query.stateless !== "1" && isInitializeRequest(req.body);
    if (stateful && sessions.size >= 128) {
      res.sendStatus(503);
      return;
    }
    // A protocol instance belongs to one session or to one stateless POST.
    const server = createMcpServer(db);
    let activeId: string | undefined;
    function remove() {
      if (!activeId) return;
      clearTimeout(sessions.get(activeId)?.timer);
      sessions.delete(activeId);
      activeId = undefined;
    }
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
      sessionIdGenerator: stateful ? () => crypto.randomUUID() : undefined,
      onsessioninitialized: (key) => {
        activeId = key;
        const timer = setTimeout(() => {
          remove();
          void server.close();
        }, 30 * 60_000).unref();
        sessions.set(key, { transport, timer });
      },
      onsessionclosed: remove,
    });
    server.server.onclose = remove;
    await server.connect(transport);
    try {
      await transport.handleRequest(req, res, req.body);
    } finally {
      if (!activeId) await server.close();
    }
  };
  return {
    handlers: [cors(requireMcp), express.json({ limit: "512kb" }), handle],
    close: () =>
      Promise.allSettled(
        [...sessions.values()].map(({ transport }) => transport.close()),
      ),
  };
}

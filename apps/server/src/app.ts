import { auth } from "./middleware/auth.js";
import { mcpHttp } from "./mcp/http.js";
import { guestQuiz } from "./routes/coldStart.js";
import { api, errors } from "./routes/api.js";
import express from "express";
import type Database from "better-sqlite3";
import type { HealthResponse } from "@personadelta/shared";

export function createApp(db: Database.Database) {
  const app = express();
  app.disable("x-powered-by");
  const { status, requireAdmin, requireMcp } = auth();
  app.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.get("/api/auth/status", status);
  app.get<{}, HealthResponse>("/api/health", (_req, res) => {
    try {
      db.prepare("SELECT 1 FROM profiles LIMIT 1").get();
      res.json({ status: "ok" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });
  // Public handlers are mounted first. All remaining API handlers require an admin.
  app.use("/api/quiz", express.json({ limit: "8kb" }), guestQuiz(db), errors);
  app.use(
    "/api",
    requireAdmin,
    express.json({ limit: "8mb" }),
    api(db),
    errors,
  );
  const mcp = mcpHttp(db, requireMcp);
  app.all("/mcp", ...mcp.handlers, errors);
  return Object.assign(app, { closeMcp: mcp.close });
}

// Reverse proxies can expose this isolated listener without mounting the owner API.
export function createGuestApp(db: Database.Database) {
  const app = express();
  app.disable("x-powered-by");
  app.use("/api/quiz", express.json({ limit: "8kb" }), guestQuiz(db), errors);
  app.use((_req, res) => {
    res.sendStatus(404);
  });
  return app;
}

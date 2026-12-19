import { guestQuiz } from "./routes/coldStart.js";
import { api, errors } from "./routes/api.js";
import express from "express";
import type Database from "better-sqlite3";
import type { HealthResponse } from "@personadelta/shared";

export function createApp(db: Database.Database) {
  const app = express();
  app.disable("x-powered-by");
  app.get<{}, HealthResponse>("/api/health", (_req, res) => {
    try {
      db.prepare("SELECT 1 FROM profiles LIMIT 1").get();
      res.json({ status: "ok" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });
  app.use("/api", express.json({ limit: "8mb" }), api(db), errors);
  return app;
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

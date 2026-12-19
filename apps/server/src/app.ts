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

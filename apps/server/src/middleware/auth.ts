import { timingSafeEqual } from "node:crypto";
import type { Request, RequestHandler } from "express";

function matches(secret: string, value?: string) {
  if (!secret || !value) return false;
  const expected = Buffer.from(secret),
    provided = Buffer.from(value);
  return (
    expected.length === provided.length && timingSafeEqual(expected, provided)
  );
}

function bearer(req: Request) {
  return /^Bearer ([^\s,]+)$/i.exec(req.get("authorization") ?? "")?.[1];
}

export function auth(env: NodeJS.ProcessEnv = process.env) {
  const admin = env.ADMIN_TOKEN?.trim() ?? "";
  const mcp = env.MCP_TOKEN?.trim() || admin;
  const authenticated = (req: Request) =>
    !admin ||
    matches(admin, bearer(req)) ||
    matches(admin, req.get("x-admin-token"));
  const status: RequestHandler = (req, res) => {
    res.json({
      authEnabled: Boolean(admin),
      authenticated: authenticated(req),
    });
  };
  const requireAdmin: RequestHandler = (req, res, next) => {
    if (authenticated(req)) return next();
    res.status(401).json({ error: "请先解锁工作台" });
  };
  const requireMcp: RequestHandler = (req, res, next) => {
    if (matches(mcp, bearer(req))) return next();
    res
      .set("WWW-Authenticate", 'Bearer realm="PersonaDelta MCP"')
      .status(401)
      .json({ error: "Unauthorized" });
  };
  return { status, requireAdmin, requireMcp };
}

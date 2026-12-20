import { coldStart } from "./coldStart.js";
import { Router, type ErrorRequestHandler, type RequestHandler } from "express";
import multer from "multer";
import type Database from "better-sqlite3";
import { z } from "zod";
import { ApiError, llmFor } from "../services/llm.js";
import { mergeStructured, structuredInput } from "../services/profile.js";
import {
  workbench,
  alias,
  materialFields,
  question,
  grading,
} from "../services/workbench.js";
import { batchTest } from "../services/prediction.js";
import { store } from "../services/store.js";

const maxImage = 5 * 1024 * 1024;
const maxFiles = 5;
const checkLength: RequestHandler = (req, res, next) => {
  if (Number(req.get("content-length")) > 25 * 1024 * 1024)
    return next(new ApiError(413, "请求超过 25 MiB"));
  next();
};
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: maxImage,
    files: maxFiles,
    fields: 4,
    parts: maxFiles + 5,
    fieldSize: 128 * 1024,
  },
}).array("image", maxFiles);
const material = z.strictObject({
  ...materialFields,
  text: materialFields.text.optional(),
  image_base64: z
    .union([z.string().min(1), z.array(z.string().min(1)).min(1).max(maxFiles)])
    .optional(),
});

function imageURL(image: string | Buffer) {
  const encoded = typeof image === "string" ? image : undefined;
  const raw = encoded?.replace(/^data:image\/(?:jpeg|png|webp);base64,/i, "");
  if (raw && /[^A-Za-z0-9+/=]/.test(raw))
    throw new ApiError(400, "无效 Base64");
  const bytes = Buffer.isBuffer(image) ? image : Buffer.from(raw!, "base64");
  if (bytes.length > maxImage) throw new ApiError(413, "图片超过 5 MiB");
  const header = bytes.subarray(0, 12).toString("hex");
  const mime = header.startsWith("89504e470d0a1a0a")
    ? "png"
    : header.startsWith("ffd8ff")
      ? "jpeg"
      : /^52494646.{8}57454250/.test(header)
        ? "webp"
        : null;
  const base64 = bytes.toString("base64");
  bytes.fill(0);
  if (!mime || (raw && base64.replace(/=+$/, "") !== raw.replace(/=+$/, "")))
    throw new ApiError(400, "仅支持 PNG、JPEG、WebP");
  return "data:image/" + mime + ";base64," + base64;
}

export function api(db: Database.Database) {
  const router = Router();
  const repo = store(db);
  const service = workbench(db);
  router.use(coldStart(db));
  router.post("/profiles", (req, res) => {
    const p = service.create(alias.parse(req.body).alias);
    res.status(201).json(p);
  });
  router.get("/profiles", (_req, res) => {
    res.json(repo.list());
  });
  router.get("/profiles/:id", (req, res) => {
    const p = repo.get(req.params.id);
    res.json({ ...p, stats: repo.stats(p.id) });
  });
  router.patch("/profiles/:id", (req, res) => {
    const p = repo.get(req.params.id);
    p.alias = alias.parse(req.body).alias;
    repo.update(p);
    res.json(p);
  });
  router.delete("/profiles/:id", (req, res) => {
    repo.remove(req.params.id);
    res.sendStatus(204);
  });
  router.post("/llm/test", async (req, res) => {
    const result = await llmFor(req)(
      "连通性测试，请返回 JSON 对象 ok 为 true。",
      {},
      z.object({ ok: z.literal(true) }),
    );
    res.json(result);
  });
  router.post("/profiles/:id/merge", (req, res) => {
    const patch = structuredInput.parse(req.body);
    const p = repo.get(req.params.id);
    const event = crypto.randomUUID();
    mergeStructured(p, patch, event);
    repo.record(p, event, patch.source_type, patch);
    res.json(p);
  });
  router.post("/profiles/:id/ingest", checkLength, upload, async (req, res) => {
    const files = Array.isArray(req.files) ? req.files : [];
    try {
      const profileId = z.string().parse(req.params.id);
      const input = material.parse(req.body);
      const encoded = input.image_base64;
      if (files.length && encoded)
        throw new ApiError(400, "请只使用一种图片上传方式");
      const images = encoded
        ? (Array.isArray(encoded) ? encoded : [encoded]).map(imageURL)
        : files.map((f) => imageURL(f.buffer));
      delete input.image_base64;
      if (!input.text && !images.length)
        throw new ApiError(400, "请提供文本或图片");
      res.json(await service.ingest(llmFor(req), profileId, input, images));
    } finally {
      for (const file of files) file.buffer.fill(0);
      delete req.files;
      req.body = undefined;
    }
  });
  router.get("/profiles/:id/predictions", (req, res) => {
    res.json(repo.pending(req.params.id));
  });
  router.post("/profiles/:id/predict", async (req, res) => {
    const input = question.parse(req.body);
    res
      .status(201)
      .json(await service.predict(llmFor(req), req.params.id, input));
  });
  router.post("/profiles/:id/predictions/batch-test", async (req, res) => {
    const { count } = z
      .strictObject({ count: z.number().int().min(5).max(10).default(5) })
      .parse(req.body ?? {});
    const p = repo.get(req.params.id);
    const items = await batchTest(llmFor(req), p, count);
    res.status(201).json({ predictions: repo.savePredictions(p, items) });
  });
  router.post("/predictions/:predictionId/calibrate", (req, res) => {
    const { profile_id, ...input } = grading
      .extend({ profile_id: z.string().min(1).optional() })
      .parse(req.body);
    res.json(service.calibrate(req.params.predictionId, input, profile_id));
  });
  return router;
}

// Never echo provider exceptions, request bodies, credentials or validation inputs.
export const errors: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ApiError)
    res.status(err.status).json({ error: err.message });
  else if (err instanceof z.ZodError)
    res.status(400).json({
      error: "参数无效",
      fields: err.issues.map((i) => i.path.join(".")),
    });
  else if (err?.status === 413 || err?.code === "LIMIT_FILE_SIZE")
    res.status(413).json({ error: "请求体过大" });
  else if (err instanceof multer.MulterError || err?.status === 400)
    res.status(400).json({ error: "请求格式错误" });
  else res.status(500).json({ error: "服务异常" });
};

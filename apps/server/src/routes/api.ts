import { coldStart } from "./coldStart.js";
import { Router, type ErrorRequestHandler, type Request } from "express";
import multer from "multer";
import type Database from "better-sqlite3";
import { z } from "zod";
import { ApiError, llmFor } from "../services/llm.js";
import {
  axes,
  contexts,
  allContexts,
  emptyProfile,
  ingest,
  mergeStructured,
  structuredInput,
  sources,
} from "../services/profile.js";
import { batchTest, predict } from "../services/prediction.js";
import { store } from "../services/store.js";

const maxImage = 5 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: maxImage,
    files: 1,
    fields: 4,
    parts: 6,
    fieldSize: 128 * 1024,
  },
}).single("image");
const alias = z.strictObject({ alias: z.string().trim().min(1).max(100) });
const material = z.strictObject({
  context_tag: z.enum(contexts),
  source_type: z.enum(sources),
  text: z.string().trim().min(1).max(30000).optional(),
  image_base64: z.string().min(1).optional(),
});

function imageURL(req: Request, encoded?: string) {
  if (!req.file && !encoded) return;
  if (req.file && encoded) throw new ApiError(400, "请只上传一张图片");
  const raw = encoded?.replace(/^data:image\/(?:jpeg|png|webp);base64,/i, "");
  if (raw && /[^A-Za-z0-9+/=]/.test(raw))
    throw new ApiError(400, "无效 Base64");
  const bytes = req.file?.buffer ?? Buffer.from(raw!, "base64");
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
  router.use(coldStart(db));
  router.post("/profiles", (req, res) => {
    const p = emptyProfile(alias.parse(req.body).alias);
    repo.create(p);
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
  router.post("/profiles/:id/ingest", upload, async (req, res) => {
    try {
      const p = repo.get(z.string().parse(req.params.id));
      const input = material.parse(req.body);
      const image = imageURL(req, input.image_base64);
      delete input.image_base64;
      if (!input.text && !image) throw new ApiError(400, "请提供文本或图片");
      const id = crypto.randomUUID();
      const payload = await ingest(
        llmFor(req),
        p,
        input.context_tag,
        input.source_type,
        id,
        input.text,
        image,
      );
      repo.record(p, id, input.source_type, payload);
      res.json(p);
    } finally {
      req.file?.buffer.fill(0);
      delete req.file;
      req.body = undefined;
    }
  });
  router.get("/profiles/:id/predictions", (req, res) => {
    res.json(repo.pending(req.params.id));
  });
  router.post("/profiles/:id/predict", async (req, res) => {
    const input = z
      .strictObject({
        question: z.string().trim().min(1).max(1000),
        context_tag: z.enum(allContexts).optional(),
        axis: z.enum(axes).optional(),
      })
      .parse(req.body);
    const p = repo.get(req.params.id);
    const f = await predict(llmFor(req), p, input);
    res.status(201).json(repo.savePredictions(p, [f])[0]);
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
    const input = z
      .strictObject({
        profile_id: z.string().min(1).optional(),
        root_cause: z
          .enum([
            "stereotype_overfit",
            "single_context_bias",
            "beauty_filter_noise",
            "blind_spot_violation",
          ])
          .optional(),
        actual_answer: z.string().trim().min(1).max(2000),
        score: z.union([z.literal(0), z.literal(0.5), z.literal(1)]),
      })
      .parse(req.body);
    const { profile_id, root_cause, ...feedback } = input;
    res.json(
      repo.feedback(
        req.params.predictionId,
        root_cause ? { ...feedback, root_cause } : feedback,
        profile_id,
      ),
    );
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

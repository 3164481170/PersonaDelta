import { readFile } from "node:fs/promises";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type Database from "better-sqlite3";
import { z } from "zod";
import { ApiError, llmFor } from "../services/llm.js";
import { store } from "../services/store.js";
import { compact } from "../services/profile.js";
import {
  workbench,
  alias,
  materialFields,
  probeOptions,
  quizOptions,
  question,
  grading,
} from "../services/workbench.js";

const profileId = z.string().min(1).max(128);
async function result(
  run: () => object | Promise<object>,
): Promise<CallToolResult> {
  try {
    const data = await run();
    return {
      content: [{ type: "text", text: JSON.stringify(data) }],
      structuredContent: { ...data },
    };
  } catch (error) {
    const text =
      error instanceof ApiError
        ? error.message
        : "操作未完成，请检查本地服务。";
    return { isError: true, content: [{ type: "text", text }] };
  }
}

export function createMcpServer(db: Database.Database) {
  const server = new McpServer({ name: "personadelta", version: "1.0.0" });
  const repo = store(db);
  const service = workbench(db);
  server.registerTool(
    "list_profiles",
    {
      description: "列出人物摘要、命中率和盲区数量。",
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true },
    },
    () => result(() => ({ profiles: repo.list() })),
  );
  server.registerTool(
    "get_profile",
    {
      description: "读取压缩画像、盲区和命中率，不读取原始素材。",
      inputSchema: z.strictObject({ profileId }),
      annotations: { readOnlyHint: true },
    },
    ({ profileId }) =>
      result(() => {
        const p = repo.get(profileId);
        return {
          id: p.id,
          alias: p.alias,
          version: p.version,
          updated_at: p.updated_at,
          ...compact(p),
          stats: repo.stats(p.id),
        };
      }),
  );
  server.registerTool(
    "create_profile",
    { description: "按昵称创建人物档案并返回 ID。", inputSchema: alias },
    ({ alias }) => result(() => service.create(alias)),
  );
  server.registerTool(
    "ingest_context",
    {
      description:
        "将已授权的文本发送到配置的模型提取特征，按关系场景增量合并。",
      inputSchema: z.strictObject({ profileId, ...materialFields }),
    },
    ({ profileId, ...input }) =>
      result(async () => {
        const p = await service.ingest(llmFor(), profileId, input);
        return { id: p.id, version: p.version, ...compact(p) };
      }),
  );
  server.registerTool(
    "generate_probes",
    {
      description: "根据盲区生成 5 至 8 句日常破冰问法。",
      inputSchema: probeOptions.extend({ profileId }),
    },
    ({ profileId, count }) =>
      result(() => service.probes(llmFor(), profileId, count)),
  );
  server.registerTool(
    "create_quiz_session",
    {
      description: "创建一次性问卷并返回 shareCode、标题和相对路径。",
      inputSchema: quizOptions.extend({ profileId }),
    },
    ({ profileId, title }) =>
      result(() => service.createQuiz(profileId, title)),
  );
  server.registerTool(
    "predict_question",
    {
      description: "基于压缩画像生成并保存可证伪预测。返回的 id 用于校准。",
      inputSchema: question.extend({ profileId }),
    },
    ({ profileId, ...input }) =>
      result(() => service.predict(llmFor(), profileId, input)),
  );
  server.registerTool(
    "calibrate_prediction",
    {
      description:
        "按预测 ID 提交真实答案和评分，写入硬锚点并更新命中率。每题仅一次。",
      inputSchema: grading.extend({ predictionId: z.string().min(1).max(128) }),
    },
    ({ predictionId, ...input }) =>
      result(() => {
        const { anchor, stats, profile } = service.calibrate(
          predictionId,
          input,
        );
        return { profileId: profile.id, anchor, stats };
      }),
  );
  for (const [name, file] of [
    ["anti-barnum", "anti_barnum_rules.md"],
    ["calibration", "calibration_rubric.md"],
  ] as const) {
    const url = new URL(
      "../../../../skill/persona-profiler/references/" + file,
      import.meta.url,
    );
    server.registerResource(
      name,
      "persona://rules/" + name,
      { mimeType: "text/markdown" },
      async (uri) => ({
        contents: [
          {
            uri: uri.href,
            mimeType: "text/markdown",
            text: await readFile(url, "utf8"),
          },
        ],
      }),
    );
  }
  return server;
}

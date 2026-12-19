import type { Profile } from "@personadelta/shared";

export type Stats = {
  total: number;
  hit_rate: number | null;
  high_confidence_total: number;
  high_confidence_hit_rate: number | null;
};
export type Summary = Pick<Profile, "id" | "alias" | "updated_at" | "version"> &
  Stats & { blind_count: number };
export type Detail = Profile & { stats: Stats };
export type Prediction = {
  id: string;
  natural_question: string;
  prediction: string;
  secondary_possibility: string;
  excluded: string;
  confidence: "high" | "medium" | "low";
  reasoning: string;
  insufficient_evidence: boolean;
};
export type Settings = { base: string; key: string; model: string };
const storageKey = "personadelta.llm";
export function settings(): Settings {
  try {
    const { base, key, model } = JSON.parse(
      localStorage.getItem(storageKey) ?? "{}",
    );
    return { base: base || "", key: key || "", model: model || "" };
  } catch {
    return { base: "", key: "", model: "" };
  }
}
function validate(config: Settings) {
  if (
    Object.values(config).some((v) => typeof v !== "string" || /[^ -~]/.test(v))
  )
    throw new Error("请检查服务地址、模型名和密钥，移除换行或非英文字符。");
  if (config.base.trim() && !/^https?:\/\//i.test(config.base.trim()))
    throw new Error("服务地址需要以 http:// 或 https:// 开头。");
}
export function saveSettings(config: Settings) {
  validate(config);
  localStorage.setItem(storageKey, JSON.stringify(config));
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
  config?: Settings,
): Promise<T> {
  const headers = new Headers();
  const guest = path.startsWith("/quiz/");
  if (!guest) {
    const { base, key, model } = config ?? settings();
    validate({ base, key, model });
    for (const [name, value] of [
      ["base-url", base],
      ["api-key", key],
      ["model", model],
    ] as const) {
      if (value.trim()) headers.set("x-llm-" + name, value.trim());
    }
  }
  const multipart = body instanceof FormData;
  if (body !== undefined && !multipart)
    headers.set("Content-Type", "application/json");
  const response = await fetch("/api" + path, {
    headers,
    method,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(195000),
    body: multipart ? body : JSON.stringify(body),
  }).catch(() => {
    throw new Error("请求超时或无法连接服务，请检查网络后重试。");
  });
  if (response.status === 204) return undefined as T;
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null)
    throw new ApiError(
      response.status,
      guest
        ? "问卷暂时无法加载，请稍后重试。"
        : result?.error || "服务暂不可用，请检查后端连接。",
    );
  return result;
}

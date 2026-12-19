import { useState, useEffect, useRef, type ReactNode } from "react";
import { Check, Copy, LoaderCircle, X, AlertCircle } from "lucide-react";
import { api, saveSettings, settings } from "./lib/api";

export const date = (s: string) =>
  new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(s));
export const percent = (v: number | null) =>
  v === null ? "—" : Math.round(v * 1000) / 10 + "%";
export function useTask() {
  const lock = useRef(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function run(label: string, fn: () => Promise<void>, success = "") {
    if (lock.current) return;
    lock.current = true;
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await fn();
      setNotice(success);
    } catch (e) {
      setError(e instanceof Error ? e.message : "请求失败，请重试");
    } finally {
      lock.current = false;
      setBusy("");
    }
  }
  const status = busy ? (
    <p className="status" role="status">
      <LoaderCircle className="spin" />
      {busy}
    </p>
  ) : error ? (
    <p className="status bad" role="alert">
      <AlertCircle />
      {error}
    </p>
  ) : notice ? (
    <p className="status" role="status">
      <Check />
      {notice}
    </p>
  ) : null;
  return {
    run,
    busy,
    status,
    error,
    clear: () => {
      setNotice("");
      setError("");
    },
  };
}

export function CopyButton({
  text,
  label = "复制",
}: {
  text: string;
  label?: string;
}) {
  const [state, setState] = useState("");
  useEffect(() => {
    setState("");
  }, [text]);
  useEffect(() => {
    if (state) {
      const t = setTimeout(() => setState(""), 2200);
      return () => clearTimeout(t);
    }
  }, [state]);
  return (
    <button
      className="quiet copy"
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState("已复制");
        } catch {
          const input = document.createElement("textarea");
          input.value = text;
          input.style.position = "fixed";
          input.style.opacity = "0";
          document.body.append(input);
          input.select();
          try {
            setState(document.execCommand("copy") ? "已复制" : "请手动复制");
          } catch {
            setState("请手动复制");
          } finally {
            input.remove();
          }
        }
      }}
    >
      {state === "已复制" ? <Check /> : <Copy />}
      {state || label}
    </button>
  );
}
export function Modal({
  title,
  close,
  children,
  locked = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  locked?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) close();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !locked) close();
      }}
    >
      <div className="stack">
        <div className="row">
          <h2>{title}</h2>
          <button
            className="icon"
            aria-label="关闭"
            disabled={locked}
            onClick={close}
          >
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function ModelSettings({ close }: { close: () => void }) {
  const [config, set] = useState(settings);
  const task = useTask();
  const field = (id: keyof typeof config, label: string, hint: string) => (
    <label>
      {label}
      <input
        value={config[id]}
        autoComplete="off"
        type={id === "key" ? "password" : "text"}
        placeholder={hint}
        onChange={(e) => {
          task.clear();
          set({
            ...config,
            ...(id === "base" ? { key: "" } : {}),
            [id]: e.target.value,
          });
        }}
      />
    </label>
  );
  return (
    <Modal title="模型设置" close={close} locked={!!task.busy}>
      <p>
        支持 OpenAI 兼容服务及本地
        Ollama。留空使用服务端默认配置。更换地址时请自行填写密钥，本地模型可留空。
      </p>
      <fieldset disabled={!!task.busy} className="stack">
        <div className="flex gap-2 flex-wrap">
          {[
            ["服务端默认", ""],
            ["OpenAI", "https://api.openai.com/v1"],
            ["Ollama", "http://127.0.0.1:11434/v1"],
          ].map(([label, base]) => (
            <button
              key={label}
              className="soft small"
              onClick={() => {
                task.clear();
                set({ base: base!, key: "", model: "" });
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {field("base", "服务地址", "https://…/v1")}
        {field("model", "模型名称", "例如 gpt-4o-mini 或 qwen3:8b")}
        {field("key", "API 密钥", "仅保存在当前浏览器")}
        <small>密钥将以明文保存在本机浏览器。访客问卷使用服务端配置。</small>
      </fieldset>
      {task.status}
      <div className="row">
        <button
          className="outline"
          disabled={!!task.busy}
          onClick={() =>
            task.run(
              "正在测试连接…",
              async () => {
                await api("/llm/test", {}, "POST", config);
              },
              "连接成功，模型可以正常响应。",
            )
          }
        >
          测试连接
        </button>
        <button
          disabled={!!task.busy}
          onClick={() =>
            task.run("正在保存…", async () => {
              saveSettings(config);
              close();
            })
          }
        >
          保存设置
        </button>
      </div>
    </Modal>
  );
}

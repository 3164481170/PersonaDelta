import { useState, useRef, type FormEvent } from "react";
import { ImagePlus, X, Paperclip, Link2, Sparkles } from "lucide-react";
import type { Profile } from "@personadelta/shared";
import { api } from "./lib/api";
import { useTask, CopyButton } from "./ui";
import { modes } from "./modes";

type Props = { path: string; update: (p: Profile) => void };
const contexts = {
  partner: "伴侣",
  close_friend: "死党",
  stranger: "陌生人",
  public_social: "公开社媒",
  visual: "视觉资料",
};
const sources = {
  chat_log: "聊天记录",
  stealth_probe: "自然问答",
  self_quiz: "自填问卷",
  observer_intake: "观察代答",
};
function Select({
  name,
  options,
  title,
  required = true,
}: {
  name: string;
  options: Record<string, string>;
  title: string;
  required?: boolean;
}) {
  return (
    <label>
      {title}
      <select name={name} required={required} defaultValue="">
        <option value="">{required ? "请选择" : "暂不指定"}</option>
        {Object.entries(options).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}
function Success() {
  return (
    <a href="#view" className="back">
      查看最新画像 →
    </a>
  );
}
function Chat({ path, update }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [files, attach] = useState<File[]>([]);
  const [text, write] = useState("");
  const [warning, warn] = useState("");
  const [done, finish] = useState(false);
  const task = useTask();
  async function add(selected: FileList) {
    const f = selected[0];
    warn("");
    finish(false);
    if (!f) return;
    if (
      selected.length === 1 &&
      (f.type === "text/plain" || f.name.endsWith(".txt"))
    ) {
      try {
        if (f.size > 120000) throw Error();
        const t = await f.text();
        if (t.length > 30000) throw Error();
        write(t);
      } catch {
        warn("请上传不超过 30000 字的文本文件。");
      }
    } else {
      const next = [...files, ...selected];
      if (
        next.length > 5 ||
        next.reduce((size, file) => size + file.size, 0) > 24 * 1024 * 1024
      )
        warn("最多添加 5 张截图，附件合计不超过 24 MiB。");
      else if (
        next.some(
          (file) =>
            !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
            file.size > 5242880,
        )
      )
        warn("请选择每张不超过 5 MiB 的 PNG、JPEG 或 WebP 图片。");
      else attach(next);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    for (const file of files) data.append("image", file);
    if (!text.trim()) data.delete("text");
    finish(false);
    task.run(
      "正在提取特征并对比场景，请稍候…",
      async () => {
        update(await api(path + "/ingest", data));
        attach([]);
        write("");
        finish(true);
      },
      "录入完成，画像已更新。",
    );
  }
  return (
    <form
      onSubmit={submit}
      onPaste={(e) => {
        const f = e.clipboardData.files[0];
        if (f && !task.busy) {
          e.preventDefault();
          void add(e.clipboardData.files);
        }
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (task.busy) return;
        const f = e.dataTransfer.files[0];
        if (f) void add(e.dataTransfer.files);
        else write(e.dataTransfer.getData("text/plain"));
      }}
    >
      <fieldset className="stack" disabled={!!task.busy}>
        <h3>聊天记录与截图</h3>
        <div className="grid grid-cols-2 gap-3">
          <Select name="context_tag" options={contexts} title="关系场景 *" />
          <Select name="source_type" options={sources} title="素材来源 *" />
        </div>
        <label>
          对话内容
          <textarea
            name="text"
            rows={6}
            maxLength={30000}
            placeholder="粘贴文字或截图，标明对话双方及需要了解的对象…"
            value={text}
            onChange={(e) => {
              write(e.target.value);
              finish(false);
              task.clear();
            }}
          />
        </label>
        <input
          ref={input}
          hidden
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,.txt"
          onChange={(e) => {
            if (e.target.files) void add(e.target.files);
            e.target.value = "";
          }}
        />
        {files.map((file, i) => (
          <div className="row" key={i}>
            <span>
              <Paperclip /> {file.name}
            </span>
            <button
              className="icon"
              type="button"
              aria-label="移除附件"
              onClick={() => {
                attach(files.filter((_, j) => j !== i));
                warn("");
              }}
            >
              <X />
            </button>
          </div>
        ))}
        {files.length < 5 && (
          <button
            className="drop"
            type="button"
            onClick={() => input.current?.click()}
          >
            <ImagePlus />
            点击或拖入图片（最多 5 张）或 TXT 文件
          </button>
        )}
        {warning && (
          <p className="bad" role="alert">
            {warning}
          </p>
        )}
        <small>
          图片仅用于特征提取，不会在服务端留存原图。素材会发送至所选模型，请先取得授权并脱敏。
        </small>
        {task.status}
        <div className="flex gap-4 items-center flex-wrap">
          <button disabled={!text.trim() && !files.length}>提交素材</button>
          {done && <Success />}
        </div>
      </fieldset>
    </form>
  );
}
function Quiz({ path }: { path: string }) {
  const [title, set] = useState("微习惯与社交电量小测");
  const [link, show] = useState("");
  const task = useTask();
  return (
    <fieldset className="stack" disabled={!!task.busy}>
      <h3>生成分享问卷</h3>
      <p>
        先回答 6 道日常小题，再根据回答生成 3
        道追问。访客完成后会看到趣味卡片，档案将同步更新。
      </p>
      <label>
        问卷标题
        <input
          maxLength={160}
          value={title}
          onChange={(e) => {
            show("");
            set(e.target.value);
          }}
        />
      </label>
      <small>
        问卷使用服务端模型。请告知对方数据用途，分享时仅发送问卷链接。
      </small>
      <button
        onClick={() =>
          task.run("正在生成专属链接…", async () => {
            const { shareCode } = await api<{ shareCode: string }>(
              path + "/quiz/create",
              title.trim() ? { title } : {},
            );
            show(
              new URL(
                "/q/" + shareCode,
                import.meta.env.VITE_QUIZ_ORIGIN || location.origin,
              ).href,
            );
          })
        }
      >
        <Link2 />
        {link ? "生成新链接" : "生成问卷链接"}
      </button>
      {task.status}
      {link && (
        <div className="stack inset">
          <a href={link} target="_blank" rel="noreferrer">
            {link}
          </a>
          <CopyButton text={link} label="复制链接" />
          <small>
            每个链接可完成一次。对方完成后，点击上方刷新查看档案。本机地址仅限本机访问，跨设备分享需部署访客站点。
          </small>
        </div>
      )}
    </fieldset>
  );
}
function Probes({ path, update }: Props) {
  const [items, list] = useState<string[]>([]);
  const [question, ask] = useState("");
  const [reply, answer] = useState("");
  const [done, set] = useState(false);
  const task = useTask();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const context_tag = data.get("context_tag") || undefined;
        set(false);
        task.run(
          "正在提取回答特征…",
          async () => {
            update(
              await api(path + "/probes/intake", {
                question,
                reply,
                context_tag,
              }),
            );
            answer("");
            set(true);
          },
          "回复已录入。",
        );
      }}
    >
      <fieldset disabled={!!task.busy} className="stack">
        <h3>聊天破冰包</h3>
        <p>根据尚未覆盖的场景和特征，准备 6 句适合日常聊天的问题。</p>
        <button
          type="button"
          onClick={() => {
            set(false);
            task.run("正在生成破冰问题…", async () => {
              const result = await api<{ probes: string[] }>(
                path + "/probes/generate",
                { count: 6 },
              );
              list(result.probes);
            });
          }}
        >
          <Sparkles />
          {items.length ? "换一组" : "生成破冰问题"}
        </button>
        {items.map((q) => (
          <div key={q} className="row entry">
            <button type="button" className="pick" onClick={() => ask(q)}>
              {q}
            </button>
            <CopyButton text={q} />
          </div>
        ))}
        <label>
          实际提问
          <input
            maxLength={500}
            value={question}
            required
            placeholder="点选上方问题或自己输入"
            onChange={(e) => ask(e.target.value)}
          />
        </label>
        <Select
          name="context_tag"
          options={contexts}
          title="关系场景（可选）"
          required={false}
        />
        <label>
          对方的回复
          <textarea
            rows={3}
            required
            maxLength={3000}
            value={reply}
            onChange={(e) => answer(e.target.value)}
          />
        </label>
        {task.status}
        <div className="flex gap-4 items-center">
          <button disabled={!reply.trim() || !question.trim()}>录入回复</button>
          {done && <Success />}
        </div>
      </fieldset>
    </form>
  );
}
function Observer({ path, update }: Props) {
  const task = useTask();
  const [done, set] = useState(false);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = Object.fromEntries(
          [...new FormData(form)].filter(([, v]) => String(v).trim()),
        );
        set(false);
        task.run(
          "正在整理观察线索…",
          async () => {
            if (!Object.keys(data).length) throw Error("请至少填写一项观察。");
            update(await api(path + "/intake/observer", data));
            form.reset();
            set(true);
          },
          "观察已录入。",
        );
      }}
    >
      <fieldset className="stack" disabled={!!task.busy}>
        <h3>观察者碎片代答</h3>
        <p>
          只写你亲眼观察到的细节，未知项可留空。这些印象将作为低置信度线索。
        </p>
        {Object.entries({
          social_style: "朋友圈画风",
          reply_rhythm: "回复节奏",
          aesthetic_style: "审美风格",
          hobbies: "兴趣爱好",
          impressions: "其他已知印象",
        }).map(([k, v]) => (
          <label key={k}>
            {v}
            <textarea rows={2} name={k} maxLength={1000} />
          </label>
        ))}
        {task.status}
        <div className="flex gap-4 items-center">
          <button>提交观察</button>
          {done && <Success />}
        </div>
      </fieldset>
    </form>
  );
}
export default function Intake({ mode, ...props }: Props & { mode: string }) {
  const selected = modes.some((m) => m.key === mode) ? mode : "chat";
  return (
    <div className="intake">
      <aside>
        {modes.map(({ key, name, icon: Icon }) => (
          <a
            href={"#" + key}
            aria-current={selected === key ? "page" : undefined}
            key={key}
          >
            <Icon />
            {name}
          </a>
        ))}
      </aside>
      <div className="panel">
        {[Chat, Quiz, Probes, Observer].map((Form, i) => (
          <div key={i} hidden={selected !== modes[i]!.key}>
            <Form {...props} />
          </div>
        ))}
      </div>
    </div>
  );
}

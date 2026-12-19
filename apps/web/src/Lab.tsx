import { useState, useEffect } from "react";
import { Sparkles, Layers, TriangleAlert } from "lucide-react";
import { api, type Prediction, type Detail } from "./lib/api";
import { useTask, CopyButton } from "./ui";
import { Anchors } from "./Anchors";

function Forecast({
  f,
  complete,
}: {
  f: Prediction;
  complete: (id: string, p: Detail) => void;
}) {
  const [answer, set] = useState("");
  const task = useTask();
  const score = (value: number) =>
    task.run("正在校准并更新命中率…", async () => {
      const { profile, stats } = await api<{
        profile: Omit<Detail, "stats">;
        stats: Detail["stats"];
      }>("/predictions/" + f.id + "/calibrate", {
        actual_answer: answer,
        score: value,
      });
      complete(f.id, { ...profile, stats });
    });
  return (
    <article className="panel stack">
      <div className="row">
        <span className={"badge " + f.confidence}>
          {{ high: "高", medium: "中", low: "低" }[f.confidence]}置信度
        </span>
        <CopyButton text={f.natural_question} label="复制问法" />
      </div>
      <h3>{f.natural_question}</h3>
      <div className="inset stack">
        {[
          ["核心预测", f.prediction],
          ["次优可能", f.secondary_possibility],
          ["排除项", f.excluded],
        ].map(([name, v]) => (
          <div className="pair" key={name}>
            <small>{name}</small>
            {v}
          </div>
        ))}
      </div>
      <p className={f.confidence === "low" ? "bad" : ""}>
        {f.insufficient_evidence && <TriangleAlert />} 推演依据　{f.reasoning}
      </p>
      <fieldset className="stack" disabled={!!task.busy}>
        <label>
          真实回答
          <textarea
            rows={2}
            maxLength={2000}
            placeholder="填写对方的实际回答，点击下方评分即提交"
            value={answer}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <div className="scores">
          {["精准命中", "部分偏差", "预测失败"].map((v, i) => (
            <button
              key={v}
              className={["high", "medium", "low"][i]}
              disabled={!answer.trim()}
              onClick={() => score(1 - i / 2)}
            >
              {v} ({1 - i / 2})
            </button>
          ))}
        </div>
        {task.status}
      </fieldset>
    </article>
  );
}
export default function Lab({
  path,
  p,
  update,
  visible,
}: {
  path: string;
  p: Detail;
  update: (p: Detail) => void;
  visible: boolean;
}) {
  const [pending, set] = useState<Prediction[]>([]);
  const [count, size] = useState(5);
  const [question, ask] = useState("");
  const task = useTask();
  const [notice, notify] = useState("");
  const load = () =>
    task.run("正在读取待校准题目…", async () =>
      set(await api<Prediction[]>(path + "/predictions")),
    );
  useEffect(() => {
    if (visible) void load();
  }, [visible]);
  function generate(batch: boolean) {
    notify("");
    task.run(
      batch
        ? "正在生成 " + count + " 道盲测题并检查区分度…"
        : "正在结合画像生成预测…",
      async () => {
        const list = batch
          ? (
              await api<{ predictions: Prediction[] }>(
                path + "/predictions/batch-test",
                { count },
              )
            ).predictions
          : [await api<Prediction>(path + "/predict", { question })];
        set((old) => [...list, ...old]);
        if (!batch) ask("");
      },
    );
  }
  return (
    <div className="lab stack">
      <section className="panel stack">
        <h3>预测与盲测</h3>
        <p>只把自然问法发给对方，收到真实回答后再评分。每道题仅能校准一次。</p>
        <fieldset className="stack" disabled={!!task.busy}>
          <textarea
            aria-label="预测问题"
            rows={3}
            value={question}
            onChange={(e) => ask(e.target.value)}
            maxLength={1000}
            placeholder="例如，好友临时取消期待已久的旅行，TA 会怎么回复？"
          />
          <div className="row flex-wrap">
            <button disabled={!question.trim()} onClick={() => generate(false)}>
              <Sparkles />
              单题预测
            </button>
            <div className="flex gap-2">
              <select
                aria-label="盲测题数"
                value={count}
                onChange={(e) => size(+e.target.value)}
              >
                {[5, 6, 7, 8, 9, 10].map((n) => (
                  <option key={n} value={n}>
                    {n} 题
                  </option>
                ))}
              </select>
              <button className="outline" onClick={() => generate(true)}>
                <Layers />
                生成盲测题
              </button>
            </div>
          </div>
        </fieldset>
        {task.status}
        {task.error && (
          <button className="quiet" onClick={load}>
            重新读取待校准题目
          </button>
        )}
      </section>
      <div className="row">
        <h3>待校准 · {pending.length}</h3>
        {notice && <small role="status">{notice}</small>}
      </div>
      {pending.map((f) => (
        <Forecast
          key={f.id}
          f={f}
          complete={(id, next) => {
            set((old) => old.filter((v) => v.id !== id));
            update(next);
            notify("已校准，命中率和锚点已更新");
          }}
        />
      ))}
      <Anchors p={p} />
    </div>
  );
}

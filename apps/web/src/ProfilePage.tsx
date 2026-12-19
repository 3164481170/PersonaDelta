import { Anchors } from "./Anchors";
import { useState, useEffect } from "react";
import {
  ArrowLeft,
  ChartNoAxesCombined,
  FlaskConical,
  FileJson,
  Download,
  PenLine,
  FilePlus2,
  TriangleAlert,
  RefreshCw,
} from "lucide-react";
import type { Profile } from "@personadelta/shared";
import { api, type Detail } from "./lib/api";
import { useTask, date, percent, Modal, CopyButton } from "./ui";
import { modes } from "./modes";
import Intake from "./Intake";
import Lab from "./Lab";

const axes = {
  communication_style: "沟通风格",
  attachment_tendency: "依恋倾向",
  aesthetic_preference: "审美偏好",
  decision_weights: "决策权重",
  social_energy_cost: "社交能耗",
};
const contexts = {
  partner: "伴侣",
  close_friend: "死党",
  stranger: "陌生人",
  public_social: "公开社媒",
  visual: "视觉资料",
  quiz: "问卷",
};
const contextName = (s: string) =>
  Object.hasOwn(contexts, s) ? contexts[s as keyof typeof contexts] : s;
const tabs = [
  { id: "view", name: "人格画像", icon: ChartNoAxesCombined },
  { id: "input", name: "素材录入", icon: FilePlus2 },
  { id: "lab", name: "预测校准", icon: FlaskConical },
  { id: "json", name: "原始 JSON", icon: FileJson },
];
function Overview({ p }: { p: Profile }) {
  const blind = p.blind_spots;
  const gaps = [
    ...blind.missing_contexts.map(contextName),
    ...blind.low_confidence_axes.map((a) => axes[a]),
    ...(blind.uncovered ?? []),
  ];
  const entries = (Object.keys(axes) as (keyof typeof axes)[]).map((key) => ({
    key,
    axis: p.derived_axes[key],
  }));
  const f = p.language_fingerprint,
    d = p.defense_and_triggers;
  const summary = entries
    .filter((x) => x.axis)
    .sort((a, b) => b.axis!.confidence - a.axis!.confidence)
    .slice(0, 3);
  return (
    <div className="stack">
      <div className="columns">
        <div className="stack">
          <section className="panel stack">
            <h3>核心特质</h3>
            {summary.length ? (
              summary.map(({ key, axis }) => (
                <div className="pair" key={key}>
                  <small>{axes[key]}</small>
                  {axis!.value}
                </div>
              ))
            ) : (
              <p>
                还没有足够的素材。<a href="#chat">开始录入 →</a>
              </p>
            )}
            {p.quiz_summary?.profile_notes.map((n) => (
              <p key={n}>问卷线索（待验证）　{n}</p>
            ))}
          </section>
          <section className="panel stack">
            <h3>多场景行为反差</h3>
            {!p.context_deltas.length && (
              <p>录入不同关系场景的素材后，可在这里对比行为差异。</p>
            )}
            {p.context_deltas
              .slice()
              .reverse()
              .map((v, i) => (
                <div className="entry" key={i}>
                  <span className="badge">{contextName(v.context)}</span>{" "}
                  <small>
                    {v.baseline === "本场景观察"
                      ? "本场景观察"
                      : "对照 · " + contextName(v.baseline)}
                  </small>
                  <p>{v.observed_difference}</p>
                </div>
              ))}
          </section>
          <section className="panel stack">
            <h3>语言指纹</h3>
            {Object.entries({
              平均句长:
                f.average_sentence_length_chars === null
                  ? ""
                  : f.average_sentence_length_chars.toFixed(1) + " 字",
              回复节奏: f.reply_rhythm,
              标点习惯: f.punctuation.join("　"),
              语气词: f.tone_particles.join("、"),
              高频表达: f.frequent_expressions.join("、"),
            }).map(([k, v]) => (
              <div className="pair" key={k}>
                <small>{k}</small>
                {v || "待补充"}
              </div>
            ))}
          </section>
        </div>
        <div className="stack">
          <section className="panel gaps stack">
            <h3>
              <TriangleAlert />
              数据盲区 · {gaps.length}
            </h3>
            <p>
              {gaps.length
                ? "以下场景或维度证据不足，相关预测将降低置信度。"
                : "当前没有标记的盲区。"}
            </p>
            <div className="flex flex-wrap gap-2">
              {gaps.map((g) => (
                <span className="badge" key={g}>
                  {g}
                </span>
              ))}
            </div>
          </section>
          <section className="panel stack">
            <div className="row">
              <h3>维度评估</h3>
              <small>置信度 / 100</small>
            </div>
            {entries.map(({ axis, key }) => (
              <div key={key}>
                <div className="row">
                  <strong>{axes[key]}</strong>
                  <b>{axis?.confidence ?? "—"}</b>
                </div>
                <progress max="100" value={axis?.confidence ?? 0} />
                <p>{axis?.value || "证据不足"}</p>
              </div>
            ))}
          </section>
          <section className="panel stack">
            <h3>防卫机制与绝对雷区</h3>
            {Object.entries({
              防卫机制: d.defense_mechanisms,
              情绪痛点: d.emotional_pain_points,
              绝对雷区: d.hard_boundaries,
            }).map(([k, v]) => (
              <div key={k}>
                <small>{k}</small>
                <div>{v.join("、") || "待补充"}</div>
              </div>
            ))}
          </section>
        </div>
      </div>
      <Anchors p={p} />
    </div>
  );
}
function Export({ p }: { p: Detail }) {
  const { stats, ...profile } = p;
  const text = JSON.stringify(profile, null, 2);
  return (
    <section className="panel stack">
      <div className="row flex-wrap">
        <h3>profile.json</h3>
        <div className="flex gap-2">
          <CopyButton text={text} />
          <button
            onClick={() => {
              const link = document.createElement("a");
              link.href = URL.createObjectURL(
                new Blob([text], { type: "application/json" }),
              );
              link.download = p.id + ".json";
              link.click();
              setTimeout(() => URL.revokeObjectURL(link.href), 1000);
            }}
          >
            <Download />
            下载备份
          </button>
        </div>
      </div>
      <small>包含私密内容及真实回答，请妥善保存。</small>
      <pre>{text}</pre>
    </section>
  );
}
export default function ProfilePage({ id }: { id: string }) {
  const path = "/profiles/" + id;
  const [p, set] = useState<Detail>();
  const [alias, rename] = useState<string>();
  const [hash, update] = useState(location.hash.slice(1));
  const tab = modes.some((m) => m.key === hash)
    ? "input"
    : (tabs.find((t) => t.id === hash)?.id ?? "view");
  const task = useTask(),
    edit = useTask();
  const accept = (next: Detail) =>
    set((old) => (old && old.version > next.version ? old : next));
  const refresh = () =>
    task.run("正在同步档案…", async () => accept(await api(path)));
  useEffect(() => {
    const sync = () => {
      void refresh();
    };
    const change = () => {
      update(location.hash.slice(1));
      window.scrollTo(0, 0);
    };
    sync();
    window.addEventListener("hashchange", change);
    window.addEventListener("focus", sync);
    return () => {
      window.removeEventListener("hashchange", change);
      window.removeEventListener("focus", sync);
    };
  }, []);
  useEffect(() => {
    if (p) document.title = p.alias + " · 识微";
  }, [p]);
  return (
    <main className="wrap detail stack">
      <div className="row">
        <a className="back" href="/">
          <ArrowLeft />
          全部档案
        </a>
        <button className="quiet" disabled={!!task.busy} onClick={refresh}>
          <RefreshCw className={task.busy ? "spin" : ""} />
          刷新
        </button>
      </div>
      {(!p || task.error) && task.status}
      {p && (
        <>
          <section className="panel identity">
            <div className="flex gap-3 items-center">
              <span className="avatar">{Array.from(p.alias)[0]}</span>
              <div>
                <h2>
                  {p.alias}{" "}
                  <button
                    className="icon"
                    aria-label="修改昵称"
                    onClick={() => {
                      edit.clear();
                      rename(p.alias);
                    }}
                  >
                    <PenLine />
                  </button>
                </h2>
                <small>
                  更新于 {date(p.updated_at)} · v{p.version}
                </small>
              </div>
            </div>
            <div className="numbers">
              {[
                ["整体命中率", percent(p.stats.hit_rate), p.stats.total],
                [
                  "高置信度命中率",
                  percent(p.stats.high_confidence_hit_rate),
                  p.stats.high_confidence_total,
                ],
              ].map(([label, n, count]) => (
                <div key={label}>
                  <small>
                    {label} · {count} 题
                  </small>
                  <b>{n}</b>
                </div>
              ))}
            </div>
          </section>
          <nav>
            {tabs.map(({ id, name, icon: Icon }) => (
              <a
                href={"#" + id}
                key={id}
                aria-current={tab === id ? "page" : undefined}
              >
                <Icon />
                {name}
              </a>
            ))}
          </nav>
          {tab === "view" && <Overview p={p} />}
          <div hidden={tab !== "input"}>
            <Intake
              path={path}
              mode={hash}
              update={(profile) =>
                set((old) =>
                  old && old.version <= profile.version
                    ? { ...profile, stats: old.stats }
                    : old,
                )
              }
            />
          </div>
          <div hidden={tab !== "lab"}>
            <Lab path={path} p={p} update={accept} visible={tab === "lab"} />
          </div>
          {tab === "json" && <Export p={p} />}
          {alias !== undefined && (
            <Modal
              title="修改昵称"
              close={() => rename(undefined)}
              locked={!!edit.busy}
            >
              <label>
                昵称
                <input
                  value={alias}
                  maxLength={100}
                  onChange={(e) => rename(e.target.value)}
                />
              </label>
              {edit.status}
              <button
                disabled={!alias.trim() || !!edit.busy}
                onClick={() =>
                  edit.run("正在保存…", async () => {
                    const profile = await api<Profile>(
                      path,
                      { alias },
                      "PATCH",
                    );
                    accept({ ...profile, stats: p.stats });
                    rename(undefined);
                  })
                }
              >
                保存昵称
              </button>
            </Modal>
          )}
        </>
      )}
    </main>
  );
}

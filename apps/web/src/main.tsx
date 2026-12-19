import { AdminGate } from "./AdminGate";
import { lock } from "./lib/api";
import { modes } from "./modes";
import { createRoot } from "react-dom/client";
import { useState, useEffect, lazy, Suspense } from "react";
import {
  SlidersHorizontal,
  LockKeyhole,
  Plus,
  ArrowUpRight,
  Trash2,
  Search,
  Layers3,
  ChevronRight,
} from "lucide-react";
import type { Profile } from "@personadelta/shared";
import { Landscape } from "./Landscape";
import { api, type Summary } from "./lib/api";
import { date, Modal, ModelSettings, percent, useTask } from "./ui";
import "./style.css";
const Guest = lazy(() => import("./Guest"));
const ProfilePage = lazy(() => import("./ProfilePage"));
function Create({ initial, close }: { initial: string; close: () => void }) {
  const [mode, set] = useState(initial);
  const [alias, name] = useState("");
  const task = useTask();
  return (
    <Modal title="新建人物档案" close={close} locked={!!task.busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          task.run("正在创建…", async () => {
            const p = await api<Profile>("/profiles", { alias: alias.trim() });
            location.assign("/profiles/" + p.id + "#" + mode);
          });
        }}
      >
        <fieldset className="stack" disabled={!!task.busy}>
          <label>
            昵称
            <input
              autoFocus
              placeholder="用一个昵称区分档案"
              autoComplete="off"
              value={alias}
              required
              maxLength={100}
              onChange={(e) => name(e.target.value)}
            />
          </label>
          <label>选择建档方式</label>
          <div className="grid grid-cols-2 gap-2">
            {modes.map(({ key, icon: Icon, name }) => (
              <button
                type="button"
                aria-pressed={key === mode}
                className={key === mode ? "soft active" : "outline"}
                onClick={() => set(key)}
                key={key}
              >
                <Icon />
                {name}
              </button>
            ))}
          </div>
          {task.status}
          <button disabled={!alias.trim()}>
            创建并继续
            <ChevronRight />
          </button>
        </fieldset>
      </form>
    </Modal>
  );
}
function Home() {
  const [items, set] = useState<Summary[]>();
  const [mode, create] = useState("");
  const [deleting, remove] = useState<Summary>();
  const [query, search] = useState("");
  const task = useTask(),
    del = useTask();
  const load = () =>
    task.run("正在读取档案…", async () => set(await api("/profiles")));
  useEffect(() => {
    void load();
    const refresh = () => {
      void load();
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  const filtered = items?.filter((p) =>
    p.alias.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <main className="wrap home">
      <section className="hero">
        <Landscape />
        <div className="relative">
          <span className="kicker">
            <span /> PERSONAL WORKSPACE
          </span>
          <h1>人物档案</h1>
          <p>从日常细节中，读懂一个人的行为偏好。</p>
          <button onClick={() => create("chat")}>
            <Plus />
            新建人物档案
          </button>
        </div>
      </section>
      {task.status}
      {task.error && (
        <button className="outline" onClick={load}>
          重新加载
        </button>
      )}
      {items && items.length > 0 ? (
        <section>
          <div className="row sectionHead">
            <h2>
              全部档案 <span className="badge">{items.length}</span>
            </h2>
            <div className="search">
              <Search />
              <input
                type="search"
                aria-label="搜索昵称"
                placeholder="搜索昵称"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </div>
          </div>
          <div className="gridCards">
            {filtered?.map((p) => (
              <article key={p.id} className="panel person">
                <a href={"/profiles/" + p.id} className="stack">
                  <div className="flex gap-3 items-center">
                    <span className="avatar">{Array.from(p.alias)[0]}</span>
                    <div>
                      <h3>{p.alias}</h3>
                      <small>更新于 {date(p.updated_at)}</small>
                    </div>
                  </div>
                  <div className="numbers">
                    {[
                      ["整体命中率", percent(p.hit_rate)],
                      ["高置信度命中率", percent(p.high_confidence_hit_rate)],
                      ["数据盲区", p.blind_count],
                    ].map(([k, v]) => (
                      <div key={k}>
                        <b>{v}</b>
                        <small>{k}</small>
                      </div>
                    ))}
                  </div>
                </a>
                <button
                  className="icon"
                  aria-label={"删除 " + p.alias}
                  onClick={() => {
                    del.clear();
                    remove(p);
                  }}
                >
                  <Trash2 />
                </button>
              </article>
            ))}
          </div>
          {!filtered?.length && <p>没有匹配的昵称</p>}
        </section>
      ) : (
        items && (
          <section>
            <div className="row sectionHead">
              <h2>选择建档方式</h2>
              <small>暂无档案</small>
            </div>
            <div className="modes">
              {modes.map(({ key, name, desc, icon: Icon }) => (
                <button
                  key={key}
                  className={"panel mode " + key}
                  onClick={() => create(key)}
                >
                  <span className="tile">
                    <Icon />
                  </span>
                  <div>
                    <h3>{name}</h3>
                    <p>{desc}</p>
                  </div>
                  <ArrowUpRight className="arrow" />
                </button>
              ))}
            </div>
          </section>
        )
      )}
      {mode && <Create initial={mode} close={() => create("")} />}
      {deleting && (
        <Modal
          title="删除人物档案"
          close={() => remove(undefined)}
          locked={!!del.busy}
        >
          <p>
            将永久删除「{deleting.alias}
            」及关联的素材、问卷、预测和校准记录。此操作无法撤销。
          </p>
          {del.status}
          <div className="row">
            <button
              className="outline"
              disabled={!!del.busy}
              onClick={() => remove(undefined)}
            >
              取消
            </button>
            <button
              disabled={!!del.busy}
              className="danger"
              onClick={() =>
                del.run("删除中…", async () => {
                  await api("/profiles/" + deleting.id, undefined, "DELETE");
                  set((prev) => prev?.filter((p) => p.id !== deleting.id));
                  remove(undefined);
                })
              }
            >
              确认删除
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
function Workbench({ protectedMode }: { protectedMode: boolean }) {
  const [show, toggle] = useState(false);
  const match = location.pathname.match(/^\/profiles\/([a-z0-9-]+)\/?$/i);
  return (
    <>
      <header>
        <div className="wrap row">
          <a href="/" className="brand">
            <span>
              <Layers3 />
            </span>
            识微 <i>·</i>
            <em>PersonaDelta</em>
          </a>
          <div className="adminActions">
            <button
              className="outline"
              aria-label="模型设置"
              onClick={() => toggle(true)}
            >
              <SlidersHorizontal />
              <span>模型设置</span>
            </button>
            {protectedMode && (
              <button className="outline" aria-label="锁定退出" onClick={lock}>
                <LockKeyhole />
                <span>锁定退出</span>
              </button>
            )}
          </div>
        </div>
      </header>
      {match ? <ProfilePage id={match[1]!} /> : <Home />}
      {show && <ModelSettings close={() => toggle(false)} />}
    </>
  );
}
const guest = location.pathname.startsWith("/q/");
document.title = guest ? "日常小测" : "识微 · PersonaDelta";
createRoot(document.getElementById("root")!).render(
  <Suspense fallback={<main className="wrap">加载中…</main>}>
    {guest ? (
      <Guest code={location.pathname.split("/")[2] || ""} />
    ) : (
      <AdminGate>
        {(enabled) => <Workbench protectedMode={enabled} />}
      </AdminGate>
    )}
  </Suspense>,
);

import { useState, useEffect } from "react";
import { ArrowRight, ArrowLeft, Check, Sun, Stars } from "lucide-react";
import { api, ApiError } from "./lib/api";
import "./guest.css";
type Round = {
  round: 1 | 2;
  questions: {
    id: string;
    prompt: string;
    options: { key: string; label: string }[];
  }[];
};
type Card = { title: string; recharge: string; comfort: string };
const safe = (s: string) =>
  !/识微|persona[\s·_-]*delta|画像|侧写|分析|探测/i.test(s.normalize("NFKC"));
function Sunny() {
  return (
    <svg className="sunny" viewBox="0 0 420 202" aria-hidden="true">
      <circle fill="#ffbb53" cx="210" cy="117" r="70" />
      <g stroke="#faab4b" strokeWidth="5" strokeLinecap="round">
        {Array.from({ length: 11 }, (_, i) => (
          <path
            key={i}
            transform={"rotate(" + (i * 18 - 90) + " 210 117)"}
            d="M210 30v-12"
          />
        ))}
      </g>
      <g stroke="#854929" fill="none" strokeWidth="4" strokeLinecap="round">
        <path d="M183 104q6-10 12 0M225 104q6-10 12 0M202 115q8 10 16 0" />
      </g>
      <g fill="#f58e4d">
        <ellipse cx="175" cy="117" rx="9" ry="5" />
        <ellipse cx="245" cy="117" rx="9" ry="5" />
      </g>
      <path fill="#ffdbb0" d="M0 117Q66 73 200 154T420 97V202H0Z" />
      <path fill="#b7d4a2" d="M0 202Q139 189 235 145T420 126V202Z" />
      <path fill="#649989" d="M0 144Q70 120 205 173T420 146V202H0Z" />
      <g fill="#fff">
        <path d="M58 80q17 0 17-18 0 18 17 18-17 0-17 18 0-18-17-18M319 43q13 0 13-14 0 14 13 14-13 0-13 14 0-14-13-14" />
      </g>
    </svg>
  );
}
export default function Guest({ code }: { code: string }) {
  const [title, titleSet] = useState("日常小测");
  const [subtitle, sub] = useState("");
  const [data, put] = useState<Round>();
  const [index, step] = useState(0);
  const [answers, choose] = useState<Record<string, string>>({});
  const [card, finish] = useState<Card>();
  const [busy, wait] = useState(true);
  const [error, fail] = useState("");
  const path = "/quiz/" + encodeURIComponent(code);
  async function send(load: boolean) {
    wait(true);
    fail("");
    try {
      if (!/^[\w-]{16}$/.test(code)) throw new ApiError(404, "");
      if (load) {
        const first = await api<Round & { title: string; subtitle: string }>(
          path,
        );
        const display = safe(first.title) ? first.title : "日常小测";
        titleSet(display);
        document.title = display;
        sub(first.subtitle);
        if (first.round === 2 && !safe(JSON.stringify(first.questions)))
          throw Error();
        put(first);
      } else if (data?.round === 1) {
        const second = await api<Round>(path + "/round1", { answers });
        if (!safe(JSON.stringify(second.questions))) throw Error();
        put(second);
      } else
        finish((await api<{ card: Card }>(path + "/round2", { answers })).card);
      step(0);
      choose({});
    } catch (e) {
      fail(
        e instanceof ApiError && e.status === 409
          ? "这份小测已提交，请刷新确认进度。"
          : e instanceof ApiError && e.status === 404
            ? "没有找到这份小测，请确认链接。"
            : "暂时没能完成，请稍后再试。",
      );
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void send(true);
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [index, data, card]);
  const q = data?.questions[index];
  const current = (data?.round === 2 ? 6 : 0) + index + 1;
  return (
    <main className="guest">
      <div className="guestBody">
        {card ? (
          <section className="result">
            <span className="sunLabel">
              <Stars />
              我的舒适区
            </span>
            <h1>{card.title}</h1>
            <Sunny />
            <div className="resultCopy">
              <h3>我的充电方式</h3>
              <p>{card.recharge}</p>
              <h3>藏在日常里的小天赋</h3>
              <p>{card.comfort}</p>
            </div>
            <small>今天的你，也值得好好喜欢。</small>
          </section>
        ) : (
          <>
            <div className="sunLabel">
              <Sun /> {title}
            </div>
            {busy ? (
              <div className="transitionCard" role="status">
                <Sun className="spin" />
                {data?.round === 1
                  ? "正在匹配你的隐藏舒适区…"
                  : data
                    ? "正在绘制你的专属卡片…"
                    : "正在准备小测…"}
              </div>
            ) : q && data ? (
              <div key={q.id} className="step stack">
                <div className="row">
                  <small>
                    {data.round === 1 ? "日常小场景" : "再聊三个小场景"}
                  </small>
                  <strong>{current} / 9</strong>
                </div>
                <progress max={9} value={current} />
                {current === 1 && (
                  <div className="intro">
                    {subtitle}。还有 3 道随答随变的小题。提交后，回答会交给 AI
                    生成偏好总结，由邀请人保存。自愿参加，随时可以退出。
                  </div>
                )}
                <h2>{q.prompt}</h2>
                {q.options.map(({ key, label }) => (
                  <button
                    className="option"
                    aria-pressed={answers[q.id] === key}
                    key={key}
                    onClick={() => choose({ ...answers, [q.id]: key })}
                  >
                    <span>{answers[q.id] === key ? <Check /> : key}</span>
                    {label}
                  </button>
                ))}
                <div className="row">
                  <button
                    className="quiet"
                    disabled={!index}
                    onClick={() => step(index - 1)}
                  >
                    <ArrowLeft />
                    上一题
                  </button>
                  <button
                    disabled={!answers[q.id]}
                    onClick={() =>
                      index === data.questions.length - 1
                        ? send(false)
                        : step(index + 1)
                    }
                  >
                    {index < data.questions.length - 1
                      ? "下一题"
                      : data.round === 1
                        ? "提交并继续"
                        : "查看我的卡片"}
                    <ArrowRight />
                  </button>
                </div>
              </div>
            ) : null}
            {error && (
              <div className="stack" role="alert">
                <p>{error}</p>
                <button onClick={() => location.reload()}>刷新问卷</button>
              </div>
            )}
          </>
        )}
        {card && <p className="share">截图保存，分享你的充电方式</p>}
      </div>
    </main>
  );
}

import type { Profile } from "@personadelta/shared";
export function Anchors({ p }: { p: Profile }) {
  return (
    <section className="panel stack">
      <h3>
        已验证锚点 <span className="badge">{p.calibrated_anchors.length}</span>
      </h3>
      {!p.calibrated_anchors.length && (
        <p>提交真实回答并评分后，验证记录会出现在这里。</p>
      )}
      {p.calibrated_anchors
        .slice()
        .reverse()
        .map((a, i) => (
          <div className="entry" key={p.calibrated_anchors.length - i}>
            <div className="row">
              <strong>{a.question}</strong>
              <span
                className={
                  "badge " +
                  (a.score === 1 ? "high" : a.score === 0 ? "low" : "medium")
                }
              >
                {a.score === 1
                  ? "精准命中"
                  : a.score === 0
                    ? "预测失败"
                    : "部分偏差"}{" "}
                · {a.score}
              </span>
            </div>
            <p>预测　{a.prediction}</p>
            <div>实答　{a.actual_answer}</div>
          </div>
        ))}
    </section>
  );
}

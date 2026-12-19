import { createRoot } from "react-dom/client";
import "./style.css";

function App() {
  return (
    <main className="grid min-h-dvh place-items-center bg-stone-50 px-6 text-slate-900">
      <section className="w-full max-w-3xl py-16">
        <div className="flex items-center gap-3 font-mono text-xs tracking-widest text-teal-800">
          <svg viewBox="0 0 40 36" fill="none" className="w-10" aria-hidden="true">
            <path d="M2 33 20 3l18 30H2Z" stroke="currentColor" strokeWidth="3" />
            <path d="m14 33 12-20 12 20Z" fill="currentColor" />
          </svg>
          ROUND 01
        </div>
        <h1 className="my-6 text-4xl font-semibold tracking-tight sm:text-7xl">PersonaDelta</h1>
        <p className="text-stone-600">自托管人物画像工作台 · 功能开发中</p>
        <ul className="mt-12 grid gap-5 sm:grid-cols-3">
          {["多场景性格分析", "冷启动问卷", "行为预测与校准"].map((name, i) => (
            <li key={name} className="border-t border-stone-300 pt-4">
              <span className="mr-3 font-mono text-sm text-teal-800">0{i + 1}</span>{name}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);

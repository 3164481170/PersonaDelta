import { useEffect, useState, useRef, type ReactNode } from "react";
import { Layers3, LockKeyhole, LoaderCircle } from "lucide-react";
import { adminKey, authStatus, lockEvent } from "./lib/api";

type State = "checking" | "offline" | "locked" | "open" | "unlocked";

export function AdminGate({
  children,
}: {
  children: (enabled: boolean) => ReactNode;
}) {
  const [state, setState] = useState<State>("checking");
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const generation = useRef(0);

  async function check(candidate?: string) {
    const attempt = ++generation.current;
    setError("");
    if (candidate === undefined) setState("checking");
    else setPending(true);
    try {
      const { authEnabled, authenticated } = await authStatus(candidate);
      if (attempt !== generation.current) return;
      if (!authEnabled) {
        localStorage.removeItem(adminKey);
        setState("open");
      } else if (authenticated) {
        if (candidate !== undefined) localStorage.setItem(adminKey, candidate);
        setState("unlocked");
      } else {
        localStorage.removeItem(adminKey);
        if (candidate !== undefined) setError("口令不正确，请重新输入。");
        setState("locked");
      }
      setToken("");
    } catch {
      if (attempt === generation.current) {
        if (candidate === undefined) setState("offline");
        else setError("无法验证口令，请检查服务连接和浏览器存储权限。");
      }
    } finally {
      if (attempt === generation.current) setPending(false);
    }
  }

  useEffect(() => {
    const reset = () => {
      generation.current++;
      document.title = "识微 · PersonaDelta";
      setToken("");
      setPending(false);
      setState("locked");
      setError("");
    };
    const sync = (e: StorageEvent) => {
      if (e.key === adminKey || e.key === null) {
        if (e.newValue || e.key === null) void check();
        else reset();
      }
    };
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) void check();
    };
    window.addEventListener(lockEvent, reset);
    window.addEventListener("storage", sync);
    window.addEventListener("pageshow", restore);
    void check();
    return () => {
      generation.current++;
      window.removeEventListener(lockEvent, reset);
      window.removeEventListener("storage", sync);
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  if (state === "open" || state === "unlocked")
    return children(state === "unlocked");
  return (
    <main className="gate">
      <section className="panel stack">
        <div className="brand">
          <span>
            <Layers3 />
          </span>
          识微 <i>·</i>
          <em>PersonaDelta</em>
        </div>
        {state === "checking" ? (
          <p role="status">
            <LoaderCircle className="spin" /> 正在检查访问权限…
          </p>
        ) : state === "offline" ? (
          <>
            <p role="alert">暂时无法连接工作台，请检查后端服务。</p>
            <button onClick={() => check()}>重新连接</button>
          </>
        ) : (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (!pending && token.trim()) void check(token.trim());
            }}
          >
            <h1>解锁工作台</h1>
            <label>
              管理员口令
              <input
                type="password"
                autoComplete="current-password"
                autoFocus
                required
                value={token}
                onChange={(e) => {
                  setToken(e.target.value);
                  setError("");
                }}
                disabled={pending}
                placeholder="请输入管理员口令"
              />
            </label>
            {error && (
              <p className="bad" role="alert">
                {error}
              </p>
            )}
            <button disabled={pending || !token.trim()}>
              {pending ? <LoaderCircle className="spin" /> : <LockKeyhole />}
              {pending ? "正在验证…" : "解锁工作台"}
            </button>
            <small>
              此浏览器将记住口令。使用共享设备时，请在离开前锁定退出。
            </small>
          </form>
        )}
      </section>
    </main>
  );
}

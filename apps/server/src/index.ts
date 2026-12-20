import { databasePath, loadEnvironment } from "./config.js";
import { createApp, createGuestApp } from "./app.js";
import { openDatabase, closeDatabase } from "./database.js";

loadEnvironment();
const port = Number(process.env.PORT ?? 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("Invalid PORT");
}
const quizPort = process.env.QUIZ_PORT
  ? Number(process.env.QUIZ_PORT)
  : undefined;
if (
  quizPort !== undefined &&
  (!Number.isInteger(quizPort) ||
    quizPort < 1 ||
    quizPort > 65535 ||
    quizPort === port)
)
  throw new Error("Invalid QUIZ_PORT");
const db = openDatabase(databasePath());
const app = createApp(db);
const host = process.env.HOST?.trim() || "127.0.0.1";
const server = app.listen(port, host, () => {
  console.log(`PersonaDelta listening on http://${host}:${port}`);
});
const listeners = [server];
if (quizPort) listeners.push(createGuestApp(db).listen(quizPort, "127.0.0.1"));
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  const drained = listeners.map(
    (listener) => new Promise<void>((done) => listener.close(() => done())),
  );
  const deadline = setTimeout(() => {
    for (const listener of listeners) listener.closeAllConnections();
  }, 185_000).unref();
  await Promise.all([...drained, app.closeMcp()]);
  clearTimeout(deadline);
  closeDatabase(db);
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, shutdown);

import { databasePath, loadEnvironment } from "./config.js";
import { createApp, createGuestApp } from "./app.js";
import { openDatabase } from "./database.js";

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
const server = app.listen(port, "127.0.0.1", () => {
  console.log(`PersonaDelta listening on http://127.0.0.1:${port}`);
});
const listeners = [server];
if (quizPort) listeners.push(createGuestApp(db).listen(quizPort, "127.0.0.1"));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    void app.closeMcp();
    let remaining = listeners.length;
    for (const listener of listeners)
      listener.close(() => {
        if (--remaining === 0) db.close();
      });
  });
}

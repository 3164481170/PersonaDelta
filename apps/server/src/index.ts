import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { createApp } from "./app.js";
import { openDatabase } from "./database.js";

config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });
const port = Number(process.env.PORT ?? 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("Invalid PORT");
}
const db = openDatabase(fileURLToPath(new URL("../data/persona.sqlite", import.meta.url)));
const server = createApp(db).listen(port, "127.0.0.1", () => {
  console.log(`PersonaDelta listening on http://127.0.0.1:${port}`);
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => server.close(() => db.close()));
}

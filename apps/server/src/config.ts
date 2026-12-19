import { fileURLToPath } from "node:url";
import { config } from "dotenv";

export function loadEnvironment() {
  config({
    path: fileURLToPath(new URL("../.env", import.meta.url)),
    quiet: true,
  });
}

export function databasePath() {
  return fileURLToPath(new URL("../data/persona.sqlite", import.meta.url));
}

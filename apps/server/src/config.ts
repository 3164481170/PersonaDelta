import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { config } from "dotenv";
import { EnvHttpProxyAgent, setGlobalDispatcher } from "undici";

const serverRoot = fileURLToPath(new URL("../", import.meta.url));
export const webRoot = resolve(serverRoot, "../web/dist");

export function loadEnvironment() {
  config({ path: resolve(serverRoot, ".env"), quiet: true });
  // Node 20's native fetch does not read HTTP(S)_PROXY on its own.
  if (process.env.HTTP_PROXY || process.env.HTTPS_PROXY) {
    setGlobalDispatcher(new EnvHttpProxyAgent());
  }
}

export function databasePath() {
  // The working directory may differ between an MCP client and npm.
  const path = process.env.DB_PATH?.trim() || "./data/personadelta.db";
  return path === ":memory:" ? path : resolve(serverRoot, path);
}

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadEnvironment, databasePath } from "../config.js";
import { openDatabase, closeDatabase } from "../database.js";
import { createMcpServer } from "./server.js";

loadEnvironment();
const db = openDatabase(databasePath());
const server = createMcpServer(db);
const transport = new StdioServerTransport();
server.server.onerror = () => console.error("MCP protocol error");
server.server.onclose = () => {
  closeDatabase(db);
};
await server.connect(transport);
const close = () => {
  void server.close();
};
process.stdin.once("end", close);
process.once("SIGTERM", close);
process.once("SIGINT", close);

import { copyFileSync, readFileSync } from "node:fs";

const shared = new URL("../shared/schemas/profile.schema.json", import.meta.url);
const skill = new URL("../skill/persona-profiler/schemas/profile.schema.json", import.meta.url);
if (process.argv.includes("--sync")) copyFileSync(shared, skill);
if (!readFileSync(shared).equals(readFileSync(skill))) {
  console.error("Skill schema differs from shared schema. Run npm run generate.");
  process.exitCode = 1;
} else {
  console.log("Profile schemas are byte-identical.");
}

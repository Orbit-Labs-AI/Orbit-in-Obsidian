import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runApps, type AppCase } from "./apps.ts";

const [input, lane] = process.argv.slice(2);
const output = process.env.ORBIT_GATE_OUT;
if (!input || !lane || !output) throw new Error("A package lane must run through gate");
const dir = resolve(import.meta.dirname, "..");
const stage = resolve(input);
const plan: { commit: string; selection: AppCase[]; slots: number } =
  JSON.parse(readFileSync(join(stage, lane + ".json"), "utf8"));
process.env.ORBIT_COMMIT = plan.commit;
process.env.ORBIT_PACKAGE_SWEEP = "1";
console.log("ORBIT_GATE_OUT: " + output);
const options = {
  atOnce: plan.slots, json: join(output, "apps.json"), selection: plan.selection,
  packageDir: join(stage, "current"), previousDir: join(stage, "previous"),
};
process.exitCode = await runApps(dir, options);

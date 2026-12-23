import promises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";

const plan = JSON.parse(process.env.ORBIT_TEST_DISK || "{}");
const rename = promises.rename, seen = new Map();
let count = 0;

promises.rename = async (from, to) => {
  count += 1;
  if (plan.killAt === count) process.kill(process.pid, "SIGKILL");
  if (plan.hangUpAt === count) {
    process.kill(process.pid, "SIGHUP");
    process.kill(process.pid, "SIGHUP");
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const target = String(to).replaceAll("\\", "/");
  for (const { path, from: first = 1 } of plan.busy || []) {
    if (!target.endsWith(path)) continue;
    seen.set(path, (seen.get(path) || 0) + 1);
    if (seen.get(path) >= first) throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${from}' -> '${to}'`), { code: "EBUSY" });
  }
  return rename(from, to);
};
if (plan.count) process.on("exit", () => process.stdout.write(`renames: ${count}\n`));
syncBuiltinESMExports();

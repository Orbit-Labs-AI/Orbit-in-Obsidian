import { writeSync } from "node:fs";
import { guardProcess } from "../../orbit-testkit/process-guard.mjs";

const budget = new URL(import.meta.url).searchParams;
guardProcess({
  stillMs: Number(process.env.ORBIT_TEST_STILL_MS) || Number(budget.get("ms")) || 75_000,
  limitMb: Number(process.env.ORBIT_TEST_MEMORY_MB) || Number(budget.get("mib")) || undefined,
});
process.once("exit", () => writeSync(2, "\nORBIT_PEAK " + Math.ceil(process.resourceUsage().maxRSS / 1024) + "\n"));

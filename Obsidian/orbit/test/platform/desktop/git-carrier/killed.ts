import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { basename } from "node:path";
import { clock } from "./two.ts";
import { simpleGuard } from "./simple-guard.ts";
import { GitCarrier } from "../../../../src/platform/desktop/git-carrier/index.ts";

const [root, device, step, nth] = process.argv.slice(2) as [string, string, string, string];
if (step === "displaced") {
  const rename = fs.rename;
  fs.rename = async (from, to) => {
    await rename(from, to);
    if (typeof to === "string" && basename(to) === "prior") process.kill(process.pid, "SIGKILL");
  };
  syncBuiltinESMExports();
}
let left = Number(nth);
const carrier = new GitCarrier({
  root, configDir: ".obsidian", deviceDir: async () => device, clock: clock(),
  passed(now) { if (now === step && !--left) process.kill(process.pid, "SIGKILL"); },
});
const stop = new AbortController();
void carrier.start({ brought() {}, clashed() {}, proven() {}, state() {} }, stop.signal);
carrier.use(true, simpleGuard);
await carrier.now(AbortSignal.timeout(15_000));
process.stdout.write(carrier.state.phase);
stop.abort();

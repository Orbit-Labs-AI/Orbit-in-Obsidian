import { clock } from "./two.ts";
import { forOnePerson } from "../../../../src/modules/sync/index.ts";
import { GitCarrier } from "../../../../src/platform/desktop/git-carrier/index.ts";

const [root, device, step, nth] = process.argv.slice(2) as [string, string, string, string];
let left = Number(nth);
const carrier = new GitCarrier({
  root, configDir: ".obsidian", deviceDir: async () => device, clock: clock(),
  passed(now) { if (now === step && !--left) process.kill(process.pid, "SIGKILL"); },
});
const stop = new AbortController();
void carrier.start({ brought() {}, clashed() {}, proven() {}, state() {} }, stop.signal);
carrier.use(true, forOnePerson);
await carrier.now(AbortSignal.timeout(15_000));
process.stdout.write(carrier.state.phase);
stop.abort();

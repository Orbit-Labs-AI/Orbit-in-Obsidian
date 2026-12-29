import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { basename, join } from "node:path";
import { incomingNotes } from "../../../../src/platform/desktop/git-carrier/obsidian.ts";
import { clock } from "./two.ts";
import { simpleGuard } from "./simple-guard.ts";
import { GitCarrier } from "../../../../src/platform/desktop/git-carrier/index.ts";

const [root, device, step, nth] = process.argv.slice(2) as [string, string, string, string];
const pane = process.argv[6];
const rename = fs.rename, link = fs.link;
fs.rename = async (from, to) => {
  const target = typeof to === "string" ? basename(to) : "";
  if (step === "planned" && target === "prior") process.kill(process.pid, "SIGKILL");
  await rename(from, to);
  if (step === "displaced" && target === "prior" || step === "indexed" && target === "index") process.kill(process.pid, "SIGKILL");
};
fs.link = async (from, to) => {
  await link(from, to);
  if (step === "installed" && typeof to === "string" && basename(to) === (pane ? "Plan.md" : "work.txt")) process.kill(process.pid, "SIGKILL");
};
syncBuiltinESMExports();
let left = Number(nth);
async function notes() {
  const { MemoryPages } = await import("../../../kit/pages/index.ts");
  const kit = new MemoryPages({ clock: clock() });
  kit.seed("Plan.md", await fs.readFile(join(root, "Plan.md"), "utf8"));
  if (pane !== "closed") {
    const editor = kit.openPane("Plan.md");
    if (pane === "composing") editor.setComposing(true);
    if (pane === "typing") editor.type(" typed", 3);
  }
  return incomingNotes({ note: kit.engine.note.bind(kit.engine) }, () => false);
}
const carrier = new GitCarrier({
  root, configDir: ".obsidian", deviceDir: async () => device, clock: clock(),
  ...(pane && await notes()),
  ...(step === "renamed" && { async carriedMoves() {
    await rename(join(root, "Plan.md"), join(root, "Moved.md"));
    process.kill(process.pid, "SIGKILL");
    return new Map();
  } }),
  passed(now) { if (now === step && !--left) process.kill(process.pid, "SIGKILL"); },
});
const stop = new AbortController();
void carrier.start({
  brought() {}, proven() {}, state() {},
  async join(batch, _, turn) {
    if (pane === "comparison") await turn!.land("Plan.md", Buffer.from("Provisional\n"));
    return batch.map(({ path }) => ({ path, hold: "clash" as const }));
  },
}, stop.signal);
carrier.use(true, simpleGuard);
await carrier.now(AbortSignal.timeout(15_000));
process.stdout.write(carrier.state.phase);
stop.abort();

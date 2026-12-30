import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand } from "../../e2e/hand.ts";

const PHRASE = "ERASEAPP-7788-WORD";
const DOOMED = "Solo erase target", SURVIVOR = "Surviving task", SURVIVOR_COMMENT = "Surviving comment";
const utf8 = (text: string) => Buffer.from(text, "utf8"), utf16 = (text: string) => Buffer.from(text, "utf16le");
const needles: readonly (readonly [string, Buffer])[] = [["utf8", utf8(PHRASE)], ["utf16", utf16(PHRASE)], ["title-utf8", utf8(DOOMED)], ["title-utf16", utf16(DOOMED)], ["comment-utf8", utf8("Doomed comment")], ["comment-utf16", utf16("Doomed comment")]];

async function scanVault(root: string): Promise<string[]> {
  const hits: string[] = [];
  async function visit(rel: string): Promise<void> {
    const entries = await readdir(join(root, rel || "."), { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return []; throw error; });
    for (const entry of entries) {
      const path = rel ? rel + "/" + entry.name : entry.name;
      if (path === ".git" || path.startsWith(".git/")) continue;
      if (entry.isDirectory()) { await visit(path); continue; }
      const body = await readFile(join(root, path)).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return Buffer.alloc(0); throw error; });
      for (const [name, bytes] of needles) if (body.includes(bytes)) hits.push(path + " (" + name + ")");
    }
  }
  await visit("");
  return hits.sort();
}

const session = await openOrbitApp({ name: "erase-app", deadlineMs: 120_000 });
const hand = new Hand((m, p) => session.host.cdp!.send(m, p), process.env.ORBIT_APP_PICTURES && join(process.env.ORBIT_APP_PICTURES, "erase-app-"));
const ready = () => hand.until("kernel", () => !!(window as any).app?.plugins?.plugins?.orbit?.running && !!(window as any).app.commands.commands["orbit:board.open"]);
const call = (name: string, input: unknown, press = false) => hand.run(async (name: string, input: unknown, press: boolean) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return JSON.parse(JSON.stringify((await orbit.me.call(orbit.named(name), input, press ? { press: orbit.press() } : {})).out ?? null));
}, name, input, press);
const settleStore = () => hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.store.log.settle(); await orbit.still(); });
const closeDialogs = async () => {
  for (let i = 0; i < 5; i += 1) {
    const any = await hand.run(() => {
      const btn = [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].find(one => one.getClientRects().length > 0 && !one.closest("[inert]") && one.innerText.trim() === "关闭");
      if (btn) { btn.click(); return true; }
      return !!document.querySelector(".orbit-dialog, [role=alertdialog], [role=menu], .orbit-menu");
    });
    if (!any) break;
    await hand.key("Escape", "Escape", 27);
    await new Promise(done => setTimeout(done, 100));
  }
};

let failed = 0;
const began = Date.now();
try {
  await session.launch({ enableOrbit: true });
  await hand.run(() => localStorage.setItem("language", "zh"));
  await session.relaunch();
  await ready();
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  const { tasks: [doomed] } = await call("task.create", { title: DOOMED, description: "Words " + PHRASE + " only here" }, true);
  await call("comment.create", { on: { item: doomed }, text: "Doomed comment" }, true);
  const { tasks: [kept] } = await call("task.create", { title: SURVIVOR, description: "Keep this work whole." }, true);
  const { thread: keptThread } = await call("comment.create", { on: { item: kept }, text: SURVIVOR_COMMENT }, true);
  await settleStore();

  const beforeHits = await scanVault(session.vault);
  assert.ok(beforeHits.length > 0, "positive control: words are on disk before erasing");

  await hand.run(async (item: string) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("detail.open"), { item }); }, doomed);
  await hand.until("detail dialog", () => !!document.querySelector(".orbit-dialog"));
  await hand.reach("all actions", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].find(one => one.getClientRects().length > 0 && !one.closest("[inert]") && one.innerText.trim() === "全部操作") ?? null);
  await hand.until("erase entry", () => [...document.querySelectorAll<HTMLElement>('.orbit-menu-line[data-line="store.erase-menu"]')].some(one => one.getClientRects().length > 0 && !one.closest("[inert]")));
  await hand.press("erase menu entry", "彻底删除…");
  await hand.until("confirm dialog", () => !!document.querySelector('[role="alertdialog"]'));
  await hand.press("confirm erase", "彻底抹除");

  for (const end = Date.now() + 8_000; Date.now() < end; await new Promise(done => setTimeout(done, 100))) {
    await settleStore();
    const status = await call("store.erase-status", {});
    if (status.pendingOwnRemovals === 0 && (await call("task.list", { search: PHRASE })).tasks.length === 0) break;
  }
  const statusAfterErase = await call("store.erase-status", {});
  await closeDialogs();
  const vaultBeforeRestart = await scanVault(session.vault);

  await session.relaunch();
  await ready();
  await settleStore();
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  const vaultAfterRestart = await scanVault(session.vault);
  const statusAfterRestart = await call("store.erase-status", {});
  const foundWords = await call("search.find", { words: PHRASE, meaning: false });
  const foundDoomed = await call("task.list", { search: DOOMED });
  const foundSurvivor = await call("task.list", { search: SURVIVOR });
  const survivorGot = await call("task.get", { task: kept });
  const survivorThread = await call("comment.get", { thread: keptThread });

  await hand.run(() => { const { app } = window as any; app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse(); app.commands.executeCommandById("orbit:board.open"); });
  await hand.until("board", () => !!document.querySelector(".workspace-leaf.mod-active .orbit-page"));
  await new Promise(done => setTimeout(done, 400));
  const boardText = await hand.run(() => (document.querySelector<HTMLElement>(".workspace-leaf.mod-active .view-content") ?? document.body).innerText);
  const alerts = await hand.run(() => [...document.querySelectorAll<HTMLElement>('.workspace-leaf.mod-active [role="alert"]')].map(one => one.innerText));
  await hand.picture("after-restart");

  console.log(JSON.stringify({
    ms: Date.now() - began, beforeHits: beforeHits.length, vaultBeforeRestart, vaultAfterRestart,
    pendingOwnRemovalsAfterErase: statusAfterErase.pendingOwnRemovals, pendingOwnRemovalsAfterRestart: statusAfterRestart.pendingOwnRemovals,
    searchFound: foundWords.found.length, doomedListed: foundDoomed.tasks.length, survivorListed: foundSurvivor.tasks.length,
  }));

  assert.deepEqual(vaultBeforeRestart, [], "no file in the whole vault (including .trash, drafts, recovery copies and Orbit logs) holds the erased words before restart");
  assert.deepEqual(vaultAfterRestart, [], "no file in the whole vault holds the erased words after restart");
  assert.equal(statusAfterErase.pendingOwnRemovals, 0, "no old log files wait for sync confirmation when Git is off");
  assert.equal(foundWords.found.length, 0, "search.find finds nothing of the erased phrase");
  assert.equal(foundDoomed.tasks.length, 0, "erased task not listed");
  assert.ok(!boardText.includes(DOOMED), "erased task not on board");
  assert.equal(foundSurvivor.tasks.length, 1, "second record is listed");
  assert.ok(boardText.includes(SURVIVOR), "second record is on board");
  assert.equal(survivorGot.fields?.description ?? survivorGot.description, "Keep this work whole.", "second record description whole");
  assert.ok(JSON.stringify(survivorThread).includes(SURVIVOR_COMMENT), "second record comment whole");
  assert.deepEqual(alerts, [], "no error alert after restart");
} catch (error) {
  failed = 1;
  console.log("FAIL: " + ((error as Error)?.stack ?? error));
  await hand.picture("failed").catch(() => {});
} finally {
  await session.close().catch(() => {});
}
process.exit(failed ? 1 : 0);

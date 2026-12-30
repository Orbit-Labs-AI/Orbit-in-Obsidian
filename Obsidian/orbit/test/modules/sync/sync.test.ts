import { deepStrictEqual, doesNotMatch, match, ok, rejects, strictEqual } from "node:assert/strict";
import { oldConflictWriter } from "../../../src/contracts/conflict.ts";
import { legacyVault } from "../../../src/platform/services/transfer.ts";
import { start } from "../../../src/contracts/transfer.ts";
import { hostDevice } from "../../../src/platform/host/form.ts";
import { test, type TestContext } from "node:test";
import { goingRule, listCrossings, type Going } from "../../../src/contracts/access.ts";
import { openIdentity } from "../../../src/contracts/identity.ts";
import { guardStatus, privateFolder, type IncomingHoldInfo } from "../../../src/contracts/guard.ts";
import { listWaiting, waiting as inboxWaiting, type WaitingSource } from "../../../src/contracts/inbox.ts";
import { backupStatus, gitModule } from "../../../src/contracts/git.ts";
import { surroundings, type Surroundings } from "../../../src/contracts/services.ts";
import {
  chooseDevice, syncBoundary, type SyncBoundary, syncDevice, syncHold, syncNow, syncPause, syncRelease, syncResume, syncSettle, type SyncDevice,
  followAgain, heldReasons, keepBranch, stopCauses, syncChanged, syncChoose, syncHeld, syncStatus, takeHeld, transport, type CarrierState, type HeldWhy, type Transport,
} from "../../../src/contracts/sync.ts";
import { contract, implement, offer, operationEnded, Refusal, settingsParts, updateSettings, type Item, type Line, type Lines, type Module, type Operation, type PageData, type Stay } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { backupLine } from "../../../src/modules/sync/backup.ts";
import { page } from "../../../src/modules/sync/page.ts";
import { editingWords } from "../../../src/modules/sync/presence.ts";
import { calm, item, said, type Status } from "../../../src/modules/sync/said.ts";
import { statusItem } from "../../../src/modules/sync/status-item.ts";
import { steps, waysOut } from "../../../src/modules/sync/ways-out.ts";
import { Device, World } from "../../kit/world/world.ts";
import { shared } from "../../platform/desktop/git-carrier/two.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Home } from "../access/home.ts";

const settled: CarrierState = { phase: "settled", waiting: 0, since: "2026-12-29T10:04:00.000Z", says: null, cause: null };
class Road implements Transport {
  state: CarrierState = settled;
  readonly files = new Map<string, HeldWhy>();
  readonly versions = new Map<string, string>();
  readonly chosen: string[] = [];
  readonly #told = new Set<() => void>();
  watch(told: () => void) { this.#told.add(told); return () => { this.#told.delete(told); }; }
  tell() { for (const told of this.#told) told(); }
  get watched() { return this.#told.size; }
  held() { return this.files; }
  choices(path: string) { const version = this.versions.get(path); return version ? { version, actions: ["send", "take"] as const } : null; }
  async choose(path: string, version: string, action: string) {
    if (this.versions.get(path) !== version) return false;
    this.chosen.push(action + " " + path);
    this.files.delete(path);
    return true;
  }
  async keepBranch(head: string) {
    if (this.state.ownCommits?.head !== head) return false;
    this.state = { ...this.state, ownCommits: { ...this.state.ownCommits, kept: true } };
    return true;
  }
  async followAgain(head: string) {
    if (this.state.ownCommits?.head !== head) return false;
    this.state = settled;
    return true;
  }
  place(path: string) { return this.files.has(path) ? { at: "held-back" as const, why: this.files.get(path)! } : null; }
  readonly incoming = new Map<string, IncomingHoldInfo>();
  incomingDetails(path: string) { return this.incoming.get(path) ?? null; }
  enabled = false;
  use(...choice: Parameters<Transport["use"]>) { this.enabled = choice[0]; }
  nudge() {}
  suspended = false;
  rounds = 0;
  suspend(on: boolean) { this.suspended = on; }
  async drained() {}
  async now() { this.rounds++; }
}

async function open(t: TestContext, { phone = false, team = false, git = false, inbox = false, language = (): "en" | "zh" => "en", carrier = null as Surroundings["carrier"], old = undefined as SyncDevice | undefined, previous = undefined as Parameters<typeof legacyVault>[0] | undefined } = {}) {
  const world = new World(), road = new Road(), device = new Device(world, modules.filter(({ of }) => ["access", "sync", "guard", "docmodel"].includes(of.id) || inbox && of.id === "inbox" || git && of.id === gitModule.id || !!previous && of.id === "transfer"), "me");
  if (inbox) world.standing();
  device.setup = () => ({
    person: previous ? "gh-ada" : "me", language, workspace: { kind: team ? "team" : "solo", name: "Vault" }, environment: { device: phone ? "phone" : "computer", ...(previous && { role: "maintainer" as const }) },
    services: [offer(surroundings, { ...hostDevice({ isPhone: phone }), app: "1.16", language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier }), ...phone ? [] : [offer(transport, road)], ...old ? [offer(syncDevice, old)] : [], ...previous ? legacyVault(previous, () => ({ me: "gh-ada", team: true })) : []],
  });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.still());
  await world.finish(orbit.part("sync").start());
  if (!phone) await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  const call = async <I, O>(operation: Operation<I, O>, input: NoInfer<I>) => (await world.finish(orbit.me.call(operation, input))).out;
  return { world, road, device, orbit, call };
}
const settle = async (world: World, dom: ReturnType<typeof domHost>) => {
  for (let i = 0; i < 3; i++) {
    await world.run();
    dom.flushFrames();
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  dom.flushFrames();
};
const now = (more: Partial<Status>): Status => ({ by: ["git"], phase: "settled", waiting: 0, says: null, since: null, cause: null, file: null, ownCommits: null, held: 0, asks: 0, ...more });

test("whoever knows nothing of Git reads what to do at every stop", { tags: ["sync.panel"] }, () => {
  for (const cause of stopCauses) {
    const { by, does, step } = waysOut[cause];
    for (const words of does) {
      ok(words.length > 3, cause);
      doesNotMatch(words, /\b(push|pull|fetch|rebase|merge|HEAD|commit|hook|index|terminal)\b|推送|拉取|提交|变基|终端|暂存|\.git\b/i, cause);
    }
    ok(by === "nobody" || step, cause + " leaves a person without a button");
    if (step) ok(steps[step]);
  }
});

test("the status bar says whether work is out, waits or has stopped, and is quiet while Orbit only asks for news", { tags: ["sync.status-bar"] }, () => {
  strictEqual(item(now({ by: [] })).words, null);
  strictEqual(item(now({ by: ["obsidian-sync"] })).words, null);
  deepStrictEqual(item(now({ phase: "working", waiting: 3 })), { words: ["3 个文件待发出", "3 files to send"], tone: "quiet" });
  deepStrictEqual(item(now({ phase: "offline", waiting: 1, cause: "offline" })), { words: ["离线，1 个文件待发出", "Offline, 1 file to send"], tone: "quiet" });
  for (const [phase, words] of [["paused", "Sync waits, 2 files to send"], ["stopped", "Sync has stopped, 2 files to send"], ["failed", "Sync didn't finish, 2 files to send"], ["not-set-up", "Sync isn't ready, 2 files to send"]] as const)
    strictEqual(item(now({ phase, waiting: 2, cause: "held" })).words![1], words, "what waits is said in every state");
  deepStrictEqual(item(now({ phase: "stopped", cause: "authentication" })), { words: ["同步已停止", "Sync has stopped"], tone: "attention" });
  deepStrictEqual(item(now({ phase: "not-set-up", cause: "no-git" })), { words: ["同步未就绪", "Sync isn't ready"], tone: "attention" });
  deepStrictEqual(item(now({ held: 2, asks: 2 })), { words: ["2 项等你决定", "2 for you to decide"], tone: "attention" });
  const at = now({ since: settled.since as Status["since"] }), asking = now({ phase: "working", since: "2026-12-29T10:09:00.000Z" as Status["since"] });
  deepStrictEqual(calm(at, asking), at);
  const apart = { ...at, apart: true, says: { zh: "分支与服务器上的不同", en: "The branch stands apart" } };
  deepStrictEqual(calm(apart, asking), apart, "what the carrier has to say doesn't vanish while it asks for news");
  strictEqual(calm(at, now({ phase: "working", waiting: 1 })).phase, "working");
  strictEqual(calm(null, asking).phase, "working");
  strictEqual(calm(now({ phase: "offline" }), asking).phase, "working");
  deepStrictEqual(said(now({ held: 1 })).long, ["1 个文件还没有同步，其余内容都已同步。", "1 file not in step yet. Everything else is."], "a page never says that all is out above a file that isn't");
  ok(said(at).short.every(words => /\d\d/.test(words)));
});

test("the sync status item reads the current interface language on each update", { tags: ["sync.status-bar", "ui.language"] }, async t => {
  let language: "en" | "zh" = "en";
  const { orbit, world, road } = await open(t, { language: () => language });
  const stop = new AbortController(), seen: string[] = [];
  t.after(() => stop.abort());
  road.state = { ...settled, phase: "working", waiting: 3 };
  statusItem(orbit.stay(orbit.me, stop.signal), ({ words }) => seen.push(words));
  await world.finish(orbit.still());
  strictEqual(seen.at(-1), "3 files to send");
  language = "zh";
  road.tell();
  await world.finish(orbit.still());
  strictEqual(seen.at(-1), "3 个文件待发出");
});

test("the state names the carrier, the cause and how many things wait for a person", { tags: ["sync.status-op", "sync.delivery-status"] }, async t => {
  const { road, call } = await open(t, { carrier: "obsidian-sync" });
  road.state = { ...settled, phase: "stopped", says: { zh: "两种方式", en: "Two ways" }, cause: "second" };
  road.files.set("a.md", "clash").set("b.md", "private").set("c.md", "many").set("d.md", "many").set("e.md", "emptied");
  const status = await call(syncStatus, { file: "b.md" });
  deepStrictEqual([status.by, status.phase, status.cause, status.held, status.asks], [["git", "obsidian-sync"], "stopped", "second", 4, 3], "one batch of deletions is one decision, and a private page is where it belongs");
  deepStrictEqual(status.file, { at: "held-back", says: heldReasons.private });
  await rejects(call(syncStatus, { file: "nowhere.md" }), (error: Refusal) => error.code === "missing");
});

test("a local branch with separate commits and staged edits is neither Synced nor settled", { tags: ["sync.status-bar", "sync.settled-check"] }, async t => {
  const s = await shared(t);
  const [a, b] = await Promise.all([s.add("A"), s.add("B")]);
  await Promise.all([a.now(), b.now()]);

  await b.write("Plan.md", "remote change\n");
  await b.now();

  await a.write("LocalOnly.md", "local commit\n");
  await a.git("add", "LocalOnly.md");
  await a.git("commit", "-qm", "local commit", "--author=Ada <ada@example.invalid>");
  await a.write("Staged.md", "staged edit\n");
  await a.git("add", "Staged.md");
  const { road, call } = await open(t, { team: true, carrier: "git" });
  road.state = await a.now();
  strictEqual(road.state.phase, "settled");
  strictEqual(road.state.ownCommits, undefined);
  match(road.state.says?.en ?? "", /separate commits or staged edits/);
  strictEqual((await call(syncNow, {})).apart, true);
  const status = await call(syncStatus, {});
  const result = await call(syncSettle, {});
  deepStrictEqual([said(status).mark, item(status).tone, result.settled], ["waiting", "attention", false]);
  deepStrictEqual(result.says, road.state.says);
});

test("the sync panel gives an apart branch one warning and releases its rights listeners when closed", { tags: ["sync.panel"] }, async t => {
  const { world, road, orbit } = await open(t, { carrier: "git" });
  const reason = { zh: "本地分支尚未跟上远端。", en: "The local branch has not followed the server." };
  road.state = { ...settled, apart: true, says: reason };
  const dom = domHost(), end = new AbortController(), base = orbit.stay(orbit.me, end.signal);
  t.after(() => { end.abort(); dom.dispose(); });
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  const screen = { el, input: {}, signal: end.signal, host: dom.host, title() {}, pressed: () => orbit.press(), close: () => end.abort() };
  let listeners = 0;
  await page(screen, { ...base, rights(show) {
    listeners++;
    const stop = base.rights(show);
    return () => { listeners--; stop(); };
  } });
  await world.run();
  dom.flushFrames();
  await new Promise<void>(resolve => setImmediate(resolve));
  dom.flushFrames();
  deepStrictEqual(dom.errors, []);
  strictEqual(el.querySelector(".orbit-alert-bar")?.textContent, reason.en);
  strictEqual(el.querySelectorAll(".orbit-state-mark").length, 0);
  screen.close();
  strictEqual(listeners, 0);
});

test("one private inbox entry follows a continuous ten-minute wait and clears when the rules are ready", { tags: ["sync.skipped-files"] }, async t => {
  const { world, road, orbit } = await open(t, { team: true, carrier: "git", inbox: true });
  const waiting = async () => {
    const list = orbit.me.call(listWaiting, {});
    await world.run(world.now + 100);
    return (await list).out.entries.filter(row => row.source === "sync.rules-waiting");
  };
  const began = world.now;
  road.files.set("Minutes.md", "rights-pending");
  road.tell();
  await world.run(began + 300_000);
  road.files.set("Budget.md", "rights-pending");
  road.tell();
  await world.run(began + 599_000);
  strictEqual((await waiting()).length, 0);
  await world.run(began + 600_000);
  const entries = await waiting();
  strictEqual(entries.length, 1);
  strictEqual(entries[0]?.private, true);
  strictEqual(entries[0]?.title, "2 arriving changes are still waiting because this device can't confirm the team maintainer list.");
  strictEqual(entries[0]?.line, "Check the list, or ask a maintainer to confirm this device.");
  const end = new AbortController(), stay = orbit.stay(orbit.me, end.signal);
  t.after(() => end.abort());
  let source: WaitingSource | undefined;
  const stop = stay.items(inboxWaiting, items => { source = items.find(one => one.id === "sync.rules-waiting")?.code; });
  await world.run(world.now + 100);
  const step = source?.steps?.(entries[0]!, stay)[0];
  strictEqual(step?.name.en, "Open identity and devices");
  strictEqual(step?.act({ words: "", along: [] })?.by.id, "identity.open");
  stop();
  road.files.delete("Budget.md");
  road.tell();
  match((await waiting())[0]?.title ?? "", /^One arriving change is still waiting/);
  road.files.clear();
  road.tell();
  strictEqual((await waiting()).length, 0);
});

test("Sync counts arriving changes waiting for the maintainer list without asking for a decision", { tags: ["sync.skipped-files", "sync.panel"] }, async t => {
  const { world, road, orbit, call } = await open(t, { team: true, carrier: "git" });
  road.files.set("Private.md", "private");
  road.files.set("Minutes.md", "rights-pending");
  const dom = domHost(), end = new AbortController(), base = orbit.stay(orbit.me, end.signal);
  t.after(() => { end.abort(); dom.dispose(); });
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  await page({ el, input: {}, signal: end.signal, host: dom.host, title() {}, pressed: () => orbit.press(), close: () => end.abort() }, base);
  await settle(world, dom);
  match(el.textContent ?? "", /One arriving change is waiting: Orbit can't confirm the team maintainer list yet\. Nothing here was replaced\./);
  road.files.set("Budget.md", "rights-pending");
  road.tell();
  await settle(world, dom);
  match(el.textContent ?? "", /2 arriving changes are waiting/);
  strictEqual((await call(syncStatus, {})).asks, 0);
  road.files.clear();
  road.tell();
  await settle(world, dom);
  doesNotMatch(el.textContent ?? "", /maintainer list/);
  deepStrictEqual(dom.errors, []);
});

test("a held incoming edit says who, what and when in words and keeps the commit hash in its details", { tags: ["sync.skipped-files"] }, async t => {
  const { world, road, orbit } = await open(t, { carrier: "git" });
  road.state = { ...settled, apart: true, says: { zh: "有收到的修改尚待处理。", en: "Incoming changes are pending." } };
  road.files.set("Finance/Budget.md", "incoming-rights");
  road.versions.set("Finance/Budget.md", "one");
  const commit = "5deb18772c1234567890abcdef1234567890abcdef";
  road.incoming.set("Finance/Budget.md", {
    path: "Finance/Budget.md", because: "Finance", author: null, commit,
    at: "2026-12-30T08:15:00.000Z", rule: "Finance", from: null, kind: "edit", after: null, group: [],
  });
  const dom = domHost(), end = new AbortController(), base = orbit.stay(orbit.me, end.signal);
  t.after(() => { end.abort(); dom.dispose(); });
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  const screen = { el, input: {}, signal: end.signal, host: dom.host, title() {}, pressed: () => orbit.press(), close: () => end.abort() };
  await page(screen, base);
  await settle(world, dom);
  deepStrictEqual(dom.errors, []);
  const box = [...el.querySelectorAll<HTMLElement>(".orbit-alert-bar")].find(one => one.textContent?.includes("Finance/Budget.md"));
  ok(box, "the held edit has a bar of its own");
  const shown = box.textContent ?? "";
  ok(shown.includes("Unknown author") && shown.includes("changed the file") && shown.includes("Finance"), shown);
  ok(!shown.includes(commit.slice(0, 10)), "the hash stands only in the details");
  strictEqual(box.querySelector("time")?.getAttribute("datetime"), "2026-12-30T08:15:00.000Z");
  const acts = () => [...el.querySelectorAll<HTMLElement>("button")].filter(one => one.dataset["tone"] === "main").map(one => one.textContent);
  deepStrictEqual(acts(), ["Take it back"], "while an edit waits for me, syncing is a sign and one act is filled");
  ok([...el.querySelectorAll("button")].some(one => one.getAttribute("aria-label") === "Sync now" || one.textContent === "Sync now"), "syncing stays within reach");
  const details = [...box.querySelectorAll("button")].find(one => one.textContent?.includes("Details"));
  ok(details, "the details fold is there");
  details.click();
  await settle(world, dom);
  ok((box.textContent ?? "").includes(commit), "opening the details shows the commit");
  road.files.set("Finance/Wages.md", "incoming-rights");
  road.versions.set("Finance/Wages.md", "one");
  road.incoming.set("Finance/Wages.md", { ...road.incoming.get("Finance/Budget.md")!, path: "Finance/Wages.md" });
  road.state = { ...road.state };
  road.tell();
  await settle(world, dom);
  deepStrictEqual(acts(), [], "of two edits none is the main one before it is compared");
});

test("the sync panel opens the device check for the unconfirmed founder", { tags: ["sync.panel"] }, async t => {
  const { world, orbit } = await open(t, { team: true, carrier: "git" });
  const dom = domHost(), end = new AbortController(), base = orbit.stay(orbit.me, end.signal);
  t.after(() => { end.abort(); dom.dispose(); });
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  const screen = { el, input: {}, signal: end.signal, host: dom.host, title() {}, pressed: () => orbit.press(), close: () => end.abort() };
  const founderDevice = { source: "alice-key", invitedBy: "林青" };
  const opened: unknown[] = [];
  const call: Stay["call"] = (operation, input, options) => {
    if (operation.id === guardStatus.id) return Promise.resolve({ out: { waiting: [], founderDevice } }) as never;
    if (operation.id === openIdentity.id) {
      opened.push(input);
      return Promise.resolve({ out: undefined }) as never;
    }
    return base.call(operation, input, options);
  };
  await page(screen, { ...base, call });
  await settle(world, dom);
  match(el.textContent ?? "", /Nothing is sent yet.*another device.*“林青”\. Confirm that device first/);
  const check = [...el.querySelectorAll("button")].find(one => one.textContent === "Check devices");
  ok(check);
  check.click();
  await settle(world, dom);
  deepStrictEqual(opened, [founderDevice]);
  deepStrictEqual(dom.errors, []);
});

test("the sync panel reads the backup state as it opens, and a failed call is never shown", { tags: ["sync.panel"] }, async t => {
  const { world, orbit } = await open(t, { git: true });
  const dom = domHost(), end = new AbortController(), base = orbit.stay(orbit.me, end.signal);
  t.after(() => { end.abort(); dom.dispose(); });
  strictEqual(base.isOn(gitModule), true, "the backup section of the panel is there to read");
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  const screen = { el, input: {}, signal: end.signal, host: dom.host, title() {}, pressed: () => orbit.press(), close: () => end.abort() };
  const asked: string[] = [];
  const call: Stay["call"] = (operation, input, options) => { asked.push(operation.id); return base.call(operation, input, options); };
  await page(screen, { ...base, call });
  await world.run();
  dom.flushFrames();
  await new Promise<void>(resolve => setImmediate(resolve));
  dom.flushFrames();
  ok(asked.includes(backupStatus.id), "the panel asked for the backup state");
  deepStrictEqual(dom.errors, []);
  strictEqual(el.querySelector(".orbit-alert-bar")?.textContent ?? null, null);
});

test("a rights change on the sync panel of a maintainer lists the crossings without a failed call", { tags: ["sync.panel"] }, async t => {
  const { world, orbit } = await open(t, { team: true, carrier: "git" });
  orbit.setRole("maintainer");
  const dom = domHost(), end = new AbortController(), base = orbit.stay(orbit.me, end.signal);
  t.after(() => { end.abort(); dom.dispose(); });
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  const screen = { el, input: {}, signal: end.signal, host: dom.host, title() {}, pressed: () => orbit.press(), close: () => end.abort() };
  const ended: string[] = [];
  base.on(operationEnded, ({ op, result }) => { if (op === listCrossings.id) ended.push(result); });
  await page(screen, base);
  await settle(world, dom);
  orbit.rightsChanged();
  await settle(world, dom);
  deepStrictEqual(ended, ["done"], "the change of rights was read");
  deepStrictEqual(dom.errors, []);
  strictEqual(el.querySelector(".orbit-alert-bar")?.textContent ?? null, null);
});

test("a role that drops before the next picture neither reads the crossings nor shows a failed call", { tags: ["sync.panel"] }, async t => {
  const { world, orbit } = await open(t, { team: true, carrier: "git" });
  orbit.setRole("maintainer");
  const dom = domHost(), end = new AbortController(), base = orbit.stay(orbit.me, end.signal);
  t.after(() => { end.abort(); dom.dispose(); });
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  const screen = { el, input: {}, signal: end.signal, host: dom.host, title() {}, pressed: () => orbit.press(), close: () => end.abort() };
  const ended: string[] = [];
  base.on(operationEnded, ({ op, result }) => { if (op === listCrossings.id) ended.push(result); });
  await page(screen, base);
  await settle(world, dom);
  const before = ended.length;
  orbit.rightsChanged();
  await world.run();
  orbit.setRole(null);
  await settle(world, dom);
  deepStrictEqual(ended.slice(before), [], "nothing was read after the role dropped");
  deepStrictEqual(dom.errors, []);
  strictEqual(el.querySelector(".orbit-alert-bar")?.textContent ?? null, null);
});

test("a crossing that the access module records is listed on the open panel of a maintainer, without a failed call", { tags: ["sync.panel"] }, async t => {
  let port: Going | undefined;
  const of = contract({ id: "auditor", name: { zh: "检查", en: "Check" } });
  const auditor: Module = { of, load: async () => ({ default: implement(of, context => {
    context.defer(context.items(goingRule, items => { port = items[0]?.code; }));
    return {};
  }) }) };
  const path = "Closed/Note.md", road = new Road(), one = new Home({ [path]: "Original" }, { team: true, more: [auditor], only: ["access", "document", "docmodel", "guard", "sync"] });
  const setup = one.setup();
  one.setup = () => ({ ...setup, services: [...setup.services!, offer(transport, road)] });
  await one.open();
  t.after(() => one.close());
  await one.world.finish(one.orbit.part("auditor").start());
  await one.world.finish(one.orbit.part("sync").start());
  await one.press(updateSettings, { set: { "sync.git": true }, for: "device" });
  one.orbit.setRole("maintainer");
  await one.press(updateSettings, { for: "team", set: { [privateFolder.id]: "" } });
  await one.world.run();
  await one.protect(path, { locked: true });
  const dom = domHost(), end = new AbortController(), base = one.orbit.stay(one.orbit.me, end.signal);
  t.after(() => { end.abort(); dom.dispose(); });
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  const screen = { el, input: {}, signal: end.signal, host: dom.host, title() {}, pressed: () => one.orbit.press(), close: () => end.abort() };
  const ended: string[] = [];
  base.on(operationEnded, ({ op, result }) => { if (op === listCrossings.id) ended.push(result); });
  await page(screen, base);
  await settle(one.world, dom);
  const before = ended.length;
  await one.world.finish(port!.audit!({ commit: "first", person: "lin", at: one.world.now, files: [{ path, gone: false, ignored: false, tracked: true }] }));
  await settle(one.world, dom);
  deepStrictEqual(ended.slice(before), ["done"], "the crossing was read by the page, not by the drawing");
  deepStrictEqual(dom.errors, []);
  strictEqual(el.querySelector(".orbit-alert-bar")?.textContent ?? null, null);
  ok(el.textContent?.includes("Review permissions for 1 changes"), "the crossing is listed: " + el.textContent?.slice(0, 400));
});

test("a branch needs a decision once and both actions name only the head shown", { tags: ["sync.exact-commit", "sync.status-op"] }, async t => {
  const { road, call } = await open(t), head = "a".repeat(40);
  road.state = { ...settled, ownCommits: { head, reason: "private", kept: false } };
  const initial = await call(syncStatus, {});
  deepStrictEqual(initial.ownCommits, road.state.ownCommits);
  strictEqual(initial.asks, 1);
  deepStrictEqual(await call(followAgain, { head: "b".repeat(40) }), { accepted: false });
  deepStrictEqual(await call(keepBranch, { head }), { accepted: true });
  const kept = await call(syncStatus, {});
  strictEqual(kept.asks, 0);
  strictEqual(kept.ownCommits?.kept, true);
  deepStrictEqual(await call(followAgain, { head }), { accepted: true });
  strictEqual((await call(syncStatus, {})).ownCommits, null);
});

test("a held edit can only be replaced with the other version and a changed version stops the batch", { tags: ["access.held-actions", "access.conflict-right"] }, async t => {
  const { road, call } = await open(t);
  road.files.set("a.md", "rights").set("b.md", "rights").set("c.md", "rights");
  road.versions.set("a.md", "first").set("b.md", "first").set("c.md", "first");
  const { files } = await call(syncHeld, {});
  deepStrictEqual(files[0]!.actions, ["take"]);
  deepStrictEqual(await call(syncChoose, { path: "a.md", version: "first", action: "send" }), { accepted: false });
  road.versions.set("b.md", "later");
  const taken = await call(takeHeld, { files: files.map(({ path, version }) => ({ path, version })) });
  deepStrictEqual(taken, { done: 1, stopped: "b.md" });
  deepStrictEqual(road.chosen, ["take a.md"]);
});

test("what somebody keeps on this device on purpose is never called out of step, and can still be looked up", { tags: ["sync.status-op", "sync.skipped-files"] }, async t => {
  const { road, call } = await open(t);
  road.files.set("Private/Diary.md", "private").set("Archive/Old.md", "excluded").set(".hidden", "hidden");
  const status = await call(syncStatus, {});
  deepStrictEqual([status.held, status.asks, said(status).mark, item(status).tone], [0, 0, "synced", "quiet"]);
  deepStrictEqual((await call(syncHeld, {})).total, 3);
  road.files.set("film.mov", "too-large");
  strictEqual((await call(syncStatus, {})).held, 1, "a file that cannot travel is one that somebody misses elsewhere");
});

test("held files come with what a person can choose first, a hundred at a time, and a choice reaches only what was shown", { tags: ["sync.skipped-files"] }, async t => {
  const { road, call } = await open(t);
  for (let n = 0; n < 120; n++) road.files.set("p/" + String(n).padStart(3, "0") + ".md", "private");
  road.files.set("a.md", "many").set("z.md", "clash").set("y.md", "open");
  road.versions.set("z.md", "one");
  const first = await call(syncHeld, {}), second = await call(syncHeld, { offset: 100 });
  deepStrictEqual([first.total, first.files.length, second.files.length], [123, 100, 23]);
  deepStrictEqual(first.files[0], { path: "z.md", why: "clash", says: heldReasons.clash, version: "one", actions: ["send", "take"] });
  deepStrictEqual([first.files[1]!.path, first.files[1]!.actions], ["y.md", []]);
  strictEqual(new Set([...first.files, ...second.files].map(({ path }) => path)).size, 123);
  strictEqual(second.files.at(-1)!.path, "a.md", "deletions, which are decided together, stand last");
  road.versions.set("z.md", "two");
  deepStrictEqual(await call(syncChoose, { path: "z.md", version: "one", action: "take" }), { accepted: false });
  deepStrictEqual([road.chosen, road.files.has("z.md")], [[], true]);
  deepStrictEqual(await call(syncChoose, { path: "z.md", version: "two", action: "take" }), { accepted: true });
  deepStrictEqual(road.chosen, ["take z.md"]);
});

test("a burst of changes is told once, and nobody listens after the module has ended", { tags: ["sync.events-and-api"] }, async t => {
  const { road, orbit, world, device } = await open(t);
  let told = 0;
  orbit.me.on(syncChanged, () => { told++; });
  await world.finish(orbit.still());
  told = 0;
  for (let n = 0; n < 500; n++) road.tell();
  await world.finish(orbit.still());
  strictEqual(told, 1);
  await device.close();
  strictEqual(road.watched, 0);
});

test("the backup section distinguishes a computer's partial receipt from a completed local backup", { tags: ["sync.panel", "git.live-backup"] }, () => {
  strictEqual(backupLine({ local: null, receipt: null }), null);
  const at = "2026-12-29T10:04:00.000Z";
  ok(backupLine({ local: null, receipt: { at, partial: true } })?.[1].includes("partial"));
  const local = { phase: "settled" as const, cause: null, says: null, waiting: 0, held: 0, branch: "private/history", separate: true, last: { at, commit: "a".repeat(40) } };
  strictEqual(backupLine({ local, receipt: null })?.[1], "Last backup to private/history: " + at + ".");
});

test("a shared workspace never counts personal Sync or an unconfigured computer as a team carrier", { tags: ["sync.method-choice", "sync.settled-check"] }, async t => {
  for (const phone of [true, false]) {
    const { call, road } = await open(t, { phone, team: true, carrier: "obsidian-sync" });
    const status = await call(syncStatus, {});
    deepStrictEqual(status.by, []);
    ok(status.teamGit?.en.includes("Git") && status.teamGit.zh.includes("Git"));
    strictEqual((await call(syncSettle, {})).settled, false);
    strictEqual(road.rounds, 0);
  }
  const { call, world, orbit } = await open(t, { team: true });
  strictEqual((await call(syncSettle, {})).settled, true);
  await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": false }, for: "device" }));
  strictEqual((await call(syncSettle, {})).settled, false);
});

test("a phone, which has no Git, still says what keeps it in step", { tags: ["sync.status-op"] }, async t => {
  const alone = await open(t, { phone: true }), native = await open(t, { phone: true, carrier: "obsidian-sync" });
  deepStrictEqual((await alone.call(syncStatus, {})).by, []);
  deepStrictEqual((await native.call(syncStatus, {})).by, ["obsidian-sync"]);
  await rejects(alone.call(syncHeld, {}), (error: Refusal) => error.code === "off");
});

test("held files are never labelled Synced after a completed round", { tags: ["sync.status-bar"] }, () => {
  const status = now({ held: 2, since: settled.since as Status["since"], says: heldReasons["type-off"] });
  strictEqual(said(status).mark, "waiting");
  deepStrictEqual(item(status), { words: ["2 个文件未同步", "2 files held back"], tone: "quiet" }, "it says so, and calls nobody who has nothing to decide");
  strictEqual(said(now({ waiting: 1 })).mark, "waiting");
});

test("settings stop saying Synced when a legacy conflict arrives without a transport hold", { tags: ["sync.delivery-status", "sync.conflict-records"] }, async t => {
  const { world, orbit, call } = await open(t);
  let entry: Item<PageData, Lines> | undefined;
  orbit.me.items(settingsParts, items => { entry = items.find(one => one.id === "sync.state"); })();
  ok(entry);
  let line: Line | undefined;
  const stop = (await entry.load())(orbit.me, rows => { line = rows[0]; });
  try {
    await world.finish(orbit.still());
    ok(line?.kind === "state");
    strictEqual(line.tone, "good");
    const id = "01234567-89ab-4def-8123-456789abcdef";
    const side = (words: string) => ({ words, sum: words, copy: null, by: { person: null, device: null, at: null } });
    await world.finish(orbit.me.call(oldConflictWriter.solo, {
      key: `conflict:old-${id}`, private: false,
      record: {
        from: "sync.old-conflicts:" + id, place: `Collaboration/state/conflicts/${id}.json`, edition: "team",
        values: { path: "Plan.md", issue: { file: null, kind: "text", base: "Mon", anchor: null, first: side("Tue"), second: side("Wed") } },
      },
    }, { press: orbit.press() }));
    await world.finish(orbit.still());
    const status = await call(syncStatus, {});
    deepStrictEqual([status.phase, status.held, status.conflicts, status.asks], ["settled", 0, 1, 1]);
    strictEqual(line.tone, "warn");
    strictEqual(line.says?.en, said(status).long[1]);
  } finally { stop?.(); }
});

test("sync.state renders one state line with said(status).long and mark while Git carries the vault", { tags: ["sync.delivery-status"] }, async t => {
  const { world, road, orbit } = await open(t);
  let entry: Item<PageData, Lines> | undefined;
  orbit.me.items(settingsParts, items => { entry = items.find(one => one.id === "sync.state"); })();
  ok(entry);
  let lines: readonly Line[] = [];
  const stop = (await entry.load())(orbit.me, next => { lines = next; });
  try {
    await world.finish(orbit.still());
    strictEqual(lines.length, 1);
    strictEqual(lines[0]?.kind, "state");
    if (lines[0]?.kind === "state") {
      strictEqual(lines[0].tone, "good");
      strictEqual(lines[0].says?.en, said(now({})).long[1]);
      strictEqual(lines[0].act && "by" in lines[0].act ? lines[0].act.by.id : null, "sync.open");
    }
    road.state = { ...settled, phase: "working", waiting: 2 };
    road.tell();
    await world.finish(orbit.still());
    strictEqual(lines[0]?.kind === "state" ? lines[0].tone : null, "busy");
    road.state = { ...settled, phase: "stopped", cause: "authentication" };
    road.tell();
    await world.finish(orbit.still());
    strictEqual(lines[0]?.kind === "state" ? lines[0].tone : null, "warn");
    strictEqual(lines[0]?.kind === "state" ? lines[0].says?.en : null, said(now({ phase: "stopped", cause: "authentication" })).long[1]);
    await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": false }, for: "device" }));
    await world.finish(orbit.still());
    strictEqual(lines.length, 0);
  } finally {
    stop?.();
  }
});

test("sync.holds: ending one batch cannot release another, and a crash leaves its name until explicit release", { tags: ["sync.holds"] }, async t => {
  const { world, device, call, road } = await open(t);
  const first = await call(syncHold, { operation: "a", for: { zh: "归档", en: "Archive" } });
  const next = await call(syncHold, { operation: "b", for: { zh: "清理", en: "Cleanup" } });
  await call(syncRelease, first);
  await call(syncResume, {});
  strictEqual(road.suspended, true);
  strictEqual((await call(syncStatus, {})).holds?.[0]?.token, "");
  device.cut("killed");
  const after = await device.open();
  const { out } = await world.finish(after.me.call(syncStatus, {}));
  deepStrictEqual(out.holds, [{ ...next, for: { zh: "清理", en: "Cleanup" }, operation: "b", interrupted: true }]);
  await world.finish(after.me.call(syncRelease, next));
  await world.finish(after.still());
  strictEqual(road.suspended, false);
});

test("an active sync hold refuses settle and duplicate holds with a complete bilingual sentence", { tags: ["sync.holds"] }, async t => {
  const { call } = await open(t);
  await call(syncHold, { operation: "lifecycle.archive", for: { zh: "归档", en: "Archive" } });
  const refused = await call(syncSettle, {});
  strictEqual(refused.settled, false);
  deepStrictEqual(refused.says, {
    en: "Archive is still in progress. Wait for it to finish, then try again.",
    zh: "“归档”仍在进行中，请等待完成后再试。",
  });
  await rejects(call(syncHold, { operation: "lifecycle.archive", for: { zh: "归档", en: "Archive" } }), (error: Refusal) => {
    strictEqual(error.code, "busy");
    ok(error.message.includes("in progress") || error.message.includes("进行中"));
    return true;
  });
});

test("a cancelled move releases only its own reservation, never a saved sync hold", { tags: ["sync.holds"] }, async t => {
  const { orbit, road, call } = await open(t);
  let owner: SyncBoundary | undefined;
  const off = orbit.me.items(syncBoundary, ([item]) => { owner = item?.code; });
  t.after(off);
  ok(owner);
  const finish = owner.pending("move:a");
  const other = owner.pending("move:b");
  strictEqual(road.suspended, true);
  finish();
  strictEqual(road.suspended, true);
  other();
  strictEqual(road.suspended, false);
  const release = owner.pending("move:c");
  const hold = await call(syncHold, { operation: "move:c", for: { zh: "移动", en: "Move" } });
  release();
  strictEqual(road.suspended, true);
  await call(syncRelease, hold);
  strictEqual(road.suspended, false);
});

test("settle refuses a pending or blocked round and unavailable native sync, and permits a vault with no carrier", { tags: ["sync.settled-check"] }, async t => {
  const { call, road } = await open(t);
  road.state = { ...settled, waiting: 2 };
  strictEqual((await call(syncSettle, {})).settled, false);
  strictEqual(road.rounds, 1);
  road.state = settled;
  road.files.set("A.md", "emptied");
  strictEqual((await call(syncSettle, {})).settled, false);
  road.files.clear();
  strictEqual((await call(syncSettle, {})).settled, true);
  const phone = await open(t, { phone: true, carrier: "obsidian-sync" });
  strictEqual((await phone.call(syncSettle, {})).settled, false);
  const local = await open(t, { phone: true });
  strictEqual((await local.call(syncSettle, {})).settled, true);
});

test("an indefinite pause warns after a day; a timed pause lifts on its alarm without releasing another hold", { tags: ["sync.long-pause-reminder", "sync.control-commands"] }, async t => {
  const { world, orbit, call, road } = await open(t);
  const paused = orbit.me.call(syncPause, {});
  await world.run(world.now + 200);
  await paused;
  const early = orbit.me.call(syncStatus, {});
  await world.run(world.now + 200);
  strictEqual((await early).out.paused?.long, false);
  await world.run(world.now + 86_400_000);
  const later = await call(syncStatus, {});
  strictEqual(later.paused?.long, true);
  strictEqual(item(later).tone, "attention");
  const hold = await call(syncHold, { operation: "m", for: { zh: "迁移", en: "Move" } });
  await call(syncPause, { minutes: 1 });
  strictEqual((await call(syncStatus, {})).paused, undefined);
  strictEqual(road.suspended, true);
  await call(syncRelease, hold);
  strictEqual(road.suspended, false);
});

test("unreadable device settings stay off, and only the saved version of those bytes can be acknowledged", { tags: ["sync.damaged-device-choice"] }, async t => {
  const kept: string[] = [];
  let version = "broken";
  const { call, road } = await open(t, { old: {
    async inspect() { return version; },
    async preserve(seen) { if (seen !== version) throw new Error("changed"); kept.push(seen); },
  } });
  const status = await call(syncStatus, {});
  deepStrictEqual(status.by, []);
  strictEqual(status.damaged, true);
  version = "new";
  await rejects(call(chooseDevice, { enabled: true }));
  deepStrictEqual((await call(syncStatus, {})).by, []);
  version = "broken";
  await call(chooseDevice, { enabled: true });
  deepStrictEqual(kept, ["broken"]);
  strictEqual(road.enabled, true);
  deepStrictEqual((await call(syncStatus, {})).by, ["git"]);
});

test("device recovery can retry an unavailable file once it is repaired, without acknowledging unreadable bytes", { tags: ["sync.damaged-device-choice"] }, async t => {
  let version: string | null = "unavailable";
  const { road, call } = await open(t, { old: {
    async inspect() { return version; },
    async preserve() { throw new Error("Cannot acknowledge unreadable or repaired files"); },
  } });
  await rejects(call(chooseDevice, { enabled: true }));
  strictEqual(road.enabled, false);
  version = null;
  await call(chooseDevice, { enabled: true });
  strictEqual(road.enabled, true);
  strictEqual((await call(syncStatus, {})).damaged, undefined);
});

test("a team import reads only old guard files and releases its hold after trial and live runs", { tags: ["transfer.import-records", "sync.holds", "guard.maintainer-signatures"] }, async t => {
  const files = new Map([
    ["Collaboration/store.json", JSON.stringify({ schema: 1, layout: 2 })],
    ["Collaboration/team/members.json", JSON.stringify({ members: [{ id: "ada" }] })],
    [".git/orbit-sync/signers-pin.json", "broken pin"],
    ["Tools/obsidian/allowed_signers", "broken signers"],
    ["Tools/obsidian/collaboration-plugins.json", "[]"],
    ["Tools/obsidian/team-plugins.json", "[]"],
    ["Tools/obsidian/other.json", "unrelated"],
  ]);
  const read = new Set<string>();
  const previous = { vault: { configDir: ".obsidian", getFiles: () => [...files.keys()].map(path => ({ path })), adapter: {
    stat: async (path: string) => files.has(path) ? { type: "file", size: files.get(path)!.length } : null,
    read: async (path: string) => { read.add(path); return files.get(path); }, exists: async (path: string) => files.has(path),
  } } } as unknown as Parameters<typeof legacyVault>[0];
  const { world, orbit, road, call } = await open(t, { team: true, previous });
  for (const trial of [true, false]) {
    read.clear();
    await world.finish(orbit.me.call(start, { trial }, { press: orbit.press() }));
    deepStrictEqual([...read].sort(), [...files.keys()].filter(path => !/(?:other|signers-pin)\.json$/.test(path)).sort());
    strictEqual(road.suspended, false);
    strictEqual((await call(syncStatus, {})).holds, undefined);
  }
});

test("editing names a section and distinguishes another device from a colleague", { tags: ["sync.presence-editing"] }, () => {
  const colleague = { name: { zh: "林", en: "Lin" }, otherDevice: false, agent: false, at: settled.since!, section: "Methods" };
  const mine = { ...colleague, otherDevice: true };
  strictEqual(editingWords([colleague])?.[1], "Lin is editing “Methods”");
  strictEqual(editingWords([mine])?.[1], "You are editing “Methods” on another device");
  strictEqual(editingWords([colleague, mine])?.[0], "2 人正在编辑");
  strictEqual(editingWords([]), null);
});

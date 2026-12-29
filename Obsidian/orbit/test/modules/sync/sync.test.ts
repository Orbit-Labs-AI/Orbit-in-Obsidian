import { deepStrictEqual, doesNotMatch, ok, rejects, strictEqual } from "node:assert/strict";
import { oldConflictWriter } from "../../../src/contracts/conflict.ts";
import { hostDevice } from "../../../src/platform/host/form.ts";
import { test, type TestContext } from "node:test";
import { surroundings, type Surroundings } from "../../../src/contracts/services.ts";
import {
  followAgain, heldReasons, keepBranch, stopCauses, syncChanged, syncChoose, syncHeld, syncStatus, transport, type CarrierState, type HeldWhy, type Transport,
} from "../../../src/contracts/sync.ts";
import { offer, Refusal, settingsParts, updateSettings, type Item, type Line, type Lines, type Operation, type PageData } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { calm, item, said, type Status } from "../../../src/modules/sync/said.ts";
import { statusItem } from "../../../src/modules/sync/status-item.ts";
import { steps, waysOut } from "../../../src/modules/sync/ways-out.ts";
import { Device, World } from "../../kit/world/world.ts";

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
  use() {}
  nudge() {}
  async now() {}
}

async function open(t: TestContext, { phone = false, carrier = null as Surroundings["carrier"], language = (): "en" | "zh" => "en" } = {}) {
  const world = new World(), road = new Road(), device = new Device(world, modules.filter(({ of }) => ["sync", "guard", "docmodel"].includes(of.id)), "me");
  device.setup = () => ({
    person: "me", language, workspace: { kind: "solo", name: "Vault" }, environment: { device: phone ? "phone" : "computer" },
    services: [offer(surroundings, { ...hostDevice({ isPhone: phone }), language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier }), ...phone ? [] : [offer(transport, road)]],
  });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.still());
  await world.finish(orbit.part("sync").start());
  if (!phone) await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  const call = async <I, O>(operation: Operation<I, O>, input: NoInfer<I>) => (await world.finish(orbit.me.call(operation, input))).out;
  return { world, road, device, orbit, call };
}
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
  const apart = { ...at, says: { zh: "分支与服务器上的不同", en: "The branch stands apart" } };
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

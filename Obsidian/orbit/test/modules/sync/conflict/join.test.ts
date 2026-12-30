import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { ConflictFiles, ConflictUpdate, ConflictVersion, Divergence, JoinTurn, Landing } from "../../../../src/contracts/conflict.ts";
import { ensureFile, fileRegister, registerChanged } from "../../../../src/contracts/document.ts";
import { transferGuard } from "../../../../src/contracts/guard.ts";
import { getVersion, listVersions } from "../../../../src/contracts/history.ts";
import { digest, files as vaultFiles, filesChanged, Refusal, type Context, type Speaker } from "../../../../src/kernel/index.ts";
import { join } from "../../../../src/modules/sync/conflict/join.ts";
import { alternatives } from "../../../../src/modules/sync/conflict/review.ts";
import { PagesEngine, type ManagedPane, type PagesHostAdapter } from "../../../../src/platform/pages/engine.ts";
import { apply } from "../../../../src/shared/merge/index.ts";
import { World } from "../../../kit/world/world.ts";
import { VaultDevice } from "../../document/harness.ts";

const encode = (s: string) => new TextEncoder().encode(s);
const sum = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function side(text: string | null | Uint8Array, device: string): ConflictVersion {
  const by = { device, person: null, at: null };
  const bytes = typeof text === "string" ? encode(text) : text;
  return bytes ? { by, bytes, sum: sum(bytes) } : { by, bytes: null, sum: null };
}
function row(base: string | null, a: string, b: string, path = "Trip.md"): Divergence {
  return { path, generation: "initial", base: base === null ? null : encode(base), ours: side(a, "a"), theirs: side(b, "b") };
}
function read(result: Landing) {
  assert.ok("bytes" in result, JSON.stringify(result));
  return result.bytes && new TextDecoder().decode(result.bytes);
}

function bench(deviceTag = "") {
  const life = new AbortController(), { signal } = life;
  const subscriptions = new Set<unknown>();
  const saves = new Map<string, ConflictUpdate>(), disk = new Map<string, ConflictVersion>();
  const history = new Map<string, { id: string; path: string; text: string }[]>();
  const keys = new Map<string, string>([["Trip.md", "file:trip"]]);
  const handlers = new Map<unknown, (data: unknown, caller: Speaker) => Promise<void>>();
  const writes: string[] = [], checked: string[] = [];
  const switches = {
    deny: "", damage: false, fail: false, jobs: 0, saves: 0, race: false, observed: false,
    throwReplace: false, throwReplacePath: "", historyRefuse: "", nextKey: 0,
    pauseReplace: null as null | (() => Promise<void>),
  };
  let workTail = Promise.resolve();
  const permissions = {
    generation: 1,
    privacy: (path: string) => path === switches.deny ? "unknown" : path.startsWith("Private/") ? "private" : "shared",
    going: () => assert.fail("a single comparison must not replace a whole transfer's pending deletion decisions"),
    coming: () => assert.fail("a single comparison must not clear other incoming holds"),
  };
  const register = {
    keyOf: (path: string) => keys.get(path),
    about: (key: string) => {
      const hit = [...keys].find(([, id]) => id === key);
      return hit ? { is: "here", key, path: hit[0] } : { is: "unknown", key };
    },
    canonical: (key: string) => key, same: (a: string, b: string) => a === b,
  };
  const caller = {
    signal, by: { person: "ada" }, may: () => ({ yes: true }),
    async call(op: unknown, input: { path: string; version?: string }) {
      if (op === ensureFile) {
        const existing = keys.get(input.path);
        if (existing) return { out: { file: existing, created: false } };
        const created = deviceTag ? `file:${digest(`${deviceTag}\0ada\0${++switches.nextKey}\0${input.path}`).slice(0, 10)}` : "file:registered";
        keys.set(input.path, created);
        return { out: { file: created, created: true } };
      }
      if (switches.historyRefuse) {
        throw new Refusal(switches.historyRefuse, { en: switches.historyRefuse, zh: switches.historyRefuse });
      }
      const items = history.get(input.path) ?? [];
      if (op === listVersions) return { out: { versions: items.map(({ id, path }) => ({ id, path, source: "obsidian-sync" })) } };
      if (op === getVersion) return { out: { text: items.find(item => item.id === input.version)!.text } };
      throw new Error("unexpected operation");
    },
  } as unknown as Speaker;
  const ctx = {
    signal, me: "ada", workspace: { kind: "solo" }, has: (service: unknown) => service === vaultFiles, isOn: () => true,
    use: () => ({ get: (path: string) => disk.has(path) ? { path, folder: false } : undefined }),
    defer(stop: () => void) { signal.addEventListener("abort", stop, { once: true }); },
    items(point: unknown, give: (items: unknown[]) => void) {
      subscriptions.add(point);
      if (point === transferGuard) give([{ module: "guard", code: permissions }]);
      if (point === fileRegister) give([{ module: "document", code: register }]);
      return () => subscriptions.delete(point);
    },
    hear(point: unknown, fn: (data: unknown, caller: Speaker) => Promise<void>) { handlers.set(point, fn); },
    work: {
      run(_: unknown, act: (caller: Speaker) => Promise<unknown>) {
        switches.jobs++;
        const next = workTail.then(() => act(caller));
        workTail = next.then(() => undefined, () => undefined);
        return next;
      },
      async breathe() {},
    },
  } as unknown as Context;
  const files: Pick<ConflictFiles, "preserve" | "inspect" | "replace" | "syncCopy"> = {
    syncCopy: () => switches.observed,
    async inspect(path) { checked.push(path); return disk.get(path) ?? side(null, "unknown"); },
    async preserve(path, version) {
      const name = path + "." + version.sum;
      disk.set(name, switches.damage ? side("changed", "other") : version);
      return { path: name, sum: version.sum! };
    },
    async replace(path, seen, next) {
      if (switches.pauseReplace) {
        const wait = switches.pauseReplace;
        switches.pauseReplace = null;
        await wait();
      }
      if (switches.throwReplace && (!switches.throwReplacePath || switches.throwReplacePath === path)) {
        throw new Error("ENOSPC: disk full");
      }
      if (switches.race || disk.get(path)?.sum !== seen.sum) return false;
      disk.set(path, side(next, "local"));
      writes.push(path);
      return true;
    },
  };
  const run = join(ctx, { async save(update) {
    if (switches.fail) throw new Error("disk full");
    switches.saves++;
    saves.set(update.conflict, update);
  } }, files);
  return { saves, switches, keys, disk, history, checked, writes, subscriptions, close: () => life.abort(),
    async merge(input: Divergence) { return (await run([input], signal))[0]!; },
    async turn(input: Divergence, turn: JoinTurn) { return (await run([input], signal, turn))[0]!; },
    async move(from: string, to: string, key = keys.get(from)!) {
      keys.delete(from);
      keys.set(to, key);
      await handlers.get(registerChanged)?.({ moved: [{ key, from, to }], keys: [key] }, caller);
    },
    async changed(paths: string | string[], origin: "carrier" | "other" | "typed" = "carrier") {
      const list = Array.isArray(paths) ? paths : [paths];
      await handlers.get(filesChanged)?.({
        moved: [],
        files: list.map(path => ({ path, is: "created", origin: { is: origin } })),
      }, caller);
    },
  };
}

function wholeConflict(d: ReturnType<typeof bench>) {
  assert.equal(d.saves.size, 1);
  const saved = [...d.saves.values()][0];
  assert.ok(saved && "issue" in saved);
  const { issue } = saved;
  assert.equal(issue.base, null);
  assert.equal(issue.anchor, null);
  assert.equal(issue.kind, "text");
  return issue;
}

test("closing a join releases the guard and document subscriptions of that device only", { tags: ["sync.merge-text"] }, () => {
  const a = bench(), b = bench();
  a.close();
  assert.equal(a.subscriptions.size, 0);
  assert.ok(b.subscriptions.has(transferGuard) && b.subscriptions.has(fileRegister));
  b.close();
  assert.equal(b.subscriptions.size, 0);
});

test("both devices see the same wording, authors, occurrence and ID; a failed save keeps the path held", { tags: ["sync.merge-text"] }, async () => {
  const a = bench(), b = bench(), entry = row("Meet Monday.\n", "Meet Wednesday.\n", "Meet Tuesday.\n");
  const left = await a.merge(entry), right = await b.merge({ ...entry, ours: entry.theirs, theirs: entry.ours });
  assert.equal(read(left), "Meet Tuesday.\n");
  assert.deepEqual(left, right);
  assert.deepEqual(a.saves, b.saves);
  assert.equal(a.saves.size, 1);
  const [item] = a.saves.values();
  assert.ok(item && "issue" in item);
  assert.equal(item.issue.first.by.device, "b");
  assert.match(item.issue.first.words!, /Tuesday/);
  assert.equal(item.issue.file, "file:trip");
  assert.ok(a.switches.jobs);
  a.switches.fail = true;
  assert.deepEqual(await a.merge(entry), { path: "Trip.md", hold: "clash" });
});

test("a carrier clash lands the shared draft and keeps the other version one choice away", { tags: ["sync.merge-text", "sync.conflict-records"] }, async () => {
  const d = bench(), decoder = new TextDecoder();
  let at: string | null = "Ben’s version.\n";
  const landed: (string | null)[] = [];
  const result = await d.turn(row("Together.\n", "Ben’s version.\n", "Ann’s version.\n", "Both.md"), {
    current: () => true,
    copy: async () => true,
    async land(path, bytes) {
      assert.equal(path, "Both.md");
      at = bytes && decoder.decode(bytes);
      landed.push(at);
      return true;
    },
  });
  assert.equal(read(result), "Ann’s version.\n");
  assert.deepEqual(landed, ["Ann’s version.\n"]);
  assert.equal(d.saves.size, 1);
  const saved = [...d.saves.values()][0]!;
  assert.ok(saved && "issue" in saved);
  assert.deepEqual([saved.issue.first.words, saved.issue.second.words], ["Ann’s version.\n", "Ben’s version.\n"]);
  const review = await alternatives(saved.issue, side(at!, "a"), new Map());
  assert.equal(decoder.decode(review.options.get("second")!.bytes!), "Ben’s version.\n");
  assert.equal(decoder.decode(review.options.get("both")!.bytes!), "Ann’s version.\n\nBen’s version.\n");
});

test("a carrier join keeps the edit over deletion and records the deleted side", { tags: ["sync.merge-text", "sync.conflict-records"] }, async () => {
  const d = bench(), decoder = new TextDecoder();
  let at: string | null = "Ben kept writing.\n";
  const input: Divergence = {
    path: "Stay.md", generation: "initial", base: encode("Before deletion.\n"),
    ours: side("Ben kept writing.\n", "a"), theirs: side(null, "b"),
  };
  const result = await d.turn(input, {
    current: () => true,
    copy: async () => true,
    async land(path, bytes) { assert.equal(path, "Stay.md"); at = bytes && decoder.decode(bytes); return true; },
  });
  assert.equal(read(result), "Ben kept writing.\n");
  assert.equal(at, "Ben kept writing.\n");
  const saved = [...d.saves.values()][0]!;
  assert.ok(saved && "issue" in saved);
  assert.deepEqual([saved.issue.kind, saved.issue.first.words, saved.issue.second.words], ["deleted", "Ben kept writing.\n", null]);
  const review = await alternatives(saved.issue, side(at!, "a"), new Map());
  assert.deepEqual([decoder.decode(review.options.get("first")!.bytes!), review.options.get("second")!.bytes], ["Ben kept writing.\n", null]);
});

test("a quoted property, a new body and two numbered insertions survive the same merge", { tags: ["sync.merge-lists", "sync.merge-properties", "sync.merge-text"] }, async () => {
  const base = '---\ntitle: "First: trip"\n---\nNorth\n\n1. Red\n2. Blue\n';
  const input = row(base, base.replace("First:", "Last:").replace("2. Blue", "2. Green\n3. Blue"), base.replace("North", "South") + "3. Black\n");
  const a = bench(), result = read(await a.merge(input));
  assert.equal(result, '---\ntitle: "Last: trip"\n---\nSouth\n\n1. Red\n2. Green\n3. Blue\n4. Black\n');
  assert.equal(a.saves.size, 0);
});

test("JSON and canvas compare node IDs, not array positions", { tags: ["sync.merge-json"] }, async () => {
  for (const name of ["Board.canvas", "Board.json"]) {
    const base = '{"nodes":[{"id":"n","text":"old"},{"id":"x","text":"keep"}],"edges":[]}';
    const input = row(base, base.replace("old", "new"), base.replace("keep", "other"), name);
    const a = bench(), result = read(await a.merge(input));
    assert.deepEqual(JSON.parse(result!).nodes.map((n: {text:string}) => n.text), ["new", "other"]);
    assert.equal(a.saves.size, 0);
  }
});

test("a concurrent request for changes beats approval for the same review", { tags: ["sync.merge-reviews"] }, async () => {
  const page = (type: string, words: string) => "---\nReviewer: [Ada]\n---\n> [!" + type + "|orbit-review-12345678-1234-4321-8321-123456789abc] Agent 撰写 · " + words + "\n\nBody\n";
  const request = page("danger", "待 Ada 审阅"), yes = page("success", "Ada 已审阅通过"), no = page("warning", "Ada 要求修改");
  for (const [a,b] of [[yes,no], [no,yes]] as const) {
    const d = bench();
    assert.equal(read(await d.merge(row(request,a,b))), no);
    assert.equal(d.saves.size,0);
  }
});

test("log records, old indexes and unrecognized store bytes are retained rather than merged as prose", { tags: ["sync.merge-store"] }, async () => {
  const d = bench();
  for (const path of ["Orbit-Ob/log/a/1.jsonl", "Orbit-Ob/unknown.json", "Agent/collaboration/log/a.json", "Collaboration/records/x.json"]) {
    assert.deepEqual(await d.merge(row("one","two","three",path)), { path, hold: "clash" });
  }
  assert.ok("hold" in await d.merge(row("one","two","three","Collaboration/state/index/a.json")));
  assert.equal(d.saves.size,0);
  assert.equal(d.disk.size,0);
});

for (const oversized of [true, false]) {
  test(`a whole-file fallback for ${oversized ? "an oversized passage" : "over 100 clashes"} keeps one decision and both original versions`, { tags: ["sync.merge-text", "sync.conflict-safe-choice"] }, async t => {
    const d = bench();
    t.after(d.close);
    const disputed = (word: string) => oversized
      ? "Intro " + word + ".\n\n" + word[0]!.repeat(21_000) + "\n"
      : Array.from({ length: 101 }, (_, i) => `Section ${i} unchanged.\n\nLine ${i} ${word}.\n\n`).join("");
    const base = "Section one base.\n\nSection two base.\n\n" + disputed("base");
    const ours = "Section one edited by ours.\n\nSection two base.\n\n" + disputed("ours");
    const theirs = "Section one base.\n\nSection two edited by theirs.\n\n" + disputed("theirs");
    const landed = await d.merge(row(base, ours, theirs, "Large.md"));
    assert.ok("bytes" in landed && landed.bytes);
    const whole = [...d.saves.values()].find(update => "issue" in update && update.issue.anchor === null);
    assert.ok(whole && "issue" in whole);
    const seen = side(landed.bytes, "a");
    const review = await alternatives(whole.issue, seen, d.disk);
    assert.deepEqual(
      { saves: d.switches.saves, records: landed.records.length, options: [...review.options.keys()].sort() },
      { saves: 1, records: 1, options: ["current", "first", "second"] },
    );
    assert.equal(seen.sum, whole.issue.first.sum);
    assert.equal(seen.sum, sum(encode(theirs)));
    assert.equal(review.options.get("first")!.selected, sum(encode(theirs)));
    assert.equal(review.options.get("second")!.selected, sum(encode(ours)));
  });
}

test("missing base, edit versus deletion, unsafe bytes, and oversized passages never discard an alternative", { tags: ["sync.merge-text"] }, async () => {
  const d = bench(), entry = row("Monday", "Tuesday", "Wednesday");
  for (const item of [row(null,"A","AB"), { ...entry, ours: side(null,"a") }, { ...entry, ours: side(new Uint8Array([255]),"a") }, row("old","甲".repeat(7000),"乙".repeat(7000))]) {
    const result = await d.merge(item);
    assert.ok("records" in result && result.records.length === 1);
  }
  assert.equal(d.saves.size,4);
  assert.ok(d.disk.size >= 4);
  d.switches.damage = true;
  assert.ok("hold" in await d.merge({ ...entry, ours: side(new Uint8Array([255]),"a") }));
  d.switches.deny = "Trip.md";
  assert.ok("hold" in await d.merge(entry));
  assert.ok("hold" in await d.merge({ ...entry, path: "Private/Plan.md" }));
});

const trip = "Trip.md", moved = "Archive/Trip.md", copy = "Trip (Conflicted copy Bob's Mac 202610311405).md";
const original = "North\n\nJune\n", edit = "North\n\nJuly\n", main = "South\n\nJune\n";
function versions(d: ReturnType<typeof bench>, target: string, other: string) {
  d.disk.set(target, side(main, "a"));
  d.disk.set(other, side(edit, "b"));
  for (const path of [target, other]) d.history.set(path, [{ path: trip, id: "obsidian-sync:common", text: original }]);
}
test("core-72: an offline edit at the old name follows the key into the moved note, leaving the former version intact", { tags: ["sync.merge-text"] }, async () => {
  const d = bench();
  await d.move(trip, moved);
  versions(d, moved, trip);
  await d.changed(trip);
  assert.deepEqual(d.writes, [moved]);
  assert.equal(new TextDecoder().decode(d.disk.get(moved)!.bytes!), "South\n\nJuly\n");
  assert.equal(new TextDecoder().decode(d.disk.get(trip)!.bytes!), edit);
  await d.changed(trip);
  assert.equal(d.writes.length, 1);
});

test("core-168: a pure rename with one shared Sync base fast-forwards to the old name's edit", { tags: ["sync.merge-text"] }, async () => {
  const d = bench();
  await d.move(trip, moved);
  d.disk.set(moved, side(main, "a"));
  d.disk.set(trip, side(edit, "b"));
  d.history.set(moved, [{ path: trip, id: "obsidian-sync:487", text: main }]);
  d.history.set(trip, [
    { path: trip, id: "obsidian-sync:491", text: edit },
    { path: trip, id: "obsidian-sync:487", text: main },
  ]);
  await d.changed(trip);
  assert.deepEqual(d.writes, [moved]);
  assert.equal(new TextDecoder().decode(d.disk.get(moved)!.bytes!), edit);
  assert.equal(d.saves.size, 0);
});

test("core-168: a pure fast-forward with older Sync uploads never merges on a guessed base", { tags: ["sync.merge-text"] }, async () => {
  const ours = "Intro v2\n", theirs = "Intro v3\n", older = "Intro v1\n";
  const d = bench();
  await d.move(trip, moved);
  d.disk.set(moved, side(ours, "a"));
  d.disk.set(trip, side(theirs, "b"));
  const shared = [
    { path: trip, id: "obsidian-sync:3", text: theirs },
    { path: trip, id: "obsidian-sync:2", text: ours },
    { path: trip, id: "obsidian-sync:1", text: older },
  ];
  for (const path of [moved, trip]) d.history.set(path, shared);
  await d.changed(trip);
  assert.equal(d.writes.length, 0);
  assert.equal(new TextDecoder().decode(d.disk.get(moved)!.bytes!), ours);
  const issue = wholeConflict(d);
  assert.deepEqual([issue.first.words, issue.second.words].sort(), [ours, theirs].sort());
});

test("core-168: a Sync conflict copy with older history never merges on a guessed base", { tags: ["sync.merge-text"] }, async () => {
  const ours = "Beta\n\nKeep\n", theirs = "Alpha\n\nUpdated\n", older = "Alpha\n\nKeep\n";
  const d = bench();
  d.switches.observed = true;
  d.disk.set(trip, side(ours, "a"));
  d.disk.set(copy, side(theirs, "b"));
  const shared = [
    { path: trip, id: "obsidian-sync:490", text: ours },
    { path: trip, id: "obsidian-sync:487", text: older },
  ];
  d.history.set(trip, shared);
  d.history.set(copy, [{ path: trip, id: "obsidian-sync:491", text: theirs }, ...shared]);
  await d.changed(copy);
  assert.equal(d.writes.length, 0);
  assert.equal(new TextDecoder().decode(d.disk.get(trip)!.bytes!), ours);
  assert.equal(new TextDecoder().decode(d.disk.get(copy)!.bytes!), theirs);
  const issue = wholeConflict(d);
  assert.deepEqual([issue.first.words, issue.second.words].sort(), [ours, theirs].sort());
});

test("core-168: a revert plus edit across a rename with older history keeps both versions as a conflict", { tags: ["sync.merge-text"] }, async () => {
  const ours = "Beta\n\nKeep\n", theirs = "Alpha\n\nUpdated\n", older = "Alpha\n\nKeep\n";
  const d = bench();
  await d.move(trip, moved);
  d.disk.set(moved, side(ours, "a"));
  d.disk.set(trip, side(theirs, "b"));
  const shared = [
    { path: trip, id: "obsidian-sync:490", text: ours },
    { path: trip, id: "obsidian-sync:487", text: older },
  ];
  d.history.set(moved, shared);
  d.history.set(trip, [{ path: trip, id: "obsidian-sync:491", text: theirs }, ...shared]);
  await d.changed(trip);
  assert.equal(d.writes.length, 0);
  assert.equal(new TextDecoder().decode(d.disk.get(moved)!.bytes!), ours);
  assert.equal(new TextDecoder().decode(d.disk.get(trip)!.bytes!), theirs);
  const issue = wholeConflict(d);
  assert.deepEqual([issue.first.words, issue.second.words].sort(), [ours, theirs].sort());
});

test("core-168: a pure revert across a rename with older history records a conflict instead of keeping the stale target", { tags: ["sync.merge-text"] }, async () => {
  const ours = "Beta\n", theirs = "Alpha\n";
  const d = bench();
  await d.move(trip, moved);
  d.disk.set(moved, side(ours, "a"));
  d.disk.set(trip, side(theirs, "b"));
  const shared = [
    { path: trip, id: "obsidian-sync:490", text: ours },
    { path: trip, id: "obsidian-sync:487", text: theirs },
  ];
  d.history.set(moved, shared);
  d.history.set(trip, [{ path: trip, id: "obsidian-sync:491", text: theirs }, ...shared]);
  await d.changed(trip);
  assert.equal(d.writes.length, 0);
  assert.equal(new TextDecoder().decode(d.disk.get(moved)!.bytes!), ours);
  const issue = wholeConflict(d);
  assert.deepEqual([issue.first.words, issue.second.words].sort(), [ours, theirs].sort());
});

test("core-168: two pre-rename uploads on the old path never become the merge base", { tags: ["sync.merge-text"] }, async () => {
  const base = "P1 base.\n\nP2 base.\n\nP3 base.\n";
  const first = "P1 A-edit.\n\nP2 base.\n\nP3 base.\n";
  const ours = "P1 A-edit.\n\nP2 base.\n\nP3 A-edit2.\n";
  const theirs = "P1 base.\n\nP2 B-edit.\n\nP3 base.\n";
  const d = bench();
  await d.move(trip, moved);
  d.disk.set(moved, side(ours, "a"));
  d.disk.set(trip, side(theirs, "b"));
  const shared = [
    { path: trip, id: "obsidian-sync:3", text: ours },
    { path: trip, id: "obsidian-sync:2", text: first },
    { path: trip, id: "obsidian-sync:1", text: base },
  ];
  d.history.set(moved, shared);
  d.history.set(trip, [{ path: trip, id: "obsidian-sync:4", text: theirs }, ...shared]);
  await d.changed(trip);
  assert.equal(d.writes.length, 0);
  assert.equal(new TextDecoder().decode(d.disk.get(moved)!.bytes!), ours);
  const issue = wholeConflict(d);
  assert.deepEqual([issue.first.words, issue.second.words].sort(), [ours, theirs].sort());
});

test("core-168: two post-rename uploads on the old path cannot erase either side's edit", { tags: ["sync.merge-text"] }, async () => {
  const base = "P1 base.\n\nP2 base.\n\nP3 base.\n";
  const ours = "P1 A-edit.\n\nP2 base.\n\nP3 base.\n";
  const bFirst = "P1 base.\n\nP2 B-edit1.\n\nP3 base.\n";
  const theirs = "P1 base.\n\nP2 B-edit1.\n\nP3 B-edit2.\n";
  const d = bench();
  await d.move(trip, moved);
  d.disk.set(moved, side(ours, "a"));
  d.disk.set(trip, side(theirs, "b"));
  d.history.set(moved, [
    { path: trip, id: "obsidian-sync:2", text: ours },
    { path: trip, id: "obsidian-sync:1", text: base },
  ]);
  d.history.set(trip, [
    { path: trip, id: "obsidian-sync:4", text: theirs },
    { path: trip, id: "obsidian-sync:3", text: bFirst },
    { path: trip, id: "obsidian-sync:2", text: ours },
    { path: trip, id: "obsidian-sync:1", text: base },
  ]);
  await d.changed(trip);
  assert.equal(d.writes.length, 0);
  assert.equal(new TextDecoder().decode(d.disk.get(moved)!.bytes!), ours);
  const issue = wholeConflict(d);
  assert.deepEqual([issue.first.words, issue.second.words].sort(), [ours, theirs].sort());
});

test("core-168: a concurrent edit remembered by the old path under a rename surfaces a conflict with both versions", { tags: ["sync.merge-text"] }, async () => {
  const base = "P1 base.\n\nP2 base.\n";
  const ours = "P1 A-edit.\n\nP2 base.\n";
  const theirs = "P1 base.\n\nP2 B-edit.\n";
  const d = bench();
  await d.move(trip, moved);
  d.disk.set(moved, side(ours, "a"));
  d.disk.set(trip, side(theirs, "b"));
  const shared = [
    { path: trip, id: "obsidian-sync:505", text: ours },
    { path: trip, id: "obsidian-sync:502", text: base },
  ];
  d.history.set(moved, shared);
  d.history.set(trip, [{ path: trip, id: "obsidian-sync:506", text: theirs }, ...shared]);
  await d.changed(trip);
  assert.equal(d.writes.length, 0);
  assert.equal(new TextDecoder().decode(d.disk.get(moved)!.bytes!), ours);
  const issue = wholeConflict(d);
  assert.deepEqual([issue.first.words, issue.second.words].sort(), [ours, theirs].sort());
});

test("issue 120: repeated identical pre-rename Sync uploads link a moved note's offline edit as a whole-file conflict", { tags: ["sync.merge-text"] }, async () => {
  const base = "# Note\n\nFirst paragraph base.\n\nSecond paragraph base.\n";
  const edit = base + "\nSentence appended by B.\n";
  const d = bench();
  await d.move(trip, moved);
  d.disk.set(moved, side(base, "a"));
  d.disk.set(trip, side(edit, "b"));
  const shared = [
    { path: trip, id: "obsidian-sync:538", text: base },
    { path: trip, id: "obsidian-sync:536", text: base },
    { path: trip, id: "obsidian-sync:533", text: base },
  ];
  for (const path of [moved, trip]) d.history.set(path, shared);
  await d.changed(trip);
  assert.equal(d.writes.length, 0);
  assert.equal(new TextDecoder().decode(d.disk.get(moved)!.bytes!), base);
  assert.equal(new TextDecoder().decode(d.disk.get(trip)!.bytes!), edit);
  const issue = wholeConflict(d);
  assert.deepEqual([issue.first.words, issue.second.words].sort(), [base, edit].sort());
  assert.ok(issue.first.copy?.path && issue.second.copy?.path);
});

test("only a host-attested copy with a common history may join automatically; a name alone only offers comparison", { tags: ["sync.merge-text"] }, async () => {
  const d = bench();
  versions(d, trip, copy);
  await d.changed("Trip (Conflicted copy Bob 202602290230).md");
  await d.changed("Trip (conflict Bob 2026-10-31 1405).md");
  assert.equal(d.checked.length, 0);
  await d.changed(copy);
  await d.changed(copy);
  assert.equal(d.writes.length, 0);
  assert.equal(d.switches.saves, 1);
  const live = bench();
  live.switches.observed = true;
  versions(live, trip, copy);
  await live.changed(copy);
  assert.deepEqual(live.writes, [trip]);
  assert.equal(new TextDecoder().decode(live.disk.get(copy)!.bytes!), edit);
});

test("a reused old path, revoked copy, missing original or racing writer cannot overwrite the destination", { tags: ["sync.merge-text"] }, async () => {
  for (const cause of ["reused","revoked","no-base","raced"]) {
    const d = bench();
    await d.move(trip, moved);
    versions(d, moved, trip);
    if (cause === "reused") d.keys.set(trip, "file:other");
    if (cause === "revoked") d.switches.deny = trip;
    if (cause === "no-base") d.history.clear();
    if (cause === "raced") d.switches.race = true;
    await d.changed(trip);
    assert.equal(d.writes.length, 0, cause);
    if (cause === "revoked" || cause === "reused") assert.equal(d.checked.length, 0, cause);
    if (cause === "no-base") assert.equal(d.saves.size, 1);
    assert.equal(new TextDecoder().decode(d.disk.get(moved)!.bytes!), main);
  }
});

test("only the generated area of Orbit-Ob/Tasks.md can come from either device; ordinary orbit-tasks blocks are prose", { tags: ["sync.merge-tasks", "sync.merge-text"] }, async () => {
  const projection = (text: string) => "<!-- orbit-readable:begin -->\n<!-- " + digest(text + "\n") + " -->\n" + text + "\n\n<!-- orbit-readable:end -->";
  const base = "Before\n" + projection("Old") + "\nAfter\n";
  const input = row(base, "New top\n" + projection("First") + "\nAfter\n", "Before\n" + projection("Second") + "\nNew end\n", "Orbit-Ob/Tasks.md");
  const d = bench();
  const joined = read(await d.merge(input));
  assert.ok([projection("First"),projection("Second")].some(block => joined === "New top\n" + block + "\nNew end\n"));
  assert.equal(d.saves.size, 0);
  assert.equal(read(await d.merge({ ...input, ours: input.theirs, theirs: input.ours })), joined);
  const old = "<!-- orbit-tasks:begin -->\nNorth\n\nMay\n<!-- orbit-tasks:end -->\n";
  assert.equal(read(await d.merge(row(old, old.replace("North","West"), old.replace("May","June")))), old.replace("North","West").replace("May","June"));
  assert.equal(d.saves.size, 0);
  const tampered = side(new TextDecoder().decode(input.ours.bytes!).replace("First","Manual"),"a");
  const preserved = await d.merge({ ...input, ours: tampered });
  assert.ok("records" in preserved && preserved.records.length === 1);
});

test("a first conflict on an unregistered note gets a lasting key before recording evidence", { tags: ["sync.merge-text"] }, async () => {
  const d = bench(), entry = row("Meet Monday", "Meet Wednesday", "Meet Tuesday", "Next.md");
  d.disk.set(entry.path, entry.ours);
  const result = await d.merge(entry);
  assert.ok("records" in result);
  const record = d.saves.get(result.records[0]!)!;
  assert.ok("issue" in record);
  assert.equal(record.issue.file, "file:registered");
});

const decode = (bytes: Uint8Array | null) => bytes === null ? null : new TextDecoder().decode(bytes);

test("absorbed Sync copies and core-72 former versions never replay on later target edits, concurrent copies or expired attestation", { tags: ["sync.merge-text"] }, async () => {
  const copy1 = "Trip (Conflicted copy Phone 202610311405).md";
  const copy2 = "Trip (Conflicted copy Tablet 202610311406).md";
  const d = bench();
  d.switches.observed = true;
  versions(d, trip, copy1);
  await d.changed(copy1);
  assert.equal(decode(d.disk.get(trip)!.bytes), "South\n\nJuly\n");
  assert.equal(d.saves.size, 0);

  d.disk.set(trip, side("South\n\nSeptember\n", "a"));
  await d.changed(trip);
  assert.equal(decode(d.disk.get(trip)!.bytes), "South\n\nSeptember\n");
  assert.equal(d.saves.size, 0);

  d.disk.set(copy1, side("North\n\nNovember\n", "b"));
  await d.changed(copy1);
  assert.equal(d.saves.size, 1);

  const c = bench();
  c.switches.observed = true;
  c.disk.set(trip, side(main, "a"));
  c.disk.set(copy1, side(edit, "b"));
  c.disk.set(copy2, side("North\n\nSeptember\n", "c"));
  for (const p of [trip, copy1, copy2]) c.history.set(p, [{ path: trip, id: "obsidian-sync:common", text: original }]);
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  c.switches.pauseReplace = () => { started.resolve(); return gate.promise; };
  const p1 = c.changed(copy1);
  await started.promise;
  const p2 = c.changed(copy2);
  gate.resolve();
  await Promise.all([p1, p2]);
  const savesAfterBoth = c.saves.size;
  assert.equal(savesAfterBoth, 1);

  c.switches.observed = false;
  c.disk.set(trip, side("South\n\nOctober\n", "a"));
  await c.changed(trip);
  assert.equal(decode(c.disk.get(trip)!.bytes), "South\n\nOctober\n");
  assert.equal(c.saves.size, savesAfterBoth);

  const m = bench();
  await m.move(trip, moved);
  versions(m, moved, trip);
  await m.changed(trip);
  assert.equal(decode(m.disk.get(moved)!.bytes), "South\n\nJuly\n");
  m.disk.set(moved, side("South\n\nSeptember\n", "a"));
  await m.changed(moved);
  assert.equal(decode(m.disk.get(moved)!.bytes), "South\n\nSeptember\n");
  assert.equal(m.saves.size, 0);
});

test("two offline devices compute the same conflict ID on unregistered notes and edit versus deletion while keeping their file keys", { tags: ["sync.merge-text"] }, async t => {
  const world = new World();
  const devA = new VaultDevice(world, [], "ada");
  const devB = new VaultDevice(world, [], "ada");
  devA.vault.seed("Notes/Plan.md", "Meet Wednesday.\n");
  devB.vault.seed("Notes/Plan.md", "Meet Tuesday.\n");
  const orbA = await devA.open();
  const orbB = await devB.open();
  t.after(async () => { await devA.close(); await devB.close(); });
  const keyA = (await world.finish(orbA.me.call(ensureFile, { path: "Notes/Plan.md" }))).out.file;
  const keyB = (await world.finish(orbB.me.call(ensureFile, { path: "Notes/Plan.md" }))).out.file;
  assert.notEqual(keyA, keyB);

  const a = bench("device-a"), b = bench("device-b");
  a.disk.set("Notes/Plan.md", side("Meet Wednesday.\n", "a"));
  b.disk.set("Notes/Plan.md", side("Meet Tuesday.\n", "b"));
  const div: Divergence = {
    path: "Notes/Plan.md", generation: "gen-1", base: encode("Meet Monday.\n"),
    ours: side("Meet Wednesday.\n", "a"), theirs: side("Meet Tuesday.\n", "b"),
  };
  const rA = await a.merge(div);
  const rB = await b.merge({ ...div, ours: div.theirs, theirs: div.ours });
  assert.ok("records" in rA && "records" in rB);
  assert.equal(rA.records[0], rB.records[0]);
  const recA = a.saves.get(rA.records[0]!)!;
  const recB = b.saves.get(rB.records[0]!)!;
  assert.ok("issue" in recA && "issue" in recB);
  assert.ok(recA.issue.file && recB.issue.file && recA.issue.file !== recB.issue.file);

  const ed = bench("dev-edit"), del = bench("dev-del");
  ed.disk.set("Notes/Gone.md", side("Edited\n", "a"));
  const delDiv: Divergence = {
    path: "Notes/Gone.md", generation: "gen-2", base: encode("Base\n"),
    ours: side("Edited\n", "a"), theirs: side(null, "b"),
  };
  const rEd = await ed.merge(delDiv);
  const rDel = await del.merge({ ...delDiv, ours: delDiv.theirs, theirs: delDiv.ours });
  assert.ok("records" in rEd && "records" in rDel);
  assert.equal(rEd.records[0], rDel.records[0]);
  const delRec = ed.saves.get(rEd.records[0]!)!;
  assert.ok("issue" in delRec);
  assert.equal(delRec.issue.kind, "deleted");
  assert.equal(delRec.issue.anchor?.reason, "deletion");

  const regEd = bench("dev-edit"), regDel = bench("dev-del");
  regEd.keys.set("Notes/Known.md", "file:known");
  regEd.disk.set("Notes/Known.md", side("Edited\n", "a"));
  const regDiv = { ...delDiv, path: "Notes/Known.md" };
  const rRegEd = await regEd.merge(regDiv);
  const rRegDel = await regDel.merge({ ...regDiv, ours: regDiv.theirs, theirs: regDiv.ours });
  assert.ok("records" in rRegEd && "records" in rRegDel);
  assert.equal(rRegEd.records[0], rRegDel.records[0]);
});

test("unattested copies preserve verified files without unaligned quotes and failed replacements commit no conflict records", { tags: ["sync.merge-text"] }, async () => {
  const d = bench();
  d.disk.set(trip, side("Zebra\n", "a"));
  d.disk.set(copy, side("Alpha\n", "b"));
  await d.changed(copy);
  assert.equal(d.writes.length, 0);
  assert.equal(decode(d.disk.get(trip)!.bytes), "Zebra\n");
  assert.equal(d.saves.size, 1);
  const [saved] = d.saves.values();
  assert.ok(saved && "issue" in saved);
  assert.equal(saved.issue.anchor, null);
  assert.ok(saved.issue.first.copy && saved.issue.second.copy);
  assert.equal(decode(d.disk.get(saved.issue.first.copy.path)!.bytes), "Alpha\n");
  assert.equal(decode(d.disk.get(saved.issue.second.copy.path)!.bytes), "Zebra\n");

  for (const mode of ["refused", "disk-full"] as const) {
    const e = bench();
    e.switches.observed = true;
    if (mode === "refused") e.switches.race = true;
    else e.switches.throwReplace = true;
    e.disk.set(trip, side("Meet Wednesday.\n", "a"));
    e.disk.set(copy, side("Meet Tuesday.\n", "b"));
    for (const p of [trip, copy]) e.history.set(p, [{ path: trip, id: "sync:1", text: "Meet Monday.\n" }]);
    if (mode === "refused") await e.changed(copy);
    else await assert.rejects(e.changed(copy), /ENOSPC/);
    assert.equal(e.writes.length, 0);
    assert.equal(e.saves.size, 0, mode);
    assert.equal(decode(e.disk.get(trip)!.bytes), "Meet Wednesday.\n");
    if (mode === "refused") {
      e.switches.race = false;
      await e.changed(trip, "typed");
      assert.deepEqual(e.writes, [trip]);
      assert.equal(decode(e.disk.get(trip)!.bytes), "Meet Tuesday.\n");
      assert.equal(e.saves.size, 1);
      const [rec] = e.saves.values();
      assert.ok(rec && "issue" in rec && rec.issue.anchor);
      assert.equal(apply("Meet Tuesday.\n", {
        kind: "text", base: rec.issue.base ?? "", ours: rec.issue.first.words!, theirs: rec.issue.second.words!,
        reason: rec.issue.anchor.reason, quote: rec.issue.anchor.quote, prefix: rec.issue.anchor.prefix,
        suffix: rec.issue.anchor.suffix, from: rec.issue.anchor.from, to: rec.issue.anchor.to, line: rec.issue.anchor.line,
      }, "theirs"), "Meet Wednesday.\n");
    }
  }

  let diskText = "Meet Wednesday.\n";
  let paneText = "Meet Friday. 我的草稿\n";
  const pane: ManagedPane = {
    pane: {} as ManagedPane["pane"], text: () => paneText, base: () => "Meet Wednesday.\n", holds: p => p === trip,
    isComposing: () => false, apply: next => { paneText = next; return true; }, withdraw: () => false,
  };
  const adapter: PagesHostAdapter = {
    clock: { now: () => 1, wait: async () => {} } as unknown as PagesHostAdapter["clock"],
    signal: new AbortController().signal,
    clashes: { write: async () => {}, remove: async () => {}, move: async () => {}, all: async () => [] },
    emit: () => {}, exists: async () => true, read: async () => diskText,
    readBytes: async () => encode(diskText),
    writeBytes: async (_, b) => { diskText = decode(b) ?? ""; },
    process: async (_, __, fn) => { const n = fn(diskText); if (n !== null) diskText = n; },
    panesOf: p => p === trip ? [pane] : [], looseOf: () => [], departing: () => [], carries: () => false, keptAside: () => {}, outlived: () => {},
  };
  const pages = new PagesEngine(adapter);
  assert.equal(await pages.note(trip, b => decode(b) === "Meet Wednesday.\n", encode("Meet Tuesday.\n")), false);
  assert.equal(paneText, "Meet Friday. 我的草稿\n");
  pages.dispose();

  const rb = bench();
  rb.switches.observed = true;
  rb.switches.fail = true;
  rb.disk.set(trip, side("Meet Wednesday.\n", "a"));
  rb.disk.set(copy, side("Meet Tuesday.\n", "b"));
  for (const p of [trip, copy]) rb.history.set(p, [{ path: trip, id: "sync:1", text: "Meet Monday.\n" }]);
  await assert.rejects(rb.changed(copy), /disk full/);
  assert.equal(rb.saves.size, 0);
  assert.equal(decode(rb.disk.get(trip)!.bytes), "Meet Wednesday.\n");
});

test("core-72 joins locally typed edits on the editing device, history refusals fall back to preserved copies, and batch failures stay isolated", { tags: ["sync.merge-text"] }, async () => {
  const devB = bench("dev-b");
  devB.disk.set(trip, side(edit, "b"));
  await devB.changed(trip, "typed");
  devB.disk.set(moved, side(main, "a"));
  for (const p of [moved, trip]) devB.history.set(p, [{ path: trip, id: "sync:1", text: original }]);
  await devB.move(trip, moved, "file:trip");
  await devB.changed(moved, "carrier");
  assert.deepEqual(devB.writes, [moved]);
  assert.equal(decode(devB.disk.get(moved)!.bytes), "South\n\nJuly\n");

  const lateTarget = bench("dev-b-late");
  lateTarget.disk.set(trip, side(edit, "b"));
  await lateTarget.changed(trip, "typed");
  for (const p of [moved, trip]) lateTarget.history.set(p, [{ path: trip, id: "sync:1", text: original }]);
  await lateTarget.move(trip, moved, "file:trip");
  assert.equal(lateTarget.writes.length, 0);
  lateTarget.disk.set(moved, side(main, "a"));
  await lateTarget.changed(moved, "carrier");
  assert.deepEqual(lateTarget.writes, [moved]);
  assert.equal(decode(lateTarget.disk.get(moved)!.bytes), "South\n\nJuly\n");

  for (const code of ["unreadable", "no-note", "gone", "too-large"] as const) {
    const h = bench();
    h.keys.set("Other.md", "file:other");
    h.switches.observed = true;
    h.switches.historyRefuse = code;
    const c1 = "Trip (Conflicted copy Bob 202610311405).md";
    const c2 = "Other (Conflicted copy Bob 202610311405).md";
    h.disk.set(trip, side("A\n", "a"));
    h.disk.set(c1, side("B\n", "b"));
    h.disk.set("Other.md", side("X\n", "a"));
    h.disk.set(c2, side("Y\n", "b"));
    await h.changed([c1, c2]);
    assert.equal(h.saves.size, 2, code);
    for (const rec of h.saves.values()) {
      assert.ok("issue" in rec && rec.issue.anchor === null && rec.issue.first.copy && rec.issue.second.copy, code);
    }
  }

  const b = bench();
  b.keys.set("Orbit-Ob/Tasks.md", "file:tasks");
  b.keys.set("Other.md", "file:other");
  b.switches.observed = true;
  const tc = "Orbit-Ob/Tasks (Conflicted copy Bob 202610311405).md";
  const oc = "Other (Conflicted copy Bob 202610311405).md";
  b.disk.set("Orbit-Ob/Tasks.md", side("<!-- orbit-readable:begin -->\nmanual\n<!-- orbit-readable:end -->", "a"));
  b.disk.set(tc, side("<!-- orbit-readable:begin -->\nother\n<!-- orbit-readable:end -->", "b"));
  b.disk.set("Other.md", side(main, "a"));
  b.disk.set(oc, side(edit, "b"));
  for (const p of ["Other.md", oc]) b.history.set(p, [{ path: "Other.md", id: "sync:2", text: original }]);
  await b.changed([tc, oc]);
  assert.deepEqual(b.writes, ["Other.md"]);
  assert.equal(decode(b.disk.get("Other.md")!.bytes), "South\n\nJuly\n");
  assert.equal(b.saves.size, 1);

  const iso = bench();
  iso.keys.set("Other.md", "file:other");
  iso.switches.observed = true;
  iso.switches.throwReplace = true;
  iso.switches.throwReplacePath = trip;
  const badCopy = "Trip (Conflicted copy Bob 202610311405).md";
  versions(iso, trip, badCopy);
  iso.disk.set("Other.md", side(main, "a"));
  iso.disk.set(oc, side(edit, "b"));
  for (const p of ["Other.md", oc]) iso.history.set(p, [{ path: "Other.md", id: "sync:3", text: original }]);
  await assert.rejects(iso.changed([badCopy, oc]), /ENOSPC/);
  assert.deepEqual(iso.writes, ["Other.md"]);
  assert.equal(decode(iso.disk.get("Other.md")!.bytes), "South\n\nJuly\n");
});

test("hand-edited or baseless Orbit-Ob/Tasks.md preserves verified copies and records a conflict instead of deadlocking", { tags: ["sync.merge-tasks", "sync.merge-text"] }, async () => {
  const projection = (text: string) => "<!-- orbit-readable:begin -->\n<!-- " + digest(text + "\n") + " -->\n" + text + "\n\n<!-- orbit-readable:end -->";
  const base = "Before\n" + projection("Old") + "\nAfter\n";
  const handEdited = base.replace("Old", "Edited by hand between marks");
  const regenerated = "Before\n" + projection("Updated task") + "\nAfter\n";
  const d = bench();
  d.keys.set("Orbit-Ob/Tasks.md", "file:tasks");
  const res = await d.merge({
    path: "Orbit-Ob/Tasks.md", generation: "g1", base: encode(base),
    ours: side(handEdited, "a"), theirs: side(regenerated, "b"),
  });
  assert.ok("records" in res && res.records.length === 1);
  assert.equal(d.saves.size, 1);
  const rec = d.saves.get(res.records[0]!)!;
  assert.ok("issue" in rec && rec.issue.anchor === null && rec.issue.first.copy && rec.issue.second.copy);
  const kept = new Set([decode(d.disk.get(rec.issue.first.copy.path)!.bytes), decode(d.disk.get(rec.issue.second.copy.path)!.bytes)]);
  assert.ok(kept.has(handEdited) && kept.has(regenerated));

  const noBase = await d.merge({
    path: "Orbit-Ob/Tasks.md", generation: "g0", base: null,
    ours: side("Before\n" + projection("A") + "\n", "a"),
    theirs: side("Before\n" + projection("B") + "\n", "b"),
  });
  assert.ok("records" in noBase && noBase.records.length === 1);
  assert.equal(d.saves.size, 2);
});

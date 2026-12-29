import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { ConflictFiles, ConflictUpdate, ConflictVersion, Divergence, Landing } from "../../../../src/contracts/conflict.ts";
import { ensureFile, fileRegister, registerChanged } from "../../../../src/contracts/document.ts";
import { transferGuard } from "../../../../src/contracts/guard.ts";
import { getVersion, listVersions } from "../../../../src/contracts/history.ts";
import { digest, files as vaultFiles, filesChanged, type Context, type Speaker } from "../../../../src/kernel/index.ts";
import { join } from "../../../../src/modules/sync/conflict/join.ts";

const encode = (s: string) => new TextEncoder().encode(s);
const sum = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const signal = new AbortController().signal;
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

function bench() {
  const saves = new Map<string, ConflictUpdate>(), disk = new Map<string, ConflictVersion>();
  const history = new Map<string, { id: string; path: string; text: string }[]>();
  const keys = new Map<string, string>([["Trip.md", "file:trip"]]);
  const handlers = new Map<unknown, (data: unknown, caller: Speaker) => Promise<void>>();
  const writes: string[] = [], checked: string[] = [];
  const switches = { deny: "", damage: false, fail: false, jobs: 0, saves: 0, race: false, observed: false };
  const permissions = {
    generation: 1,
    privacy: (path: string) => path === switches.deny ? "unknown" : path.startsWith("Private/") ? "private" : "shared",
    going: () => assert.fail("a single comparison must not replace a whole transfer's pending deletion decisions"),
    coming: () => assert.fail("a single comparison must not clear other incoming holds"),
  };
  const register = {
    keyOf: (path: string) => keys.get(path),
    about: (key: string) => ({ is: "here", key, path: [...keys].find(([, id]) => id === key)?.[0] }),
    canonical: (key: string) => key, same: (a: string, b: string) => a === b,
  };
  const caller = {
    signal, by: { person: "ada" }, may: () => ({ yes: true }),
    async call(op: unknown, input: { path: string; version?: string }) {
      if (op === ensureFile) {
        keys.set(input.path, "file:registered");
        return { out: { file: "file:registered", created: true } };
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
    items(point: unknown, give: (items: unknown[]) => void) {
      if (point === transferGuard) give([{ module: "guard", code: permissions }]);
      if (point === fileRegister) give([{ module: "document", code: register }]);
    },
    hear(point: unknown, fn: (data: unknown, caller: Speaker) => Promise<void>) { handlers.set(point, fn); },
    work: { async run(_: unknown, act: (caller: Speaker) => Promise<unknown>) { switches.jobs++; return act(caller); }, async breathe() {} },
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
  return { saves, switches, keys, disk, history, checked, writes,
    async merge(input: Divergence) { return (await run([input], signal))[0]!; },
    async move(from: string, to: string) {
      const key = keys.get(from)!;
      keys.delete(from);
      keys.set(to, key);
      await handlers.get(registerChanged)?.({ moved: [{ key, from, to }], keys: [key] }, caller);
    },
    changed(path: string) { return handlers.get(filesChanged)?.({ moved: [], files: [{ path, is: "created", origin: { is: "carrier" } }] }, caller); },
  };
}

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
  for (const path of ["Orbit/log/a/1.jsonl", "Orbit/unknown.json", "Agent/collaboration/log/a.json", "Collaboration/records/x.json"]) {
    assert.deepEqual(await d.merge(row("one","two","three",path)), { path, hold: "clash" });
  }
  assert.ok("hold" in await d.merge(row("one","two","three","Collaboration/state/index/a.json")));
  assert.equal(d.saves.size,0);
  assert.equal(d.disk.size,0);
});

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

test("only the generated area of Orbit/Tasks.md can come from either device; ordinary orbit-tasks blocks are prose", { tags: ["sync.merge-tasks", "sync.merge-text"] }, async () => {
  const projection = (text: string) => "<!-- orbit-readable:begin -->\n<!-- " + digest(text + "\n") + " -->\n" + text + "\n\n<!-- orbit-readable:end -->";
  const base = "Before\n" + projection("Old") + "\nAfter\n";
  const input = row(base, "New top\n" + projection("First") + "\nAfter\n", "Before\n" + projection("Second") + "\nNew end\n", "Orbit/Tasks.md");
  const d = bench();
  const joined = read(await d.merge(input));
  assert.ok([projection("First"),projection("Second")].some(block => joined === "New top\n" + block + "\nNew end\n"));
  assert.equal(d.saves.size, 0);
  assert.equal(read(await d.merge({ ...input, ours: input.theirs, theirs: input.ours })), joined);
  const old = "<!-- orbit-tasks:begin -->\nNorth\n\nMay\n<!-- orbit-tasks:end -->\n";
  assert.equal(read(await d.merge(row(old, old.replace("North","West"), old.replace("May","June")))), old.replace("North","West").replace("May","June"));
  assert.equal(d.saves.size, 0);
  const tampered = side(new TextDecoder().decode(input.ours.bytes!).replace("First","Manual"),"a");
  assert.ok("hold" in await d.merge({ ...input, ours: tampered }));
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

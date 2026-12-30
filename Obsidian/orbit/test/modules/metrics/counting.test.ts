import assert from "node:assert/strict";
import { test } from "node:test";
import { ensureFile, excludedFolders, registeredFiles } from "../../../src/contracts/document.ts";
import { startsWithOrbit } from "../../../src/contracts/config.ts";
import { guardModule, privateFolder, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { days, listMetrics, metricsModule, noteKey, runCount, shareWriting, updateDays, type MetricsCommand } from "../../../src/contracts/metrics.ts";
import { vaultHistory, workers, type VaultHistory } from "../../../src/contracts/services.ts";
import { agentEntry, contract, files, filesChanged, give, implement, offer, updateSettings, type Context, type Day, type Files, type Setup } from "../../../src/kernel/index.ts";
import { localDay } from "../../../src/shared/day.ts";
import { documentEntry } from "../document/harness.ts";
import { program } from "../../../src/workers/metrics/protocol.ts";
import { createFakeWorkers } from "../../kit/services/workers.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { Seated as Device } from "../task/fixture.ts";

const module = { of: metricsModule, load: () => import("../../../src/modules/metrics/index.ts") };
const bridge = contract({ id: "agent", uses: [agentEntry] });
const guardEntry = { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") };
const stub = contract({ id: "bridge", gives: [give(transferGuard, { id: "bridge.guard", data: null, feature: "guard.private-folder" })] });
const guard = { privacyReady: true, privacy: (path: string) => path.startsWith("Unknown/") ? "unknown" : path.startsWith("Personal/") ? "private" : "shared" } as Guard;
const fakeGuard = { of: stub, load: async () => ({ default: implement(stub, () => ({ gives: { "bridge.guard": guard } })) }) };

async function desk(history?: VaultHistory, withDocument: boolean | "undecided" = false) {
  const world = new World(4), stop = new AbortController(), jobs = createFakeWorkers({ signal: stop.signal });
  const paths = new Map<string, string>([["Already.md", "already here"]]), reads: string[] = [];
  const info = (path: string) => ({ path, bytes: paths.get(path)!.length, changed: world.now, folder: false });
  const vault = {
    all: () => [...paths.keys()].map(info), get: (path: string) => paths.has(path) ? info(path) : undefined,
    read: async (path: string) => { reads.push(path); return paths.get(path)!; },
  } as unknown as Files;
  const memory = new Map<string, unknown>();
  jobs.register("metrics", ({ post, onMessage }) => {
    const receive = program(post);
    onMessage(message => {
      const command = message as MetricsCommand;
      void receive(command.do === "open" ? { ...command, memory } : command);
    });
  });
  let events!: Context;

  const host = { of: bridge, load: async () => ({ default: implement(bridge, context => {
    events = context;
    return {};
  }) }) };
  class Desk extends Device {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, environment: { device: "computer" }, services: [
        ...base.services ?? [], offer(workers, jobs.service), offer(files, vault), ...history ? [offer(vaultHistory, history)] : [],
      ] };
    }
  }
  const device = new Desk(world, [host, module, ...withDocument ? [documentEntry, guardEntry] : [fakeGuard]], "ann", { privacy: { tell() {} } }), orbit = await device.open();
  await world.finish(orbit.part(bridge.id).start());
  if (withDocument === true) {
    orbit.setRole("maintainer");
    await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } }, { press: orbit.press() }));
    orbit.setRole(null);
    paths.set("Excluded/Secret.md", "never read this");
    await world.finish(orbit.me.call(updateSettings, { for: "person", set: { [excludedFolders.id]: ["Excluded"] } }, { press: orbit.press() }));
  }
  const unwatch = orbit.me.items(startsWithOrbit, () => {});
  await world.finish(orbit.part(metricsModule.id).start());
  await world.run(world.now + 100);
  const write = async (entries: Record<string, string>) => {
    events.emit(filesChanged, { moved: [], files: Object.entries(entries).map(([path, text]) => {
      const exists = paths.has(path);
      paths.set(path, text);
      return { path, is: exists ? "changed" : "created", origin: { is: "typed" } } as const;
    }) });
    await world.run(world.now + 100);
  };
  const close = async () => { unwatch(); await device.close(); stop.abort(); };
  return { write, close, world, jobs, device, orbit, reads, paths, entry: events.use(agentEntry) };
}

test("private and unknown notes, and all writing after opting out, leave no bytes in the shared log", { tags: ["metrics.attachments", "metrics.incremental"] }, async () => {
  const { write, close, world, orbit, device, jobs, reads } = await desk();
  const secret = "Personal/Skylark.md", unknown = "Unknown/Comet.md", stopped = "Stopped.md";
  await write({ "Draft.md": "human ".repeat(300), [secret]: "topsecret ten", [unknown]: "indigo", "Image.png": "binary",
    "Orbit-Ob/Log.md": "no", "Orbit/Old.md": "no", "Hidden/.folder/Draft.md": "no", "Archive/Aside.md": "no", "Drawing.excalidraw.md": "no", "Huge.md": "x".repeat(1_048_577) });
  await write({ "Image.png": "next" });
  assert.deepEqual(reads, ["Already.md", "Draft.md", secret, unknown]);
  const report = async (who: string) => (await world.finish(orbit.me.call(listMetrics, { who, days: 1, metrics: ["metrics.words", "metrics.attachments"], also: ["hours"] }))).out;
  const team = await report("everyone");
  assert.deepEqual(team.figures.map(f => f.value), [300, 1]);
  assert.equal(team.hours, undefined);
  assert.equal((await report("me")).figures[0]?.value, 303);
  await world.run(world.now + 61_000);
  assert.equal(jobs.activeCount, 0);
  await world.finish(orbit.leaving());
  await world.finish(orbit.me.call(updateSettings, { for: "person", set: { [shareWriting.id]: false } }, { press: orbit.press() }));
  await write({ [stopped]: "opted out" });
  await world.finish(orbit.leaving());
  const shared = device.disk.names("log").map(path => device.disk.peek(path)).join("");
  assert.ok(shared.includes(noteKey("Draft.md")));
  for (const marker of [noteKey(secret), noteKey(unknown), noteKey(stopped), "Skylark", "topsecret", "indigo", "Draft.md", "human", "hours", "terms"]) assert.equal(shared.includes(marker), false, marker);
  assert.equal([...orbit.me.all(days)].find(row => row.$.private)?.notes[noteKey(stopped)]?.own, 2);
  assert.equal((await report("me")).figures[0]?.value, 305);
  await close();
});

test("history starts on demand, keeps both commits in a second and replaces rather than adds on a rewritten branch", { tags: ["metrics.commits", "metrics.git-word-delta"] }, async () => {
  let head = "b", requests = 0;
  const at = Date.UTC(2026, 11, 23, 14), author = { name: "Ann", email: "ann@example.org", local: true };
  const blobs: Record<string, string> = { v1: "x ".repeat(201), v2: "x ".repeat(201) + "two", v3: "rewritten" };
  const history: VaultHistory = {
    self: async () => null,
    head: async () => { requests++; return head; },
    async *commits(_, after) {
      if (after && head === "z") throw new Error("rewritten");
      if (head === "z") {
        yield { id: "z", author, at, message: "rewrite", changes: [{ path: "Again.md", before: null, after: "v3", was: null }] };
        return;
      }
      yield { id: "b", author, at, message: "write\n\nAssisted-by: Pi:astra", changes: [{ path: "A B.md", before: "v1", after: "v2", was: null }] };
      yield { id: "a", author, at, message: "type\n\nOrbit-Editing: 012345abcdef A%20B.md#section", changes: [{ path: "A B.md", before: null, after: "v1", was: null }] };
    },
    async *contents(ids) {
      assert.equal(new Set(ids).size, ids.length);
      for (const id of ids) yield new TextEncoder().encode(blobs[id]);
    },
  };
  const { world, orbit, close } = await desk(history);
  assert.equal(requests, 0);
  const count = async () => (await world.finish(orbit.me.call(runCount, {}))).out;
  assert.equal((await count()).commits, 2);
  const read = async () => (await world.finish(orbit.me.call(listMetrics, {
    who: "me", days: 10, metrics: ["metrics.commits", "metrics.words", "metrics.agent-words"], also: ["hours"],
  }))).out;
  const first = await read();
  assert.deepEqual(first.figures.map(f => f.value), [2, 201, 1]);
  assert.ok(first.hours?.some(row => row[new Date(at).getHours()] === 2));
  assert.equal((await count()).commits, 0);
  head = "z";
  assert.equal((await count()).commits, 1);
  assert.deepEqual((await read()).figures.map(f => f.value), [1, 1, 0]);
  await close();
});

const gitError = (kind: string) => Object.assign(new Error("Git: " + kind), { name: "GitError", kind });

test("a personal vault that is not a Git repository has no history and no warning, while a broken repository still warns", async () => {
  const missing: VaultHistory = {
    self: async () => null,
    head: async () => { throw gitError("not-repository"); },
    async *commits() {},
    async *contents() {},
  };
  const plain = await desk(missing);
  assert.deepEqual((await plain.world.finish(plain.orbit.me.call(runCount, {}))).out, { commits: 0, days: 0, from: null });
  const quiet = (await plain.world.finish(plain.orbit.me.call(listMetrics, { who: "me", days: 1, metrics: ["metrics.words"] }))).out;
  assert.equal(quiet.coverage?.history, "none");
  assert.deepEqual(quiet.coverage?.says.filter(one => /Git history/.test(one.en)), []);
  await plain.close();
  const broken = await desk({ ...missing, head: async () => { throw gitError("damaged"); } });
  await assert.rejects(broken.world.finish(broken.orbit.me.call(runCount, {})), (error: unknown) => (error as { code?: string }).code === "unread");
  const warned = (await broken.world.finish(broken.orbit.me.call(listMetrics, { who: "me", days: 1, metrics: ["metrics.words"] }))).out;
  assert.equal(warned.coverage?.history, "failed");
  assert.ok(warned.coverage?.says.some(one => one.en === "Git history cannot be read right now. The existing figures stay unchanged."));
  await broken.close();
});

test("later Git backfill cannot publish a day of opted-out writing even after sharing resumes", { tags: ["metrics.member-scope"] }, async () => {
  const path = "Memo.md";
  const { world, device, orbit, write, close } = await desk({
    self: async () => null,
    head: async () => "a",
    async *commits() {
      yield { id: "a", author: { name: "Ann", email: "a@example.org", local: true }, at: world.now,
        message: "one change", changes: [{ path, before: null, after: "one", was: null }] };
    },
    async *contents() { yield new TextEncoder().encode("hidden words"); },
  });
  const share = (value: boolean) => world.finish(orbit.me.call(updateSettings, { for: "person", set: { [shareWriting.id]: value } }, { press: orbit.press() }));
  await share(false);
  await write({ [path]: "hidden words" });
  await share(true);
  await world.finish(orbit.me.call(runCount, {}));
  await world.finish(orbit.leaving());
  const shared = device.disk.names("log").map(name => device.disk.peek(name)).join("");
  assert.equal(shared.includes(noteKey(path)), false);
  const { out } = await world.finish(orbit.me.call(listMetrics, { who: "me", days: 1, metrics: ["metrics.words"] }));
  assert.equal(out.figures[0]?.value, 2);
  await close();
});

const ann = { name: "Ann", email: "ann@example.org", local: true };
const bob = { name: "Bob", email: "bob@example.org", local: false };
function historyFor(author: typeof ann & { person?: string }, files: Record<string, string>, at: () => number): VaultHistory {
  return {
    self: async () => null,
    head: async () => "head",
    async *commits() {
      yield { id: "head", author, at: at(), message: "edit", changes: Object.keys(files).map(path => ({ path, before: null, after: path, was: null })) };
    },
    async *contents(ids) { for (const id of ids) yield new TextEncoder().encode(files[id]); },
  };
}

test("later consent does not publish a delayed commit or an offline edit without a live row", async () => {
  const files = { "Memo.md": "late", "Offline.md": "never observed" };
  let at = 0;
  const { world, orbit, device, write, close } = await desk(historyFor(ann, files, () => at));
  const share = (value: boolean) => world.finish(orbit.me.call(updateSettings, { for: "person", set: { [shareWriting.id]: value } }, { press: orbit.press() }));
  await share(false);
  await write({ "Memo.md": "late" });
  await world.run(world.now + 86_400_000);
  at = world.now;
  await world.run(world.now + 2_000);
  await share(true);
  await world.finish(orbit.me.call(runCount, {}));
  await world.finish(orbit.leaving());
  const shared = device.disk.names("log").map(name => device.disk.peek(name)).join("");
  assert.deepEqual(Object.keys(files).filter(path => shared.includes(noteKey(path))), []);
  assert.ok([...orbit.me.all(days)].some(row => row.$.private && row.notes[noteKey("Offline.md")]?.own === 2));
  await close();
});

test("resuming sharing before a delayed commit protects the private draft but allows new writing", async () => {
  const { world, device, orbit, write, close } = await desk(historyFor(ann, { "Draft.md": "private", "Public.md": "public" }, () => world.now));
  const share = (value: boolean) => world.finish(orbit.me.call(updateSettings, { for: "person", set: { [shareWriting.id]: value } }, { press: orbit.press() }));
  await share(false);
  await write({ "Draft.md": "private" });
  await share(true);
  await world.run(world.now + 86_400_000);
  await world.finish(orbit.me.call(runCount, {}));
  const shared = device.disk.names("log").map(name => device.disk.peek(name)).join("");
  assert.deepEqual(["Draft.md", "Public.md"].map(path => shared.includes(noteKey(path))), [false, true]);
  await close();
});

for (const person of [undefined, "bob"]) test(`team history respects Bob's opt-out and synced totals (${person ?? "Git name only"})`, async () => {
  const files = { "Paper.md": "word ".repeat(150), "Art.png": "binary" };
  const { world, orbit, device, close } = await desk(historyFor({ ...bob, ...person && { person } }, files, () => world.now));
  const peer = new Device(world, [module, fakeGuard], "bob", { privacy: { tell() {} } }), other = await peer.open(), hub = new Hub(world);
  await world.finish(other.part(stub.id).start());
  const sync = async () => { for (const side of [peer, device]) await world.finish(hub.meet(side, "git")); };
  const totals = async () => (await world.finish(orbit.me.call(listMetrics, { who: "everyone", days: 1, metrics: ["metrics.words", "metrics.attachments"] }))).out.figures.map(item => item.value);
  await world.finish(other.me.call(updateSettings, { for: "person", set: { [shareWriting.id]: false } }, { press: other.press() }));
  await sync();
  await world.finish(orbit.me.call(runCount, {}));
  const hidden = await totals();
  await world.finish(other.me.call(updateSettings, { for: "person", set: { [shareWriting.id]: true } }, { press: other.press() }));
  await sync();
  const resumed = await totals();
  await world.run(world.now + 86_400_000);
  await world.finish(other.me.call(updateDays, { days: [{ day: localDay(world.now) as Day, from: "counted", notes: { [noteKey("Paper.md")]: { own: 150 } }, attachments: 1 }] }));
  await sync();
  await world.finish(orbit.me.call(runCount, { again: true }));
  assert.deepEqual([hidden, resumed, await totals()], [[0, 0], [0, 0], [150, 1]]);
  await peer.close();
  await close();
});

test("anonymous teammate commits and attachments add to the local writer's on the same day", async () => {
  const { world, orbit, close } = await desk({
    self: async () => null,
    head: async () => "b",
    async *commits() {
      for (const author of [bob, ann]) {
        const id = author.name;
        yield { id, author, at: world.now, message: "edit", changes: ["md", "png"].map(type => ({
          path: id + "." + type, before: null, after: id + type, was: null,
        })) };
      }
    },
    async *contents(ids) { for (const id of ids) yield new TextEncoder().encode(id); },
  });
  await world.finish(orbit.me.call(runCount, {}));
  const totals = async (who: "me" | "everyone") => (await world.finish(orbit.me.call(listMetrics, {
    who, days: 1, metrics: ["metrics.commits", "metrics.attachments"],
  }))).out.figures.map(item => item.value);
  assert.deepEqual(await totals("me"), [1, 1]);
  assert.deepEqual(await totals("everyone"), [2, 2]);
  await close();
});

test("a cold scan after sync does not reclassify typed edits as bulk or agent writing", async () => {
  const { world, device, paths, close } = await desk(), hub = new Hub(world);
  const peer = new Device(world, [module, fakeGuard], "ann", { privacy: { tell() {} } }), other = await peer.open();
  await world.finish(other.part(stub.id).start());
  await device.close();
  const paper = "Paper.md", agent = "AgentNote.md";
  paths.set(paper, "word ".repeat(300));
  paths.set(agent, "---\nauthor: agent\n---\n" + "word ".repeat(50));
  await world.finish(other.me.call(updateDays, { days: [{ day: localDay(world.now) as Day, from: "counted", notes: { [noteKey(paper)]: { own: 300 }, [noteKey(agent)]: { own: 50 } } }] }));
  for (const side of [peer, device]) await world.finish(hub.meet(side, "git"));
  const again = await device.open();
  await world.finish(again.part(metricsModule.id).start());
  await world.run(world.now + 100);
  const { out } = await world.finish(again.me.call(listMetrics, { who: "me", days: 1, metrics: ["metrics.words", "metrics.bulk-words", "metrics.agent-words"] }));
  assert.deepEqual(out.figures.map(item => item.value), [350, 0, 0]);
  await peer.close();
  await close();
});

test("an undecided team does not publish a baseline on restart or share writing before a privacy decision", { tags: ["metrics.incremental"] }, async t => {
  const { world, device, write, close } = await desk(undefined, "undecided");
  t.after(close);
  const log = () => device.disk.names("log").map(path => device.disk.peek(path)).join("");
  const before = log();
  await device.close();
  const again = await device.open();
  await world.finish(again.part(bridge.id).start());
  await world.finish(again.part(metricsModule.id).start());
  await world.run(world.now + 100);
  assert.equal(log(), before);
  const day = localDay(world.now) as Day;
  await world.finish(again.me.call(updateDays, { days: [{ day, from: "counted", since: new Date(world.now).toISOString(), notes: {} }] }));
  assert.equal([...again.me.all(days)].length, 0);
  await world.finish(again.me.call(updateDays, { days: [{ day, from: "git", notes: { draft: { own: 5 } } }] }));
  assert.ok([...again.me.all(days)].some(row => row.$.private && row.notes.draft?.own === 5));
  await write({ "Paper.md": "only here" });
  await world.finish(again.leaving());
  assert.equal([...again.me.all(days, "shared")].length, 0);
  assert.ok([...again.me.all(days)].some(row => row.$.private && row.notes[noteKey("Paper.md")]?.own === 2));
  assert.equal(log(), before);
});

test("startup loads the document exclusions before reading the first note", async () => {
  const { world, orbit, close } = await desk(undefined, true);
  const { out } = await world.finish(orbit.me.call(listMetrics, { who: "me", also: ["now"], metrics: ["metrics.vault-notes", "metrics.vault-words"] }));
  assert.deepEqual(out.now?.map(item => item.n), [1, 2]);
  await close();
});

test("an own-chat agent counts shared history without drawing private content", async () => {
  const path = "Private/Note.md";
  const { world, orbit, entry, close, write } = await desk(historyFor(ann, { "Shared.md": "shared words", [path]: "only here" }, () => world.now), true);
  await write({ [path]: "only here" });
  const { out: { file } } = await world.finish(orbit.me.call(ensureFile, { path }));
  assert.equal(orbit.me.get(registeredFiles, file)?.$.private, true);
  await world.finish(orbit.leaving());
  const run = entry.open({ answer: { at: "own-chat" }, from: orbit.me, agent: { id: "alphaino" }, signal: orbit.me.signal, bounds: () => ({ yes: true }) });
  const { out } = await world.finish(run.call(runCount, {}));
  assert.deepEqual([entry.drew(run), out.commits], [false, 1]);
  const row = [...orbit.me.all(days, "shared")].find(item => item.from === "git");
  assert.deepEqual(Object.keys(row!.notes), [noteKey("Shared.md")]);
  await close();
});

test("a long Git walk reports progress even when the first commits are all excluded", async () => {
  const { world, orbit, close } = await desk({
    self: async () => null,
    head: async () => "walk",
    async *commits() {
      for (let i = 0; i < 260; i++) yield { id: String(i), author: ann, at: world.now, message: "merge", changes: [] };
    },
    async *contents() {},
  });
  const call = orbit.me.call(runCount, {}), steps = [];
  const collect = (async () => { for await (const step of call) steps.push(step); })();
  await world.finish(call);
  await collect;
  assert.ok(steps.length >= 3);
  await close();
});

test("the same 300 typed words cross Git, Sync and a plain folder once, even on a second delivery", { tags: ["metrics.words"] }, async () => {
  for (const transport of ["git", "sync", "cloud"] as const) {
    const { world, device, orbit, write, close } = await desk(), hub = new Hub(world);
    const peer = new Device(world, [module], "ann", { privacy: { tell() {} } });
    await peer.open();
    await write({ "Paper.md": "hello ".repeat(300) });
    await world.finish(orbit.leaving());
    for (const side of [device, peer, device, peer]) {
      await world.finish(hub.meet(side, transport));
      await world.run(world.now + 500);
    }
    const { out } = await world.finish(peer.orbit.me.call(listMetrics, { days: 1, who: "me", metrics: ["metrics.words", "metrics.notes"] }));
    assert.deepEqual(out.figures.map(item => item.value), [300, 1], transport);
    await peer.close();
    await close();
  }
});

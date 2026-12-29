import assert from "node:assert/strict";
import { test } from "node:test";
import { startsWithOrbit } from "../../../src/contracts/config.ts";
import { transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { days, listMetrics, metricsModule, noteKey, runCount, shareWriting, type MetricsCommand } from "../../../src/contracts/metrics.ts";
import { vaultHistory, workers, type VaultHistory } from "../../../src/contracts/services.ts";
import { contract, files, filesChanged, give, implement, offer, updateSettings, type Context, type Files, type Setup } from "../../../src/kernel/index.ts";
import { program } from "../../../src/workers/metrics/protocol.ts";
import { createFakeWorkers } from "../../kit/services/workers.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { Device } from "../task/fixture.ts";

const module = { of: metricsModule, load: () => import("../../../src/modules/metrics/index.ts") };
const bridge = contract({ id: "bridge", gives: [give(transferGuard, { id: "bridge.guard", data: null, feature: "guard.private-folder" })] });

async function desk(history?: VaultHistory) {
  const world = new World(4), stop = new AbortController(), jobs = createFakeWorkers({ signal: stop.signal });
  const paths = new Map<string, string>([["Already.md", "already here"]]), reads: string[] = [];
  const info = (path: string) => ({ path, bytes: paths.get(path)!.length, changed: world.now, folder: false });
  const vault = {
    all: () => [...paths.keys()].map(info), get: (path: string) => paths.has(path) ? info(path) : undefined,
    read: async (path: string) => { reads.push(path); return paths.get(path)!; },
  } as unknown as Files;
  jobs.register("metrics", ({ post, onMessage }) => {
    const receive = program(post);
    onMessage(message => void receive(message as MetricsCommand));
  });
  let events!: Context;
  const guard = { privacy: (path: string) => path.startsWith("Unknown/") ? "unknown" : path.startsWith("Personal/") ? "private" : "shared" } as Guard;
  const host = { of: bridge, load: async () => ({ default: implement(bridge, context => {
    events = context;
    return { gives: { "bridge.guard": guard } };
  }) }) };
  class Desk extends Device {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, environment: { device: "computer" }, services: [
        ...base.services ?? [], offer(workers, jobs.service), offer(files, vault), ...history ? [offer(vaultHistory, history)] : [],
      ] };
    }
  }
  const device = new Desk(world, [host, module], "ann", { privacy: { tell() {} } }), orbit = await device.open();
  await world.finish(orbit.part(bridge.id).start());
  const unwatch = orbit.me.items(startsWithOrbit, () => {});
  await world.finish(orbit.part(metricsModule.id).start());
  await world.run(world.now + 100);
  const write = async (entries: Record<string, string>) => {
    events.emit(filesChanged, { moved: [], files: Object.entries(entries).map(([path, text]) => {
      const exists = paths.has(path);
      paths.set(path, text);
      return { path, is: exists ? "changed" : "created", origin: { is: "typed" } };
    }) });
    await world.run(world.now + 100);
  };
  const close = async () => { unwatch(); await device.close(); stop.abort(); };
  return { write, close, world, jobs, device, orbit, reads };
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

test("later Git backfill cannot publish a day of opted-out writing even after sharing resumes", { tags: ["metrics.member-scope"] }, async () => {
  const path = "Memo.md";
  const { world, device, orbit, write, close } = await desk({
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

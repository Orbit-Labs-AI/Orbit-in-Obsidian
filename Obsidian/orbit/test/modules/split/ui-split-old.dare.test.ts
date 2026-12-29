import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it, type TestContext } from "node:test";
import type { App } from "obsidian";
import { createSnapshot, deviceState, listHistory, listPanes, scopePane, snapshots, splitHost, splitModule } from "../../../src/contracts/split.ts";
import { moves, takeOver } from "../../../src/contracts/split-moves.ts";
import { files, offer, Orbit, Refusal, type Module } from "../../../src/kernel/index.ts";
import { MemoryFiles } from "../../kit/services/files.ts";
import { Device, World } from "../../kit/world/world.ts";

const hooks = registerHooks({
  resolve(id, context, next) {
    return id === "obsidian"
      ? { shortCircuit: true, url: "data:text/javascript,export class TFile {} export class TFolder {}" }
      : next(id, context);
  },
});
const { createObsidianSplitHost } = await import("../../../src/platform/services/split-host.ts").finally(() => hooks.deregister());

const modules: readonly Module[] = [{ of: splitModule, load: () => import("../../../src/modules/split/index.ts") }];
const local = "cafe1234", remote = "babe9876", old = ".obsidian/plugins/orbit-split-explorer";
const settings = old + "/data.json", sections = "split-explorer-sections";
const archive = `.split-explorer-history/2026-12-${local}.jsonl`;
const shared = (id: string) => `Collaboration/log/explorer/2026-12/${id}.jsonl`;
const pending = (id: string) => `${old}/pending-drop-${id}.jsonl`;
const lines = (...rows: unknown[]) => rows.map(row => JSON.stringify(row) + "\n").join("");

function entry(device: string, sequence: number) {
  const time = Date.UTC(2026, 11, 25, 10, 0, sequence);
  return { v: 1, id: `${time.toString(36)}-${device}-${sequence.toString(36)}`, time: new Date(time).toISOString(), device, sequence, clock: sequence };
}

function named(name: string, device = local, sequence = 1, rules: string[] = []) {
  return { ...entry(device, sequence), type: "snapshot", name, state: { vault: null, device: rules, properties: {} } };
}

function journal(device: string) {
  const { v, time } = entry(device, 3);
  const ops = ["one", "two"].map(name => ({ kind: "path", folder: false, from: `Desk/${name}.md`, to: `Port/${name}.md` }));
  const id = `${Date.parse(time).toString(36)}-${device}-drop-today`;
  return lines({ v, time, id, device, entry: { type: "drop", target: "Port" }, history: true, ops, proof: [[1], [2]] }, { step: 0, done: true });
}

function legacy(t: TestContext) {
  const world = new World(823), dev = new Device(world, modules, "alice");
  const life = new AbortController();
  t.after(() => life.abort());
  const notes = new MemoryFiles({ clock: dev.clock, signal: life.signal, emit() {} });
  const disk = new Map<string, string>([["Port/one.md", "one"], ["Desk/two.md", "two"], ["记录/page.md", "page"]]);
  for (const [path, body] of disk) notes.seed(path, body);
  const storage = new Map<string, unknown>([["split-explorer-device", local]]);
  const list = (dir: string) => {
    const files: string[] = [], folders = new Set<string>();
    for (const path of disk.keys()) if (path.startsWith(dir + "/")) {
      const at = path.indexOf("/", dir.length + 1);
      if (at < 0) files.push(path);
      else folders.add(path.slice(0, at));
    }
    return { files, folders: [...folders] };
  };
  const stat = (path: string) => {
    const type = disk.has(path) ? "file" : [...disk.keys()].some(name => name.startsWith(path + "/")) ? "folder" : null;
    return type && { type, size: disk.get(path)?.length ?? 0, ctime: path === "Port/one.md" ? 1 : 2, mtime: 2 };
  };
  const app = {
    loadLocalStorage: (key: string) => structuredClone(storage.get(key) ?? null),
    vault: {
      configDir: ".obsidian", on() {}, offref() {}, getAbstractFileByPath: () => null,
      adapter: {
        stat: async (path: string) => stat(path), exists: async (path: string) => !!stat(path), list: async (dir: string) => list(dir),
        read: async (path: string) => { const text = disk.get(path); if (text === undefined) throw new Error("Missing " + path); return text; },
      },
    },
  } as unknown as App;
  const host = createObsidianSplitHost(app, { desktop: false });
  const open = async () => {
    for (const [path, text] of disk) if (!path.endsWith(".md")) notes.seed(path, text);
    const orbit = await world.finish(Orbit.open(dev.host(), modules, {
      ...dev.setup(), services: [offer(files, notes.provider), offer(splitHost, { ...host, topFolders: () => ["Desk", "Port", "记录"] })],
    }));
    t.after(async () => { await world.finish(orbit.close()); });
    await world.finish(orbit.part("split").start());
    await world.finish(orbit.still());
    return {
      orbit,
      importOld: async () => (await world.finish(orbit.me.call(takeOver, {}, { press: orbit.press() }))).out,
      panes: async () => (await world.finish(orbit.me.call(listPanes, { includeHidden: true }))).out.panes,
      history: async () => (await world.finish(orbit.me.call(listHistory, {}))).out.entries,
      state: () => orbit.me.get(deviceState, orbit.store.device),
    };
  };
  const log = () => dev.disk.names("log/").map(path => dev.disk.peek(path)).join("\n");
  return { world, dev, notes, open, storage, disk, log };
}

describe("read Split View as dev.23 left it", { tags: ["split.section-history", "split.folder-switcher", "split.collapse-panes"] }, () => {
  it("keeps the neighbours of a missing folder, icon overrides and the last account's folded heights", async t => {
    const { disk, storage, open } = legacy(t);
    disk.set(settings, JSON.stringify({ switcher: "# groups\r\nDesk = lucide-Anchor\r\nGone\r\n记录 = book\r\n\r\nPort = ship" }));
    storage.set("split-explorer-scope", { upper: "记录", middle: "Port" });
    storage.set(sections, { v: 1, folded: ["upper"], sizes: { upper: 20, middle: 80 } });
    storage.set(sections + "-account", "alice");
    storage.set(sections + ":alice", JSON.stringify({ v: 1, folded: ["middle"], sizes: { upper: 60, middle: 30, agent: 10 } }));
    const { importOld, panes, state } = await open();
    await importOld();
    const rows = await panes();
    const top = rows.find(row => row.pane.id === "upper"), middle = rows.find(row => row.pane.id === "middle");
    assert.deepEqual(top?.pane.folders.filter(f => f.path !== "Gone"), [{ path: "Desk", icon: "anchor" }, { path: "记录", icon: "book" }]);
    assert.ok(middle?.pane.folders.some(f => f.path === "Port" && f.icon === "ship"));
    assert.deepEqual([top?.activeScope, top?.collapsed, middle?.activeScope, middle?.collapsed], ["记录", false, "Port", true]);
    const sizes = state()?.weights;
    assert.ok(sizes?.middle && sizes.upper === 2 * sizes.middle);
  });

  it("unites both history locations by entry, not by title, and keeps complete lines beside a torn one", async t => {
    const { disk, open } = legacy(t), one = named("Draft"), two = named("Draft", remote);
    const step = { ...entry(local, 2), type: "rules", changes: [{ kind: "device", before: [], after: ["/Desk/"] }] };
    disk.set(archive, "\uFEFF" + lines(one, step) + '{"v":1,"id":');
    disk.set(shared(local), lines(one));
    disk.set(shared(remote), lines(two));
    disk.set("Orbit/data/explorer/2026-12/" + remote + ".jsonl", lines(named("From Orbit data", remote, 2)));
    const before = [...disk];
    const { importOld, history } = await open();
    await importOld();
    const rows = await history();
    assert.equal(rows.filter(row => row.source === "snapshot" && row.summary === "Draft").length, 2);
    assert.ok(rows.some(row => row.source === "snapshot" && row.summary === "From Orbit data"));
    assert.ok(rows.some(row => row.source === "device-rule" && row.at === Date.parse(step.time)));
    assert.deepEqual([...disk], before);
  });

  it("keeps the complete local copy of a named snapshot rather than its shortened team copy", async t => {
    const { disk, storage, open, log } = legacy(t);
    disk.set(shared(local), lines(named("Before review")));
    storage.set("split-explorer-own-history", [named("Before review", local, 1, ["/Private/Cedar.md"])]);
    const { importOld, orbit } = await open();
    await importOld();
    const saved = [...orbit.me.all(snapshots)].filter(row => row.name === "Before review");
    assert.equal(saved.length, 1);
    assert.match(JSON.stringify(saved[0]), /Cedar/);
    assert.doesNotMatch(log(), /Cedar|Before review/);
  });

  it("presents only this device's unfinished drop without finishing or reversing a single rename", async t => {
    const { disk, open, notes, log } = legacy(t);
    disk.set(pending(local), journal(local));
    disk.set(pending(remote), journal(remote));
    const before = [...disk];
    const { importOld, orbit } = await open();
    await importOld();
    await importOld();
    const stopped = [...orbit.me.all(moves)].filter(row => row.state === "stopped");
    assert.equal(stopped.length, 1);
    assert.deepEqual([...stopped[0]!.steps, ...stopped[0]!.rest].map(step => step.from), ["Desk/one.md", "Desk/two.md"]);
    assert.deepEqual(["Desk/one.md", "Port/one.md", "Desk/two.md", "Port/two.md"].map(path => !!notes.service.get(path)), [false, true, true, false]);
    assert.deepEqual([...disk], before);
    assert.doesNotMatch(log(), /(?:one|two)\.md|pending-drop/);
  });

  it("ui-143: current snapshots survive a full old history; only the newest old names fill free slots", async t => {
    const { disk, open, world } = legacy(t);
    const older = Array.from({ length: 52 }, (_, i) => named("Draft " + (i + 1), local, i + 1));
    const original = lines(...older.reverse());
    disk.set(archive, original);
    const { orbit, importOld } = await open();
    const current: `split-snapshot:${string}`[] = [];
    for (const name of ["This morning", "This afternoon"]) {
      current.push((await world.finish(orbit.me.call(createSnapshot, { name }))).out.snapshot);
    }
    const result = await importOld();
    for (const key of current) assert.ok(orbit.me.get(snapshots, key), "a snapshot from this device was evicted");
    const names = [...orbit.me.all(snapshots)].map(row => row.name);
    assert.equal(names.length, 50);
    assert.deepEqual(names.filter(name => name.startsWith("Draft")).sort(), older.slice(0, 48).map(e => e.name).sort());
    assert.equal(result.taken, 48);
    assert.equal(result.left.length, 1);
    assert.match(result.left[0]!.why.en, /4 .*snapshots/);
    assert.match(result.left[0]!.why.zh, /4.*快照/);
    assert.deepEqual(await importOld(), result);
    assert.equal(disk.get(archive), original);
  });

  it("an old installation writing again after takeover cannot undo a new choice or add another snapshot", async t => {
    const { disk, storage, open, world } = legacy(t);
    disk.set(settings, JSON.stringify({ switcher: "Desk\n记录\n\nPort" }));
    storage.set("split-explorer-scope", { upper: "Desk" });
    disk.set(archive, lines(named("Original")));
    const first = await open();
    await first.importOld();
    assert.equal(first.state()?.scope.upper, "Desk");
    await world.finish(first.orbit.me.call(scopePane, { pane: "upper", folder: "记录" }, { press: first.orbit.press() }));
    await world.finish(first.orbit.close());
    disk.set(archive, lines(named("Original"), named("Later", local, 2)));
    const next = await open();
    await next.importOld();
    assert.equal(next.state()?.scope.upper, "记录");
    assert.deepEqual([...next.orbit.me.all(snapshots)].map(row => row.name), ["Original"]);
  });

  it("a failed local write leaves the old state readable and a retry imports it just once", async t => {
    const { dev, disk, open, world } = legacy(t);
    const original = lines(named("Before shutdown"));
    disk.set(archive, original);
    const first = await open();
    dev.local.fails = 1;
    try {
      await first.importOld();
    } catch (error) {
      assert.ok(error instanceof Refusal);
    } finally {
      const remaining = dev.local.fails;
      dev.local.fails = 0;
      assert.equal(remaining, 0, "the takeover must reach the injected disk failure");
    }
    await world.finish(first.orbit.close());
    const next = await open();
    await next.importOld();
    assert.deepEqual([...next.orbit.me.all(snapshots)].map(row => row.name), ["Before shutdown"]);
    assert.equal(disk.get(archive), original);
  });
});

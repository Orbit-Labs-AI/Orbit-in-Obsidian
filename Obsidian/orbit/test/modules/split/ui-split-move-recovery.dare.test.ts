import assert from "node:assert/strict";
import { basename } from "node:path/posix";
import { describe, it, type TestContext } from "node:test";
import type { App, TAbstractFile } from "obsidian";
import { enforceRules, placeRules, protectPlace, refusals as accessRefusals, updateRule, type Touch } from "../../../src/contracts/access.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { createInPane, importRules, splitHost } from "../../../src/contracts/split.ts";
import { continueMove, copyFiles, linkHost, moveFiles, moveHost, moves, undoMove } from "../../../src/contracts/split-moves.ts";
import { contract, files, give, implement, offer, Orbit, updateSettings, type Module } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { acceptClipboard } from "../../../src/platform/services/explorer-paste.ts";
import { createLinkHost, createMoveHost } from "../../../src/platform/services/split-moves.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { makeHost, memoryFiles, splitMod } from "./kit.ts";

const { parseNote } = await import(new URL("../../../../orbit-testkit/obsidian/notes.mjs", import.meta.url).href);
const { createMetadataCache } = await import(new URL("../../../../orbit-testkit/obsidian/metadata.mjs", import.meta.url).href);

const one = "Desk/one.md", two = "Desk/two.md", index = "Index.md";
const first = "Port/one.md", second = "Port/two.md";
const pair = { [one]: "one", [two]: "two" };
const splitReal: Module = { of: splitMod.of, load: () => import("../../../src/modules/split/index.ts") };
function notReadyFor(path: string): Module {
  const of = contract({
    id: "test.not-ready",
    name: { zh: "暂不可用的位置规则", en: "A place rule that is briefly not ready" },
    gives: [give(placeRules, { id: "test.not-ready.places", feature: "access.check", data: {} })],
  });
  return {
    of,
    load: async () => ({ default: implement(of, () => ({
      gives: { "test.not-ready.places": (touch: Touch) => "path" in touch && touch.path === path
        ? { yes: false, code: "not-ready", says: accessRefusals["not-ready"], ask: [], from: null } : null },
    })) }),
  };
}
type Cut = { world: World; disk: Device["disk"]; local: Device["local"]; notes: Record<string, string> };

async function open(t: TestContext, notes: Record<string, string>, previous?: Cut, team: boolean | "ready" | "late" = false, maintainer = false, host: Parameters<typeof makeHost>[0] = {}, more: readonly Module[] = []) {
  const world = previous?.world ?? new World(824);
  const others = modules.filter(m => ["access", "guard", "document", "docmodel"].includes(m.of.id));
  const parts = team === "ready" ? [splitReal, ...others, ...more] : team === "late" ? [splitReal, ...others.map(m => m.of.id !== "guard" ? m : {
    of: { ...guardModule, when: { role: "maintainer" as const } }, load: () => import("../../../src/modules/guard/index.ts"),
  }), ...more] : [splitMod, ...more];
  const device = new Device(world, parts, "alice");
  if (previous) {
    device.disk = previous.disk.after("killed", device.fuse);
    device.local = previous.local.after("killed", device.fuse);
  }
  const { map, service } = memoryFiles(notes, ["Desk", "Port", "Port/New"]);
  const file = (path: string) => ({ path, name: basename(path), extension: "md" });
  const written = { after: (_path: string) => {} };
  const vault = {
    classes: { Events: class {}, TFile: Object },
    getFiles: () => [...map.keys()].map(file),
    getAbstractFileByPath: (path: string) => map.has(path) ? file(path) : null,
    read: async ({ path }: { path: string }) => map.get(path)!,
    async process({ path }: { path: string }, update: (text: string) => string) {
      const before = map.get(path)!;
      const after = update(before);
      if (after !== before) {
        map.set(path, after);
        written.after(path);
      }
      return after;
    },
  };
  const cache = createMetadataCache(vault);
  const metadataCache = {
    getFirstLinkpathDest: cache.getFirstLinkpathDest.bind(cache),
    getLinkpathDest: cache.getLinkpathDest.bind(cache),
    getFileCache: ({ path }: { path: string }) => parseNote(map.get(path)),
    get resolvedLinks() {
      const result: Record<string, Record<string, number>> = {};
      for (const [path, text] of map) {
        for (const ref of parseNote(text).links ?? []) {
          const to = cache.getFirstLinkpathDest(ref.link, path);
          if (to) (result[path] ??= {})[to.path] = 1;
        }
      }
      return result;
    },
  };
  const app = { vault, metadataCache, workspace: { iterateAllLeaves() {}, getLeavesOfType: () => [] } } as unknown as App;
  const errors: unknown[] = [];
  const ui = {
    stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal),
    host: { report: (error: unknown) => errors.push(error) },
  } as unknown as Screens;
  const orbit: Orbit = await world.finish(Orbit.open(device.host(), parts, {
    ...device.setup(),
    workspace: team ? { kind: "team", name: "Team" } : { kind: "solo", name: "Solo" },
    services: [offer(files, service), offer(splitHost, makeHost(host)), offer(moveHost, createMoveHost(app)),
      offer(linkHost, createLinkHost(app)), offer(screens, ui)],
  }));
  t.after(async () => { await world.finish(orbit.close()); });
  if (team && maintainer) orbit.setRole("maintainer");
  if (team === "ready") await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("split").start());
  for (const extra of more) await world.finish(orbit.part(extra.of.id).start());
  await world.finish(orbit.settled);
  await world.finish(orbit.still());
  return {
    app, world, orbit, map, written, errors, device, files: service,
    rights: async () => { orbit.setRole("maintainer"); await world.finish(orbit.part("guard").start()); },
    cut: (): Cut => ({
      world, notes: Object.fromEntries(map),
      disk: device.disk.after("killed", device.fuse), local: device.local.after("killed", device.fuse),
    }),
    async stopAfterOne(leave = false) {
      const move = service.move.bind(service);
      const busy = t.mock.method(service, "move", async (...args: Parameters<typeof move>) =>
        args[0] === two ? false : move(...args));
      const result = (await world.finish(orbit.me.call(moveFiles, {
        paths: [one, two], into: "Port", ...(leave && { links: "leave" as const }),
      }))).out;
      busy.mock.restore();
      assert.ok(result.move);
      assert.deepEqual(result.moved, [{ from: one, to: first }]);
      assert.equal(orbit.me.get(moves, result.move)?.state, "stopped");
      return result.move;
    },
  };
}

describe("split moves across an interruption or a reused name", { tags: ["split.drag-drop", "split.section-history", "split.paste-and-import"] }, () => {
  const crashBeforeTheLinks = async (t: TestContext, team: boolean | "ready", withdraw?: (d: Awaited<ReturnType<typeof open>>) => Promise<void>) => {
    const d = await open(t, { [one]: "one", [two]: "two", [index]: "[one](Desk/one.md)" }, undefined, team, true);
    if (team) d.orbit.setRole("maintainer");
    if (team) await d.world.finish(d.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    await d.world.finish(d.orbit.still());
    let crash: Cut | undefined;
    d.written.after = path => { if (path === index) crash ??= { ...d.cut(), notes: { ...Object.fromEntries(d.map), [index]: "[one](Desk/one.md)" } }; };
    await d.world.finish(d.orbit.me.call(moveFiles, { paths: [one], into: "Port" }));
    assert.ok(crash);
    if (withdraw) {
      await withdraw(d);
      crash = { ...crash, disk: d.cut().disk };
    }
    return crash;
  };
  const nextMove = (d: Awaited<ReturnType<typeof open>>) => d.world.finish(d.orbit.me.call(moveFiles, { paths: [two], into: "Port" }))
    .then(r => JSON.stringify(r.out.moved), (error: { code?: string }) => "refused: " + error.code);

  for (const team of [false, "ready"] as const) it("after a crash in a move the next start finishes it and files can be moved again, team: " + team, async t => {
    const crash = await crashBeforeTheLinks(t, team);
    const again = await open(t, crash.notes, crash, team, true);
    if (team) await again.world.finish(again.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    await again.world.run(again.world.now + 10 * 60_000);
    const states = [...again.orbit.me.all(moves)].map(row => row.state);
    assert.deepEqual([states, again.map.get(index), await nextMove(again)], [["done"], "[one](Port/one.md)", JSON.stringify([{ from: two, to: second }])]);
  });

  it("a team finishes the interrupted move once the rights arrive late", async t => {
    const crash = await crashBeforeTheLinks(t, "ready");
    const again = await open(t, crash.notes, crash, "late");
    await again.world.finish(again.orbit.still());
    assert.deepEqual([[...again.orbit.me.all(moves)].map(row => row.state), again.map.get(index), again.map.has(one), again.map.get(first)],
      [["running"], "[one](Desk/one.md)", false, "one"]);
    await again.rights();
    await again.world.run(again.world.now + 10 * 60_000);
    const states = [...again.orbit.me.all(moves)].map(row => row.state);
    assert.deepEqual([states, again.map.get(index), await nextMove(again)], [["done"], "[one](Port/one.md)", JSON.stringify([{ from: two, to: second }])]);
  });

  for (const team of [false, "ready"] as const) it("a wake while a move is in flight never takes its row for an interrupted one, team: " + team, async t => {
    const d = await open(t, { ...pair, [index]: "[one](Desk/one.md) [two](Desk/two.md)" }, undefined, team);
    if (team) d.orbit.setRole("maintainer");
    if (team) await d.world.finish(d.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    await d.world.finish(d.orbit.still());
    const move = d.files.move.bind(d.files);
    t.mock.method(d.files, "move", async (...args: Parameters<typeof move>) => {
      if (args[0] === two) await d.world.pause(5_000);
      return move(...args);
    });
    const moving = d.orbit.me.call(moveFiles, { paths: [one, two], into: "Port" });
    await d.world.run(d.world.now + 1_000);
    d.device.wake();
    await d.world.run(d.world.now + 1_000);
    assert.deepEqual([[...d.orbit.me.all(moves)].map(row => row.state), d.map.get(index)], [["running"], "[one](Desk/one.md) [two](Desk/two.md)"]);
    const out = (await d.world.finish(moving)).out;
    assert.deepEqual([out.moved, [...d.orbit.me.all(moves)].map(row => row.state), d.map.get(index)],
      [[{ from: one, to: first }, { from: two, to: second }], ["done"], "[one](Port/one.md) [two](Port/two.md)"]);
  });

  it("a team leaves the interrupted move stopped when the right to change the linking note was withdrawn", async t => {
    const crash = await crashBeforeTheLinks(t, "ready", async d => {
      await d.world.finish(d.orbit.me.call(protectPlace, { path: index, locked: true }, { press: d.orbit.press() }));
    });
    const again = await open(t, crash.notes, crash, "late");
    await again.rights();
    await again.world.run(again.world.now + 10 * 60_000);
    assert.deepEqual([[...again.orbit.me.all(moves)].map(row => row.state), again.map.get(index), again.map.has(one), again.map.get(first)],
      [["stopped"], "[one](Desk/one.md)", false, "one"]);
    assert.equal(await nextMove(again), JSON.stringify([{ from: two, to: second }]));
  });

  it("alone, a note whose section its own property decides is refused before any file moves", async t => {
    const agents = "AGENTS.md", notes = { [agents]: "agents", [two]: "two" };
    const d = await open(t, notes, undefined, false, false, {
      noteMeta: path => path.endsWith(agents) ? { frontmatter: { workspace: "agent" }, tags: [] } : null,
    });
    await assert.rejects(d.world.finish(d.orbit.me.call(moveFiles, { paths: [agents], into: "Port", section: "human" })), { code: "stronger-rule" });
    assert.deepEqual(Object.fromEntries(d.map), notes);
  });

  it("a team refuses a member's change of section before any file moves", async t => {
    const source = "Notes/one.md", target = "Notes/Port/one.md", notes = { [source]: "one", "Notes/Port/keep.md": "keep", [two]: "two" };
    const d = await open(t, notes, undefined, "ready");
    d.orbit.setRole("maintainer");
    await d.world.finish(d.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    await d.world.finish(d.orbit.me.call(importRules, { scope: "vault", patterns: [{ pattern: "/" + target, target: "agent", negated: false, foldersOnly: false }] }));
    const member = d.orbit.as({ person: "sam" }, "window");
    await d.world.finish(d.orbit.still());
    await assert.rejects(d.world.finish(member.call(moveFiles, { paths: [source], into: "Notes/Port", section: "human" })), { code: "forbidden" });
    assert.deepEqual(Object.fromEntries(d.map), notes);
  });
  it("partial Undo never redirects an incoming link to a new occupant of a blocked return path", async t => {
    const d = await open(t, { ...pair, [index]: "[one](Desk/one.md) [two](Desk/two.md)" });
    const { move } = (await d.world.finish(d.orbit.me.call(moveFiles, { paths: [one, two], into: "Port" }))).out;
    assert.ok(move);
    assert.equal(d.map.get(index), "[one](Port/one.md) [two](Port/two.md)");
    d.map.set(two, "new occupant");
    const back = (await d.world.finish(d.orbit.me.call(undoMove, { move }))).out;
    assert.deepEqual(back.moved, [{ from: first, to: one }]);
    assert.equal(d.map.get(two), "new occupant");
    assert.equal(d.map.get(second), "two");
    assert.equal(d.map.get(index), "[one](Desk/one.md) [two](Port/two.md)");
  });

  it("restart between outgoing and incoming repairs recognizes the rewritten note and finishes its links once", async t => {
    const original = "[book](../Books/page.md)", deep = "Port/New/one.md";
    const d = await open(t, { [one]: original, "Books/page.md": "book", [index]: "[one](Desk/one.md)" });
    let crash: Cut | undefined;
    d.written.after = path => { if (path === deep) crash = d.cut(); };
    const { move } = (await d.world.finish(d.orbit.me.call(moveFiles, { paths: [one], into: "Port/New" }))).out;
    assert.ok(move && crash);
    assert.equal(crash.notes[deep], "[book](../../Books/page.md)");
    assert.equal(crash.notes[index], "[one](Desk/one.md)");
    const again = await open(t, crash.notes, crash);
    assert.equal(again.map.get(index), "[one](Port/New/one.md)");
    assert.equal(again.orbit.me.get(moves, move)?.state, "done");
    await again.world.finish(again.orbit.me.call(undoMove, { move }));
    assert.equal(again.map.get(one), original);
    assert.equal(again.map.get(index), "[one](Desk/one.md)");
  });

  it("Move the rest accepts the link repair that the first half made inside the waiting note and Undo reverses both", async t => {
    const d = await open(t, { [one]: "[two](./two.md)", [two]: "[one](./one.md)" });
    const move = await d.stopAfterOne();
    assert.equal(d.map.get(two), "[one](../Port/one.md)");
    const rest = (await d.world.finish(d.orbit.me.call(continueMove, { move, how: "rest" }))).out;
    assert.deepEqual(rest.left, []);
    assert.deepEqual(rest.moved, [{ from: two, to: second }]);
    assert.equal(d.map.has(two), false);
    assert.equal(d.orbit.me.get(moves, move)?.state, "done");
    const back = (await d.world.finish(d.orbit.me.call(undoMove, { move }))).out;
    assert.deepEqual(back.left, []);
    assert.equal(d.map.get(one), "[two](./two.md)");
    assert.equal(d.map.get(two), "[one](./one.md)");
    assert.equal(d.map.has(first), false);
    assert.equal(d.map.has(second), false);
  });

  it("Move the rest keeps the explicit leave instruction for notes outside the move", async t => {
    const before = "[one](Desk/one.md) [two](Desk/two.md)";
    const d = await open(t, { ...pair, [index]: before });
    const move = await d.stopAfterOne(true);
    assert.equal(d.map.get(index), before);
    const rest = (await d.world.finish(d.orbit.me.call(continueMove, { move, how: "rest" }))).out;
    assert.deepEqual(rest.moved, [{ from: two, to: second }]);
    assert.equal(d.map.get(index), before);
  });

  it("paste after the cut item was renamed never moves the new note now at its old path", async t => {
    const d = await open(t, { [one]: "replacement", "Desk/renamed.md": "original" });
    const area = new EventTarget() as HTMLElement;
    const folder = { path: "Port", children: [] } as unknown as TAbstractFile;
    const view = {
      tree: { focusedItem: { file: folder } }, fileItems: {}, revealInFolder() {},
      itemsBeingCut: [{ file: d.app.vault.getAbstractFileByPath("Desk/renamed.md")! }],
    };
    t.after(acceptClipboard(d.app, view, area, "left"));
    const data = JSON.stringify({ operation: "cut", paths: [one] });
    const event = Object.assign(new Event("paste", { cancelable: true }), { clipboardData: { getData: () => data } });
    area.dispatchEvent(event);
    await d.world.finish(d.orbit.still());
    assert.ok(event.defaultPrevented);
    assert.equal(d.map.get(one), "replacement");
    assert.equal(d.map.has(first), false);
    assert.equal(d.map.get("Desk/renamed.md"), "original");
    assert.equal(d.errors.length, 1);
  });

  it("paste refuses to move a replacement when the receiving view has no cut selection", async t => {
    const d = await open(t, { [one]: "replacement", "Desk/renamed.md": "original" });
    const area = new EventTarget() as HTMLElement;
    const folder = { path: "Port", children: [] } as unknown as TAbstractFile;
    const view = { tree: { focusedItem: { file: folder } }, fileItems: {}, revealInFolder() {} };
    t.after(acceptClipboard(d.app, view, area, "left"));
    const data = JSON.stringify({ operation: "cut", paths: [one] });
    const event = Object.assign(new Event("paste", { cancelable: true }), { clipboardData: { getData: () => data } });
    area.dispatchEvent(event);
    await d.world.finish(d.orbit.still());
    assert.ok(event.defaultPrevented);
    assert.equal(d.map.get(one), "replacement");
    assert.equal(d.map.has(first), false);
    assert.equal(d.map.get("Desk/renamed.md"), "original");
    assert.equal(d.errors.length, 1);
  });

  it("a team checks the source, target and descendants before moving, copying or creating", { tags: ["access.explorer-changes"] }, async t => {
    const closed = "Desk/Closed/note.md", child = "Desk/Nested/child.md";
    const notes = { [one]: "one", [closed]: "closed", [child]: "child" };
    const { orbit, world, map } = await open(t, notes, undefined, "ready");
    const { me } = orbit;
    const into = "Port/New", outside = { paths: [one], into };
    orbit.setRole("maintainer");
    await world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "", [enforceRules.id]: true } }));
    for (const path of [into, "Desk/Closed", child]) {
      await world.finish(me.call(updateRule, { path, edits: "owners", owners: { add: ["bob"] } }));
    }
    await world.finish(me.call(protectPlace, { path: "Port", agents: "never" }, { press: orbit.press() }));
    const member = orbit.as({ person: "sam" }, "window");
    await world.finish(orbit.still());
    for (const input of [outside, { paths: [closed], into: "Port" }, { paths: ["Desk/Nested"], into: "Port" }]) {
      const answer = member.may(moveFiles, input);
      assert.equal(!answer.yes && answer.code, "in-charge", JSON.stringify({ input, answer }));
      assert.deepEqual("ask" in answer && answer.ask, ["bob"]);
      await assert.rejects(world.finish(member.call(moveFiles, input)), { code: "in-charge" });
    }
    await assert.rejects(world.finish(member.call(copyFiles, outside)), { code: "in-charge" });
    await assert.rejects(world.finish(member.call(createInPane, { folder: into, name: "Closed", kind: "note" })), { code: "in-charge" });
    const agent = orbit.as({ person: "sam", agent: { id: "assistant" } }, "agent");
    await assert.rejects(world.finish(agent.call(moveFiles, { paths: [one], into: "Port" })), { code: "agents" });
    assert.deepEqual(Object.fromEntries(map), notes);
    await world.finish(me.call(protectPlace, { path: one, locked: true }, { press: orbit.press() }));
    await assert.rejects(world.finish(member.call(moveFiles, { paths: [one], into: "Port" })), { code: "locked" });
    assert.equal(map.get(one), "one");
    await world.finish(me.call(protectPlace, { path: one, locked: false }, { press: orbit.press() }));
    const result = await world.finish(member.call(moveFiles, { paths: [one], into: "Port" }));
    assert.deepEqual(result.out.moved, [{ from: one, to: first }]);
    assert.equal(map.get(first), "one");
  });

  it("a team does not move or copy until its private folder is known", { tags: ["access.explorer-changes"] }, async t => {
    const notes = { "Unsettled/note.md": "private", "Port/public.md": "public" };
    const { orbit, world, map } = await open(t, notes, undefined, "ready");
    const member = orbit.as({ person: "sam" }, "window");
    await assert.rejects(world.finish(member.call(moveFiles, { paths: ["Unsettled/note.md"], into: "Port" })), { code: "rights-unknown" });
    await assert.rejects(world.finish(member.call(copyFiles, { paths: ["Port/public.md"], into: "Unsettled" })), { code: "rights-unknown" });
    assert.deepEqual(Object.fromEntries(map), notes);
  });

  it("an agent cannot read, relocate or create private files through the split view", { tags: ["access.explorer-changes"] }, async t => {
    const secret = "Private/secret.md", hidden = "Desk/Sub/Private/nested.md", publicNote = "Port/open.md";
    const notes = { [secret]: "secret", [hidden]: "nested", [publicNote]: "public" };
    const { orbit, world, map } = await open(t, notes, undefined, "ready");
    orbit.setRole("maintainer");
    await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    const agent = orbit.as({ person: "alice", agent: { id: "assistant" } }, "agent");
    for (const input of [{ paths: [secret], into: "Port" }, { paths: ["Desk/Sub"], into: "Port" }, { paths: [publicNote], into: "Private" }]) {
      await assert.rejects(world.finish(agent.call(moveFiles, input)), { code: "not-allowed-here" });
      await assert.rejects(world.finish(agent.call(copyFiles, input)), { code: "not-allowed-here" });
    }
    await assert.rejects(world.finish(agent.call(createInPane, { folder: "Private", name: "Added", kind: "note" })), { code: "not-allowed-here" });
    assert.deepEqual(Object.fromEntries(map), notes);
  });

  it("creating an item checks the final child path and the root, not only the parent", { tags: ["access.explorer-changes"] }, async t => {
    const { orbit, world } = await open(t, pair, undefined, "ready");
    orbit.setRole("maintainer");
    await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "", [enforceRules.id]: true } }));
    await world.finish(orbit.me.call(updateRule, { path: "Port/New", edits: "owners", owners: { add: ["bob"] } }));
    const member = orbit.as({ person: "sam" }, "window");
    const answer = member.may(createInPane, { folder: "Port", name: "New", kind: "folder" });
    assert.equal(!answer.yes && answer.code, "in-charge");
    assert.equal(member.may(createInPane, { folder: "", name: "RootNote", kind: "note" }).yes, false);
  });

  it("a team awaiting access and guard refuses both operations without changing either file", async t => {
    const d = await open(t, pair, undefined, true);
    const input = { paths: [one, two], into: "Port" };
    await assert.rejects(d.world.finish(d.orbit.me.call(moveFiles, input)), { reason: "rights-unknown" });
    await assert.rejects(d.world.finish(d.orbit.me.call(copyFiles, input)), { reason: "rights-unknown" });
    assert.deepEqual(Object.fromEntries(d.map), pair);
  });

  it("a move leaves the links in a note the person may not change and says where", async t => {
    const source = "Notes/one.md", locked = "Notes/Index.md", notes = { [source]: "one", [locked]: "[one](Notes/one.md)", "Notes/Port/keep.md": "keep" };
    const d = await open(t, notes, undefined, "ready");
    d.orbit.setRole("maintainer");
    await d.world.finish(d.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    await d.world.finish(d.orbit.me.call(protectPlace, { path: locked, locked: true }, { press: d.orbit.press() }));
    const member = d.orbit.as({ person: "sam" }, "window");
    await d.world.finish(d.orbit.still());
    const out = (await d.world.finish(member.call(moveFiles, { paths: [source], into: "Notes/Port" }))).out;
    assert.deepEqual([out.moved, d.map.get(locked), out.lost.map(item => item.note)],
      [[{ from: source, to: "Notes/Port/one.md" }], "[one](Notes/one.md)", [locked]]);
  });

  it("an agent's move never names a private note that links to the moved file", async t => {
    const source = "Desk/one.md", secret = "Private/secret.md", before = "[one](../Desk/one.md)", notes = { [source]: "one", [secret]: before, "Port/keep.md": "keep" };
    const d = await open(t, notes, undefined, "ready");
    d.orbit.setRole("maintainer");
    await d.world.finish(d.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    const agent = d.orbit.as({ person: "alice", agent: { id: "assistant" } }, "agent");
    await d.world.finish(d.orbit.still());
    const out = (await d.world.finish(agent.call(moveFiles, { paths: [source], into: "Port" }))).out;
    assert.deepEqual([out.moved, out.lost, d.map.get(secret)], [[{ from: source, to: "Port/one.md" }], [], before]);
  });

  it("a linking note whose privacy is unknown stops the move instead of leaving its link broken", async t => {
    const source = "Desk/one.md", odd = "Weird /Index.md", link = "[one](../Desk/one.md)";
    const d = await open(t, { [source]: "one", [odd]: link, "Port/keep.md": "keep" }, undefined, "ready");
    d.orbit.setRole("maintainer");
    await d.world.finish(d.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    await d.world.finish(d.orbit.still());
    await assert.rejects(d.world.finish(d.orbit.me.call(moveFiles, { paths: [source], into: "Port" })), { code: "rights-unknown" });
    assert.deepEqual([d.map.get(odd), d.map.has(source), d.map.has("Port/one.md")], [link, true, false]);
  });

  it("a linking note whose edit rule is not ready stops the move instead of skipping its link", async t => {
    const source = "Desk/one.md", linker = "Index.md", link = "[one](Desk/one.md)";
    const d = await open(t, { [source]: "one", [linker]: link, "Port/keep.md": "keep" }, undefined, "ready", false, {}, [notReadyFor(linker)]);
    d.orbit.setRole("maintainer");
    await d.world.finish(d.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    await d.world.finish(d.orbit.still());
    await assert.rejects(d.world.finish(d.orbit.me.call(moveFiles, { paths: [source], into: "Port" })), { code: "not-ready" });
    assert.deepEqual([d.map.get(linker), d.map.has(source), d.map.has("Port/one.md")], [link, true, false]);
  });

  it("moving owned notes together out of another's folder never names a moved note as untouched", async t => {
    const source = "Desk/one.md", other = "Desk/two.md", link = "[one](Desk/one.md)";
    const d = await open(t, { [source]: "one", [other]: link, "Port/keep.md": "keep" }, undefined, "ready");
    d.orbit.setRole("maintainer");
    await d.world.finish(d.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    await d.world.finish(d.orbit.me.call(updateRule, { path: "Desk", edits: "owners", owners: { add: ["bob"] } }));
    await d.world.finish(d.orbit.me.call(updateRule, { path: source, owners: { add: ["sam"] } }));
    await d.world.finish(d.orbit.me.call(updateRule, { path: other, owners: { add: ["sam"] } }));
    const member = d.orbit.as({ person: "sam" }, "window");
    await d.world.finish(d.orbit.still());
    const out = (await d.world.finish(member.call(moveFiles, { paths: [source, other], into: "Port" }))).out;
    assert.deepEqual([out.moved, out.lost, d.map.get("Port/two.md")?.includes("Desk/one.md")],
      [[{ from: source, to: "Port/one.md" }, { from: other, to: "Port/two.md" }], [], false]);
  });

  it("a move that moves nothing records no untouched links", async t => {
    const source = "Desk/one.md", locked = "Index.md", note = "[one](Desk/one.md)";
    const d = await open(t, { [source]: "one", [locked]: note, "Port/keep.md": "keep" }, undefined, "ready");
    d.orbit.setRole("maintainer");
    await d.world.finish(d.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    await d.world.finish(d.orbit.me.call(protectPlace, { path: locked, locked: true }, { press: d.orbit.press() }));
    const member = d.orbit.as({ person: "sam" }, "window");
    await d.world.finish(d.orbit.still());
    t.mock.method(d.files, "move", async () => false);
    const out = (await d.world.finish(member.call(moveFiles, { paths: [source], into: "Port" }))).out;
    assert.ok(out.move);
    assert.deepEqual([out.moved, out.lost, out.left.map(item => item.why), d.orbit.me.get(moves, out.move)?.lost], [[], [], ["busy"], []]);
    assert.equal(d.map.get(locked), note);
  });

  it("Move the rest records a still untouched note once, not again", async t => {
    const note = "[one](Desk/one.md) [two](Desk/two.md)";
    const d = await open(t, { [one]: "one", [two]: "two", [index]: note }, undefined, "ready");
    d.orbit.setRole("maintainer");
    await d.world.finish(d.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
    await d.world.finish(d.orbit.me.call(protectPlace, { path: index, locked: true }, { press: d.orbit.press() }));
    const member = d.orbit.as({ person: "sam" }, "window");
    await d.world.finish(d.orbit.still());
    const move = d.files.move.bind(d.files);
    const busy = t.mock.method(d.files, "move", async (...args: Parameters<typeof move>) => args[0] === two ? false : move(...args));
    const part = (await d.world.finish(member.call(moveFiles, { paths: [one, two], into: "Port" }))).out;
    busy.mock.restore();
    assert.ok(part.move);
    assert.deepEqual([part.moved, part.lost.map(item => item.note)], [[{ from: one, to: first }], [index]]);
    const rest = (await d.world.finish(member.call(continueMove, { move: part.move, how: "rest" }))).out;
    assert.deepEqual([d.orbit.me.get(moves, part.move)?.lost.map(item => item.note), rest.lost.map(item => item.note), d.map.get(index)],
      [[index], [index], note]);
  });
});

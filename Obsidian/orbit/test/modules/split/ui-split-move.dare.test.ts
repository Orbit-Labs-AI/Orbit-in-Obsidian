import assert from "node:assert/strict";
import { posix } from "node:path";
import type { App } from "obsidian";
import { createLinkHost } from "../../../src/platform/services/split-moves.ts";
import { describe, it, type TestContext } from "node:test";
import { inspectPath, splitHost } from "../../../src/contracts/split.ts";
import {
  continueMove, copyFiles, linkHost, moveFiles, moveHost, moves, undoMove, type MoveHost,
} from "../../../src/contracts/split-moves.ts";
import { contract, files, implement, offer, Orbit, Refusal, type Context, type Module } from "../../../src/kernel/index.ts";
import { MemoryFiles } from "../../kit/services/files.ts";
import { Device, World } from "../../kit/world/world.ts";
import { makeHost, splitMod } from "./kit.ts";

const { parseNote } = await import(new URL("../../../../orbit-testkit/obsidian/notes.mjs", import.meta.url).href);
const source = "Desk/one.md", next = "Desk/two.md", target = "Port/one.md", other = "Port/two.md";
const pair = { [source]: "first", [next]: "second" };
type Image = { world: World; disk: Device["disk"]; local: Device["local"] };

async function desk(t: TestContext, notes: Record<string, string>, previous?: Image) {
  const world = previous?.world ?? new World(824);
  const rights = contract({ id: "test-split-rights", guards: true });
  let context!: Context;
  const policy = { deny: (_path: string) => false, after: (_from: string, _to: string) => {} };
  const access: Module = { of: rights, load: async () => ({ default: implement(rights, owner => {
    context = owner;
    return { guard: {
      may({ operation, input }) {
        if (operation === moveFiles || operation === copyFiles) {
          const denied = (input as { paths?: string[] }).paths?.find(path => policy.deny(path));
          if (denied) return { yes: false, code: "not-allowed-here", says: { zh: "只读：" + denied, en: "Read only: " + denied } };
        }
        return { yes: true };
      },
      sees: () => true,
    } };
  }) }) };
  const modules = [access, splitMod], device = new Device(world, modules, "alice");
  if (previous) {
    device.disk = previous.disk.after("killed", device.fuse);
    device.local = previous.local.after("killed", device.fuse);
  }
  const life = new AbortController();
  const vault = new MemoryFiles({ clock: device.clock, signal: life.signal, emit: (signal, change) => context.emit(signal, change) });
  vault.seed("Port");
  for (const [path, text] of Object.entries(notes)) vault.seed(path, text);
  const rename = vault.rename.bind(vault);
  t.mock.method(vault, "rename", (...args: Parameters<typeof rename>) => {
    if (!rename(...args)) return false;
    policy.after(args[0], args[1]);
    return true;
  });
  const fs = vault.service, read = (path: string) => world.finish(fs.read(path));
  const host: MoveHost = {
    async save() {},
    make: async path => { if (fs.get(path)) return false; vault.putFolder(path); return true; },
    clear: async path => {
      if ([...fs.all()].some(file => file.path.startsWith(path + "/"))) return false;
      vault.remove(path);
      return true;
    },
    copy: async (from, to) => {
      if (fs.get(to)) return false;
      vault.put(to, await fs.bytes(from));
      return true;
    },
  };
  const asFile = (path: string) => fs.get(path) && !fs.get(path)?.folder ? { path, extension: path.split(".").at(-1) } : null;
  const links = createLinkHost({
    vault: {
      getAbstractFileByPath: asFile,
      read: (file: { path: string }) => fs.read(file.path),
      async process(file: { path: string }, write: (text: string) => string) {
        const before = await fs.read(file.path);
        const after = write(before);
        if (after !== before) vault.put(file.path, after);
        return after;
      },
    },
    metadataCache: {
      resolvedLinks: { "Index.md": { [source]: 1, [target]: 1, "Port/New/one.md": 1 } },
      getFileCache: () => null,
      computeMetadataAsync: async (data: ArrayBuffer) => parseNote(new TextDecoder().decode(data)),
      getFirstLinkpathDest(raw: string, path: string) {
        return asFile(posix.normalize(posix.join(posix.dirname(path), raw))) ?? asFile(raw);
      },
    },
    workspace: { getLeavesOfType: () => [] },
  } as unknown as App);
  const orbit = await world.finish(Orbit.open(device.host(), modules, {
    ...device.setup(), services: [offer(files, vault.provider), offer(splitHost, makeHost()), offer(moveHost, host), offer(linkHost, links)],
  }));
  t.after(async () => { life.abort(); await world.finish(orbit.close()); });
  await world.finish(orbit.part(rights.id).start());
  await world.finish(orbit.part("split").start());
  await world.finish(orbit.settled);
  const settle = async () => { vault.flush(); await world.finish(orbit.still()); };
  await settle();
  return {
    world, device, vault, orbit, read, policy, settle,
    move: async (paths: string[], into = "Port") => (await world.finish(orbit.me.call(moveFiles, { paths, into }, { press: orbit.press() }))).out,
    copy: async (paths: string[]) => (await world.finish(orbit.me.call(copyFiles, { paths, into: "Port" }, { press: orbit.press() }))).out,
    undo: async (move: `split-move:${string}`) => (await world.finish(orbit.me.call(undoMove, { move }, { press: orbit.press() }))).out,
    names: () => [...fs.all()].filter(file => !file.folder).map(file => file.path).sort(),
  };
}

describe("one file-list action through a week of interruptions", { tags: ["split.drag-drop", "split.section-history", "split.paste-and-import"] }, () => {
  it("the current and legacy store trees cannot be moved or copied out", async t => {
    for (const root of ["Orbit-Ob", "orbit-ob", "Orbit", "Collaboration"]) {
      const path = root + "/Tasks.md";
      const d = await desk(t, { [path]: "internal" });
      const before = d.names();
      for (const run of [d.move, d.copy]) {
        await assert.rejects(run([path]), { code: "not-allowed-here" });
        assert.deepEqual(d.names(), before);
      }
      assert.ok(d.vault.rename(path, "Proof/Tasks.md"), "the original store file still exists");
    }
  });

  it("a denied selection neither moves nor copies its allowed neighbours", async t => {
    const d = await desk(t, pair);
    d.policy.deny = path => path === next;
    for (const run of [d.move, d.copy]) {
      await assert.rejects(() => run([source, next]), { reason: "not-allowed-here" });
      assert.deepEqual(d.names(), [source, next]);
    }
  });

  it("a locked child two levels down stops both operations before their first write", async t => {
    const d = await desk(t, { ...pair, "Tree/Inner/locked.md": "locked" });
    d.policy.deny = path => path === "Tree/Inner/locked.md";
    const before = d.names();
    for (const run of [d.move, d.copy]) {
      await assert.rejects(() => run([source, "Tree"]), { reason: "not-allowed-here" });
      assert.deepEqual(d.names(), before);
    }
  });

  it("undo of a folder whose child got locked since stops before its first write", async t => {
    const d = await desk(t, { ...pair, "Tree/Inner/locked.md": "locked" });
    const moved = await d.move(["Tree"]);
    assert.ok(moved.move);
    assert.deepEqual(d.names(), [source, next, "Port/Tree/Inner/locked.md"]);
    d.policy.deny = path => path === "Port/Tree/Inner/locked.md";
    await assert.rejects(() => d.undo(moved.move), { reason: "not-allowed-here" });
    assert.deepEqual(d.names(), [source, next, "Port/Tree/Inner/locked.md"]);
  });

  it("a full device journal stops a move before even the first rename", async t => {
    const d = await desk(t, pair);
    d.device.local.fails = 1;
    try {
      await assert.rejects(() => d.move([source, next]), Refusal);
      assert.equal(d.device.local.fails, 0);
    } finally { d.device.local.fails = 0; }
    assert.deepEqual(d.names(), [source, next]);
  });

  it("a right removed after one rename stops the next step and a new occupant is not overwritten on resume", async t => {
    const d = await desk(t, pair);
    d.policy.after = () => { d.policy.deny = () => true; };
    const result = await d.move([source, next]);
    assert.equal(result.moved.length, 1);
    const stayed = result.moved[0]!.from === source ? next : source;
    const taken = stayed === source ? target : other;
    assert.ok(result.move);
    assert.equal(d.orbit.me.get(moves, result.move)?.state, "stopped");
    d.policy.deny = () => false;
    d.vault.put(taken, "from a colleague");
    await d.world.finish(d.orbit.me.call(continueMove, { move: result.move, how: "rest" }, { press: d.orbit.press() }));
    assert.equal(await d.read(taken), "from a colleague");
    assert.equal(await d.read(stayed), pair[stayed]);
  });

  it("restart after a rename recognises what moved and never starts the rest on its own", async t => {
    const d = await desk(t, pair);
    let cut: Image | undefined, first = "";
    d.policy.after = from => {
      if (cut) return;
      first = from;
      cut = { world: d.world, disk: d.device.disk.after("killed", d.device.fuse), local: d.device.local.after("killed", d.device.fuse) };
    };
    const result = await d.move([source, next]);
    assert.ok(cut && result.move);
    const moved = first === source ? target : other, stayed = first === source ? next : source;
    const restarted = await desk(t, { [moved]: first === source ? pair[source] : pair[next], [stayed]: pair[stayed] }, cut);
    const row = restarted.orbit.me.get(moves, result.move);
    assert.deepEqual(restarted.names(), [moved, stayed].sort());
    assert.equal(row?.state, "stopped");
    assert.deepEqual(row.rest.map(step => step.from), [stayed]);
    assert.deepEqual(row.steps.map(step => step.to), [moved]);
    await restarted.world.finish(restarted.orbit.me.call(continueMove, { move: result.move, how: "back" }, { press: restarted.orbit.press() }));
    assert.deepEqual(restarted.names(), [source, next]);
  });

  it("a case and Unicode clash reserves a numbered name, and undo removes only the number the move added", async t => {
    const from = "Desk/Café.md", existing = "Port/CAFE\u0301.md", reserved = "Port/CAFÉ 1.md";
    const d = await desk(t, { [from]: "my file", [existing]: "theirs", [reserved]: "older" });
    const result = await d.move([from]);
    assert.deepEqual(result.moved, [{ from, to: "Port/Café 2.md" }]);
    assert.ok(result.move);
    await d.undo(result.move);
    assert.deepEqual(await Promise.all([from, existing, reserved].map(path => d.vault.service.read(path))), ["my file", "theirs", "older"]);
  });

  it("two copies in the same batch reserve separate names even before either file exists", async t => {
    const a = "A/Plan.md", b = "B/Plan.md", present = "Port/Plan.md";
    const d = await desk(t, { [a]: "a", [b]: "b", [present]: "kept" });
    const result = await d.copy([a, b]);
    assert.deepEqual(result.copied.map(pair => pair.to).sort(), ["Port/Plan 1.md", "Port/Plan 2.md"]);
    assert.deepEqual((await Promise.all(result.copied.map(pair => d.vault.service.read(pair.to)))).sort(), ["a", "b"]);
    assert.deepEqual(await Promise.all([a, b, present].map(path => d.vault.service.read(path))), ["a", "b", "kept"]);
  });

  it("undo follows a rename but leaves a note that somebody moved on in another folder", async t => {
    const d = await desk(t, pair);
    const result = await d.move([source, next]);
    assert.ok(result.move);
    await d.settle();
    assert.ok(d.vault.rename(target, "Port/renamed.md"));
    assert.ok(d.vault.rename(other, "Elsewhere/two.md"));
    await d.settle();
    const back = await d.undo(result.move);
    assert.deepEqual(d.names(), ["Desk/renamed.md", "Elsewhere/two.md"]);
    assert.equal(await d.read("Desk/renamed.md"), pair[source]);
    assert.equal(await d.read("Elsewhere/two.md"), pair[next]);
    assert.ok(back.left.some(item => item.why === "changed"));
  });

  it("undo restores the section from before a cross-pane move, not the one at its destination", async t => {
    const d = await desk(t, pair);
    const section = async (path: string) => (await d.world.finish(d.orbit.me.call(inspectPath, { path }))).out.section;
    assert.equal(await section(source), "human");
    const { move } = (await d.world.finish(d.orbit.me.call(moveFiles, { paths: [source], into: "Port", section: "agent" }))).out;
    assert.equal(await section(target), "agent");
    await d.undo(move!);
    await d.settle();
    assert.equal(await section(source), "human");
  });

  it("links follow both ways without asking and undo keeps the link a writer edited meanwhile", async t => {
    const original = "[read](../Books/page.md) and `../Books/page.md`", index = "[one](Desk/one.md)";
    const d = await desk(t, { [source]: original, "Books/page.md": "book", "Index.md": index, "Port/New/empty.md": "" });
    const result = await d.move([source], "Port/New");
    assert.ok(result.move);
    assert.equal(await d.read("Port/New/one.md"), "[read](../../Books/page.md) and `../Books/page.md`");
    assert.equal(await d.read("Index.md"), "[one](Port/New/one.md)");
    d.vault.put("Index.md", "new words [one](Books/page.md)");
    await d.undo(result.move);
    assert.equal(await d.read(source), original);
    assert.equal(await d.read("Index.md"), "new words [one](Books/page.md)");
    const shared = d.device.disk.names("log/").map(path => d.device.disk.peek(path)).join("\n");
    assert.doesNotMatch(shared, /Desk\/one\.md|Books\/page\.md|Port\/New\/one\.md/);
  });
});

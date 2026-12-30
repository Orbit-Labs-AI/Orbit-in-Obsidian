import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { App } from "obsidian";
import { documentModule, ensureFile } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { archiveFolder, archiveNote, impact, lifecycleModule, outcomes, restoreNote } from "../../../src/contracts/lifecycle.ts";
import { pathRules, type PathRule } from "../../../src/contracts/reference.ts";
import { agentEntry, contract, files, give, implement, offer, Orbit, undo, updateSettings, type AgentEntry, type Module, type Speaker } from "../../../src/kernel/index.ts";
import { protection } from "../../../src/platform/host/protection.ts";
import { createObsidianFiles, createSignalBridge } from "../../../src/platform/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const path = "Plans/Old.md", archived = "Archive/" + path;

async function createGuardedVault(t: TestContext, rule?: PathRule) {
  const bytes = new Map<string, string>();
  const index = new Map<string, { path: string; stat: { size: number; mtime: number; ctime: number } }>();
  const folders = new Set<string>();
  let mtime = 10;
  const seed = async (path: string, text: string) => {
    bytes.set(path, text);
    const file = { path, stat: { size: Buffer.byteLength(text), mtime: ++mtime, ctime: 1 } };
    index.set(path, file);
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join("/"));
    return file;
  };
  const app = {
    workspace: { onLayoutReady(ready: () => void) { ready(); } },
    metadataCache: { isUserIgnored: () => false },
    vault: {
      configDir: ".obsidian",
      on() { return {}; },
      offref() {},
      getAllLoadedFiles: () => [...index.values()],
      adapter: {
        exists: async (path: string) => bytes.has(path) || folders.has(path),
        read: async (path: string) => bytes.get(path)!,
        readBinary: async (path: string) => new TextEncoder().encode(bytes.get(path)!).buffer,
      },
      getAbstractFileByPath(path: string) {
        if (folders.has(path)) return { path, children: [] };
        return index.get(path) ?? null;
      },
      read: async (file: { path: string }) => bytes.get(file.path)!,
      readBinary: async (file: { path: string }) => new TextEncoder().encode(bytes.get(file.path)!).buffer,
      create: seed,
      async createFolder(path: string) { folders.add(path); },
      async rename(file: { path: string; stat: { size: number; mtime: number; ctime: number } }, to: string) {
        const text = bytes.get(file.path)!;
        bytes.delete(file.path);
        index.delete(file.path);
        file.path = to;
        bytes.set(to, text);
        index.set(to, file);
      },
    },
    fileManager: {
      async renameFile(file: { path: string; stat: { size: number; mtime: number; ctime: number } }, to: string) {
        await app.vault.rename(file, to);
      },
      async trashFile(file: { path: string }) {
        bytes.delete(file.path);
        index.delete(file.path);
      },
    },
  };
  const world = new World(107);
  const device = new Device(world, []);
  const bridge = createSignalBridge();
  let guard: Guard | undefined;
  const policy = protection(app as unknown as App, () => undefined, () => device.clock.now(), path => guard?.excluded(path) ?? true, false);
  await seed(path, "# Old\n");
  const filesCtrl = createObsidianFiles({
    app: app as unknown as App,
    clock: device.clock,
    signal: t.signal,
    emit: (sig, change) => { bridge.emit(sig, change); },
    protection: { check: policy.check, async keep() {} },
    desktop: false,
  });
  t.after(() => filesCtrl.dispose());
  const agent = contract({ id: "agent", name: { en: "Agent", zh: "智能体" }, uses: [agentEntry] });
  let entry!: AgentEntry;
  const modules: Module[] = [
    { of: agent, load: async () => ({ default: implement(agent, ctx => { entry = ctx.use(agentEntry); return {}; }) }) },
    bridge.module,
    { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: lifecycleModule, load: () => import("../../../src/modules/lifecycle/index.ts") },
  ];
  if (rule) {
    const access = contract({ id: "rule-test", name: { en: "Rule", zh: "规则" },
      gives: [give(pathRules, { id: "rule-test.check", feature: "lifecycle.preview-impact", data: {} })] });
    modules.push({ of: access, load: async () => ({ default: implement(access, () => ({ gives: { "rule-test.check": rule } })) }) });
  }
  const orbit = await world.finish(Orbit.open(device.host(), modules, {
    workspace: { kind: rule ? "team" : "solo", name: "Vault" },
    person: "ada",
    services: [offer(files, filesCtrl.provider)],
  }));
  t.after(() => world.finish(orbit.close()));
  await world.finish(orbit.part(guardModule.id).start());
  await world.finish(orbit.part(bridge.module.of.id).start());
  orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  await world.run();
  if (rule) await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  const agentRun = async (shared: boolean) => {
    await world.finish(orbit.part("agent").start());
    return entry.open({ from: orbit.me, agent: { id: "helper" }, signal: t.signal, bounds: () => ({ yes: true }), ...(!shared && { answer: { at: "own-chat" as const } }) });
  };
  const remove = (target: string) => { bytes.delete(target); index.delete(target); };
  return { world, orbit, filesCtrl, getGuard: () => guard, has: (path: string) => bytes.has(path), seed, remove, agentRun };
}

async function archive(t: TestContext, rule?: PathRule) {
  const vault = await createGuardedVault(t, rule);
  const { world, orbit, filesCtrl, getGuard, has } = vault;
  assert.equal(archiveFolder.normal, "Archive");
  assert.equal(getGuard()?.excluded(archived), true);
  await assert.rejects(filesCtrl.service.move(path, archived), { code: "forbidden" });
  await world.finish(orbit.me.call(ensureFile, { path }));
  const preview = (await world.finish(orbit.me.call(impact, { action: "archive", path }))).out;
  const { act, out: { tickets } } = await world.finish(orbit.me.call(archiveNote, { path, stamp: preview.stamp }, { expect: preview.expect }));
  await world.run();
  assert.ok(act);
  assert.equal(tickets.length, 1);
  const result = () => orbit.me.get(outcomes, tickets[0]!)?.state;
  assert.equal(result(), "applied");
  assert.equal(orbit.me.get(outcomes, tickets[0]!)?.destination, archived);
  assert.equal(has(archived), true);
  assert.equal(has(path), false);
  const restore = async (actor: Speaker = orbit.me) => {
    const { out: { stamp, expect } } = await world.finish(actor.call(impact, { action: "restore", path: archived }));
    const input = { path: archived, stamp };
    if (!actor.by.agent) return world.finish(actor.call(restoreNote, input, { expect }));
    const key = "restore-note";
    const { plan } = await world.finish(actor.call(restoreNote, input, { key, expect, dry: true }));
    assert.ok(plan);
    return world.finish(actor.call(restoreNote, input, { key, expect, plan: plan.seal, press: orbit.press(plan.seal) }));
  };
  const takeBack = () => world.finish(orbit.me.call(undo, { act }, { press: orbit.press() }));
  return { ...vault, restore, takeBack, result };
}

test("an explicit archive can move into Archive but an unasked move cannot take the note out", { tags: ["lifecycle.archive", "guard.excluded-folders"] }, async t => {
  const { filesCtrl, has } = await archive(t);
  await assert.rejects(filesCtrl.service.move(archived, path), { code: "forbidden" });
  for (const [module, localOperation] of [["lifecycle", "ops.undo"], ["lifecycle", "lifecycle.delete"], ["other", "lifecycle.restore"]] as const) {
    const files = filesCtrl.provider.for({ by: { person: "ada" }, module, localOperation, signal: t.signal });
    await assert.rejects(files.move(archived, path), { code: "forbidden" });
  }
  assert.equal(has(path), false);
  assert.equal(await filesCtrl.service.read(archived), "# Old\n");
});

for (const action of ["restore", "undo", "approved agent restore"] as const) {
  test(`${action} returns the original bytes from the default archive`, { tags: ["lifecycle.restore", "guard.excluded-folders"] }, async t => {
    const { world, filesCtrl, has, restore, takeBack, agentRun, result } = await archive(t);
    if (action === "undo") await takeBack();
    else await restore(action === "restore" ? undefined : await agentRun(false));
    await world.run();
    assert.equal(result(), "returned");
    assert.equal(has(archived), false);
    assert.equal(await filesCtrl.service.read(path), "# Old\n");
  });
}

test("a shared agent run does not gain access to the excluded archive from a local approval", { tags: ["lifecycle.restore", "guard.excluded-folders"] }, async t => {
  const { world, has, restore, agentRun } = await archive(t);
  await restore(await agentRun(true));
  await world.run();
  assert.equal(has(archived), true);
  assert.equal(has(path), false);
});

for (const action of ["restore", "undo"] as const) {
  test(`a team member without permission cannot use ${action} to take a note out of the archive`, { tags: ["lifecycle.restore", "guard.excluded-folders"] }, async t => {
    const { world, restore, takeBack, has } = await archive(t, (_by, action) =>
      action === "restore" ? { yes: false, code: "not-allowed", says: { en: "Locked", zh: "已锁定" } } : { yes: true });
    await assert.rejects(action === "undo" ? takeBack() : restore(), { code: "not-allowed" });
    await world.run();
    assert.equal(has(archived), true);
    assert.equal(has(path), false);
  });
}

test("the file menu offers archive or restore by what there is to bring back, and never both", { tags: ["lifecycle.archive", "lifecycle.restore"] }, async t => {
  const { linesOf } = await import("../../../src/ui/shell/ways.ts");
  const { ways: waysPoint } = await import("../../../src/kernel/index.ts");
  const { archiveDialog, deleteDialog, restoreDialog } = await import("../../../src/contracts/lifecycle.ts");
  const { world, orbit, has, seed, remove } = await createGuardedVault(t);
  await world.finish(orbit.part(lifecycleModule.id).start());
  let entries: readonly import("../../../src/ui/shell/ways.ts").AnyWay[] = [];
  orbit.me.items(waysPoint, items => { entries = items.filter(item => item.id === "lifecycle.archive-menu" || item.id === "lifecycle.restore-file"); });
  const offers = {
    orbit, dialogs: [archiveDialog, deleteDialog, restoreDialog].map(what => ({ module: "lifecycle", what })),
    open: async () => {},
  };
  const shown = (target: string) => linesOf(offers, entries, "file", { path: target }, async () => {}).map(line => line.id);
  assert.ok(has(path));
  assert.deepEqual(shown(path), ["lifecycle.archive-menu"]);

  await world.finish(orbit.me.call(ensureFile, { path }));
  const preview = (await world.finish(orbit.me.call(impact, { action: "archive", path }))).out;
  await world.finish(orbit.me.call(archiveNote, { path, stamp: preview.stamp }, { expect: preview.expect }));
  await world.run();
  assert.equal(has(archived), true);
  assert.deepEqual(shown(archived), ["lifecycle.restore-file"]);
  await seed(path, "# New launch\n");
  assert.deepEqual(shown(path), ["lifecycle.archive-menu"], "a new note at the old path of an archived one is archived, not restored");
  remove(path);

  const back = (await world.finish(orbit.me.call(impact, { action: "restore", path: archived }))).out;
  await world.finish(orbit.me.call(restoreNote, { path: archived, stamp: back.stamp }, { expect: back.expect }));
  await world.run();
  assert.equal(has(path), true);
  assert.deepEqual(shown(path), ["lifecycle.archive-menu"]);
});

import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { App } from "obsidian";
import { documentModule, ensureFile } from "../../../src/contracts/document.ts";
import { guardModule, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { archiveFolder, archiveNote, impact, lifecycleModule, outcomes } from "../../../src/contracts/lifecycle.ts";
import { files, offer, Orbit, updateSettings } from "../../../src/kernel/index.ts";
import { protection } from "../../../src/platform/host/protection.ts";
import { createObsidianFiles, createSignalBridge } from "../../../src/platform/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";

async function createGuardedVault(t: TestContext) {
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
  await seed("Plans/Old.md", "# Old\n");
  const filesCtrl = createObsidianFiles({
    app: app as unknown as App,
    clock: device.clock,
    signal: t.signal,
    emit: (sig, change) => { bridge.emit(sig, change); },
    protection: { check: policy.check, async keep() {} },
    desktop: false,
  });
  t.after(() => filesCtrl.dispose());
  const modules = [
    bridge.module,
    { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: lifecycleModule, load: () => import("../../../src/modules/lifecycle/index.ts") },
  ];
  const orbit = await world.finish(Orbit.open(device.host("ada"), modules, {
    workspace: { kind: "solo", name: "Solo" },
    person: "ada",
    services: [offer(files, filesCtrl.provider)],
  }));
  t.after(() => world.finish(orbit.close()));
  await world.finish(orbit.part(guardModule.id).start());
  await world.finish(orbit.part(bridge.module.of.id).start());
  orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  await world.run();
  return { world, orbit, filesCtrl, policy, getGuard: () => guard, has: (path: string) => bytes.has(path) };
}

test("core-107: lifecycle.archive moves a note into excluded Archive/ while unasked moves stay forbidden", { tags: ["lifecycle.archive", "guard.excluded-folders"] }, async t => {
  const { world, orbit, filesCtrl, getGuard, has } = await createGuardedVault(t);
  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [archiveFolder.id]: "Archive" } }));
  await world.run();
  const guard = getGuard();
  assert.ok(guard);
  assert.equal(guard.excluded("Archive/Plans/Old.md"), true);
  await assert.rejects(filesCtrl.service.move("Plans/Old.md", "Archive/Plans/Old.md"), { code: "forbidden" });
  await world.finish(orbit.me.call(ensureFile, { path: "Plans/Old.md" }));
  const preview = (await world.finish(orbit.me.call(impact, { action: "archive", path: "Plans/Old.md" }))).out;
  const { out: { tickets } } = await world.finish(orbit.me.call(archiveNote, { path: "Plans/Old.md", stamp: preview.stamp }, { expect: preview.expect }));
  await world.run();
  assert.equal(tickets.length, 1);
  const outcome = orbit.me.get(outcomes, tickets[0]!);
  assert.equal(outcome?.state, "applied");
  assert.equal(outcome?.destination, "Archive/Plans/Old.md");
  assert.equal(has("Archive/Plans/Old.md"), true);
  assert.equal(has("Plans/Old.md"), false);
});


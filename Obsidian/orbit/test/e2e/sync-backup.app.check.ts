import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createFakeObsidianSyncApp, sha256Hex } from "../platform/obsidian-sync/fake-app.ts";
import type { OrbitAppSession } from "./app.ts";
import { call, git, twoDevices, write } from "./git-devices.ts";
import { pastFirstPage } from "./hand.ts";

const path = "Plan.md";
const original = "# Plan\n\nTrain.\n\nFriday.\n";
const read = (device: OrbitAppSession, name = path) => readFile(join(device.vault, name), "utf8");

async function connect(device: OrbitAppSession) {
  const { exceptionDetails } = await device.host.cdp!.send("Runtime.evaluate", {
    expression: `window.syncFixture = (${createFakeObsidianSyncApp})({ version: 1, allowTypes: ["unsupported"] }); void 0`,
  }) as { exceptionDetails?: unknown };
  assert.equal(exceptionDetails, undefined);
  await device.host.eval(async () => {
    const { app, syncFixture } = window as any, { plugins } = app;
    const previous = plugins.plugins.orbit;
    await previous.running.orbit.still();
    await plugins.disablePlugin("orbit");
    await previous.close();
    app.internalPlugins.plugins.sync = syncFixture.syncPluginWrapper;
    await plugins.enablePlugin("orbit");
    await plugins.plugins.orbit.ready;
  });
  await pastFirstPage(device);
  assert.deepEqual((await call(device, "sync.status")).by, ["obsidian-sync"]);
}

async function deliver(from: OrbitAppSession, to: OrbitAppSession, name: string) {
  const words = await read(from, name);
  await write(to, name, words);
  for (const device of [from, to]) {
    await device.host.eval((path: string, text: string, hash: string, device: string) => {
      const sync = (window as any).syncFixture;
      sync.pushServerFile(path, text, { hash, device });
      sync.putLocalFile(path, text, { hash });
      sync.emit("status-change");
    }, name, words, sha256Hex(words), from.name);
  }
}

async function approve(device: OrbitAppSession) {
  await call(device, "config.update", { set: { "git.backup": true }, for: "device" });
  const { backup } = await call(device, "git.review");
  assert.ok(backup, device.name + " can review a backup");
  assert.equal((await call(device, "git.confirm-backup", { version: backup.version }, true)).accepted, true);
}

async function backUp(device: OrbitAppSession, server: string) {
  const status = await call(device, "git.backup-now");
  assert.match(status.branch ?? "", /^orbit\/device\//, JSON.stringify(status));
  assert.equal(status.separate, true);
  assert.equal(await git(server, "show", status.branch + ":" + path), (await read(device)).trim());
  return status.branch as string;
}

await twoDevices({ [path]: original }, true, async (ann, ben, _, server) => {
  const devices = [ann, ben];
  await Promise.all(devices.map(connect));
  await Promise.all(devices.map(approve));
  const a = original.replace("Train.", "Bus.");
  await write(ann, path, a);
  const left = await backUp(ann, server);
  assert.equal(await read(ben), original);
  await deliver(ann, ben, path);
  const both = (await read(ben)).replace("Friday.", "Monday.");
  await write(ben, path, both);
  const right = await backUp(ben, server);
  assert.notEqual(left, right);
  assert.equal(await read(ann), a);
  await deliver(ben, ann, path);
  for (const device of devices) {
    assert.equal(await read(device), "# Plan\n\nBus.\n\nMonday.\n");
    await backUp(device, server);
    assert.deepEqual((await call(device, "sync.status")).by, ["obsidian-sync"]);
    assert.deepEqual(device.host.consoleErrors.filter(line => /orbit/i.test(line)), []);
  }
  assert.equal(await git(server, "show", "main:" + path), original.trim());
  console.log("Only Sync delivered edits; both device backups contain both changes.");
});

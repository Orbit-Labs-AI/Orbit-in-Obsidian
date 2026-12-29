import { strict as assert } from "node:assert";
import fs, { cp, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Orbit } from "../../../src/kernel/index.ts";
import { computer } from "../../../src/platform/desktop/disk.ts";
import { device, hash, random } from "../../../src/platform/host/device.ts";
import { type Disk } from "../../../src/platform/host/disk.ts";
import { kernel, type Host } from "../../../src/platform/host/kernel.ts";
import { register } from "../../../src/platform/host/location.ts";
import { offline } from "../../../src/platform/host/storage.ts";
import { Time } from "../../kernel/store/disk.ts";
import { changeTask, createTask, tasks } from "../../kit/world/contracts/tasks.ts";
import { modules } from "../../kit/world/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";

function memoryProfile() {
  const db = new Map<string, unknown>();
  return (prefix: string) => ({
    async read(keys: readonly string[]) {
      const result = new Map<string, unknown>();
      for (const key of keys) if (db.has(prefix + "/" + key)) result.set(key, structuredClone(db.get(prefix + "/" + key)));
      return result;
    },
    async write(put: ReadonlyMap<string, unknown>, remove: readonly string[] = []) {
      for (const key of remove) db.delete(prefix + "/" + key);
      for (const [key, value] of put) db.set(prefix + "/" + key, structuredClone(value));
    },
    async keys(start: string) {
      const full = prefix + "/" + start;
      return [...db.keys()].filter(key => key.startsWith(full)).map(key => key.slice(prefix.length + 1));
    },
  });
}

async function runRestoreScenario(t: TestContext, options: { inPlace: boolean; reuseInode?: boolean }) {
  const { inPlace, reuseInode = false } = options;
  const root = await mkdtemp(join(tmpdir(), "orbit-restore-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const vault = join(root, "Vault"), backup = join(root, "Backup");
  await mkdir(vault, { recursive: true });
  const originalStat = await stat(vault, { bigint: true });
  let forcedBirth = originalStat.birthtimeNs > 0n ? originalStat.birthtimeNs : 1_000_000_000_000_000_000n;
  if (reuseInode) {
    const realStat = fs.stat;
    fs.stat = (async (target: Parameters<typeof fs.stat>[0], opts?: Parameters<typeof fs.stat>[1]) => {
      const info = await realStat(target, opts as never);
      if (opts && typeof opts === "object" && "bigint" in opts && opts.bigint && String(target) === vault) {
        return Object.assign(Object.create(Object.getPrototypeOf(info)), info, { dev: originalStat.dev, ino: originalStat.ino, birthtimeNs: forcedBirth });
      }
      return info;
    }) as typeof fs.stat;
    syncBuiltinESMExports();
    t.after(() => { fs.stat = realStat; syncBuiltinESMExports(); });
  }
  const storeFor = memoryProfile(), signal = new AbortController().signal, clock = new Time();

  async function openVault(path: string, profile = storeFor) {
    const files = computer(path);
    const reg = await register(profile("folders"), { folder: path, number: await files.number() }, await files.devices(), signal, files.read);
    const local = profile(reg.image);
    const identity = await device(local);
    await reg.remember(identity.id);
    const disk: Disk = {
      ...files,
      watch() {},
      async write(name, text) {
        await files.write(name, text);
        await reg.written(name, text);
      },
    };
    const host: Host = { random, hash, local, ...offline(disk), device: identity, clock, lacks: null, form: "computer" };
    const orbit = await Orbit.open(kernel(host), modules, new Device(new World(), modules).setup());
    await orbit.settled;
    await orbit.store.load(tasks);
    return { orbit, local, reg, deviceId: identity.id, key: identity.key };
  }

  const first = await openVault(vault);
  const made = await first.orbit.me.call(createTask, { title: "Before backup" });
  await first.local.write(new Map([["draft/note", "keep draft"]]));
  await first.orbit.store.saveNow();
  await first.orbit.close();

  await cp(vault, backup, { recursive: true });

  const second = await openVault(vault);
  await second.orbit.me.call(changeTask, { id: made.out.id, title: "After backup" });
  await second.orbit.store.saveNow();
  await second.orbit.close();

  await rm(inPlace ? join(vault, "Orbit") : vault, { recursive: true, force: true });
  await cp(backup, vault, { recursive: true });
  if (reuseInode) {
    const realRestored = await fs.lstat(vault, { bigint: true });
    forcedBirth = realRestored.birthtimeNs > 0n && realRestored.birthtimeNs !== forcedBirth
      ? realRestored.birthtimeNs
      : forcedBirth + 1_000_000n;
  }
  if (!inPlace) {
    const prompted = await openVault(vault);
    assert.equal(prompted.reg.offer?.samePath, true);
    await prompted.orbit.close();
    assert.equal(await prompted.reg.offer!.accept(), true);
  }
  const restored = await openVault(vault);
  assert.equal(restored.orbit.me.get(tasks, made.out.id)?.title, "Before backup");
  const draft = (await restored.local.read(["draft/note"])).get("draft/note");
  await restored.orbit.me.call(changeTask, { id: made.out.id, title: "New edit after restore" });
  const warmTitle = restored.orbit.me.get(tasks, made.out.id)?.title;
  await restored.orbit.close();

  const cold = await openVault(vault, memoryProfile());
  const coldTitle = cold.orbit.me.get(tasks, made.out.id)?.title;
  const coldMissing = (await cold.orbit.health()).missing;
  await cold.orbit.close();

  assert.equal(draft, "keep draft");
  assert.equal(restored.deviceId, first.deviceId);
  assert.equal(restored.key, first.key);
  assert.equal(warmTitle, "New edit after restore");
  assert.equal(coldTitle, "New edit after restore");
  assert.deepEqual(coldMissing, []);
}

for (const inPlace of [false, true]) {
  test(`restoring a vault keeps drafts and key without poisoning later edits (in place: ${inPlace})`, t => runRestoreScenario(t, { inPlace }));
}

test("restoring a vault over a reused inode still asks and keeps drafts and key without poisoning later edits", t =>
  runRestoreScenario(t, { inPlace: false, reuseInode: true }));

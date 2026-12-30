import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  collection, contract, flag, implement, key, maybe, offer, operation, Orbit, privateFile, Refusal, shape, text, writes,
  type Host as KernelHost, type Module,
} from "../../../src/kernel/index.ts";
import { privateFiles, type PrivateFiles } from "../../../src/contracts/services.ts";
import { computer } from "../../../src/platform/desktop/disk.ts";
import { provePrivateFolder } from "../../../src/platform/desktop/git/private.ts";
import { phone } from "../../../src/platform/host/disk.ts";
import { device, hash, random } from "../../../src/platform/host/device.ts";
import { kernel, type Host } from "../../../src/platform/host/kernel.ts";
import type { Local } from "../../../src/platform/host/local.ts";
import { guarded, offline } from "../../../src/platform/host/storage.ts";
import { createPrivateFiles } from "../../../src/platform/services/private-files.ts";
import { Time } from "../../kernel/store/disk.ts";

function memoryLocal(): Local {
  const map = new Map<string, unknown>();
  return {
    async read(keys) { return new Map(keys.filter(k => map.has(k)).map(k => [k, map.get(k)])); },
    async keys(prefix) { return [...map.keys()].filter(k => k.startsWith(prefix)); },
    async write(put, remove = []) {
      for (const k of remove) map.delete(k);
      for (const [k, v] of put) map.set(k, v);
    },
  };
}

const notes = collection({
  id: "attach.notes",
  key: { id: key("note") },
  fields: { title: text(200), file: maybe(privateFile()) },
  shownAs: "title",
  feature: "attach.save",
});
const save = operation({
  id: "attach.save",
  name: { en: "Save", zh: "保存" },
  what: { en: "Save", zh: "保存" },
  feature: "attach.save",
  does: "write",
  agent: "may",
  says: input => input.title,
  input: shape({ title: text(200), file: maybe(privateFile()), secret: flag() }),
  output: key("note"),
  writes: [writes(notes, { create: true })],
});
const attachContract = contract({
  id: "attach",
  name: { en: "Attach", zh: "附件" },
  collections: [notes],
  uses: [privateFiles],
  operations: { save },
});

function attachModule(capture: (svc: PrivateFiles) => void): Module {
  return {
    of: attachContract,
    load: async () => ({
      default: implement(attachContract, context => {
        capture(context.use(privateFiles));
        return {
          operations: {
            save(tx, { title, file, secret }) {
              return tx.create(notes, { title, ...(file !== undefined && { file }) }, { private: secret });
            },
          },
        };
      }),
    }),
  };
}

test("computer() stores real Orbit-Ob/private/files/<hash>.bin files and real Git team vaults leave zero trace in Git", { tags: ["store.atomic-staging"] }, async t => {
  const root = await mkdtemp(join(tmpdir(), "orbit-pf-git-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = {
    text(args: string[], { ok = [0] }: { ok?: number[] } = {}) {
      return new Promise<string>((resolve, reject) => {
        execFile("git", ["-c", "user.name=Writer", "-c", "user.email=writer@example.invalid", "-c", "core.hooksPath=/dev/null", ...args],
          { cwd: root, timeout: 5_000, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } },
          (error, stdout) => error && !ok.includes(Number(error.code)) ? reject(error) : resolve(stdout.trimEnd()));
      });
    },
  };
  await git.text(["init", "-b", "main", root]);
  await writeFile(join(root, "README.md"), "# Team vault\n");
  await git.text(["add", "README.md"]);
  await git.text(["commit", "-m", "Init"]);

  const local = memoryLocal();
  const files = computer(root);
  const host: Host = {
    local,
    ...offline({ ...files, watch() {} }, () => "git"),
    device: await device(local),
    person: { id: "ann", name: "Ann" },
    clock: new Time(),
    lacks: null,
    form: "computer",
    hash,
    random,
    privacy: { git: () => provePrivateFolder(git), tell() {} },
  };
  let svc!: PrivateFiles;
  let orbit!: Orbit;
  orbit = await Orbit.open(kernel(host), [attachModule(s => { svc = s; })], {
    person: "ann",
    workspace: { kind: "team", name: "Team" },
    services: [offer(privateFiles, createPrivateFiles(() => orbit?.store))],
  });
  await orbit.caughtUp();
  await orbit.part("attach").start();
  assert.equal(svc.reach, "this-device");

  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  await assert.rejects(svc.put(bytes), (error: unknown) => {
    assert.ok(error instanceof Refusal && error.code === "private");
    assert.match(error.says.en, /Update Orbit \.gitignore rules/);
    assert.match(error.says.zh, /更新 \.gitignore 中的 Orbit 规则/);
    return true;
  });

  await writeFile(join(root, ".gitignore"), "/Orbit-Ob/private/\n/Orbit/private/\n");
  await git.text(["add", ".gitignore"]);
  await git.text(["commit", "-m", "Exclude Orbit-Ob/private"]);
  const name = await svc.put(bytes);
  await orbit.me.call(save, { title: "Private screenshot", file: name, secret: true });

  const diskFile = join(root, "Orbit-Ob", "private", "files", name + ".bin");
  assert.deepEqual(new Uint8Array(await readFile(diskFile)), bytes);
  assert.deepEqual(await svc.get(name), bytes);
  assert.equal(await git.text(["status", "--porcelain"]), "");
  assert.equal(await git.text(["ls-files", "--", "Orbit-Ob/private"]), "");
  assert.equal(await git.text(["rev-list", "--all", "--", "Orbit-Ob/private"]), "");

  await writeFile(diskFile, new Uint8Array([9, 9, 9]));
  assert.equal(await svc.get(name), undefined);
  const health = await orbit.health();
  assert.ok(health.aside.some(item => item.path === "private/files/" + name + ".bin" && item.why === "altered"));
  await orbit.close();
});

test("phone() reads and writes binary private files atomically over Obsidian DataAdapter and maps ENOSPC through guarded()", { tags: ["store.atomic-staging"] }, async t => {
  const dirs = new Set<string>();
  const textFiles = new Map<string, string>();
  const binFiles = new Map<string, { data: ArrayBuffer; mtime: number }>();
  let failBinaryWrite = false;
  let failRename = false;
  let now = Date.UTC(2026, 0, 1);

  const adapter = {
    async stat(path: string) {
      if (dirs.has(path)) return { type: "folder" as const, size: 0, mtime: now, ctime: now };
      if (binFiles.has(path)) return { type: "file" as const, size: binFiles.get(path)!.data.byteLength, mtime: binFiles.get(path)!.mtime, ctime: now };
      if (textFiles.has(path)) return { type: "file" as const, size: textFiles.get(path)!.length, mtime: now, ctime: now };
      return null;
    },
    async list(dir: string) {
      const within = (p: string) => p.slice(0, p.lastIndexOf("/")) === dir;
      return {
        files: [...new Set([...textFiles.keys(), ...binFiles.keys()])].filter(within),
        folders: [...dirs].filter(within),
      };
    },
    async mkdir(dir: string) { dirs.add(dir); },
    async read(path: string) {
      if (!textFiles.has(path)) throw new Error("ENOENT");
      return textFiles.get(path)!;
    },
    async write(path: string, data: string) { textFiles.set(path, data); },
    async readBinary(path: string) {
      const entry = binFiles.get(path);
      if (!entry) throw new Error("ENOENT");
      return entry.data.slice(0);
    },
    async writeBinary(path: string, data: ArrayBuffer) {
      if (failBinaryWrite) throw Object.assign(new Error("ENOSPC: disk full"), { code: "ENOSPC" });
      binFiles.set(path, { data: data.slice(0), mtime: now });
    },
    async rename(from: string, to: string) {
      if (failRename) throw Object.assign(new Error("ENOSPC: rename failed"), { code: "ENOSPC" });
      if (binFiles.has(from)) {
        binFiles.set(to, binFiles.get(from)!);
        binFiles.delete(from);
      } else if (textFiles.has(from)) {
        textFiles.set(to, textFiles.get(from)!);
        textFiles.delete(from);
      }
    },
    async remove(path: string) {
      textFiles.delete(path);
      binFiles.delete(path);
    },
  };

  const told: string[] = [];
  const rawStorage = phone(adapter);
  const safeStorage = guarded(rawStorage, () => true, w => told.push(w.en));
  const local = memoryLocal();
  const clock = new Time();
  const host: Host = {
    local,
    ...offline({ ...safeStorage, watch() {} }, () => "obsidian-sync"),
    device: await device(local),
    person: { id: "ann", name: "Ann" },
    clock,
    lacks: null,
    form: "phone",
    hash,
    random,
    privacy: { tell: w => told.push(w.en) },
  };
  let svc!: PrivateFiles;
  let orbit!: Orbit;
  orbit = await Orbit.open(kernel(host), [attachModule(s => { svc = s; })], {
    person: "ann",
    workspace: { kind: "solo", name: "" },
    services: [offer(privateFiles, createPrivateFiles(() => orbit?.store))],
  });
  await orbit.caughtUp();
  await orbit.part("attach").start();
  assert.equal(svc.reach, "my-devices");

  const outer = new Uint8Array([99, 99, 10, 20, 30, 40, 99]);
  const payload = outer.subarray(2, 6);
  const name = await svc.put(payload);
  assert.ok(binFiles.has("Orbit-Ob/private/files/" + name + ".bin"));
  assert.equal(binFiles.get("Orbit-Ob/private/files/" + name + ".bin")!.data.byteLength, 4);
  assert.deepEqual(await svc.get(name), new Uint8Array([10, 20, 30, 40]));

  failBinaryWrite = true;
  await assert.rejects(svc.put(new Uint8Array([5, 6, 7])), (error: unknown) => {
    assert.ok(error instanceof Refusal && error.code === "full");
    return true;
  });
  failBinaryWrite = false;
  assert.equal([...binFiles.keys()].filter(k => k.includes(".part")).length, 0);

  const existingPath = "private/files/" + name + ".bin";
  failRename = true;
  await assert.rejects(rawStorage.writeBytes!(existingPath, new Uint8Array([1, 1, 1])), /ENOSPC/);
  failRename = false;
  assert.deepEqual(await svc.get(name), new Uint8Array([10, 20, 30, 40]));

  await t.test("Refreshing a still-referenced attachment on a phone never risks the readable copy", async () => {
    const bytes = new Uint8Array([3, 4, 5]);
    const file = await svc.put(bytes);
    await orbit.me.call(save, { title: "Field notes", secret: true, file });
    const path = "private/files/" + file + ".bin", target = "Orbit-Ob/" + path;
    clock.advance(26 * 86_400_000);
    now = clock.now();
    const rename = adapter.rename;
    let replacements = 0;
    adapter.rename = async (from, to) => {
      await rename(from, to);
      if (to === target && from.endsWith(".part")) {
        replacements++;
        binFiles.set(to, { data: new ArrayBuffer(0), mtime: now });
      }
    };
    try {
      assert.equal(await svc.put(bytes), file);
      assert.deepEqual(await svc.get(file), bytes);
      assert.equal(replacements, 0);
    } finally { adapter.rename = rename; }
  });

  await t.test("A resolved rename that leaves an empty binary restores the previous phone file", async () => {
    const path = "private/files/" + name + ".bin";
    const rename = adapter.rename;
    adapter.rename = async (from, to) => {
      await rename(from, to);
      if (to === "Orbit-Ob/" + path && from.endsWith(".part")) binFiles.set(to, { data: new ArrayBuffer(0), mtime: now });
    };
    try {
      await assert.rejects(rawStorage.writeBytes!(path, new Uint8Array([1, 2, 3])));
      assert.deepEqual(await svc.get(name), payload);
      assert.ok(![...binFiles.keys()].some(key => key.includes(".old.") || key.endsWith(".part")));
    } finally { adapter.rename = rename; }
  });

  for (const after of ["displacement", "installation"]) {
    await t.test("A phone restores the original if rename reports failure after " + after, async () => {
      const original = new TextEncoder().encode(after);
      const saved = await svc.put(original);
      const path = "private/files/" + saved + ".bin", target = "Orbit-Ob/" + path;
      const rename = adapter.rename;
      adapter.rename = async (from, to) => {
        await rename(from, to);
        if (after === "displacement" ? from === target : from.endsWith(".part")) throw new Error("rename interrupted");
      };
      try {
        await assert.rejects(rawStorage.writeBytes!(path, new Uint8Array([1, 2, 3])), /rename interrupted/);
        assert.deepEqual(await svc.get(saved), original);
        assert.ok(![...binFiles.keys()].some(key => key.includes(".old.") || key.endsWith(".part")));
      } finally { adapter.rename = rename; }
    });
  }

  const teamHost: KernelHost = kernel({ ...host, local: memoryLocal() });
  let teamSvc!: PrivateFiles;
  let teamOrbit!: Orbit;
  teamOrbit = await Orbit.open(teamHost, [attachModule(s => { teamSvc = s; })], {
    person: "ann",
    workspace: { kind: "team", name: "Team" },
    services: [offer(privateFiles, createPrivateFiles(() => teamOrbit?.store))],
  });
  await teamOrbit.caughtUp();
  await teamOrbit.part("attach").start();
  assert.equal(teamSvc.reach, "this-device");
  const teamBytes = new Uint8Array([7, 8, 9, 10]);
  const teamName = await teamSvc.put(teamBytes);
  assert.equal(binFiles.has("Orbit-Ob/private/files/" + teamName + ".bin"), false);
  assert.deepEqual(await teamSvc.get(teamName), teamBytes);

  await orbit.close();
  await teamOrbit.close();
});

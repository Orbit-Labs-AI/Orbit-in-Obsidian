import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import fs, { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { computer } from "../../../src/platform/desktop/disk.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { partial } from "../../../src/platform/host/disk.ts";

async function vault(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "orbit-vault-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  return { root, disk: computer(root) };
}

test("only content-addressed private bytes migrate, without following links or refreshing an existing copy", { tags: ["store.locate-folder"] }, async t => {
  const { root, disk } = await vault(t), local = projection();
  const bytes = new Uint8Array([0, 255, 32, 194, 0]), name = createHash("sha256").update(bytes).digest("hex") + ".bin";
  const dir = join(root, "Orbit/private/files"), other = "f".repeat(64) + ".bin";
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, name), bytes);
  await writeFile(join(dir, other), "not an attachment");
  if (process.platform !== "win32") await symlink(join(dir, name), join(dir, "e".repeat(64) + ".bin"));
  const run = () => disk.migrateRoot(local, () => assert.fail("unexpected conflict"), () => {}, () => true);
  await run();
  assert.deepEqual(await readdir(join(root, "Orbit-Ob/private/files")), [name]);
  assert.deepEqual(new Uint8Array(await readFile(join(dir, name))), bytes);
  assert.deepEqual(await disk.readBytes!("private/files/" + name), bytes);
  await disk.remove("private/files/" + name);
  await run();
  assert.equal(await disk.readBytes!("private/files/" + name), undefined);
});

test("a completed write is a whole UTF-8 file; a crash leaves no visible fragment", { tags: ["host.atomic-write"] }, async t => {
  const { root, disk } = await vault(t);
  assert.equal(disk.keeps, process.platform === "win32" ? "app" : "power");
  assert.equal(await disk.read("log/missing.jsonl"), undefined);
  assert.deepEqual(await disk.list("log"), []);
  const path = "log/device/one.jsonl";
  const text = "你好🌻\n";
  await disk.write(path, text);
  const dir = join(root, "Orbit-Ob/log/device");
  assert.deepEqual(await readdir(dir), ["one.jsonl"]);
  assert.equal(await readFile(join(dir, "one.jsonl"), "utf8"), text);
  await writeFile(join(dir, ".unpublished.part"), "cut");
  const abandoned = partial();
  await writeFile(join(dir, abandoned), "cut");
  const after = computer(root);
  const elsewhere = join(root, "Orbit-Ob", partial());
  await writeFile(elsewhere, "cut");
  await utimes(elsewhere, 1, 1);
  await after.list("log", 2_000);
  assert.ok((await readdir(dir)).includes(abandoned));
  await assert.rejects(readFile(elsewhere), { code: "ENOENT" });
  await utimes(join(dir, abandoned), 1, 1);
  const entries = await after.list("log", 2_000);
  assert.deepEqual((await readdir(dir)).sort(), [".unpublished.part", "one.jsonl"]);
  assert.deepEqual(entries.map(e => [e.path, e.bytes, e.changed > 0]), [[path, Buffer.byteLength(text), true]]);
  assert.equal(await after.read(path), text);
  await after.remove(path);
  assert.deepEqual(await disk.list("log"), []);
});

test("do not follow a link or accept a path outside Orbit, even for a read or a removal", { tags: ["host.safe-path"] }, async t => {
  const { root, disk } = await vault(t);
  await mkdir(join(root, "Orbit-Ob"));
  await writeFile(join(root, "note.md"), "keep");
  await symlink(root, join(root, "Orbit-Ob/leak"), "dir");
  await symlink(join(root, "note.md"), join(root, "Orbit-Ob/note.md"), "file");
  for (const path of ["../note.md", "dir/../../note.md", "/note.md", "..\\note.md", "leak/note.md", "note.md"]) {
    await assert.rejects(disk.read(path));
    await assert.rejects(disk.write(path, "overwrite"));
    await assert.rejects(disk.remove(path));
  }
  assert.equal(await readFile(join(root, "note.md"), "utf8"), "keep");
});

test("a failed replacement leaves the old entry intact, cleans up and rejects", async t => {
  const { root, disk } = await vault(t);
  await mkdir(join(root, "Orbit-Ob/old"), { recursive: true });
  await assert.rejects(disk.write("old", "new"));
  assert.deepEqual(await readdir(join(root, "Orbit-Ob")), ["old"]);
});

test("folder identity includes birthtimeNs when known and omits it when unavailable", async t => {
  const { root, disk } = await vault(t);
  const real = await stat(root, { bigint: true });
  if (real.birthtimeNs > 0n) {
    assert.equal(await disk.number(), `${real.dev}:${real.ino}:${real.birthtimeNs}`);
  }
  const origStat = fs.stat;
  let injected = { dev: 2049n, ino: 77n, birthtimeNs: 9001n };
  fs.stat = (async (target: Parameters<typeof fs.stat>[0], opts?: Parameters<typeof fs.stat>[1]) => {
    const info = await origStat(target, opts as never);
    if (opts && typeof opts === "object" && "bigint" in opts && opts.bigint && String(target) === root) {
      return Object.assign(Object.create(Object.getPrototypeOf(info)), info, injected);
    }
    return info;
  }) as typeof fs.stat;
  syncBuiltinESMExports();
  t.after(() => { fs.stat = origStat; syncBuiltinESMExports(); });
  assert.equal(await disk.number(), "2049:77:9001");
  injected = { dev: 2049n, ino: 77n, birthtimeNs: 9002n };
  assert.equal(await disk.number(), "2049:77:9002");
  injected = { dev: 2049n, ino: 77n, birthtimeNs: 0n };
  assert.equal(await disk.number(), "2049:77");
  injected = { dev: 0n, ino: 77n, birthtimeNs: 9001n };
  assert.equal(await disk.number(), "");
});

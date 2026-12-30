import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import fs, { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { computer } from "../../../src/platform/desktop/disk.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { replaceFile } from "../../../src/platform/desktop/replace-file.ts";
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

const fault = (code: string) => Object.assign(new Error(code), { code });
const sharing = ["EBUSY", "EPERM", "EACCES", "EBUSY"];
const delays = [50, 150, 400, 900];

function retries(during?: () => void | Promise<void>) {
  const waits: number[] = [], stop = new AbortController();
  return {
    waits, stop, signal: stop.signal,
    async wait(ms: number) { waits.push(ms); await during?.(); },
  };
}

test("when Word releases an export only the rename is retried, not its staged write", { tags: ["host.atomic-write"] }, async t => {
  const { root } = await vault(t), file = join(root, "中文.docx"), control = retries();
  let opens = 0, attempts = 0;
  const files = {
    ...fs,
    open: async (target: string, flags: string, mode: number) => { opens++; return fs.open(target, flags, mode); },
    async rename(from: string, to: string) {
      const code = sharing[attempts++];
      if (code) throw fault(code);
      await fs.rename(from, to);
    },
  };
  await replaceFile(file, new TextEncoder().encode("新稿"), files, control);
  assert.deepEqual(control.waits, delays);
  assert.deepEqual([opens, attempts], [1, 5]);
  assert.equal(await readFile(file, "utf8"), "新稿");
});

test("a staged save rechecks the destination after waiting for the workspace", { tags: ["store.atomic-staging"] }, async t => {
  const { root } = await vault(t), file = join(root, "first.jsonl");
  await writeFile(file, "before");
  let staged = false, waited = false;
  const confirm = Object.assign(() => {}, {
    pending() {
      if (!staged || waited) return;
      waited = true;
      return writeFile(file, "another writer");
    },
  });
  await assert.rejects(replaceFile(file, Uint8Array.of(42), {
    ...fs,
    async open(target, flags, mode) {
      const handle = await fs.open(target, flags, mode);
      staged = true;
      return handle;
    },
  }, { confirm }), /file changed during the save/);
  assert.equal(await readFile(file, "utf8"), "another writer");
  assert.deepEqual(await readdir(root), ["first.jsonl"]);
});

test("an edit in another program wins while the export is waiting", { tags: ["host.atomic-write"] }, async t => {
  const { root } = await vault(t), file = join(root, "kept.pdf");
  await writeFile(file, "previous");
  const control = retries(() => writeFile(file, "external revision"));
  let attempts = 0;
  await assert.rejects(replaceFile(file, Uint8Array.of(42), {
    ...fs, async rename(from, to) {
      if (!attempts++) throw fault("EBUSY");
      await fs.rename(from, to);
    },
  }, control));
  assert.equal(attempts, 1);
  assert.equal(await readFile(file, "utf8"), "external revision");
  assert.deepEqual(await readdir(root), ["kept.pdf"]);
});

test("cancellation ends a sharing retry, while an unknown result never restarts the export", { tags: ["host.atomic-write"] }, async t => {
  const { root } = await vault(t), file = join(root, "kept.docx");
  await writeFile(file, "old");
  for (const code of ["EACCES", "EIO"]) {
    const control = retries(() => control.stop.abort());
    let attempts = 0;
    await assert.rejects(replaceFile(file, Uint8Array.of(42), {
      ...fs, async rename() { attempts++; throw fault(code); },
    }, control), code === "EIO" ? { code } : { name: "AbortError" });
    assert.deepEqual(control.waits, code === "EIO" ? [] : [50]);
    assert.equal(attempts, 1);
    assert.equal(await readFile(file, "utf8"), "old");
    assert.deepEqual(await readdir(root), ["kept.docx"]);
  }
});

test("a refused rename is not replayed when the original was actually published", { tags: ["store.atomic-staging"] }, async t => {
  const { root } = await vault(t), file = join(root, "complete"), control = retries();
  let attempts = 0;
  await replaceFile(file, Uint8Array.of(65), {
    ...fs, async rename(from, to) { attempts++; await fs.rename(from, to); throw fault("EBUSY"); },
  }, control);
  assert.equal(await readFile(file, "utf8"), "A");
  assert.equal(attempts, 1);
  assert.deepEqual(control.waits, []);
});

function interfere(t: TestContext, fail: (step: "rename" | "unlink") => boolean) {
  const { rename, unlink } = fs;
  fs.rename = async (from, to) => {
    if (fail("rename")) throw fault("EBUSY");
    await rename(from, to);
  };
  fs.unlink = async file => {
    if (fail("unlink")) throw fault("EPERM");
    await unlink(file);
  };
  syncBuiltinESMExports();
  t.after(() => { Object.assign(fs, { rename, unlink }); syncBuiltinESMExports(); });
}

test("a record held through all rename and unlink attempts stays untouched", { tags: ["host.atomic-write", "store.atomic-staging"] }, async t => {
  const { root, disk } = await vault(t);
  await disk.write("one", "old");
  let held = "rename";
  interfere(t, step => step === held);
  const control = retries(), store = computer(root, undefined, control);
  await assert.rejects(store.write("one", "new"), { code: "EBUSY" });
  assert.deepEqual(control.waits, delays);
  held = "unlink";
  control.waits.length = 0;
  await assert.rejects(store.remove("one"), { code: "EPERM" });
  assert.deepEqual(control.waits, delays);
  assert.equal(await disk.read("one"), "old");
  assert.deepEqual(await readdir(join(root, "Orbit-Ob")), ["one"]);
});

test("loss of ownership while waiting stops publication and removal", { tags: ["store.atomic-staging"] }, async t => {
  const { root, disk } = await vault(t);
  await disk.write("one", "old");
  let owns = true;
  const confirm = () => { if (!owns) throw new Error("no longer the owner"); };
  interfere(t, () => owns);
  const store = computer(root, undefined, retries(() => { owns = false; }));
  await assert.rejects(store.write("one", "new", confirm), /no longer the owner/);
  owns = true;
  await assert.rejects(store.remove("one", confirm), /no longer the owner/);
  assert.equal(await disk.read("one"), "old");
  assert.deepEqual(await readdir(join(root, "Orbit-Ob")), ["one"]);
});

test("a different record at the same name cannot be removed on a retry", { tags: ["store.atomic-staging"] }, async t => {
  const { root, disk } = await vault(t), file = join(root, "Orbit-Ob", "one");
  await disk.write("one", "old");
  let held = true;
  interfere(t, step => step === "unlink" && held);
  const store = computer(root, undefined, retries(async () => {
    held = false;
    await writeFile(file, "a later edit");
  }));
  await assert.rejects(store.remove("one"));
  assert.equal(await disk.read("one"), "a later edit");
});

test("an export cannot publish or erase a staging file replaced by another writer", { tags: ["host.atomic-write"] }, async t => {
  const { root } = await vault(t), target = join(root, "paper.pdf");
  await writeFile(target, "original");
  let stage = "";
  const control = retries(async () => {
    await fs.unlink(stage);
    await writeFile(stage, "someone else's work");
  });
  await assert.rejects(replaceFile(target, Uint8Array.of(42), {
    ...fs, async rename(from) { stage = from; throw fault("EBUSY"); },
  }, control));
  assert.equal(await readFile(target, "utf8"), "original");
  assert.equal(await readFile(stage, "utf8"), "someone else's work");
});

test("an unlink that completed before the error is not repeated", { tags: ["store.atomic-staging"] }, async t => {
  const { root, disk } = await vault(t), control = retries(), unlink = fs.unlink;
  await disk.write("one", "old");
  let calls = 0;
  fs.unlink = async file => { calls++; await unlink(file); throw fault("EBUSY"); };
  syncBuiltinESMExports();
  t.after(() => { fs.unlink = unlink; syncBuiltinESMExports(); });
  await computer(root, undefined, control).remove("one");
  assert.equal(calls, 1);
  assert.deepEqual(control.waits, []);
  assert.equal(await disk.read("one"), undefined);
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

test("replaceFile retries transient access(W_OK) holds and preserves original abort/error during temp cleanup", { tags: ["host.atomic-write", "store.atomic-staging"] }, async t => {
  const { root } = await vault(t), target = join(root, "note.md");
  await writeFile(target, "before");

  let accessCalls = 0;
  await replaceFile(target, new TextEncoder().encode("after"), {
    ...fs,
    async access() {
      accessCalls++;
      if (accessCalls === 1) throw fault("EBUSY");
    },
  }, { wait: async () => {} });
  assert.equal(accessCalls, 2);
  assert.equal(await readFile(target, "utf8"), "after");

  const ac = new AbortController();
  let unlinkTries = 0;
  await assert.rejects(replaceFile(target, new TextEncoder().encode("after2"), {
    ...fs,
    async rename() { ac.abort(); throw fault("EBUSY"); },
    async unlink() { unlinkTries++; throw fault("EBUSY"); },
  }, { signal: ac.signal, wait: async () => {} }), { name: "AbortError" });
  assert.ok(unlinkTries <= 1);
});

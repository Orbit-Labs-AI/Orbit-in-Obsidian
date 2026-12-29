import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "obsidian";
import { digest } from "../../../src/kernel/index.ts";
import { clock } from "../../kit/world/platform/desktop/node.ts";
import { protection } from "../../../src/platform/host/protection.ts";

async function fixture(t: TestContext, device: "desktop" | "phone", syncedName?: string, guarded = false) {
  const home = await mkdtemp(join(process.env.ORBIT_GATE_OUT ?? tmpdir(), "orbit-files-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = join(home, "vault");
  await mkdir(root);
  const index = new Map<string, { path: string; stat: { size: number; mtime: number } }>();
  const calls: string[] = [];
  const onDisk = (path: string) => existsSync(join(root, path));
  async function seed(path: string, text: string) {
    await writeFile(join(root, path), text, { flag: "wx" });
    const file = { path, stat: { size: Buffer.byteLength(text), mtime: 1 } };
    index.set(path, file);
    return file;
  }
  const fault = { code: "" };
  const read = (path: string) => {
    calls.push(path);
    return readFile(join(root, path), "utf8");
  };
  async function moveFile(file: { path: string; stat: { size: number; mtime: number } }, to: string) {
    if (fault.code) throw Object.assign(new Error(fault.code), { code: fault.code });
    await rename(join(root, file.path), join(root, to));
    index.delete(file.path);
    file.path = to;
    index.set(to, file);
  }
  const app = {
    workspace: { onLayoutReady() {} },
    metadataCache: { isUserIgnored: (path: string) => path.startsWith("Ignored/") },
    vault: {
      adapter: {
        ...(device === "desktop" ? { getBasePath() { calls.push("base"); return root; } } : {}),
        exists: async (path: string) => onDisk(path),
        read,
      },
      getAbstractFileByPath(path: string) {
        calls.push(path);
        return index.get(path) ?? null;
      },
      read: (file: { path: string }) => read(file.path),
      readBinary: async (file: { path: string }) => new TextEncoder().encode(await read(file.path)).buffer,
      create: seed,
      async rename(file: Parameters<typeof moveFile>[0], to: string) {
        calls.push("vault.rename");
        await moveFile(file, to);
      },
      async createFolder(path: string) {
        await mkdir(join(root, path));
        if (syncedName) await writeFile(join(root, path, syncedName), "theirs", { flag: "wx" });
      },
    },
    fileManager: {
      async trashFile(file: { path: string }) { await rm(join(root, file.path)); index.delete(file.path); },
      async renameFile(file: Parameters<typeof moveFile>[0], to: string) {
        calls.push("fileManager.renameFile");
        await moveFile(file, to);
      },
    },
  };
  const { createObsidianFiles } = await import("../../../src/platform/services/files.ts");
  const kept: string[] = [];
  const preferences = { trash: "local" };
  const deletions = new Map<string, { path: string; bytes: Uint8Array }>();
  const policy = protection(app as unknown as App, () => undefined, () => 0, path => /^(?:Private|Archive|Templates|Memory|Guides|Tools)\//.test(path));
  const files = createObsidianFiles({
    app: app as unknown as App, clock, signal: t.signal, emit() {}, desktop: device === "desktop",
    trashOption: () => preferences.trash,
    readDeletion: async (id, path) => {
      const saved = deletions.get(id);
      if (!saved || saved.path !== path) throw new Error("not a copy of the selected file");
      return saved.bytes;
    },
    protection: { check: guarded ? policy.check : () => {}, async keep(_path, bytes) { kept.push(new TextDecoder().decode(bytes)); } },
  });
  t.after(() => files.dispose());
  return { app, root, calls, seed, onDisk, fault, kept, preferences, deletions, for: files.provider.for, ...files.service };
}

test("normal notes remain readable but invalid and reserved names never reach vault I/O", async t => {
  for (const device of ["phone", "desktop"] as const) {
    const hook = device === "phone" ? registerHooks({
      resolve(specifier, context, next) {
        if (/^(node:)?fs(\/promises)?$/.test(specifier)) assert.fail("mobile files imported " + specifier);
        return next(specifier, context);
      },
    }) : undefined;
    try {
      const v = await fixture(t, device);
      await v.seed("计划.md", "one");
      assert.equal(await v.read("计划.md"), "one");
      v.calls.length = 0;
      for (const path of ["/notes.md", "\\\\server\\share\\notes.md", "D:\\notes.md", "D:notes.md",
        "Notes/../notes.md", "a\0b.md", "a\u001fb.md", ".obsidian/app.json", ".git/index", "Orbit-Ob/log.json"]) {
        await assert.rejects(async () => v.read(path), JSON.stringify(path));
        assert.deepEqual(v.calls, [], JSON.stringify(path));
      }
    } finally {
      hook?.deregister();
    }
  }
});

test("a requested move into the archive and back is not a permit for a pull, job, or hidden path", { tags: ["guard.excluded-folders", "lifecycle.archive"] }, async t => {
  const v = await fixture(t, "desktop", undefined, true);
  const person = v.for({ by: { person: "ada" }, module: "lifecycle", signal: t.signal, via: "window" });
  const create = v.for({ by: { person: "ada" }, module: "docmodel", signal: t.signal, via: "note" });
  const job = v.for({ by: { person: "ada" }, module: "docmodel", signal: t.signal });
  await v.seed("Plan.md", "keep");
  for (const folder of ["Archive", "Private", "Guides", "Memory", "Tools", "Templates", "Ignored"]) {
    const target = folder + "/Plan.md";
    await assert.rejects(v.move("Plan.md", target), { code: "forbidden" });
    await assert.rejects(job.write(target, null, "not asked"), { code: "forbidden" });
    assert.equal(await person.move("Plan.md", target), true);
    await assert.rejects(job.trash(target), { code: "forbidden" });
    assert.equal(await person.move(target, "Plan.md"), true);
    assert.equal(await v.read("Plan.md"), "keep");
  }
  for (const target of [".obsidian/x.md", ".git/x.md", ".trash/x.md", "A/.hidden/x.md"]) {
    await assert.rejects(person.move("Plan.md", target), { code: "forbidden" });
    await assert.rejects(create.write(target, null, "hidden"), { code: "forbidden" });
  }
  assert.equal(await create.write("Private/Added.md", null, "kept version"), true);
  await person.trash("Private/Added.md");
  assert.equal(v.kept.at(-1), "kept version");
  assert.equal(v.onDisk("Private/Added.md"), false);
});

test("a reviewed deletion uses its verified copy exactly once and rejects a late edit or trash change", { tags: ["lifecycle.delete", "guard.kept-versions"] }, async t => {
  const v = await fixture(t, "desktop");
  const person = v.for({ by: { person: "ada" }, module: "lifecycle", localOperation: "lifecycle.delete", signal: t.signal });
  const path = "Approved.md";
  await v.seed(path, "original");
  const review = { copy: "deletion-1", goes: "vault", evidence: digest("original") + ":8:1" } as const;
  v.deletions.set(review.copy, { path, bytes: new TextEncoder().encode("original") });
  await writeFile(join(v.root, path), "replaced");
  await assert.rejects(person.trash(path, review), { code: "changed" });
  assert.equal(v.onDisk(path), true);
  await writeFile(join(v.root, path), "original");
  v.preferences.trash = "none";
  await assert.rejects(person.trash(path, review), { code: "changed" });
  assert.equal(v.onDisk(path), true);
  v.preferences.trash = "local";
  await person.trash(path, review);
  assert.equal(v.onDisk(path), false);
  assert.equal(v.kept.length, 0);
});

test("archive leaves other notes alone; an ordinary move still follows the person's link setting", { tags: ["lifecycle.archive"] }, async t => {
  const v = await fixture(t, "desktop", undefined, true);
  const person = v.for({ by: { person: "ada" }, module: "lifecycle", signal: t.signal, via: "window" });
  await v.seed("A.md", "sample");
  assert.equal(await person.move("A.md", "Archive/A.md", { links: "stay" }), true);
  assert.deepEqual(v.calls.filter(call => call.includes("rename")), ["vault.rename"]);
  assert.equal(await person.move("Archive/A.md", "A.md"), true);
  assert.equal(await v.read("A.md"), "sample");
  assert.deepEqual(v.calls.filter(call => call.includes("rename")), ["vault.rename", "fileManager.renameFile"]);
  await v.seed("B.md", "theirs");
  assert.equal(await person.move("A.md", "B.md", { links: "stay" }), false);
  assert.equal(await v.read("B.md"), "theirs");
  await assert.rejects(person.move("A.md", ".obsidian/A.md", { links: "stay" }), { code: "forbidden" });
});

test("asked writes: a public rename must not rewrite an excluded backlink", async t => {
  const v = await fixture(t, "desktop", undefined, true);
  await mkdir(join(v.root, "Private"));
  await v.seed("Source.md", "ours");
  const ref = "Private/Reference.md";
  await v.seed(ref, "[[Source]]");
  const rename = v.app.fileManager.renameFile;
  Object.assign(v.app.vault, { rename, getConfig: (key: string) => key === "alwaysUpdateLinks" });
  v.app.fileManager.renameFile = async (source, target) => {
    const from = source.path.slice(0, -3);
    await rename(source, target);
    const text = await v.read(ref);
    await writeFile(join(v.root, ref), text.replace("[[" + from + "]]", "[[" + target.slice(0, -3) + "]]"));
  };
  const move = v.for({ by: { person: "ada" }, module: "lifecycle", signal: t.signal, via: "window" });
  assert.equal(await move.move("Source.md", "Destination.md", { links: "stay" }), true);
  assert.equal(await v.read("Destination.md"), "ours");
  assert.equal(await v.read(ref), "[[Source]]");
});

test("asked writes: archiving and bringing a note back move its bytes without a redundant copy", async t => {
  const v = await fixture(t, "desktop", undefined, true);
  const by = { person: "ada" };
  const archive = v.for({ by, module: "lifecycle", signal: t.signal, localOperation: "lifecycle.archive" });
  const restore = v.for({ by, module: "lifecycle", signal: t.signal, via: "window" });
  await v.seed("Plan.md", "plan");
  assert.equal(await archive.move("Plan.md", "Archive/Plan.md", { links: "stay" }), true);
  assert.equal(v.onDisk("Plan.md"), false);
  assert.equal(await v.read("Archive/Plan.md"), "plan");
  assert.equal(await restore.move("Archive/Plan.md", "Plan.md"), true);
  assert.equal(v.onDisk("Archive/Plan.md"), false);
  assert.equal(await v.read("Plan.md"), "plan");
  assert.deepEqual(v.kept, []);
});

test("asked writes: a personal move still cannot enter hidden folders or a linked external archive", async t => {
  const v = await fixture(t, "desktop", undefined, true);
  const person = v.for({ by: { person: "ada" }, module: "lifecycle", signal: t.signal, via: "window" });
  await v.seed("Plan.md", "ours");
  const archive = join(v.root, "..", "archive");
  await mkdir(archive);
  await symlink(archive, join(v.root, "Linked"), "junction");
  for (const folder of [".obsidian", ".Git", ".TRASH", ".Café".normalize("NFD"), "Linked"]) {
    const target = folder + "/Plan.md";
    await assert.rejects(person.move("Plan.md", target), { code: "forbidden" });
    assert.equal(await v.read("Plan.md"), "ours");
    assert.equal(v.onDisk(target), false);
  }
});

test("a linked archive outside the desktop vault is not a destination for a note", async t => {
  const v = await fixture(t, "desktop");
  await v.seed("draft.md", "ours");
  const archive = join(v.root, "..", "archive");
  await mkdir(archive);
  await symlink(archive, join(v.root, "Archive"), "junction");
  await assert.rejects(async () => v.move("draft.md", "Archive/draft.md"));
  assert.deepEqual(await readdir(archive), []);
  assert.equal(await readFile(join(v.root, "draft.md"), "utf8"), "ours");
});

test("a case or normalization twin of an existing destination keeps both notes", async t => {
  const v = await fixture(t, "desktop");
  await v.seed("Draft.md", "ours");
  await v.seed("Café.md", "theirs");
  let aliases = 0;
  for (const target of ["CAFÉ.md", "Café.md".normalize("NFD")]) {
    if (!v.onDisk(target)) continue;
    aliases++;
    assert.equal(await v.move("Draft.md", target), false);
    assert.equal(await readFile(join(v.root, "Café.md"), "utf8"), "theirs");
    assert.equal(await readFile(join(v.root, "Draft.md"), "utf8"), "ours");
  }
  if (!aliases) return t.skip("This volume distinguishes both spellings");
  if (v.onDisk("draft.md")) {
    await v.move("Draft.md", "draft.md");
    assert.equal(await readFile(join(v.root, "draft.md"), "utf8"), "ours");
    assert.equal((await readdir(v.root)).length, 2);
  }
});

test("a second device publishes a file before the vault index notices it", async t => {
  for (const action of ["create", "move"]) {
    const v = await fixture(t, "desktop", "shared.txt");
    await v.seed("draft.md", "ours");
    const target = "Archive/shared.txt";
    const result = action === "move" ? await v.move("draft.md", target) : await v.write(target, null, "ours");
    assert.equal(await readFile(join(v.root, target), "utf8"), "theirs", action);
    assert.equal(await readFile(join(v.root, "draft.md"), "utf8"), "ours", action);
    assert.equal(result, false, action);
  }
});

test("only the readable tasks page is public inside Orbit on disk", async t => {
  const v = await fixture(t, "desktop");
  await mkdir(join(v.root, "Orbit-Ob"));
  await v.seed("Orbit-Ob/Tasks.md", "readable");
  assert.equal(await v.read("Orbit-Ob/Tasks.md"), "readable");
  await assert.rejects(v.read("Orbit-Ob/private.md"), { code: "forbidden" });
});

test("a missing parent cannot make a draft disappear", async t => {
  const v = await fixture(t, "desktop");
  await v.seed("draft.md", "ours");
  const target = "Archive/draft.md";
  assert.equal(await v.move("draft.md", target), true);
  assert.equal(await readFile(join(v.root, target), "utf8"), "ours");
  assert.equal(v.onDisk("draft.md"), false);
});

test("a held or full destination leaves the last good note and no staging files", async t => {
  for (const code of ["EBUSY", "ENOSPC"]) {
    const v = await fixture(t, "desktop");
    await v.seed("draft.md", "last good");
    v.fault.code = code;
    await assert.rejects(v.move("draft.md", "final.md"), { code });
    assert.equal(await readFile(join(v.root, "draft.md"), "utf8"), "last good");
    assert.deepEqual(await readdir(v.root), ["draft.md"]);
  }
});

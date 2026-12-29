import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { App, TAbstractFile, TFile } from "obsidian";
import { Refusal } from "../../src/kernel/index.ts";
import {
  assertVaultPath,
  isProtectedVaultPath,
  nameKey,
  pathClashes,
  pathKey,
  portable,
  portableName,
  portableParts,
  portablePath,
  shortNameTwin,
} from "../../src/platform/host/names.ts";
import { protection } from "../../src/platform/host/protection.ts";
import { normalizeVaultPath } from "../../src/shared/path.ts";
import { joinDiskPath, nativeDiskPath, requirePlainFile, verifyPhysicalPath } from "../../src/platform/desktop/paths.ts";
import { createObsidianFiles, sanitizeSaveName } from "../../src/platform/services/index.ts";
import { Device, World } from "../kit/world/world.ts";

async function tempVault(t: TestContext) {
  const outer = await mkdtemp(join(tmpdir(), "orbit-h1-"));
  const vault = join(outer, "vault");
  const outside = join(outer, "outside");
  await mkdir(vault, { recursive: true });
  await mkdir(outside, { recursive: true });
  await mkdir(join(vault, "Notes"), { recursive: true });
  await mkdir(join(vault, ".obsidian"), { recursive: true });
  await mkdir(join(vault, ".git"), { recursive: true });
  await mkdir(join(vault, "Orbit-Ob/log"), { recursive: true });
  await writeFile(join(outside, "secret.txt"), "outside-secret", "utf8");
  await writeFile(join(vault, "Notes/hello.txt"), "hello-vault", "utf8");
  await writeFile(join(vault, ".obsidian/app.json"), "{}", "utf8");
  await writeFile(join(vault, ".git/config"), "[core]\n", "utf8");
  await writeFile(join(vault, "Orbit-Ob/log/1.jsonl"), "{}\n", "utf8");
  t.after(() => rm(outer, { recursive: true, force: true }));
  return { outer, vault, outside };
}

function fakeApp(vaultRoot: string | null, configDir = ".obsidian") {
  const files = new Map<string, { path: string; text: string }>();
  const makeFile = (path: string, text: string) => ({
    path,
    stat: { size: Buffer.byteLength(text), mtime: 1 },
  }) as unknown as TFile;
  const adapter = {
    ...(vaultRoot !== null ? { getBasePath: () => vaultRoot } : {}),
    async exists(path: string) {
      return files.has(path);
    },
    async read(path: string) {
      const entry = files.get(path);
      if (entry) return entry.text;
      if (vaultRoot) return await readFile(join(vaultRoot, path), "utf8");
      throw new Error("ENOENT");
    },
    async readBinary(path: string) {
      const text = await adapter.read(path);
      return new TextEncoder().encode(text).buffer;
    },
  };
  let onReady: (() => void) | undefined;
  const app = {
    workspace: { onLayoutReady(cb: () => void) { onReady = cb; } },
    vault: {
      configDir,
      adapter,
      getAllLoadedFiles: () => [...files.values()].map(entry => makeFile(entry.path, entry.text)) as TAbstractFile[],
      getAbstractFileByPath: (path: string) => {
        const entry = files.get(path);
        return entry ? makeFile(entry.path, entry.text) : null;
      },
      on: () => "ref",
      offref: () => {},
      read: async (file: TFile) => adapter.read(file.path),
      readBinary: async (file: TFile) => adapter.readBinary(file.path),
      createFolder: async () => {},
      create: async (path: string, text: string) => {
        files.set(path, { path, text });
        return makeFile(path, text);
      },
      process: async (file: TFile, fn: (current: string) => string) => {
        const current = await adapter.read(file.path);
        const next = fn(current);
        files.set(file.path, { path: file.path, text: next });
        return next;
      },
    },
    fileManager: {
      renameFile: async (file: TFile, to: string) => {
        const entry = files.get(file.path);
        if (entry) {
          files.delete(file.path);
          files.set(to, { path: to, text: entry.text });
        }
        (file as { path: string }).path = to;
      },
      trashFile: async (file: TFile) => {
        files.delete(file.path);
      },
    },
  } as unknown as App;
  return {
    app,
    files,
    seed(path: string, text: string) { files.set(path, { path, text }); },
    ready() { onReady?.(); },
  };
}

test("rejects absolute, UNC, drive-relative, traversal and control characters before slash normalization", { tags: ["host.safe-path"] }, () => {
  const rejected = [
    "",
    "/etc/passwd",
    "/Notes/a.md",
    "\\Windows\\System32\\cmd.exe",
    "\\a.md",
    "\\\\server\\share\\a.md",
    "//server/share/a.md",
    "\\\\?\\C:\\vault\\a.md",
    "\\\\.\\pipe\\orbit",
    "C:\\vault\\a.md",
    "C:/vault/a.md",
    "C:a.md",
    "d:note.md",
    "../outside.md",
    "Notes/../../outside.md",
    "Notes\\..\\outside.md",
    ".",
    "..",
    "...",
    "Notes/.. /a.md",
    "Notes/. /a.md",
    "Notes//a.md",
    "Notes/a.md/",
    "Notes/a.md\\",
    "Notes/a\0b.md",
    "Notes/a\nb.md",
    "Notes/a\rb.md",
    "Notes/a\x1fb.md",
    "Notes/a\x7fb.md",
    "Notes/a\u0085b.md",
    "Notes/file.txt:stream",
    "a/".repeat(600) + "x.md",
  ];
  for (const raw of rejected) {
    assert.throws(
      () => assertVaultPath(raw),
      error => error instanceof Refusal && error.code === "invalid" && Boolean(error.says.en) && Boolean(error.says.zh),
      JSON.stringify(raw),
    );
  }
  assert.equal(assertVaultPath("Notes/a.md"), "Notes/a.md");
  assert.equal(assertVaultPath("Notes\\sub\\a.md"), "Notes/sub/a.md");
  assert.equal(normalizeVaultPath("/"), "");
});

test("rejects protected roots and disguised spellings while allowing local punctuation and non-root Orbit folders", { tags: ["host.safe-path"] }, () => {
  const protectedPaths = [
    ".obsidian/app.json",
    ".OBSIDIAN/plugins/orbit/main.js",
    ".obsidian./app.json",
    ".obsidian /app.json",
    ".obsidian\u200c/app.json",
    "OBSIDI~1/app.json",
    ".git/config",
    ".GIT/HEAD",
    ".git./config",
    ".git /config",
    "GIT~1/config",
    "sub/.git/config",
    "Orbit-Ob/log/me/1.jsonl",
    "orbit-ob/Tasks.md",
    "ORBIT-OB/data.json",
    "Orbit./log/1.jsonl",
    "Orbit /log/1.jsonl",
    "Orbit\ufeff/log/1.jsonl",
  ];
  for (const path of protectedPaths) {
    assert.equal(isProtectedVaultPath(path), true, path);
    assert.throws(
      () => assertVaultPath(path),
      error => error instanceof Refusal && error.code === "forbidden" && Boolean(error.says.en) && Boolean(error.says.zh),
      path,
    );
  }

  for (const custom of [".obs/app.json", ".OBS/app.json", ".obs./plugins/x.js"]) {
    assert.equal(isProtectedVaultPath(custom, ".obs"), true, custom);
    assert.throws(
      () => assertVaultPath(custom, { configDir: ".obs" }),
      error => error instanceof Refusal && error.code === "forbidden",
      custom,
    );
  }

  const allowed = [
    "Notes/Why?.md",
    'Notes/A "test".md',
    "Private/diary.md",
    "私有/日记.md",
    "Archive/2025/old.md",
    "Projects/Orbit/Tasks/Task-1.md",
  ];
  for (const path of allowed) {
    assert.equal(isProtectedVaultPath(path), false, path);
    assert.equal(assertVaultPath(path), path);
  }
});

test("portable checks Windows reserved stems, punctuation, trailing dots or spaces and normalization, and portableName sanitizes suggested filenames", { tags: ["host.safe-path"] }, () => {
  for (const bad of [
    "",
    ".",
    "..",
    "CON",
    "prn",
    "AUX",
    "NUL",
    "NUL.md",
    "COM1",
    "COM3.txt",
    "com9.tar.gz",
    "LPT1.pdf",
    "lpt9",
    "CON .pdf",
    "NUL .md",
    "foo?",
    "x<",
    "a>b",
    "a|b",
    "a*b",
    'a"b',
    "a:b",
    "a/b",
    "a\\b",
    "a.",
    "a ",
    "a\0b",
    "a\x1fb",
    "a\x7fb",
  ]) {
    assert.equal(portable(bad), false, JSON.stringify(bad));
  }
  for (const good of ["normal.md", "console.md", "com10.txt", "中文笔记.md", "report.v2.pdf"]) {
    assert.equal(portable(good), true, good);
  }

  for (const badOrbit of ["NUL.md", "CON", "foo?", "x<", "a.", "COM3.txt", "../note.md", "/note.md", "..\\note.md", ".hidden/a.jsonl", "log/a//b.jsonl"]) {
    assert.throws(() => portableParts(badOrbit), { code: "invalid" }, badOrbit);
  }
  assert.deepEqual(portableParts("log/device/one.jsonl"), ["Orbit-Ob", "log", "device", "one.jsonl"]);

  assert.equal(portablePath("Notes/report.pdf"), true);
  assert.equal(portablePath("Notes/Cafe\u0301.pdf"), false);
  assert.equal(portablePath("Notes/NUL.md"), false);
  assert.equal(portablePath("Notes/Why?.md"), false);

  const suggestions = [
    ["  ../bad:name*?.pdf  ", "_bad_name__.pdf"],
    ["   ", "export"],
    ["...", "export"],
    ["CON", "_CON"],
    ["CON.pdf", "_CON.pdf"],
    ["NUL.md", "_NUL.md"],
    ["COM3.txt", "_COM3.txt"],
    ["lpt9.tar.gz", "_lpt9.tar.gz"],
    ["CON .docx", "_CON .docx"],
    ["a.", "a"],
    ["a. ", "a"],
    ["Why?.md", "Why_.md"],
    ["Cafe\u0301.pdf", "Caf\u00e9.pdf"],
    ["report\u202efdp.exe", "reportfdp.exe"],
  ] as const;
  for (const [raw, expected] of suggestions) {
    const out = portableName(raw);
    assert.equal(out, expected, JSON.stringify(raw));
    assert.equal(portable(out), true, out);
    assert.equal(sanitizeSaveName(raw), expected);
  }
  const longName = portableName("长".repeat(250) + ".docx");
  assert.ok(longName.endsWith(".docx"));
  assert.ok(longName.length <= 200);
  assert.equal(portable(longName), true);
});

test("detects case twins, Unicode normalization twins, trailing dots, ignored characters and Windows short names across guarded and regular paths", { tags: ["git.name-clash"] }, () => {
  const clash = (listed: readonly string[], changed: readonly string[], configDir?: string) =>
    pathClashes(listed, changed, configDir).map(item => [item.path, item.with]);

  assert.deepEqual(clash([".obsidian/plugins/p/main.js", ".OBSIDIAN/plugins/p/main.js"], [".OBSIDIAN/plugins/p/main.js"]), [[".OBSIDIAN/plugins/p/main.js", ".obsidian"]]);
  assert.deepEqual(clash([".obsidian/plugins/p/main.js", ".obsidian/Plugins/p/main.js"], [".obsidian/Plugins/p/main.js"]), [[".obsidian/Plugins/p/main.js", ".obsidian/plugins"]]);
  assert.deepEqual(clash(["Tools/obsidian/sync.json", "TOOLS/obsidian/sync.json"], ["TOOLS/obsidian/sync.json"]), [["TOOLS/obsidian/sync.json", "Tools/obsidian"]]);
  assert.deepEqual(clash(["Tools/obsidian/sync.json", "TOOLS/obsidian/new.json"], ["TOOLS/obsidian/new.json"]), [["TOOLS/obsidian/new.json", "Tools/obsidian"]]);
  assert.deepEqual(clash(["Notes/Plan.md", "Notes/plan.md"], ["Notes/plan.md"]), [["Notes/plan.md", "Notes/Plan.md"]]);
  assert.deepEqual(clash(["Orbit-Ob/log/a.jsonl", "ORBIT-OB/log/b.jsonl"], ["ORBIT-OB/log/b.jsonl"]), [["ORBIT-OB/log/b.jsonl", "Orbit-Ob"]]);

  assert.deepEqual(clash([".Obsidian/plugins/p/main.js"], [".Obsidian/plugins/p/main.js"]), [[".Obsidian/plugins/p/main.js", ".obsidian"]]);
  assert.deepEqual(clash([".OBS/x.json"], [".OBS/x.json"], ".obs"), [[".OBS/x.json", ".obs"]]);
  assert.deepEqual(clash([".obsidian/app.json"], [".obsidian/app.json"]), []);

  const composed = "Caf\u00e9";
  const decomposed = "Cafe\u0301";
  assert.equal(nameKey(composed), nameKey(decomposed));
  assert.equal(pathKey(composed + "/A.md"), pathKey(decomposed + "/a.md"));
  assert.equal(clash([composed + "/a.md", decomposed + "/a.md"], [decomposed + "/a.md"]).length, 1);

  const joiner = "\u200c";
  assert.equal(clash([".obsidian/plugins/p/main.js", ".obsidian/plugins/p" + joiner + "/main.js"], [".obsidian/plugins/p" + joiner + "/main.js"]).length, 1);
  assert.equal(clash([".obsidian/plugins/p/main.js", ".obsidian/plugins/p./main.js"], [".obsidian/plugins/p./main.js"]).length, 1);
  assert.equal(clash([".obsidian/plugins/p/main.js", ".obsidian/plugins/p /main.js"], [".obsidian/plugins/p /main.js"]).length, 1);
  assert.equal(shortNameTwin("OBSIDI~1", [".obsidian"]), ".obsidian");
  assert.deepEqual(clash([".obsidian/app.json", "OBSIDI~1/plugins/p/main.js"], ["OBSIDI~1/plugins/p/main.js"]), [["OBSIDI~1/plugins/p/main.js", ".obsidian"]]);
  assert.deepEqual(clash([".obsidian/plugins/orbit-identity/main.js", ".obsidian/plugins/ORBIT-~1/main.js"], [".obsidian/plugins/ORBIT-~1/main.js"]), [[".obsidian/plugins/ORBIT-~1/main.js", ".obsidian/plugins/orbit-identity"]]);

  assert.deepEqual(clash(["Collaboration/state/a.json", "collaboration/old.json", "Collaboration/state/new.json"], ["Collaboration/state/new.json"]), []);
  assert.deepEqual(clash(["Collaboration/catalog.json", "collaboration/catalog.json"], ["Collaboration/catalog.json"]), [["Collaboration/catalog.json", "collaboration/catalog.json"]]);
  assert.deepEqual(clash(["Notes/PLAN~1.md", "Notes/Plan for the year.md"], ["Notes/PLAN~1.md"]), []);

  assert.deepEqual(clash(["Notes/Plan.md"], ["Notes/Plan.md"]), []);
  assert.deepEqual(clash(["Tools/obsidian/sync.json", "Tools/obsidian/access.json", "notes/x.md"], ["Tools/obsidian/access.json"]), []);
  assert.deepEqual(clash(["Notes/Plan.md", "Notes/plan.md"], []), []);
  assert.deepEqual(clash(["Notes/README~1.md", "Notes/x.md"], ["Notes/README~1.md"]), []);
});

test("uses native Windows extended-length disk paths for long drive and UNC roots", { tags: ["host.safe-path"] }, () => {
  const longSegments = Array.from({ length: 14 }, (_, i) => "folder-" + String(i).padStart(2, "0") + "-0123456789");
  const drivePath = joinDiskPath("D:\\root", [...longSegments, "note.md"], "win32");
  assert.ok(drivePath.length > 260);
  assert.ok(drivePath.startsWith("\\\\?\\D:\\root\\"));
  assert.equal(nativeDiskPath(drivePath, "win32"), drivePath);

  const uncPath = joinDiskPath("\\\\server\\share", [...longSegments, "note.md"], "win32");
  assert.ok(uncPath.length > 260);
  assert.ok(uncPath.startsWith("\\\\?\\UNC\\server\\share\\"));
  assert.equal(nativeDiskPath(uncPath, "win32"), uncPath);

  const posixPath = joinDiskPath("/vault/root", ["Notes", "a.md"], "darwin");
  assert.equal(posixPath, "/vault/root/Notes/a.md");
});

test("validates physical parents before every desktop I/O and rejects escaping, dangling, swapped or protected links, including moves", { tags: ["host.safe-path"], skip: process.platform === "win32" }, async t => {
  const { vault, outside } = await tempVault(t);
  await symlink(join(outside, "secret.txt"), join(vault, "escape.txt"), "file");
  await symlink(outside, join(vault, "linkdir"), "dir");
  await symlink(join(outside, "created-outside.txt"), join(vault, "dangling.txt"), "file");
  await symlink(join(vault, ".obsidian"), join(vault, "obsidian-alias"), "dir");
  await symlink(join(vault, ".git"), join(vault, "git-alias"), "dir");
  await symlink(join(vault, "Orbit-Ob"), join(vault, "orbit-alias"), "dir");

  for (const bad of [
    "escape.txt",
    "linkdir/secret.txt",
    "linkdir/nested/new.txt",
    "dangling.txt",
    "obsidian-alias/app.json",
    "git-alias/config",
    "orbit-alias/log/1.jsonl",
  ]) {
    await assert.rejects(
      verifyPhysicalPath(vault, bad),
      error => error instanceof Refusal && error.code === "forbidden",
      bad,
    );
  }

  await verifyPhysicalPath(vault, "Notes/hello.txt");
  await verifyPhysicalPath(vault, "Notes/future/deep/note.txt");

  const host = fakeApp(vault);
  host.seed("Notes/hello.txt", "hello-vault");
  host.seed("escape.txt", "stale");
  const stop = new AbortController();
  const ctrl = createObsidianFiles({
    app: host.app,
    clock: new Device(new World(31), []).clock,
    protection: { check() {}, async keep() {} },
    emit: () => {},
    signal: stop.signal,
  });
  host.ready();
  t.after(() => stop.abort());

  assert.equal(await ctrl.service.read("Notes/hello.txt"), "hello-vault");
  await assert.rejects(ctrl.service.read("escape.txt"), { code: "forbidden" });
  await assert.rejects(ctrl.service.bytes("linkdir/secret.txt"), { code: "forbidden" });
  await assert.rejects(ctrl.service.write("dangling.txt", null, "pwned"), { code: "forbidden" });
  await assert.rejects(ctrl.service.write("linkdir/new.txt", null, "pwned"), { code: "forbidden" });
  await assert.rejects(ctrl.service.move("Notes/hello.txt", "linkdir/stolen.txt"), { code: "forbidden" });
  await assert.rejects(ctrl.service.move("escape.txt", "Notes/inside.txt"), { code: "forbidden" });
  await assert.rejects(ctrl.service.move("Notes/hello.txt", ".obsidian/pwn.txt"), { code: "forbidden" });
  await assert.rejects(ctrl.service.move("Notes/hello.txt", "Orbit-Ob/pwn.txt"), { code: "forbidden" });
  await assert.rejects(ctrl.service.trash("escape.txt"), { code: "forbidden" });
  assert.equal(await readFile(join(outside, "secret.txt"), "utf8"), "outside-secret");

  await writeFile(join(vault, "Notes/swapped.txt"), "ok", "utf8");
  host.seed("Notes/swapped.txt", "ok");
  assert.equal(await ctrl.service.read("Notes/swapped.txt"), "ok");
  await unlink(join(vault, "Notes/swapped.txt"));
  await symlink(join(outside, "secret.txt"), join(vault, "Notes/swapped.txt"), "file");
  await assert.rejects(ctrl.service.read("Notes/swapped.txt"), { code: "forbidden" });
});

test("on mobile without getBasePath normal vault paths work while traversal and protected roots stay blocked", { tags: ["host.safe-path"] }, async t => {
  const host = fakeApp(null);
  host.seed("Notes/hello.txt", "mobile-ok");
  host.seed("Notes/Why?.md", "why-ok");
  host.seed("Private/diary.md", "private-local");
  host.seed(".obsidian/app.json", "{}");
  host.seed("Orbit-Ob/log/1.jsonl", "{}");
  const stop = new AbortController();
  const ctrl = createObsidianFiles({
    app: host.app,
    clock: new Device(new World(32), []).clock,
    protection: { check() {}, async keep() {} },
    emit: () => {},
    signal: stop.signal,
  });
  host.ready();
  t.after(() => stop.abort());

  assert.equal(await ctrl.service.read("Notes/hello.txt"), "mobile-ok");
  assert.equal(await ctrl.service.read("Notes/Why?.md"), "why-ok");
  assert.equal(await ctrl.service.read("Private/diary.md"), "private-local");
  assert.equal(ctrl.service.get(".obsidian/app.json"), undefined);
  assert.equal(ctrl.service.get("Orbit-Ob/log/1.jsonl"), undefined);
  assert.equal([...ctrl.service.all()].some(item => item.path.startsWith(".obsidian") || item.path.startsWith("Orbit-Ob")), false);
  await assert.rejects(ctrl.service.read("/etc/passwd"), { code: "invalid" });
  await assert.rejects(ctrl.service.read("C:a.md"), { code: "invalid" });
  await assert.rejects(ctrl.service.read("\\\\server\\share\\a.md"), { code: "invalid" });
  await assert.rejects(ctrl.service.read(".obsidian/app.json"), { code: "forbidden" });
  await assert.rejects(ctrl.service.read(".git/config"), { code: "forbidden" });
  await assert.rejects(ctrl.service.read("Orbit-Ob/log/1.jsonl"), { code: "forbidden" });
});

test("an emulated phone uses the vault adapter even when the desktop host exposes a base path", { tags: ["host.safe-path"] }, async t => {
  const host = fakeApp("");
  host.seed("Notes/hello.txt", "on the phone");
  const stop = new AbortController();
  t.after(() => stop.abort());
  const guard = protection(host.app, () => undefined, () => 0, () => false, false);
  const ctrl = createObsidianFiles({
    app: host.app, desktop: false, protection: guard,
    clock: new Device(new World(32), []).clock, emit: () => {}, signal: stop.signal,
  });
  host.ready();
  await guard.verify!("Notes/hello.txt");
  assert.equal(await ctrl.service.read("Notes/hello.txt"), "on the phone");
  await assert.rejects(ctrl.service.read(".git/config"), { code: "forbidden" });
});

test("a desktop files controller whose adapter cannot establish a base path fails closed", { tags: ["host.safe-path"] }, async t => {
  const host = fakeApp("");
  host.seed("Notes/hello.txt", "should-not-trust");
  const stop = new AbortController();
  const ctrl = createObsidianFiles({
    app: host.app,
    clock: new Device(new World(33), []).clock,
    protection: { check() {}, async keep() {} },
    emit: () => {},
    signal: stop.signal,
  });
  host.ready();
  t.after(() => stop.abort());

  await assert.rejects(ctrl.service.read("Notes/hello.txt"), { code: "forbidden" });
  await assert.rejects(ctrl.service.write("Notes/new.txt", null, "x"), { code: "forbidden" });
  await assert.rejects(ctrl.service.move("Notes/hello.txt", "Notes/b.txt"), { code: "forbidden" });
  await assert.rejects(ctrl.service.trash("Notes/hello.txt"), { code: "forbidden" });
});

test("requirePlainFile accepts a single-link regular file inside an unlinked folder and rejects links, hard links, folders and backslashes", { tags: ["host.safe-path"], skip: process.platform === "win32" }, async t => {
  const { outer, vault, outside } = await tempVault(t);
  await mkdir(join(vault, ".obsidian/plugins/orbit"), { recursive: true });
  const mainJs = join(vault, ".obsidian/plugins/orbit/main.js");
  await writeFile(mainJs, "bundle", "utf8");
  await requirePlainFile(vault, ".obsidian/plugins/orbit/main.js");

  await symlink(join(vault, ".obsidian/plugins/orbit"), join(vault, "indirect"), "dir");
  await symlink(mainJs, join(vault, "link.js"), "file");
  await symlink(vault, join(outer, "linked-root"), "dir");

  for (const bad of ["indirect/main.js", "link.js", ".obsidian/plugins/orbit", "absent.js", "../outside/secret.txt", "/Notes/hello.txt", "Notes\\hello.txt", "C:Notes/hello.txt"]) {
    await assert.rejects(requirePlainFile(vault, bad), bad);
  }
  await assert.rejects(requirePlainFile("relative/root", ".obsidian/plugins/orbit/main.js"));
  await assert.rejects(requirePlainFile(join(outer, "linked-root"), ".obsidian/plugins/orbit/main.js"));
  await assert.rejects(requirePlainFile(join(outer, "linked-root") + "/", ".obsidian/plugins/orbit/main.js"));

  await link(mainJs, join(outside, "hardlink.js"));
  await assert.rejects(requirePlainFile(vault, ".obsidian/plugins/orbit/main.js"));
});

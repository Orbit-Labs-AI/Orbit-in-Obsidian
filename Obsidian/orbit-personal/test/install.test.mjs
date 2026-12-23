import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CORE_PLUGINS = ["orbit-personal", "orbit-board", "orbit-notify", "orbit-split-explorer", "orbit-diagrams", "orbit-pdf"];
const NETWORK_PLUGINS = ["orbit-projects", "orbit-tweet-card"];
const SHARED_SUITE = ["orbit-comments", "orbit-sync", "orbit-decisions"];
let temp = "", dist = "";

async function vaultWith(name, files = {}) {
  const vault = path.join(temp, name);
  await mkdir(path.join(vault, ".obsidian"), { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(vault, rel)), { recursive: true });
    await writeFile(path.join(vault, rel), text);
  }
  return vault;
}
async function install(vault, extra = []) {
  try { const { stdout, stderr } = await run(process.execPath, [path.join(rootDir, "install.mjs"), vault, "--from", dist, ...extra], { cwd: rootDir }); return { code: 0, out: stdout + stderr }; }
  catch (error) { return { code: error.code, out: `${error.stdout || ""}${error.stderr || ""}` }; }
}
const exists = async file => { try { await stat(file); return true; } catch { return false; } };

const DISK = pathToFileURL(path.join(rootDir, "test", "helpers", "unsteady-disk.mjs")).href;
const ALL_PLUGINS = [...CORE_PLUGINS, ...NETWORK_PLUGINS];
const EVERYTHING = ["--projects", "Projects", "--exclude", "Archive", "--with-network", "--enable"];
const LIST = ".obsidian/community-plugins.json";
let copies = 0;

async function tree(root) {
  const found = {};
  for (const entry of await readdir(root, { withFileTypes: true, recursive: true })) {
    const full = path.join(entry.parentPath, entry.name), rel = path.relative(root, full).split(path.sep).join("/");
    found[rel] = entry.isDirectory() ? "folder" : await readFile(full, "utf8");
  }
  return found;
}

async function release(version) {
  const folder = path.join(temp, `release-${version}`);
  if (await exists(folder)) return folder;
  await mkdir(folder, { recursive: true });
  await copyFile(path.join(rootDir, "install.mjs"), path.join(folder, "install.mjs"));
  for (const id of ALL_PLUGINS) {
    const plugin = path.join(folder, "dist", id);
    await mkdir(plugin, { recursive: true });
    await writeFile(path.join(plugin, "main.js"), `${id} ${version}`);
    await writeFile(path.join(plugin, "manifest.json"), JSON.stringify({ id, version }));
    await writeFile(path.join(plugin, "styles.css"), `/* ${version} */`);
  }
  return folder;
}

async function installRelease(version, vault, extra = EVERYTHING, disk = null) {
  const folder = await release(version), preload = disk ? ["--import", DISK] : [];
  const env = { ...process.env, ORBIT_TEST_DISK: JSON.stringify(disk || {}) };
  try { const { stdout, stderr } = await run(process.execPath, [...preload, path.join(folder, "install.mjs"), vault, ...extra], { cwd: folder, env }); return { code: 0, out: stdout + stderr }; }
  catch (error) { return { code: error.signal || error.code, out: `${error.stdout || ""}${error.stderr || ""}` }; }
}

const oldVault = () => vaultWith(`vault-${copies++}`, {
  ...Object.fromEntries(["orbit-personal", "orbit-board", "orbit-notify", "orbit-split-explorer", "orbit-tweet-card"].flatMap(id => [
    [`.obsidian/plugins/${id}/main.js`, `${id} old`],
    [`.obsidian/plugins/${id}/manifest.json`, JSON.stringify({ id, version: "0.0.11" })],
    [`.obsidian/plugins/${id}/data.json`, JSON.stringify({ of: id })],
  ])),
  ".obsidian/plugins/orbit-notify/activity/device/log.jsonl": "{}\n",
  ".obsidian/plugins/orbit-tweet-card/cache.json": '{"schema":1,"entries":[]}',
  ".obsidian/plugins/dataview/main.js": "another plugin",
  [LIST]: JSON.stringify(["dataview", "orbit-board", "orbit-personal"]),
  "Orbit/data/scope.json": JSON.stringify({ schema: 1, watchedFolders: ["Notes"], excludedFolders: ["Private"] }),
  "Orbit/store.json": JSON.stringify({ schema: 1, store: "orbit-personal", layout: 1 }),
  "Notes/Plan.md": "# Plan\n",
});

async function withCopy(vault, use) {
  const copy = `${vault}-copy-${copies++}`;
  await cp(vault, copy, { recursive: true });
  return use(copy);
}

const WRITTEN = [
  ...ALL_PLUGINS.flatMap(id => ["main.js", "manifest.json", "styles.css"].map(name => `plugins/${id}/${name}`)),
  "Orbit/data/scope.json", "plugins/orbit-board/data.json", "community-plugins.json",
];

describe("the installation is one step: all of it, or the vault as it was", () => {
  before(async () => { temp = await mkdtemp(path.join(os.tmpdir(), "orbit-personal-install-")); });
  after(async () => { if (temp) await rm(temp, { recursive: true, force: true }); });

  it("updates an earlier version from the unpacked release alone, with scan scope and the enabled list, and keeps every data.json and every other file", async () => {
    const vault = await oldVault(), before = await tree(vault), result = await installRelease("new", vault), after = await tree(vault);
    assert.equal(result.code, 0, result.out);
    for (const id of ALL_PLUGINS) assert.equal(after[`.obsidian/plugins/${id}/main.js`], `${id} new`);
    for (const kept of ["plugins/orbit-personal/data.json", "plugins/orbit-notify/data.json", "plugins/orbit-split-explorer/data.json", "plugins/orbit-tweet-card/data.json", "plugins/orbit-notify/activity/device/log.jsonl", "plugins/orbit-tweet-card/cache.json", "plugins/dataview/main.js"]) {
      assert.equal(after[`.obsidian/${kept}`], before[`.obsidian/${kept}`], kept);
    }
    assert.equal(after["Notes/Plan.md"], "# Plan\n");
    assert.deepEqual(JSON.parse(after[".obsidian/plugins/orbit-board/data.json"]), { of: "orbit-board", projectRoot: "Projects" });
    assert.deepEqual(JSON.parse(after["Orbit/data/scope.json"]), { schema: 1, watchedFolders: ["Notes"], excludedFolders: ["Private", "Archive"] });
    assert.deepEqual(JSON.parse(after[LIST]), ["dataview", ...ALL_PLUGINS]);
    assert.equal(Object.keys(after).some(name => name.includes(".orbit-personal-install-")), false, "no working folder stays");
  });

  it("leaves the scan scope alone unless --exclude adds to it, in the form of every version and with every folder that Board takes", async () => {
    const scopes = [{ schema: 1, watchedFolders: ["Notes"], excludedFolders: ["Private"] }, { version: 1, watchedFolders: [""], excludedFolders: ["Private"] }, { schema: 1, watchedFolders: [], excludedFolders: [".trash", "A: B"] }];
    for (const scope of scopes) {
      const vault = await oldVault(), file = path.join(vault, "Orbit/data/scope.json"), text = JSON.stringify(scope);
      await writeFile(file, text);
      const result = await installRelease("new", vault, ["--enable"]);
      assert.equal(result.code, 0, result.out);
      assert.equal(await readFile(file, "utf8"), text);
    }
    const vault = await oldVault(), file = path.join(vault, "Orbit/data/scope.json");
    await writeFile(file, JSON.stringify(scopes[1]));
    assert.equal((await installRelease("new", vault, ["--exclude", "Archive"])).code, 0);
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), { schema: 1, watchedFolders: [""], excludedFolders: ["Private", "Archive"] });
  });

  it("refuses a vault of 0.0.1, whose records no code moves any more, and says which version comes first", async () => {
    const vault = await vaultWith(`vault-${copies++}`, {
      ".obsidian/plugins/orbit-identity/manifest.json": JSON.stringify({ id: "orbit-identity", name: "Orbit in Obsidian Personal", version: "0.0.1" }),
      ".obsidian/plugins/orbit-identity/main.js": "the record service of 0.0.1", "Collaboration/store.json": "{}",
    }), before = await tree(vault), result = await installRelease("new", vault);
    assert.equal(result.code, 1);
    assert.match(result.out, /0\.0\.1.*Install 0\.0\.9 first/s);
    assert.deepEqual(await tree(vault), before);
  });

  it("updates an installed release a second time and changes only the program files", async () => {
    const vault = await oldVault();
    assert.equal((await installRelease("new", vault)).code, 0);
    const before = await tree(vault);
    assert.equal((await installRelease("newer", vault, ["--with-network"])).code, 0);
    const after = await tree(vault), changed = Object.keys({ ...before, ...after }).filter(name => before[name] !== after[name]);
    assert.deepEqual(changed.sort(), ALL_PLUGINS.flatMap(id => ["main.js", "manifest.json", "styles.css"].map(name => `.obsidian/plugins/${id}/${name}`)).sort());
  });

  it("puts everything back when any single write fails, from the first program file to the list of enabled plugins", { timeout: 120_000 }, async () => {
    const vault = await oldVault(), before = await tree(vault);
    await Promise.all(WRITTEN.map(target => withCopy(vault, async copy => {
      const result = await installRelease("new", copy, EVERYTHING, { busy: [{ path: target }] });
      assert.equal(result.code, 1, `${target}: ${result.out}`);
      assert.match(result.out, /as it was before/, target);
      assert.match(result.out, /Close Obsidian/, target);
      assert.deepEqual(await tree(copy), before, target);
    })));
  });

  it("puts everything back when the scan scope cannot be written after the plugins", { skip: process.getuid?.() === 0 || process.platform === "win32" }, async () => {
    const vault = await oldVault(), before = await tree(vault), closed = path.join(vault, "Orbit", "data");
    await chmod(closed, 0o555);
    const result = await installRelease("new", vault);
    await chmod(closed, 0o755);
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /Orbit\/data\/scope\.json.*as it was before/s);
    assert.deepEqual(await tree(vault), before);
  });

  it("names what it could not put back and keeps the originals, and the next run puts them back before it installs", async () => {
    const vault = await oldVault(), before = await tree(vault);
    const result = await installRelease("new", vault, EVERYTHING, { busy: [{ path: "plugins/orbit-pdf/main.js" }, { path: "plugins/orbit-board/main.js", from: 2 }] });
    assert.equal(result.code, 1);
    assert.match(result.out, /could not be put back: \.obsidian\/plugins\/orbit-board\/main\.js/);
    assert.doesNotMatch(result.out, /as it was before/);
    const [, backup] = /The originals are in (.*\.orbit-personal-install-[^/\\\s]+[/\\]before)/.exec(result.out) || [];
    assert.ok(backup, result.out);
    assert.equal(await readFile(path.join(backup, ".obsidian/plugins/orbit-board/main.js"), "utf8"), "orbit-board old");
    const mixed = await tree(vault);
    assert.equal(mixed[".obsidian/plugins/orbit-board/main.js"], "orbit-board new");
    assert.equal(mixed[".obsidian/plugins/orbit-notify/main.js"], before[".obsidian/plugins/orbit-notify/main.js"], "the other files were put back");
    const failedAgain = await installRelease("new", vault, EVERYTHING, { busy: [{ path: "plugins/orbit-pdf/main.js" }] });
    assert.equal(failedAgain.code, 1);
    assert.deepEqual(await tree(vault), before, "the second run started from the vault as it was");
  });

  it("finishes an installation that was cut off at any point when it is started again", { timeout: 120_000 }, async () => {
    const vault = await oldVault(), before = await tree(vault);
    const wanted = await withCopy(vault, async copy => {
      const { out } = await installRelease("new", copy, EVERYTHING, { count: true });
      return { files: await tree(copy), renames: Number(/renames: (\d+)/.exec(out)[1]) };
    });
    assert.ok(wanted.renames >= WRITTEN.length);
    await Promise.all(Array.from({ length: wanted.renames }, (_, index) => withCopy(vault, async copy => {
      const cut = await installRelease("new", copy, EVERYTHING, { killAt: index + 1 });
      assert.notEqual(cut.code, 0);
      if (index % 5 === 0) {
        await withCopy(copy, async twin => {
          assert.equal((await installRelease("new", twin, EVERYTHING, { busy: [{ path: "plugins/orbit-pdf/main.js" }] })).code, 1);
          assert.deepEqual(await tree(twin), before, `cut off at ${index + 1}, then stopped by an error`);
        });
      }
      const again = await installRelease("new", copy);
      assert.equal(again.code, 0, again.out);
      assert.deepEqual(await tree(copy), wanted.files, `cut off at ${index + 1}`);
    })));
  });

  it("keeps a setting that changed after an installation was cut off", async () => {
    const vault = await oldVault(), written = WRITTEN.length;
    assert.notEqual((await installRelease("new", vault, EVERYTHING, { killAt: written + 1 })).code, 0);
    const board = path.join(vault, ".obsidian/plugins/orbit-board/data.json");
    assert.equal(JSON.parse(await readFile(board, "utf8")).projectRoot, "Projects", "the cut came after the settings");
    await writeFile(board, JSON.stringify({ projectRoot: "Elsewhere" }));
    assert.equal((await installRelease("new", vault, ["--with-network", "--enable"])).code, 0);
    assert.deepEqual(JSON.parse(await readFile(board, "utf8")), { projectRoot: "Elsewhere" });
  });

  it("puts everything back when the terminal is closed, also when the signal comes twice", { skip: process.platform === "win32" }, async () => {
    const vault = await oldVault(), before = await tree(vault), result = await installRelease("new", vault, EVERYTHING, { hangUpAt: 9 });
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /stopped.*as it was before/s);
    assert.deepEqual(await tree(vault), before);
  });

  it("does not touch the work of an installer that is still running", async () => {
    const vault = await oldVault(), work = path.join(vault, ".obsidian/.orbit-personal-install-other");
    await mkdir(work, { recursive: true });
    await writeFile(path.join(work, "journal.json"), JSON.stringify({ version: 1, pid: process.pid, files: [], folders: [] }));
    const before = await tree(vault), result = await installRelease("new", vault);
    assert.equal(result.code, 1);
    assert.match(result.out, /still running/);
    assert.deepEqual(await tree(vault), before);
  });

  it("takes back an installation that was cut off long ago, although another program has its process number by now", async () => {
    const vault = await oldVault(), before = await tree(vault), work = path.join(vault, ".obsidian/.orbit-personal-install-other"), journal = path.join(work, "journal.json");
    await mkdir(work, { recursive: true });
    await writeFile(journal, JSON.stringify({ version: 1, pid: process.pid, files: [], folders: [] }));
    const past = new Date(Date.now() - 3_600_000);
    await utimes(journal, past, past);
    const result = await installRelease("new", vault), after = await tree(vault);
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /cut off.*taken back/);
    assert.equal(Object.keys(after).some(name => name.includes(".orbit-personal-install-")), false);
    assert.equal(after["Notes/Plan.md"], before["Notes/Plan.md"]);
  });

  it("updates Projects and Cards where they are installed, also when --with-network is not given, and turns on neither", async () => {
    const list = JSON.stringify(["orbit-personal", "orbit-tweet-card"]);
    const vault = await vaultWith("with-add-ons", {
      ...Object.fromEntries(NETWORK_PLUGINS.flatMap(id => [[`.obsidian/plugins/${id}/main.js`, `${id} old`], [`.obsidian/plugins/${id}/manifest.json`, JSON.stringify({ id, version: "0.0.11" })], [`.obsidian/plugins/${id}/data.json`, "{}"]])),
      [LIST]: list,
    });
    assert.equal((await installRelease("new", vault, [])).code, 0);
    const after = await tree(vault);
    for (const id of ALL_PLUGINS) assert.equal(after[`.obsidian/plugins/${id}/main.js`], `${id} new`);
    assert.equal(after[LIST], list);
    assert.equal((await installRelease("newer", vault, ["--enable"])).code, 0);
    assert.deepEqual(JSON.parse((await tree(vault))[LIST]), ["orbit-tweet-card", ...CORE_PLUGINS], "Projects stays off");
  });

  it("refuses a build whose folder holds another plugin, before it changes anything", async () => {
    const wrong = path.join(temp, "wrong");
    await cp(path.join(await release("new"), "dist"), wrong, { recursive: true });
    await writeFile(path.join(wrong, "orbit-pdf/manifest.json"), JSON.stringify({ id: "orbit-notify", version: "new" }));
    const vault = await oldVault(), before = await tree(vault), result = await installRelease("new", vault, ["--from", wrong]);
    assert.equal(result.code, 1);
    assert.match(result.out, /orbit-pdf.*Nothing was installed/s);
    assert.deepEqual(await tree(vault), before);
  });

  it("installs where the other edition was uninstalled: kept settings and a left-over ID in the enabled list are no plugin", async () => {
    const vault = await vaultWith("after-the-other-edition", {
      ...Object.fromEntries(["orbit-identity", ...SHARED_SUITE].map(id => [`.obsidian/plugins/${id}/data.json`, JSON.stringify({ of: id })])),
      [LIST]: JSON.stringify(["dataview", "orbit-sync"]),
    });
    const result = await installRelease("new", vault, ["--enable"]), after = await tree(vault);
    assert.equal(result.code, 0, result.out);
    assert.equal(after[".obsidian/plugins/orbit-personal/main.js"], "orbit-personal new");
    for (const id of ["orbit-identity", ...SHARED_SUITE]) assert.equal(after[`.obsidian/plugins/${id}/data.json`], JSON.stringify({ of: id }), id);
    assert.equal(after[".obsidian/plugins/orbit-personal/data.json"], undefined, "settings of the other edition are not carried over");
  });

  it("still refuses the other edition when one of its program files is there", async () => {
    for (const [id, name] of [["orbit-sync", "main.js"], ["orbit-identity", "main.js"], ["orbit-comments", "styles.css"]]) {
      const vault = await vaultWith(`other-${id}`, { [`.obsidian/plugins/${id}/${name}`]: "program" }), before = await tree(vault), result = await installRelease("new", vault);
      assert.equal(result.code, 1, id);
      assert.match(result.out, new RegExp(`has the plugin ${id}`), id);
      assert.deepEqual(await tree(vault), before, id);
    }
  });
});

describe("the installer", () => {
  before(async () => {
    temp = await mkdtemp(path.join(os.tmpdir(), "orbit-personal-install-"));
    dist = path.join(temp, "dist");
    await run(process.execPath, [path.join(rootDir, "build.mjs"), "--out", dist], { cwd: rootDir });
  });
  after(async () => { if (temp) await rm(temp, { recursive: true, force: true }); });

  it("still refuses a vault with Orbit in Obsidian Team's Orbit Comments, Sync or Decisions, changing nothing", async () => {
    for (const id of SHARED_SUITE) {
      const vault = await vaultWith(`shared-${id}`, { [`.obsidian/plugins/${id}/manifest.json`]: JSON.stringify({ id, version: "0.1.0" }) });
      const result = await install(vault);
      assert.equal(result.code, 1, id);
      assert.match(result.out, new RegExp(`has the plugin ${id}`), id);
      for (const plugin of CORE_PLUGINS) assert.equal(await exists(path.join(vault, ".obsidian", "plugins", plugin)), false, `${id}: ${plugin} was not installed`);
      assert.equal(await exists(path.join(vault, ".obsidian", "community-plugins.json")), false, id);
    }
  });

  it("installs the six offline core plugins by default and leaves Orbit/data/comments untouched", async () => {
    const event = JSON.stringify({ schema: 1, id: "00000001-0000-4000-8000-000000000000", entity: "comment", entityId: "00000002-0000-4000-8000-000000000000", at: "2026-12-03T10:00:00.000Z", parents: [], patch: { text: "A comment" } });
    const rel = "Orbit/data/comments/2026-12/00000001-0000-4000-8000-000000000000.json";
    const vault = await vaultWith("personal", { [rel]: event, "Notes/Plan.md": "# Plan\n" });
    const result = await install(vault);
    assert.equal(result.code, 0, result.out);
    for (const plugin of CORE_PLUGINS) assert.equal(await exists(path.join(vault, ".obsidian", "plugins", plugin, "main.js")), true, plugin);
    for (const plugin of NETWORK_PLUGINS) assert.equal(await exists(path.join(vault, ".obsidian", "plugins", plugin, "main.js")), false, `${plugin} is opt-in`);
    assert.equal(await readFile(path.join(vault, rel), "utf8"), event);
  });

  it("installs and enables optional network add-ons (orbit-projects, orbit-tweet-card) with --with-network (BUG-305)", async () => {
    const vault = await vaultWith("personal-net", { "Notes/Plan.md": "# Plan\n" });
    const result = await install(vault, ["--with-network", "--enable"]);
    assert.equal(result.code, 0, result.out);
    for (const plugin of [...CORE_PLUGINS, ...NETWORK_PLUGINS]) {
      assert.equal(await exists(path.join(vault, ".obsidian", "plugins", plugin, "main.js")), true, plugin);
    }
    const enabled = JSON.parse(await readFile(path.join(vault, ".obsidian", "community-plugins.json"), "utf8"));
    for (const plugin of [...CORE_PLUGINS, ...NETWORK_PLUGINS]) assert.ok(enabled.includes(plugin), plugin);
  });
});

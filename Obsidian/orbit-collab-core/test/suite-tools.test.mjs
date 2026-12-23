import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { lstat, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { PLUGIN_FOLDERS, PLUGIN_IDS, pluginIdOf } from "../plugins.mjs";
import { BUILD_FILES, EDITIONS } from "../../installer/editions.mjs";
import { SUITE_ROOTS } from "../../orbit-core/build/comments.mjs";
import { createFolderDisk } from "../../orbit-testkit/disk.mjs";
import { tree } from "./helpers/one-step-installer.mjs";
import { SUITE_FOLDERS } from "./run-suites.mjs";

const run = promisify(execFile);
const coreDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const obsidianRoot = path.resolve(coreDir, "..");
const BUILDER = path.join(coreDir, "build.mjs");
const INSTALLER = path.join(coreDir, "install.mjs");
const TOOL_TIMEOUT_MS = 60_000;

function suiteTools(t) {
  const { base: root, outside } = createFolderDisk(t, {}, { prefix: "orbit-suite-tools-" });
  const env = { ...process.env, HOME: root, USERPROFILE: root, APPDATA: root, TMPDIR: root, TEMP: root, TMP: root };

  async function tool(script, args) {
    try {
      const { stdout, stderr } = await run(process.execPath, [script, ...args], { cwd: root, env, encoding: "utf8", timeout: TOOL_TIMEOUT_MS });
      return { code: 0, stdout, stderr };
    } catch (error) {
      if (typeof error.code !== "number") throw error;
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  }

  function vaultAt({ communityPlugins } = {}) {
    outside.mkdir("vault/.obsidian");
    if (communityPlugins !== undefined) outside.write("vault/.obsidian/community-plugins.json", communityPlugins);
    return path.join(root, "vault");
  }

  function buildFolder(ids = PLUGIN_IDS) {
    for (const id of ids) {
      outside.write(`out/${id}/manifest.json`, JSON.stringify({ id, version: "9.9.9" }));
      outside.write(`out/${id}/main.js`, `// ${id}\n`);
      outside.write(`out/${id}/styles.css`, `/* ${id} */\n`);
    }
    return path.join(root, "out");
  }

  return { root, outside, tool, vaultAt, buildFolder };
}

const exists = target => lstat(target).then(() => true, () => false);
const installedIds = async vault => (await readdir(path.join(vault, ".obsidian", "plugins")).catch(() => [])).sort();

test("every plugin of the suite has one folder, and that folder's manifest and suite.json name the same ID", async () => {
  assert.equal(PLUGIN_IDS.length, 10);
  for (const [id, folder] of Object.entries(PLUGIN_FOLDERS)) {
    const manifest = JSON.parse(await readFile(path.join(obsidianRoot, folder, "manifest.json"), "utf8"));
    assert.equal(manifest.id, id, `${folder}/manifest.json`);
    assert.equal(pluginIdOf(id), id);
    assert.equal(pluginIdOf(folder), id);
  }
  const suite = JSON.parse(await readFile(path.join(coreDir, "suite.json"), "utf8"));
  assert.deepEqual(Object.keys(suite.plugins).sort(), [...PLUGIN_IDS].sort());
  assert.equal(pluginIdOf("not-a-plugin"), null);
});

test("the builder refuses an unknown or misplaced argument before it builds anything", async t => {
  const { root, tool } = suiteTools(t);
  for (const args of [["--chek"], ["--bogus", "--check"], ["--check", "--bogus"], ["--out"], ["--check", "--out", "x"], ["--out", "x", "--out", "y"]]) {
    const result = await tool(BUILDER, args);
    assert.notEqual(result.code, 0, args.join(" "));
    assert.match(result.stderr, /Usage: node build\.mjs/, args.join(" "));
    assert.doesNotMatch(result.stdout, /Built |Verified /, args.join(" "));
    assert.deepEqual(await readdir(root), [], args.join(" "));
  }
});

test("a build into a folder installs all ten plugins, Split View included", async t => {
  const { root, tool, vaultAt } = suiteTools(t);
  const out = path.join(root, "out");
  const built = await tool(BUILDER, ["--out", out]);
  assert.equal(built.code, 0, built.stderr);
  assert.deepEqual((await readdir(out)).sort(), [...PLUGIN_IDS].sort());
  const vault = vaultAt();
  const installed = await tool(INSTALLER, [vault, "--from", out]);
  assert.equal(installed.code, 0, installed.stderr);
  assert.deepEqual(await installedIds(vault), [...PLUGIN_IDS].sort());
  for (const [id, folder] of Object.entries(PLUGIN_FOLDERS)) {
    const target = path.join(vault, ".obsidian", "plugins", id);
    for (const name of BUILD_FILES) {
      const bytes = await readFile(path.join(target, name));
      assert.ok(bytes.equals(await readFile(path.join(out, id, name))), `${id}/${name} differs from the staged build`);
      if (name === "main.js") assert.ok(bytes.equals(await readFile(path.join(obsidianRoot, folder, name))), `${folder}/${name} differs from the checkout; run build.mjs first`);
    }
  }
});

test("the installer takes a plugin by its folder name or its ID", async t => {
  const { tool, vaultAt, buildFolder } = suiteTools(t);
  const vault = vaultAt();
  const byFolder = await tool(INSTALLER, [vault, "--plugin", "split-explorer"]);
  assert.equal(byFolder.code, 0, byFolder.stderr);
  const byId = await tool(INSTALLER, [vault, "--plugin", "orbit-split-explorer", "--replace"]);
  assert.equal(byId.code, 0, byId.stderr);
  const out = buildFolder(["orbit-diagrams"]);
  const fromFolder = await tool(INSTALLER, [vault, "--from", out, "--plugin", "diagrams"]);
  assert.equal(fromFolder.code, 0, fromFolder.stderr);
  assert.deepEqual(await installedIds(vault), ["orbit-diagrams", "orbit-split-explorer"]);
});

test("a build folder that lacks a plugin of the suite installs nothing and names what is missing", async t => {
  const { tool, vaultAt, buildFolder } = suiteTools(t);
  const out = buildFolder(PLUGIN_IDS.filter(id => id !== "orbit-split-explorer"));
  const vault = vaultAt();
  const result = await tool(INSTALLER, [vault, "--from", out]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^Orbit in Obsidian Team installer: .*orbit-split-explorer/);
  assert.deepEqual(await installedIds(vault), []);
  const unknown = await tool(INSTALLER, [vault, "--plugin", "not-a-plugin"]);
  assert.equal(unknown.code, 1);
  assert.match(unknown.stderr, /^Orbit in Obsidian Team installer: .*not-a-plugin/);
  assert.deepEqual(await installedIds(vault), []);
});

test("a later conflict, missing build or linked target stops the entire selection before installation starts", async t => {
  for (const problem of ["existing", "missing", "link"]) {
    const { tool, vaultAt, buildFolder } = suiteTools(t);
    const out = buildFolder();
    const vault = vaultAt({ communityPlugins: '["other"]\n' });
    const plugins = path.join(vault, ".obsidian", "plugins");
    const last = PLUGIN_IDS.at(-1);
    const target = path.join(plugins, last);
    await mkdir(target, { recursive: true });
    if (problem === "missing") await rm(path.join(out, last, "styles.css"));
    if (problem === "link") await symlink(path.join(out, last, "main.js"), path.join(target, "main.js"));
    const result = await tool(INSTALLER, [vault, "--from", out, "--enable", ...(problem === "existing" ? [] : ["--replace"])]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Already installed|Missing regular build file|symlink/);
    assert.deepEqual(await installedIds(vault), [last], problem);
    assert.equal(result.stdout, "");
    assert.equal(await readFile(path.join(vault, ".obsidian", "community-plugins.json"), "utf8"), '["other"]\n');
  }
});

test("the installer refuses a vault that runs the Personal edition, for the whole suite and for one plugin, before it writes anything", async t => {
  const { outside, tool, vaultAt, buildFolder } = suiteTools(t);
  const out = buildFolder();
  const { product } = EDITIONS[EDITIONS.team.other];
  for (const id of EDITIONS.team.refuses) {
    for (const file of BUILD_FILES) {
      const vault = vaultAt({ communityPlugins: JSON.stringify([id, "orbit-board"]) });
      outside.write(`vault/.obsidian/plugins/${id}/${file}`, "personal");
      outside.write("vault/.obsidian/plugins/orbit-board/main.js", "personal");
      const before = tree(vault);
      for (const selection of [[], ["--plugin", "orbit-diagrams"]]) {
        const result = await tool(INSTALLER, [vault, "--from", out, "--replace", "--enable", ...selection]);
        assert.equal(result.code, 1, `${id}/${file} ${selection.join(" ")}: ${result.stdout}`);
        assert.ok(result.stderr.startsWith("Orbit in Obsidian Team installer: ") && result.stderr.includes(`runs ${product}: it has the plugin ${id}.`), result.stderr);
        assert.match(result.stderr, /Nothing was installed\..*--edition personal --uninstall/);
        assert.deepEqual(tree(vault), before);
      }
      await rm(vault, { recursive: true });
    }
  }
});

test("the settings that a removed Personal edition leaves behind do not stop the installer, and they stay", async t => {
  const { outside, tool, vaultAt, buildFolder } = suiteTools(t);
  const vault = vaultAt();
  for (const id of EDITIONS.team.refuses) outside.write(`vault/.obsidian/plugins/${id}/data.json`, "kept");
  const result = await tool(INSTALLER, [vault, "--from", buildFolder(), "--enable"]);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(await installedIds(vault), [...PLUGIN_IDS, ...EDITIONS.team.refuses].sort());
  for (const id of EDITIONS.team.refuses) assert.deepEqual(tree(path.join(vault, ".obsidian", "plugins", id)), { "data.json": "kept" });
});

test("a malformed community-plugins.json stops the installer with its own message before any plugin is written", async t => {
  const { tool, vaultAt, buildFolder } = suiteTools(t);
  const out = buildFolder();
  const vault = vaultAt({ communityPlugins: "[\"other-plugin\"," });
  const result = await tool(INSTALLER, [vault, "--from", out, "--enable"]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^Orbit in Obsidian Team installer: community-plugins\.json/);
  assert.doesNotMatch(result.stderr, /\n\s+at /);
  assert.deepEqual(await installedIds(vault), []);
  assert.equal(await readFile(path.join(vault, ".obsidian", "community-plugins.json"), "utf8"), "[\"other-plugin\",");
});

test("a configuration name that leaves the vault is refused before the installer reads anything there", async t => {
  const { root, tool, vaultAt, buildFolder } = suiteTools(t);
  const out = buildFolder();
  const vault = vaultAt();
  await writeFile(path.join(root, "community-plugins.json"), "not json");
  const result = await tool(INSTALLER, [vault, "--from", out, "--config", "..", "--enable"]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^Orbit in Obsidian Team installer: The config directory must be a single directory name\./);
  assert.deepEqual(await installedIds(vault), []);
});

test("--enable adds the installed plugins to community-plugins.json, keeps the others and leaves no temporary file", async t => {
  const { tool, vaultAt, buildFolder } = suiteTools(t);
  const out = buildFolder();
  const vault = vaultAt({ communityPlugins: "[\"other-plugin\",\"orbit-board\"]\n" });
  const result = await tool(INSTALLER, [vault, "--from", out, "--enable"]);
  assert.equal(result.code, 0, result.stderr);
  const enabled = JSON.parse(await readFile(path.join(vault, ".obsidian", "community-plugins.json"), "utf8"));
  assert.deepEqual(enabled, ["other-plugin", "orbit-board", ...PLUGIN_IDS.filter(id => id !== "orbit-board")]);
  assert.deepEqual((await readdir(path.join(vault, ".obsidian"))).sort(), ["community-plugins.json", "plugins"]);
  assert.equal(await exists(path.join(vault, ".obsidian", "plugins", "orbit-split-explorer", "main.js")), true);
});

test("the comment tool and the suite runner cover every plugin folder of plugins.mjs, the two core folders and the test kit, and nothing else; the comment tool also covers the installers", () => {
  const folders = ["orbit-core", "orbit-collab-core", "orbit-testkit", ...Object.values(PLUGIN_FOLDERS)].sort();
  assert.deepEqual(SUITE_ROOTS.collab.filter(root => root !== "install.sh" && root !== "installer").sort(), folders);
  assert.ok(SUITE_ROOTS.collab.includes("install.sh") && SUITE_ROOTS.collab.includes("installer"));
  assert.deepEqual([...SUITE_FOLDERS].sort(), folders);
});

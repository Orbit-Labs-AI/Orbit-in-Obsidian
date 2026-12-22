import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { PLUGIN_FOLDERS, PLUGIN_IDS, pluginIdOf } from "../plugins.mjs";
import { SUITE_ROOTS } from "../../orbit-core/build/comments.mjs";
import { SUITE_FOLDERS } from "./run-suites.mjs";

const run = promisify(execFile);
const coreDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const obsidianRoot = path.resolve(coreDir, "..");
const BUILDER = path.join(coreDir, "build.mjs");
const INSTALLER = path.join(coreDir, "install.mjs");
const TOOL_TIMEOUT_MS = 60_000;

async function tool(script, args) {
  try {
    const { stdout, stderr } = await run(process.execPath, [script, ...args], { encoding: "utf8", timeout: TOOL_TIMEOUT_MS });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: typeof error.code === "number" ? error.code : 1, stdout: error.stdout || "", stderr: error.stderr || "" };
  }
}

const exists = target => lstat(target).then(() => true, () => false);

async function scratch(name) {
  return mkdtemp(path.join(os.tmpdir(), `orbit-suite-tools-${name}-`));
}

async function vaultAt(root, { communityPlugins } = {}) {
  const vault = path.join(root, "vault");
  await mkdir(path.join(vault, ".obsidian"), { recursive: true });
  if (communityPlugins !== undefined) await writeFile(path.join(vault, ".obsidian", "community-plugins.json"), communityPlugins);
  return vault;
}

async function buildFolder(root, ids = PLUGIN_IDS) {
  const out = path.join(root, "out");
  for (const id of ids) {
    const folder = path.join(out, id);
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "manifest.json"), JSON.stringify({ id, version: "9.9.9" }));
    await writeFile(path.join(folder, "main.js"), `// ${id}\n`);
    await writeFile(path.join(folder, "styles.css"), `/* ${id} */\n`);
  }
  return out;
}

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

test("the builder refuses an unknown or misplaced argument before it builds anything", async () => {
  for (const args of [["--chek"], ["--bogus", "--check"], ["--check", "--bogus"], ["--out"], ["--check", "--out", "x"], ["--out", "x", "--out", "y"]]) {
    const result = await tool(BUILDER, args);
    assert.notEqual(result.code, 0, args.join(" "));
    assert.match(result.stderr, /Usage: node build\.mjs/, args.join(" "));
    assert.doesNotMatch(result.stdout, /Built |Verified /, args.join(" "));
  }
});

test("a build into a folder installs all ten plugins, Split View included", async () => {
  const root = await scratch("build");
  try {
    const out = path.join(root, "out");
    const built = await tool(BUILDER, ["--out", out]);
    assert.equal(built.code, 0, built.stderr);
    assert.deepEqual((await readdir(out)).sort(), [...PLUGIN_IDS].sort());
    const vault = await vaultAt(root);
    const installed = await tool(INSTALLER, [vault, "--from", out]);
    assert.equal(installed.code, 0, installed.stderr);
    assert.deepEqual(await installedIds(vault), [...PLUGIN_IDS].sort());
    for (const [id, folder] of Object.entries(PLUGIN_FOLDERS)) {
      assert.equal(await readFile(path.join(vault, ".obsidian", "plugins", id, "main.js"), "utf8"), await readFile(path.join(obsidianRoot, folder, "main.js"), "utf8"), id);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the installer takes a plugin by its folder name or its ID", async () => {
  const root = await scratch("names");
  try {
    const vault = await vaultAt(root);
    const byFolder = await tool(INSTALLER, [vault, "--plugin", "split-explorer"]);
    assert.equal(byFolder.code, 0, byFolder.stderr);
    const byId = await tool(INSTALLER, [vault, "--plugin", "orbit-split-explorer", "--replace"]);
    assert.equal(byId.code, 0, byId.stderr);
    const out = await buildFolder(root, ["orbit-diagrams"]);
    const fromFolder = await tool(INSTALLER, [vault, "--from", out, "--plugin", "diagrams"]);
    assert.equal(fromFolder.code, 0, fromFolder.stderr);
    assert.deepEqual(await installedIds(vault), ["orbit-diagrams", "orbit-split-explorer"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a build folder that lacks a plugin of the suite installs nothing and names what is missing", async () => {
  const root = await scratch("missing");
  try {
    const out = await buildFolder(root, PLUGIN_IDS.filter(id => id !== "orbit-split-explorer"));
    const vault = await vaultAt(root);
    const result = await tool(INSTALLER, [vault, "--from", out]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /^Orbit in Obsidian Team installer: .*orbit-split-explorer/);
    assert.deepEqual(await installedIds(vault), []);
    const unknown = await tool(INSTALLER, [vault, "--plugin", "not-a-plugin"]);
    assert.equal(unknown.code, 1);
    assert.match(unknown.stderr, /^Orbit in Obsidian Team installer: .*not-a-plugin/);
    assert.deepEqual(await installedIds(vault), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a later conflict, missing build or linked target stops the entire selection before installation starts", async t => {
  for (const problem of ["existing", "missing", "link"]) {
    const root = await scratch(problem);
    t.after(() => rm(root, { recursive: true, force: true }));
    const out = await buildFolder(root);
    const vault = await vaultAt(root, { communityPlugins: '["other"]\n' });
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

test("a malformed community-plugins.json stops the installer with its own message before any plugin is written", async () => {
  const root = await scratch("enable");
  try {
    const out = await buildFolder(root);
    const vault = await vaultAt(root, { communityPlugins: "[\"other-plugin\"," });
    const result = await tool(INSTALLER, [vault, "--from", out, "--enable"]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /^Orbit in Obsidian Team installer: community-plugins\.json/);
    assert.doesNotMatch(result.stderr, /\n\s+at /);
    assert.deepEqual(await installedIds(vault), []);
    assert.equal(await readFile(path.join(vault, ".obsidian", "community-plugins.json"), "utf8"), "[\"other-plugin\",");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a configuration name that leaves the vault is refused before the installer reads anything there", async () => {
  const root = await scratch("config");
  try {
    const out = await buildFolder(root);
    const vault = await vaultAt(root);
    await writeFile(path.join(root, "community-plugins.json"), "not json");
    const result = await tool(INSTALLER, [vault, "--from", out, "--config", "..", "--enable"]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /^Orbit in Obsidian Team installer: The config directory must be a single directory name\./);
    assert.deepEqual(await installedIds(vault), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("--enable adds the installed plugins to community-plugins.json, keeps the others and leaves no temporary file", async () => {
  const root = await scratch("enabled");
  try {
    const out = await buildFolder(root);
    const vault = await vaultAt(root, { communityPlugins: "[\"other-plugin\",\"orbit-board\"]\n" });
    const result = await tool(INSTALLER, [vault, "--from", out, "--enable"]);
    assert.equal(result.code, 0, result.stderr);
    const enabled = JSON.parse(await readFile(path.join(vault, ".obsidian", "community-plugins.json"), "utf8"));
    assert.deepEqual(enabled, ["other-plugin", "orbit-board", ...PLUGIN_IDS.filter(id => id !== "orbit-board")]);
    assert.deepEqual((await readdir(path.join(vault, ".obsidian"))).sort(), ["community-plugins.json", "plugins"]);
    assert.equal(await exists(path.join(vault, ".obsidian", "plugins", "orbit-split-explorer", "main.js")), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the comment tool and the suite runner cover every plugin folder of plugins.mjs, the two core folders and the test kit, and nothing else; the comment tool also covers the installers", () => {
  const folders = ["orbit-core", "orbit-collab-core", "orbit-testkit", ...Object.values(PLUGIN_FOLDERS)].sort();
  assert.deepEqual(SUITE_ROOTS.collab.filter(root => root !== "install.sh" && root !== "installer").sort(), folders);
  assert.ok(SUITE_ROOTS.collab.includes("install.sh") && SUITE_ROOTS.collab.includes("installer"));
  assert.deepEqual([...SUITE_FOLDERS].sort(), folders);
});

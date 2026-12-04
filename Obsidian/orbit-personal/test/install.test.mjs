import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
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

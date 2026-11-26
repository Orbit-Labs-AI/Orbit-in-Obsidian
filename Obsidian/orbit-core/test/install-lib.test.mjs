import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { installPlugin } from "../build/install-lib.mjs";

describe("orbit-core install-lib", () => {
  it("installs into custom configDir, enforces --replace, preserves data.json, and rejects symlinks", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-install-"));
    try {
      const src = path.join(tmp, "dist", "orbit-sample");
      const vault = path.join(tmp, "Vault");
      const config = path.join(vault, ".obsidian-custom");
      await mkdir(src, { recursive: true });
      await mkdir(config, { recursive: true });

      await writeFile(path.join(src, "manifest.json"), JSON.stringify({ id: "orbit-sample", version: "1.2.3" }));
      await writeFile(path.join(src, "main.js"), "// v1\n");
      await writeFile(path.join(src, "styles.css"), "/* v1 */\n");

      const first = await installPlugin({
        sourceDir: src,
        vaultPath: vault,
        configDirName: ".obsidian-custom",
        replace: false,
      });
      assert.equal(first.id, "orbit-sample");
      assert.equal(await readFile(path.join(first.target, "main.js"), "utf8"), "// v1\n");

      await writeFile(path.join(first.target, "data.json"), JSON.stringify({ token: "keep-me" }));
      await writeFile(path.join(first.target, "device.json"), JSON.stringify({ id: "dev-1" }));

      await assert.rejects(
        installPlugin({ sourceDir: src, vaultPath: vault, configDirName: ".obsidian-custom", replace: false }),
        /Already installed/,
      );

      await writeFile(path.join(src, "main.js"), "// v2\n");
      await installPlugin({ sourceDir: src, vaultPath: vault, configDirName: ".obsidian-custom", replace: true });
      assert.equal(await readFile(path.join(first.target, "main.js"), "utf8"), "// v2\n");
      assert.equal(JSON.parse(await readFile(path.join(first.target, "data.json"), "utf8")).token, "keep-me");
      assert.equal(JSON.parse(await readFile(path.join(first.target, "device.json"), "utf8")).id, "dev-1");

      await assert.rejects(
        installPlugin({ sourceDir: src, vaultPath: vault, configDirName: "../outside", replace: true }),
        /single directory name/,
      );

      const linkVault = path.join(tmp, "LinkVault");
      await symlink(vault, linkVault);
      await assert.rejects(
        installPlugin({ sourceDir: src, vaultPath: linkVault, configDirName: ".obsidian-custom", replace: true }),
        /non-symlink directory/,
      );

      const symTargetDir = path.join(vault, ".obsidian-custom", "plugins", "orbit-symlink");
      await symlink(src, symTargetDir);
      await writeFile(path.join(src, "manifest.json"), JSON.stringify({ id: "orbit-symlink", version: "1.0.0" }));
      await assert.rejects(
        installPlugin({ sourceDir: src, vaultPath: vault, configDirName: ".obsidian-custom", replace: true }),
        /symlink/,
      );
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("orbit-core install-lib swap", () => {
  async function fixture() {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-install-swap-"));
    const src = path.join(tmp, "dist", "orbit-sample");
    const vault = path.join(tmp, "Vault");
    await mkdir(src, { recursive: true });
    await mkdir(path.join(vault, ".obsidian", "plugins", "orbit-sample"), { recursive: true });
    await writeFile(path.join(vault, ".obsidian", "plugins", "orbit-sample", "main.js"), "// old\n");
    await writeFile(path.join(vault, ".obsidian", "plugins", "orbit-sample", "data.json"), "{\"kept\":true}\n");
    await writeFile(path.join(src, "manifest.json"), JSON.stringify({ id: "orbit-sample", version: "2.0.0" }));
    await writeFile(path.join(src, "main.js"), "// new\n");
    await writeFile(path.join(src, "styles.css"), "");
    return { tmp, src, vault, plugins: path.join(vault, ".obsidian", "plugins") };
  }

  it("never leaves a second folder of the plugin in the plugins folder, during or after the swap", async () => {
    const { tmp, src, vault, plugins } = await fixture();
    try {
      const seen = [];
      const watchingRename = async (from, to) => { seen.push(await readdir(plugins)); return rename(from, to); };
      await installPlugin({ sourceDir: src, vaultPath: vault, rename: watchingRename });
      for (const listing of [...seen, await readdir(plugins)]) assert.deepEqual(listing.filter(name => name !== "orbit-sample"), []);
      assert.deepEqual((await readdir(path.join(vault, ".obsidian"))).filter(name => name.startsWith(".orbit-install")), []);
      assert.equal(await readFile(path.join(plugins, "orbit-sample", "data.json"), "utf8"), "{\"kept\":true}\n");
    } finally { await rm(tmp, { recursive: true, force: true }); }
  });

  it("puts the old installation back when the swap fails, and leaves no staging folder", async () => {
    const { tmp, src, vault, plugins } = await fixture();
    try {
      let calls = 0;
      const failingRename = async (from, to) => { calls++; if (calls === 2) throw Object.assign(new Error("swap failed"), { code: "EBUSY" }); return rename(from, to); };
      await assert.rejects(installPlugin({ sourceDir: src, vaultPath: vault, rename: failingRename }), /swap failed/);
      assert.equal(await readFile(path.join(plugins, "orbit-sample", "main.js"), "utf8"), "// old\n");
      assert.deepEqual(await readdir(plugins), ["orbit-sample"]);
      assert.deepEqual((await readdir(path.join(vault, ".obsidian"))).filter(name => name.startsWith(".orbit-install")), []);
    } finally { await rm(tmp, { recursive: true, force: true }); }
  });
});

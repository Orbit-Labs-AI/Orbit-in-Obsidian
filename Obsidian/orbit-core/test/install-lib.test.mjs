import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { installPlugin, installPlugins } from "../build/install-lib.mjs";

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

  it("keeps every original and names the recovery folder if the disk also refuses a restore", async t => {
    const { tmp, src, vault, plugins } = await fixture();
    t.after(() => rm(tmp, { recursive: true, force: true }));
    const config = path.dirname(plugins);
    const target = path.join(plugins, "orbit-sample");
    await writeFile(path.join(target, "styles.css"), "old css");
    let calls = 0;
    const locked = async (from, to) => {
      if (++calls > 1) throw new Error("EBUSY");
      return rename(from, to);
    };
    let message = "";
    await assert.rejects(installPlugin({ sourceDir: src, vaultPath: vault, rename: locked }), error => {
      message = error.message;
      return /EBUSY/.test(message);
    });
    const backups = (await readdir(config)).filter(name => name.includes("backup"));
    assert.equal(backups.length, 1, message);
    const folder = path.join(config, backups[0]);
    assert.ok(message.includes(folder), message);
    assert.equal(await readFile(path.join(folder, "orbit-sample", "main.js"), "utf8"), "// old\n");
    assert.equal(await readFile(path.join(folder, "orbit-sample", "styles.css"), "utf8"), "old css");
    assert.equal(await readFile(path.join(target, "data.json"), "utf8"), "{\"kept\":true}\n");
  });

  it("checks the installed bytes and restores the previous build if a move reports success but writes a short file", async t => {
    const { tmp, src, vault, plugins } = await fixture();
    t.after(() => rm(tmp, { recursive: true, force: true }));
    const target = path.join(plugins, "orbit-sample");
    const short = async (from, to) => {
      await rename(from, to);
      if (to.endsWith(path.join("orbit-sample", "styles.css"))) await writeFile(to, "wrong");
    };
    await assert.rejects(installPlugin({ sourceDir: src, vaultPath: vault, rename: short }), /verif/i);
    assert.deepEqual((await readdir(target)).sort(), ["data.json", "main.js"]);
    assert.equal(await readFile(path.join(target, "main.js"), "utf8"), "// old\n");
  });

  it("a failed enabled-list move rolls back both new and upgraded plugins, even if the move already took effect", async t => {
    const { tmp, src, vault, plugins } = await fixture();
    t.after(() => rm(tmp, { recursive: true, force: true }));
    const other = path.join(tmp, "other");
    await mkdir(other);
    await writeFile(path.join(other, "manifest.json"), '{"id":"other"}');
    await writeFile(path.join(other, "main.js"), "other");
    await writeFile(path.join(other, "styles.css"), "");
    const config = path.dirname(plugins);
    const enabled = path.join(config, "community-plugins.json");
    await writeFile(enabled, '["kept"]\r\n');
    let fail = true;
    const failAfterListMove = async (from, to) => {
      await rename(from, to);
      if (fail && path.basename(to) === "community-plugins.json") {
        fail = false;
        throw new Error("failed list move");
      }
    };
    const sources = [{ sourceDir: src }, { sourceDir: other }];
    await assert.rejects(installPlugins({ sources, vaultPath: vault, enable: true, rename: failAfterListMove }), /failed list move.*restored/);
    assert.deepEqual((await readdir(config)).sort(), ["community-plugins.json", "plugins"]);
    assert.deepEqual(await readdir(plugins), ["orbit-sample"]);
    assert.equal(await readFile(enabled, "utf8"), '["kept"]\r\n');
    assert.equal(await readFile(path.join(plugins, "orbit-sample", "main.js"), "utf8"), "// old\n");
    assert.deepEqual((await readdir(path.join(plugins, "orbit-sample"))).sort(), ["data.json", "main.js"]);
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

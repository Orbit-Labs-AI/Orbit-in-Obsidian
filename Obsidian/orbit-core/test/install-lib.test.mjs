import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { createFolderDisk } from "../../orbit-testkit/disk.mjs";
import { applyInstallPlan, installPlugin, installPlugins, planInstallPlugins } from "../build/install-lib.mjs";

describe("orbit-core install-lib", () => {
  it("installs into custom configDir, enforces --replace, preserves data.json, and rejects symlinks", async t => {
    const disk = createFolderDisk(t, {
      "dist/orbit-sample/manifest.json": JSON.stringify({ id: "orbit-sample", version: "1.2.3" }),
      "dist/orbit-sample/main.js": "// v1\n",
      "dist/orbit-sample/styles.css": "/* v1 */\n",
      "Vault/.obsidian-custom/": "",
    });
    const src = disk.at("dist/orbit-sample");
    const vault = disk.at("Vault");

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

    const linkVault = disk.at("LinkVault");
    await symlink(vault, linkVault, "junction");
    await assert.rejects(
      installPlugin({ sourceDir: src, vaultPath: linkVault, configDirName: ".obsidian-custom", replace: true }),
      /non-symlink directory/,
    );

    const symTargetDir = path.join(vault, ".obsidian-custom", "plugins", "orbit-symlink");
    await symlink(src, symTargetDir, "junction");
    await writeFile(path.join(src, "manifest.json"), JSON.stringify({ id: "orbit-symlink", version: "1.0.0" }));
    await assert.rejects(
      installPlugin({ sourceDir: src, vaultPath: vault, configDirName: ".obsidian-custom", replace: true }),
      /symlink/,
    );
  });

  it("shares one read-only plan for preview and apply and does not rewrite an unchanged community-plugins.json", async t => {
    const disk = createFolderDisk(t, {
      "dist/orbit-sample/manifest.json": JSON.stringify({ id: "orbit-sample", version: "1.2.3" }),
      "dist/orbit-sample/main.js": "// v1\n",
      "dist/orbit-sample/styles.css": "/* v1 */\n",
      "Vault/.obsidian/community-plugins.json": '["other","orbit-sample"]',
      "Vault/.obsidian/plugins/orbit-sample/main.js": "// old\n",
    });
    const sourceDir = disk.at("dist/orbit-sample");
    const vaultPath = disk.at("Vault");

    await assert.rejects(
      planInstallPlugins({ sources: [{ sourceDir }], vaultPath, replace: false, enable: true }),
      /Already installed/,
    );

    const plan = await planInstallPlugins({ sources: [{ sourceDir }], vaultPath, replace: true, enable: true });
    assert.deepEqual(plan.enableAdded, []);
    assert.equal(plan.changes.some(c => c.key === "community-plugins.json"), false);
    await applyInstallPlan(plan);
    assert.equal(await readFile(disk.at("Vault/.obsidian/community-plugins.json"), "utf8"), '["other","orbit-sample"]');
    assert.equal(await readFile(disk.at("Vault/.obsidian/plugins/orbit-sample/main.js"), "utf8"), "// v1\n");
  });

  it("retains the community-plugins.json read precondition on no-op plans and aborts or rolls back on concurrent sync changes", async t => {
    const disk = createFolderDisk(t, {
      "dist/orbit/manifest.json": JSON.stringify({ id: "orbit", version: "0.1.0-dev.24" }),
      "dist/orbit/main.js": "// new orbit\n",
      "dist/orbit/styles.css": "/* new */\n",
      "Vault/.obsidian/community-plugins.json": '["other","orbit"]',
      "Vault/.obsidian/plugins/orbit/main.js": "// old orbit\n",
      "Vault/.obsidian/plugins/orbit/manifest.json": JSON.stringify({ id: "orbit", version: "0.1.0-dev.23" }),
      "Vault/.obsidian/plugins/orbit/styles.css": "/* old */\n",
    });
    const sourceDir = disk.at("dist/orbit");
    const vaultPath = disk.at("Vault");
    const enabledFile = disk.at("Vault/.obsidian/community-plugins.json");
    const refuseEnabled = { match: id => id === "orbit-sync", message: id => `refused ${id}` };

    const prePlan = await planInstallPlugins({ sources: [{ sourceDir, id: "orbit" }], vaultPath, replace: true, enable: true, refuseEnabled });
    assert.deepEqual(prePlan.enableAdded, []);
    assert.equal(prePlan.changes.some(c => c.key === "community-plugins.json"), false);
    assert.equal(prePlan.guards.length, 1);
    const syncedBetween = '["other","orbit","orbit-sync"]\n';
    await writeFile(enabledFile, syncedBetween);
    await assert.rejects(applyInstallPlan(prePlan), /Verification failed .*Nothing was changed\./);
    assert.equal(await readFile(enabledFile, "utf8"), syncedBetween);
    assert.equal(await readFile(disk.at("Vault/.obsidian/plugins/orbit/main.js"), "utf8"), "// old orbit\n");

    await writeFile(enabledFile, '["other","orbit"]');
    const midPlan = await planInstallPlugins({ sources: [{ sourceDir, id: "orbit" }], vaultPath, replace: true, enable: true, refuseEnabled });
    const syncedMid = '["other","orbit-sync"]\n';
    disk.faults.after("rename", { path: "Vault/.obsidian/plugins/orbit/main.js" }, () => writeFile(enabledFile, syncedMid));
    await assert.rejects(applyInstallPlan(midPlan, { rename: disk.fs.promises.rename }), /Verification failed .*The previous installation was restored\./);
    disk.faults.assertUsed();
    assert.equal(await readFile(enabledFile, "utf8"), syncedMid);
    assert.equal(await readFile(disk.at("Vault/.obsidian/plugins/orbit/main.js"), "utf8"), "// old orbit\n");

    const absentDisk = createFolderDisk(t, {
      "dist/orbit/manifest.json": JSON.stringify({ id: "orbit", version: "0.1.0-dev.24" }),
      "dist/orbit/main.js": "// new orbit\n",
      "dist/orbit/styles.css": "/* new */\n",
      "Vault/.obsidian/": "",
    });
    const absentPlan = await planInstallPlugins({
      sources: [{ sourceDir: absentDisk.at("dist/orbit"), id: "orbit" }],
      vaultPath: absentDisk.at("Vault"),
      replace: false,
      enable: false,
      refuseEnabled,
    });
    assert.equal(absentPlan.guards.length, 1);
    await writeFile(absentDisk.at("Vault/.obsidian/community-plugins.json"), '["orbit-sync"]\n');
    await assert.rejects(applyInstallPlan(absentPlan), /Verification failed .*Nothing was changed\./);
    assert.equal(await readFile(absentDisk.at("Vault/.obsidian/community-plugins.json"), "utf8"), '["orbit-sync"]\n');
    assert.deepEqual(await readdir(absentDisk.at("Vault/.obsidian")), ["community-plugins.json"]);
  });

  it("preserves community-plugins.json synced right after the list move, with and without an earlier list, while restoring plugins", async t => {
    const withList = createFolderDisk(t, {
      "dist/orbit/manifest.json": JSON.stringify({ id: "orbit", version: "0.1.0-dev.24" }),
      "dist/orbit/main.js": "// new orbit\n",
      "dist/orbit/styles.css": "/* new */\n",
      "Vault/.obsidian/community-plugins.json": '["other"]\n',
      "Vault/.obsidian/plugins/orbit/main.js": "// old orbit\n",
      "Vault/.obsidian/plugins/orbit/manifest.json": JSON.stringify({ id: "orbit", version: "0.1.0-dev.23" }),
      "Vault/.obsidian/plugins/orbit/styles.css": "/* old */\n",
    });
    const enabledWith = withList.at("Vault/.obsidian/community-plugins.json");
    const syncedWith = '["other","enabled-by-sync"]\n';
    withList.faults.after("rename", { path: "Vault/.obsidian/community-plugins.json" }, () => writeFile(enabledWith, syncedWith));
    await assert.rejects(
      installPlugins({
        sources: [{ sourceDir: withList.at("dist/orbit"), id: "orbit" }],
        vaultPath: withList.at("Vault"),
        replace: true,
        enable: true,
        rename: withList.fs.promises.rename,
      }),
      /Verification failed .*keeping the concurrent changes in community-plugins\.json\./,
    );
    withList.faults.assertUsed();
    assert.equal(await readFile(enabledWith, "utf8"), syncedWith);
    assert.equal(await readFile(withList.at("Vault/.obsidian/plugins/orbit/main.js"), "utf8"), "// old orbit\n");

    const withoutList = createFolderDisk(t, {
      "dist/orbit/manifest.json": JSON.stringify({ id: "orbit", version: "0.1.0-dev.24" }),
      "dist/orbit/main.js": "// new orbit\n",
      "dist/orbit/styles.css": "/* new */\n",
      "Vault/.obsidian/": "",
    });
    const enabledWithout = withoutList.at("Vault/.obsidian/community-plugins.json");
    const syncedWithout = '["enabled-by-sync"]\n';
    withoutList.faults.after("rename", { path: "Vault/.obsidian/community-plugins.json" }, () => writeFile(enabledWithout, syncedWithout));
    await assert.rejects(
      installPlugins({
        sources: [{ sourceDir: withoutList.at("dist/orbit"), id: "orbit" }],
        vaultPath: withoutList.at("Vault"),
        replace: false,
        enable: true,
        rename: withoutList.fs.promises.rename,
      }),
      /Verification failed .*keeping the concurrent changes in community-plugins\.json\./,
    );
    withoutList.faults.assertUsed();
    assert.equal(await readFile(enabledWithout, "utf8"), syncedWithout);
    assert.deepEqual(await readdir(withoutList.at("Vault/.obsidian")), ["community-plugins.json"]);
  });
});

describe("orbit-core install-lib swap", () => {
  function fixture(t) {
    const disk = createFolderDisk(t, {
      "Vault/.obsidian/plugins/orbit-sample/main.js": "// old\n",
      "Vault/.obsidian/plugins/orbit-sample/data.json": "{\"kept\":true}\n",
      "dist/orbit-sample/manifest.json": JSON.stringify({ id: "orbit-sample", version: "2.0.0" }),
      "dist/orbit-sample/main.js": "// new\n",
      "dist/orbit-sample/styles.css": "",
    });
    t.after(() => disk.faults.assertUsed());
    const config = disk.at("Vault/.obsidian");
    const plugins = path.join(config, "plugins");
    const target = path.join(plugins, "orbit-sample");
    const options = { sourceDir: disk.at("dist/orbit-sample"), vaultPath: disk.at("Vault"), rename: disk.fs.promises.rename };
    return { disk, config, plugins, target, options };
  }

  it("never leaves a second folder of the plugin in the plugins folder, during or after the swap", async t => {
    const { disk, config, plugins, target, options } = fixture(t);
    const seen = [];
    disk.faults.before("rename", { times: Infinity }, async () => { seen.push(await readdir(plugins)); });
    await installPlugin(options);
    for (const listing of [...seen, await readdir(plugins)]) assert.deepEqual(listing.filter(name => name !== "orbit-sample"), []);
    assert.deepEqual((await readdir(config)).filter(name => name.startsWith(".orbit-install")), []);
    assert.equal(await readFile(path.join(target, "data.json"), "utf8"), "{\"kept\":true}\n");
  });

  it("keeps every original and names the recovery folder if the disk also refuses a restore", async t => {
    const { disk, config, target, options } = fixture(t);
    await writeFile(path.join(target, "styles.css"), "old css");
    disk.faults.fail("rename", { nth: 2, times: Infinity, code: "EBUSY" });
    let message = "";
    await assert.rejects(installPlugin(options), error => {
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
    const { disk, target, options } = fixture(t);
    disk.faults.after("rename", { path: "Vault/.obsidian/plugins/orbit-sample/styles.css" }, ({ dest }) => writeFile(dest, "wrong"));
    await assert.rejects(installPlugin(options), /verif/i);
    assert.deepEqual((await readdir(target)).sort(), ["data.json", "main.js"]);
    assert.equal(await readFile(path.join(target, "main.js"), "utf8"), "// old\n");
  });

  it("a failed enabled-list move rolls back both new and upgraded plugins, even if the move already took effect", async t => {
    const { disk, config, plugins, target, options } = fixture(t);
    disk.outside.write("other/manifest.json", '{"id":"other"}');
    disk.outside.write("other/main.js", "other");
    disk.outside.write("other/styles.css", "");
    const enabled = path.join(config, "community-plugins.json");
    await writeFile(enabled, '["kept"]\r\n');
    disk.faults.after("rename", { path: "Vault/.obsidian/community-plugins.json" }, () => { throw new Error("failed list move"); });
    const sources = [{ sourceDir: options.sourceDir }, { sourceDir: disk.at("other") }];
    await assert.rejects(installPlugins({ sources, vaultPath: options.vaultPath, enable: true, rename: options.rename }), /failed list move.*restored/);
    assert.deepEqual((await readdir(config)).sort(), ["community-plugins.json", "plugins"]);
    assert.deepEqual(await readdir(plugins), ["orbit-sample"]);
    assert.equal(await readFile(enabled, "utf8"), '["kept"]\r\n');
    assert.equal(await readFile(path.join(target, "main.js"), "utf8"), "// old\n");
    assert.deepEqual((await readdir(target)).sort(), ["data.json", "main.js"]);
  });

  it("puts the old installation back when the swap fails, and leaves no staging folder", async t => {
    const { disk, config, plugins, target, options } = fixture(t);
    disk.faults.fail("rename", { nth: 2, code: Object.assign(new Error("swap failed"), { code: "EBUSY" }) });
    await assert.rejects(installPlugin(options), /swap failed/);
    assert.equal(await readFile(path.join(target, "main.js"), "utf8"), "// old\n");
    assert.deepEqual(await readdir(plugins), ["orbit-sample"]);
    assert.deepEqual((await readdir(config)).filter(name => name.startsWith(".orbit-install")), []);
  });
});

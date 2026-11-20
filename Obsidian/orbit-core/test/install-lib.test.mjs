import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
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

      // Preserve user plugin data across upgrades.
      await writeFile(path.join(first.target, "data.json"), JSON.stringify({ token: "keep-me" }));
      await writeFile(path.join(first.target, "device.json"), JSON.stringify({ id: "dev-1" }));

      // Reject upgrade without replace.
      await assert.rejects(
        installPlugin({ sourceDir: src, vaultPath: vault, configDirName: ".obsidian-custom", replace: false }),
        /Already installed/,
      );

      // Upgrade with replace preserves data.json & device.json.
      await writeFile(path.join(src, "main.js"), "// v2\n");
      await installPlugin({ sourceDir: src, vaultPath: vault, configDirName: ".obsidian-custom", replace: true });
      assert.equal(await readFile(path.join(first.target, "main.js"), "utf8"), "// v2\n");
      assert.equal(JSON.parse(await readFile(path.join(first.target, "data.json"), "utf8")).token, "keep-me");
      assert.equal(JSON.parse(await readFile(path.join(first.target, "device.json"), "utf8")).id, "dev-1");

      // Reject path traversal in configDirName.
      await assert.rejects(
        installPlugin({ sourceDir: src, vaultPath: vault, configDirName: "../outside", replace: true }),
        /single directory name/,
      );

      // Reject symlinked vault.
      const linkVault = path.join(tmp, "LinkVault");
      await symlink(vault, linkVault);
      await assert.rejects(
        installPlugin({ sourceDir: src, vaultPath: linkVault, configDirName: ".obsidian-custom", replace: true }),
        /non-symlink directory/,
      );

      // Reject symlinked plugin target.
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

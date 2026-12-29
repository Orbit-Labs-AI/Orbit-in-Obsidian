import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, readFileSync, readdirSync, rmdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { createFolderDisk } from "../../orbit-testkit/disk.mjs";
import { loadInstaller } from "./helpers/install-files.mjs";

const installPlugins = await loadInstaller();
const LIST = "community-plugins.json";
const MOVES = 7;

function tree(folder, prefix = "") {
  const found = {};
  for (const name of readdirSync(folder).sort()) {
    const full = path.join(folder, name), stat = lstatSync(full);
    if (stat.isDirectory()) Object.assign(found, { [prefix + name]: "folder" }, tree(full, prefix + name + "/"));
    else found[prefix + name] = stat.isFile() ? readFileSync(full, "utf8") : "link";
  }
  return found;
}

async function installation(t, arrange, signal) {
  const disk = createFolderDisk(t, {
    ["Vault/.obsidian/" + LIST]: "[\"kept\"]\r\n",
    "Vault/.obsidian/plugins/orbit-present/main.js": "old main",
    "Vault/.obsidian/plugins/orbit-present/manifest.json": "old manifest",
    "Vault/.obsidian/plugins/orbit-present/data.json": "{\"mine\":true}",
  });
  const config = disk.at("Vault/.obsidian");
  const sources = ["orbit-present", "orbit-added"].map(id => {
    const folder = "builds/" + id;
    disk.outside.write(folder + "/main.js", "new " + id);
    disk.outside.write(folder + "/manifest.json", JSON.stringify({ id, version: "0.2.0" }));
    disk.outside.write(folder + "/styles.css", "");
    return { sourceDir: disk.at(folder), id };
  });
  const before = tree(config);
  arrange?.(disk, sources);
  const options = { sources, vaultPath: disk.at("Vault"), enable: true, signal };
  const error = await installPlugins(disk, options).then(() => null, failure => failure);
  disk.faults.assertUsed();
  return { before, config, message: error?.message ?? "installed", now: tree(config), writes: disk.gate.labels({ writes: true }) };
}

describe("installing several plugins at once", () => {
  it("leaves the vault as it was whichever write fails, and once the plugins are in place a failed clean-up only leaves its folder", async t => {
    const clean = await installation(t);
    assert.equal(clean.message, "installed");
    assert.ok(clean.writes.length > MOVES);
    for (const [index, failed] of clean.writes.entries()) {
      const { before, message, now } = await installation(t, disk => {
        disk.faults.fail("writes", { nth: index + 1, code: "EIO" });
      });
      if (index + 1 < clean.writes.length) {
        assert.match(message, /^EIO: /, failed);
        assert.deepEqual(now, before, failed);
      } else {
        assert.equal(message, "installed", failed);
        assert.deepEqual(Object.fromEntries(Object.entries(now).filter(([name]) => !name.startsWith(".orbit-install-backup-"))), clean.now);
      }
    }
  });

  it("names a backup that holds every original it could not put back when the disk refuses all further moves", async t => {
    for (let from = 1; from <= MOVES; from++) {
      const { before, config, message, now } = await installation(t, disk => {
        disk.faults.fail("rename", { nth: from, times: Infinity, code: "EBUSY" });
      });
      assert.match(message, /^EBUSY/, "move " + from);
      const folder = message.match(/Recover the originals from (.+)$/)?.[1];
      if (/The previous installation was restored\.$|^EBUSY: .* Nothing was changed\.$/.test(message)) {
        assert.equal(folder, undefined, "move " + from);
        assert.deepEqual(now, before, "move " + from);
        continue;
      }
      assert.ok(folder?.startsWith(path.join(config, ".orbit-install-backup-")), message);
      for (const [name, text] of Object.entries(before)) {
        if (now[name] !== text) assert.equal(readFileSync(path.join(folder, name.replace(/^plugins\//, "")), "utf8"), text, name);
      }
    }
  });

  it("puts back every plugin and the enabled list when it is interrupted after any of its moves", async t => {
    for (let last = 1; last <= MOVES; last++) {
      const cancellation = new AbortController();
      const { before, message, now } = await installation(t, disk => {
        disk.faults.after("rename", { nth: last }, () => cancellation.abort(new Error("Installation interrupted.")));
      }, cancellation.signal);
      assert.match(message, /interrupted\. The previous installation was restored\.$/, "after move " + last);
      assert.deepEqual(now, before, "after move " + last);
    }
  });

  it("never overwrites what someone else writes meanwhile, nor follows a plugin folder that becomes a link", async t => {
    for (const name of [LIST, "plugins/orbit-present/manifest.json"]) {
      const { before, message, now } = await installation(t, disk => {
        disk.faults.after("rename", {}, () => disk.outside.write("Vault/.obsidian/" + name, "someone else"));
      });
      assert.match(message, /Verification failed .* restored/, name);
      assert.deepEqual(now, { ...before, [name]: "someone else" });
    }
    const outside = createFolderDisk(t);
    const { message } = await installation(t, disk => {
      const added = disk.at("Vault/.obsidian/plugins/orbit-added");
      disk.faults.after("rename", {}, () => {
        rmdirSync(added);
        symlinkSync(outside.base, added, "junction");
      });
    });
    assert.match(message, /Unsafe installation directory/);
    assert.deepEqual(readdirSync(outside.base), []);
  });

  it("changes nothing when a backup is not a true copy or a plugin is named twice", async t => {
    const short = await installation(t, disk => {
      disk.faults.after("copyFile", { path: "Vault/.obsidian/plugins/orbit-present/main.js" }, ({ dest }) => writeFileSync(dest, "old"));
    });
    assert.match(short.message, /Verification failed .* Nothing was changed\.$/);
    assert.deepEqual(short.now, short.before);
    const twice = await installation(t, (disk, sources) => sources.push(sources[0]));
    assert.match(twice.message, /Duplicate plugin: orbit-present/);
    assert.deepEqual(twice.now, twice.before);
  });
});

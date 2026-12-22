import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, symlinkSync, writeFileSync } from "node:fs";
import files from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";

const WRITES = Object.freeze(["copyFile", "mkdir", "mkdtemp", "rename", "rm", "rmdir", "writeFile"]);
const real = Object.fromEntries(WRITES.map(name => [name, files[name]]));
let intercept = null;
for (const name of WRITES) files[name] = async (...args) => (intercept ? intercept(name, args, () => real[name](...args)) : real[name](...args));
syncBuiltinESMExports();
const { installPlugins } = await import("../build/install-lib.mjs");

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "orbit-install-faults-")));
const LIST = "community-plugins.json";
const MOVES = 7;

after(() => {
  Object.assign(files, real);
  syncBuiltinESMExports();
  rmSync(root, { recursive: true, force: true });
});

function put(folder, contents) {
  for (const [name, text] of Object.entries(contents)) {
    mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    writeFileSync(path.join(folder, name), text);
  }
}

function tree(folder, prefix = "") {
  const found = {};
  for (const name of readdirSync(folder).sort()) {
    const full = path.join(folder, name), stat = lstatSync(full);
    if (stat.isDirectory()) Object.assign(found, { [prefix + name]: "folder" }, tree(full, prefix + name + "/"));
    else found[prefix + name] = stat.isFile() ? readFileSync(full, "utf8") : "link";
  }
  return found;
}

const sources = ["orbit-present", "orbit-added"].map(id => {
  const sourceDir = path.join(root, "builds", id);
  put(sourceDir, { "main.js": "new " + id, "manifest.json": JSON.stringify({ id, version: "0.2.0" }), "styles.css": "" });
  return { sourceDir, id };
});

async function installation(hook, options = {}) {
  const vault = mkdtempSync(path.join(root, "vault-")), config = path.join(vault, ".obsidian");
  put(config, {
    [LIST]: "[\"kept\"]\r\n",
    "plugins/orbit-present/main.js": "old main",
    "plugins/orbit-present/manifest.json": "old manifest",
    "plugins/orbit-present/data.json": "{\"mine\":true}",
  });
  const before = tree(config);
  intercept = hook && ((name, args, run) => hook({ name, args, run, config }));
  const error = await installPlugins({ sources, vaultPath: vault, enable: true, ...options }).then(() => null, failure => failure);
  intercept = null;
  return { before, config, message: error?.message ?? "installed", now: tree(config) };
}

const afterFirstMove = change => {
  let moved = false;
  return async ({ name, run, config }) => {
    const result = await run();
    if (name === "rename" && !moved) {
      moved = true;
      change(config);
    }
    return result;
  };
};

describe("installing several plugins at once", () => {
  it("leaves the vault as it was whichever write fails, and once the plugins are in place a failed clean-up only leaves its folder", async t => {
    t.mock.method(console, "warn", () => {});
    let writes = 0;
    const clean = await installation(({ run }) => {
      writes++;
      return run();
    });
    assert.equal(clean.message, "installed");
    const total = writes;
    for (let at = 1; at <= total; at++) {
      let failed = "";
      writes = 0;
      const { before, message, now } = await installation(({ name, args, run, config }) => {
        if (++writes !== at) return run();
        failed = name + " " + path.relative(config, args[0]);
        throw new Error("EIO: " + failed);
      });
      if (at < total) {
        assert.match(message, /^EIO: /, failed);
        assert.deepEqual(now, before, failed);
      } else {
        assert.equal(message, "installed", failed);
        assert.deepEqual(Object.fromEntries(Object.entries(now).filter(([name]) => !name.startsWith(".orbit-install-backup-"))), clean.now);
      }
    }
  });

  it("names a backup that holds every original it could not put back when the disk refuses all further moves", async () => {
    for (let from = 2; from <= MOVES; from++) {
      let moves = 0;
      const { before, config, message, now } = await installation(({ name, run }) => {
        if (name === "rename" && ++moves >= from) throw new Error("EBUSY");
        return run();
      });
      const folder = message.match(/Recover the originals from (.+)$/)?.[1];
      assert.ok(folder?.startsWith(path.join(config, ".orbit-install-backup-")), message);
      for (const [name, text] of Object.entries(before)) {
        if (now[name] !== text) assert.equal(readFileSync(path.join(folder, name.replace(/^plugins\//, "")), "utf8"), text, name);
      }
    }
  });

  it("puts back every plugin and the enabled list when it is interrupted after any of its moves", async () => {
    for (let last = 1; last <= MOVES; last++) {
      const cancellation = new AbortController();
      let moves = 0;
      const { before, message, now } = await installation(async ({ name, run }) => {
        const result = await run();
        if (name === "rename" && ++moves === last) cancellation.abort(new Error("Installation interrupted."));
        return result;
      }, { signal: cancellation.signal });
      assert.match(message, /interrupted\. The previous installation was restored\.$/, "after move " + last);
      assert.deepEqual(now, before, "after move " + last);
    }
  });

  it("never overwrites what someone else writes meanwhile, nor follows a plugin folder that becomes a link", async () => {
    for (const name of [LIST, "plugins/orbit-present/manifest.json"]) {
      const { before, message, now } = await installation(afterFirstMove(config => writeFileSync(path.join(config, name), "someone else")));
      assert.match(message, /Verification failed .* restored/, name);
      assert.deepEqual(now, { ...before, [name]: "someone else" });
    }
    const outside = path.join(root, "outside");
    mkdirSync(outside);
    const { message } = await installation(afterFirstMove(config => {
      rmdirSync(path.join(config, "plugins", "orbit-added"));
      symlinkSync(outside, path.join(config, "plugins", "orbit-added"), "junction");
    }));
    assert.match(message, /Unsafe installation directory/);
    assert.deepEqual(readdirSync(outside), []);
  });

  it("changes nothing when a backup is not a true copy or a plugin is named twice", async () => {
    const short = await installation(async ({ name, args, run }) => {
      const result = await run();
      if (name === "copyFile" && args[0].endsWith(path.join("plugins", "orbit-present", "main.js"))) writeFileSync(args[1], "old");
      return result;
    });
    assert.match(short.message, /Verification failed .* Nothing was changed\.$/);
    assert.deepEqual(short.now, short.before);
    const twice = await installation(null, { sources: [...sources, sources[0]] });
    assert.match(twice.message, /Duplicate plugin: orbit-present/);
    assert.deepEqual(twice.now, twice.before);
  });
});

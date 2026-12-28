import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { createMemoryDisk } from "../disk.mjs";
import { generateStores } from "../old-stores/generate.mjs";
import { parseStoreBundle, serializeStoreBundle, unpackStore, unpackStoreToDisk } from "../old-stores/index.mjs";
import { extractBuildTags } from "../old-stores/lib/env.mjs";

function makeTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe("old-stores safety guards and collision preflight", () => {
  it("refuses --check --tags-dir on an existing folder with a stranger's file and preserves it", async t => {
    const dir = makeTempDir(t, "orbit-safety-check-");
    const sentinel = path.join(dir, "keep-me.txt");
    fs.writeFileSync(sentinel, "stranger data", "utf8");

    await assert.rejects(
      () => generateStores({ names: ["team-dev23"], tagsDir: dir, check: true }),
      err => {
        assert.match(err.message, /refus|exist|mark|stranger|non-empty|owned/i);
        return true;
      },
    );
    assert.equal(fs.existsSync(dir), true);
    assert.equal(fs.readFileSync(sentinel, "utf8"), "stranger data");
  });

  it("refuses extractBuildTags on an existing folder with a stranger's file", t => {
    const dir = makeTempDir(t, "orbit-safety-extract-");
    const sentinel = path.join(dir, "keep-me.txt");
    fs.writeFileSync(sentinel, "do not touch", "utf8");

    assert.throws(
      () => extractBuildTags(dir, ["team-dev23"]),
      err => {
        assert.match(err.message, /refus|exist|mark|stranger|non-empty|owned/i);
        return true;
      },
    );
    assert.equal(fs.readFileSync(sentinel, "utf8"), "do not touch");
  });

  it("refuses extractBuildTags when an unmarked build subfolder already exists", t => {
    const dir = makeTempDir(t, "orbit-safety-sub-");
    const sub = path.join(dir, "team-dev23");
    fs.mkdirSync(sub, { recursive: true });
    const sentinel = path.join(sub, "stranger.txt");
    fs.writeFileSync(sentinel, "precious", "utf8");

    assert.throws(
      () => extractBuildTags(dir, ["team-dev23"]),
      err => {
        assert.match(err.message, /refus|exist|mark|stranger|non-empty|owned/i);
        return true;
      },
    );
    assert.equal(fs.readFileSync(sentinel, "utf8"), "precious");
  });

  it("refuses unpackStore into an occupied folder and preserves preexisting probe sentinel on collision", t => {
    const dir = makeTempDir(t, "orbit-safety-probe-");
    const sentinel = path.join(dir, ".orbit-probe-Case");
    fs.writeFileSync(sentinel, "user sentinel", "utf8");

    assert.throws(
      () => unpackStore("accident-case-unicode-names", dir),
      err => {
        assert.ok(err.code === "ORBIT_TARGET_NOT_EMPTY" || err.code === "ORBIT_FS_COLLISION");
        return true;
      },
    );
    assert.equal(fs.existsSync(sentinel), true);
    assert.equal(fs.readFileSync(sentinel, "utf8"), "user sentinel");
    assert.deepEqual(fs.readdirSync(dir), [".orbit-probe-Case"]);
  });

  it("refuses unpackStore into an occupied folder on a clean store without writing any files", t => {
    const dir = makeTempDir(t, "orbit-safety-occupied-");
    const sentinel = path.join(dir, "existing.md");
    fs.writeFileSync(sentinel, "stay", "utf8");

    assert.throws(
      () => unpackStore("team-dev23", dir),
      err => {
        assert.equal(err.code, "ORBIT_TARGET_NOT_EMPTY");
        return true;
      },
    );
    assert.deepEqual(fs.readdirSync(dir), ["existing.md"]);
    assert.equal(fs.readFileSync(sentinel, "utf8"), "stay");
  });

  it("preflights case and Unicode collisions on memory disks without mutating the disk", () => {
    for (const platform of ["darwin", "win32"]) {
      const disk = createMemoryDisk({}, { platform, ignoresCase: true });
      assert.throws(
        () => unpackStoreToDisk("accident-case-unicode-names", disk),
        err => {
          assert.equal(err.code, "ORBIT_FS_COLLISION");
          assert.ok(Array.isArray(err.collisions) && err.collisions.length > 0);
          return true;
        },
      );
      assert.deepEqual(disk.paths(), []);
    }
  });

  it("probes host collisions in a unique subfolder so preexisting probe names survive even with allowExisting", t => {
    const dir = makeTempDir(t, "orbit-safety-allow-existing-");
    const sentinel = path.join(dir, ".orbit-probe-Case");
    fs.writeFileSync(sentinel, "user sentinel", "utf8");

    try {
      unpackStore("accident-case-unicode-names", dir, { allowExisting: true });
    } catch (err) {
      assert.equal(err.code, "ORBIT_FS_COLLISION");
    }
    assert.equal(fs.readFileSync(sentinel, "utf8"), "user sentinel");
  });

  it("encodes trailing whitespace and Git conflict markers safely in bundles while preserving exact bytes", () => {
    const files = new Map([
      ["cut.json", Buffer.from("{\n    \n", "utf8")],
      ["conflict.md", Buffer.from("<<<<<<< HEAD\na\n=======\nb\n>>>>>>> origin/main\n", "utf8")],
      ["clean.md", Buffer.from("# Clean\nBody\n", "utf8")],
    ]);
    const serialized = serializeStoreBundle({ name: "diff-check-test", files });
    const lines = serialized.text.split("\n");
    for (const line of lines) {
      assert.equal(/[ \t]$/.test(line), false, `trailing whitespace in serialized bundle: ${JSON.stringify(line)}`);
      assert.equal(/^(?:<{7}|={7}|>{7})(?: |$)/.test(line), false, `conflict marker line in serialized bundle: ${JSON.stringify(line)}`);
    }
    const parsed = parseStoreBundle(serialized.text);
    for (const [rel, expected] of files) {
      assert.equal(Buffer.compare(parsed.files.get(rel), expected), 0, `byte mismatch for ${rel}`);
    }
  });
});

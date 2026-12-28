import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { createMemoryDisk } from "../disk.mjs";
import {
  OLD_STORES_ROOT,
  listAvailableStores,
  readExpected,
  readStore,
  unpackStore,
  unpackStoreToDisk,
} from "../old-stores/index.mjs";

const SIZE_BUDGET_BYTES = 3 * 1024 * 1024;

function folderSizeBytes(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += folderSizeBytes(full);
    else total += fs.statSync(full).size;
  }
  return total;
}

describe("old-stores bundle integrity and byte-for-byte unpacking", () => {
  it("stays well below the 3 MB repository size budget", () => {
    const total = folderSizeBytes(OLD_STORES_ROOT);
    assert.ok(total < SIZE_BUDGET_BYTES, `old-stores size ${total} exceeds 3 MB budget`);
  });

  it("unpacks every available store byte-for-byte with valid expected JSON", t => {
    const names = listAvailableStores();
    assert.ok(names.length >= 1, "at least one generated store must exist");
    for (const name of names) {
      const bundle = readStore(name);
      const expected = readExpected(name);
      assert.equal(expected.store, name);
      assert.ok(bundle.files.size > 0, `${name} contains files`);

      const memDisk = createMemoryDisk({}, { platform: "linux", ignoresCase: false });
      const diskResult = unpackStoreToDisk(name, memDisk);
      assert.equal(diskResult.files.size, bundle.files.size);
      for (const [rel, expectedBytes] of bundle.files) {
        const actual = memDisk.bytes(rel);
        assert.ok(actual, `missing unpacked file on memory disk: ${rel}`);
        assert.equal(Buffer.compare(actual, expectedBytes), 0, `byte mismatch on memory disk: ${rel}`);
      }

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `orbit-old-store-${name}-`));
      t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
      if (name === "accident-case-unicode-names") {
        try {
          unpackStore(name, tmpDir);
          for (const [rel, expectedBytes] of bundle.files) {
            const actual = fs.readFileSync(path.join(tmpDir, ...rel.split("/")));
            assert.equal(Buffer.compare(actual, expectedBytes), 0, `byte mismatch on disk: ${rel}`);
          }
        } catch (error) {
          assert.equal(error.code, "ORBIT_FS_COLLISION");
          assert.ok(Array.isArray(error.collisions) && error.collisions.length > 0);
        }
      } else {
        const unpacked = unpackStore(name, tmpDir);
        assert.equal(unpacked.collisions.length, 0);
        for (const [rel, expectedBytes] of bundle.files) {
          const actual = fs.readFileSync(path.join(tmpDir, ...rel.split("/")));
          assert.equal(Buffer.compare(actual, expectedBytes), 0, `byte mismatch on disk: ${rel}`);
        }
      }
    }
  });
});

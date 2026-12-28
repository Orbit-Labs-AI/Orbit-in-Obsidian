import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { createMemoryDisk } from "../disk.mjs";
import {
  ACCIDENT_STORES,
  AGED_STORES,
  MIXED_STORES,
  OLD_STORES_ROOT,
  OVERLAY_STORES,
  PERSONAL_STORES,
  TEAM_STORES,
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

  it("ships every declared Team, mixed, aged, overlay, Personal, and accident store", () => {
    const declared = [...TEAM_STORES, ...MIXED_STORES, ...AGED_STORES, ...OVERLAY_STORES, ...PERSONAL_STORES, ...ACCIDENT_STORES].sort();
    assert.deepEqual(listAvailableStores(), declared);
  });

  it("keeps Personal expected JSON free of Team people fields and populates every Personal collection", () => {
    for (const name of PERSONAL_STORES) {
      const expected = readExpected(name);
      assert.equal(expected.edition, "personal");
      assert.equal(expected.storeRoot, "Orbit");
      assert.equal("people" in expected.collections, false);
      assert.equal(expected.collections.devices.length, 2);
      for (const task of expected.collections.tasks) {
        assert.equal("who" in task, false);
        assert.equal("assignees" in task, false);
      }
      for (const key of [
        "tasks",
        "comments",
        "choices",
        "lifecycleOps",
        "attachments",
        "history",
        "projects",
        "publications",
        "whiteboards",
        "canvases",
        "accountState",
        "explorer",
        "diagnostics",
      ]) {
        assert.ok(expected.collections[key].length > 0, `${name} missing ${key}`);
      }
      assert.equal(expected.collections.deviceState.pluginSettings.length, name === "personal-0.0.12" ? 6 : 5);
      assert.ok(expected.collections.deviceState.delivery.length >= 1);
      assert.ok(Object.keys(expected.collections.deviceState.localStorage).length >= 1);
      assert.ok(expected.collections.deviceState.secretRefs.length >= 1);
      assert.deepEqual(expected.readerHealth, {
        commentSetAside: 0,
        commentHeld: 0,
        choiceUnreadable: 0,
        publicationUnreadable: 0,
        taskDamagedLines: 0,
      });
    }
  });

  it("keeps quarterly period-page tasks unarchived in Team expected JSON (core-03)", () => {
    for (const name of [...TEAM_STORES, ...MIXED_STORES]) {
      const expected = readExpected(name);
      const rolled = expected.collections.tasks.find(t => t.oldId === "30000000-0000-4000-8000-000000000004");
      assert.ok(rolled, `${name} contains quarterly rolled task`);
      assert.ok(rolled.oldFile.includes("已完成任务 2026 Q3.md"));
      assert.equal(rolled.archived, false);
    }
  });
});

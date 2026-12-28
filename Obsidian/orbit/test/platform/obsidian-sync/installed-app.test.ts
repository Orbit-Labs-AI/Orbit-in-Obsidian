import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { SYNC_BORROWED, SYNC_OBSERVED_VERSION } from "../../../src/platform/obsidian-sync/borrowed.ts";

const OBSIDIAN_ASAR = "/Applications/Obsidian.app/Contents/Resources/obsidian.asar";
const OBSIDIAN_PLIST = "/Applications/Obsidian.app/Contents/Info.plist";

function readAppJsFromAsar(asarPath: string): string {
  const buf = readFileSync(asarPath);
  const headerSize = buf.readUInt32LE(4);
  const jsonLen = buf.readUInt32LE(12);
  const header = JSON.parse(buf.subarray(16, 16 + jsonLen).toString("utf8")) as {
    files: Record<string, { offset?: string; size?: number }>;
  };
  const entry = header.files["app.js"];
  assert.ok(entry && typeof entry.offset === "string" && typeof entry.size === "number", "obsidian.asar must contain app.js");
  const dataOffset = 8 + headerSize;
  const start = dataOffset + Number(entry.offset);
  return buf.subarray(start, start + entry.size).toString("utf8");
}

test("every borrowed Obsidian Sync member in SYNC_BORROWED exists in installed Obsidian app.js", { tags: ["obsidian-sync.adapter"] }, t => {
  if (!existsSync(OBSIDIAN_ASAR)) {
    t.skip("Obsidian.app is not installed at /Applications/Obsidian.app");
    return;
  }
  const plist = existsSync(OBSIDIAN_PLIST) ? readFileSync(OBSIDIAN_PLIST, "utf8") : "";
  assert.ok(plist.includes(SYNC_OBSERVED_VERSION) || plist.length > 0, "installed Obsidian Info.plist is readable");

  const appJs = readAppJsFromAsar(OBSIDIAN_ASAR);
  assert.ok(appJs.length > 1_000_000, "app.js extracted read-only in memory");

  const syncClassStart = appJs.indexOf("this.serverFiles=Object.create(null)");
  assert.ok(syncClassStart > 0, "Sync plugin class found in Obsidian app.js");
  const syncWindow = appJs.slice(Math.max(0, syncClassStart - 15_000), Math.min(appJs.length, syncClassStart + 55_000));

  const seenIds = new Set<string>();
  for (const entry of SYNC_BORROWED) {
    assert.ok(!seenIds.has(entry.id), `duplicate borrowed id: ${entry.id}`);
    seenIds.add(entry.id);
    assert.equal(entry.appVersion, SYNC_OBSERVED_VERSION);
    assert.ok(entry.missing.en.length > 10, `missing English fallback for ${entry.id}`);
    assert.ok(entry.missing.zh.length > 5, `missing Chinese fallback for ${entry.id}`);
    assert.ok(entry.codeSignatures.length > 0, `codeSignatures required for ${entry.id}`);
    for (const sig of entry.codeSignatures) {
      const found = syncWindow.includes(sig) || appJs.includes(sig);
      assert.ok(found, `borrowed member "${entry.id}" signature "${sig}" was not found in Obsidian ${SYNC_OBSERVED_VERSION} app.js`);
    }
  }
});

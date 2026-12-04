import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { checkFiles, policyFiles } from "../../orbit-core/build/comments.mjs";

const PERSONAL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OBSIDIAN_ROOT = path.dirname(PERSONAL_ROOT);
const PERSONAL_FOLDER = path.basename(PERSONAL_ROOT);

describe("Orbit in Obsidian Personal's comment policy", () => {
  it("no source, test or stylesheet of Orbit in Obsidian Personal holds a comment apart from a hashbang", () => {
    const results = checkFiles(policyFiles(OBSIDIAN_ROOT, [PERSONAL_FOLDER]));
    const scanned = results.filter(result => !result.skipped);
    assert.ok(scanned.length > 50, `${scanned.length} files scanned`);
    assert.deepEqual(results.filter(result => result.error).map(result => `${result.relPath}: ${result.error}`), []);
    assert.deepEqual(results.flatMap(result => result.violations.map(violation => `${result.relPath}:${violation.line}:${violation.column} ${violation.excerpt}`)), []);
  });

  it("the only file it skips is the notification mirror that the build generates", () => {
    const skipped = checkFiles(policyFiles(OBSIDIAN_ROOT, [PERSONAL_FOLDER])).filter(result => result.skipped).map(result => result.relPath);
    assert.deepEqual(skipped, [`${PERSONAL_FOLDER}/plugins/orbit-notify/src/native-notification.js`]);
  });
});

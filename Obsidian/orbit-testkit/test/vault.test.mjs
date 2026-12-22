import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { createClock } from "../clock.mjs";
import { createMemoryDisk } from "../disk.mjs";
import { createVault } from "../vault.mjs";
import { VAULT_FILES, vaultProgram } from "./helpers/vault-program.mjs";

const { obsidian, answers } = JSON.parse(readFileSync(path.join(import.meta.dirname, "helpers/vault-answers.json"), "utf8"));

describe("the vault", () => {
  it("answers and tells about every step as the classes of Obsidian " + obsidian + " do over the same disk", async () => {
    const clock = createClock();
    const disk = createMemoryDisk(VAULT_FILES, { clock });
    const mine = await vaultProgram({ vault: createVault(disk, { clock }), clock, disk });
    mine.forEach((answer, index) => assert.deepEqual(answer, answers[index], "after " + mine[index - 1]?.name));
    assert.equal(mine.length, answers.length);
  });

  it("a failed save leaves the old text, forgets the cached one and frees the file", async () => {
    const clock = createClock();
    const disk = createMemoryDisk({ "a.md": "old" }, { clock });
    const vault = createVault(disk, { clock });
    await clock.until(vault.load());
    const file = vault.getFileByPath("a.md");
    disk.faults.fail("writeFile", { path: "a.md", code: "ENOSPC" });
    await assert.rejects(clock.until(vault.modify(file, "new")), { code: "ENOSPC" });
    assert.deepEqual([file.saving, await clock.until(vault.cachedRead(file)), disk.text("a.md")], [0, "old", "old"]);
  });
});

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { checkSites, isMemberName, isPunct, javaScriptOf, sourceFiles } from "./helpers/source-walk.mjs";

const RULE = "Orbit removes a file of the team's store only with removeRecord, or after noteRemovals (orbit-core/collab/store-removals.js): Orbit Sync asks about every other removal. The allow-list names what removes files outside the store, temporary files, and records that a history pack holds.";
const LEDGER = "orbit-core/collab/store-removals.js";
const REMOVERS = new Map([["remove", ["adapter", "ad", "a", "files"]], ["trashFile", ["fileManager", "fm"]], ["delete", ["vault"]], ["trash", ["vault"]]]);

function removalSites(model) {
  const { tokens } = model;
  return tokens.flatMap((token, index) => {
    const owner = tokens[index - 2]?.value;
    if (!REMOVERS.get(token.value)?.includes(owner) || !isMemberName(model, index) || !(isPunct(tokens[index + 1], "(") || isPunct(tokens[index + 1], "?.")) || isPunct(tokens[index + 2], ")")) return [];
    return [{ file: model.rel, line: model.lineOf(index), key: `${owner}.${token.value}(…)` }];
  });
}

describe("removals from the team's store", () => {
  it("the check finds planted removals and passes what removes no file", () => {
    const model = javaScriptOf("orbit-notify/src/planted.js", [
      "await this.adapter.remove(path);",
      "try { await ad.remove?.(path); } catch {}",
      "await this.app.fileManager.trashFile(file);",
      "await vault.delete(file); await vault.trash(file, true);",
      "const a = app.vault.adapter; await a.remove(path); await files.remove(path);",
      "await removeRecord(app, path);",
      "element.remove(); a.remove(); known.delete(path); adapter.removed(path);",
    ].join("\n"));
    assert.deepEqual(removalSites(model).map(site => site.key), ["adapter.remove(…)", "ad.remove(…)", "fileManager.trashFile(…)", "vault.delete(…)", "vault.trash(…)", "a.remove(…)", "files.remove(…)"]);
  });

  it(RULE, t => {
    const files = sourceFiles();
    assert.ok(files.includes(LEDGER));
    const sites = files.filter(rel => rel !== LEDGER && !rel.includes("/locales/")).flatMap(rel => removalSites(javaScriptOf(rel)));
    const result = checkSites(t, { check: "store-file-removal", rule: RULE, sites });
    assert.ok(result.ok, result.message);
  });
});

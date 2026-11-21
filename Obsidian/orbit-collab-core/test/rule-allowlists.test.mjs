import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { ALLOWLIST_FOLDER, ALLOWLIST_FOLDER_REL, allowlistProblems, canonicalAllowlist, compareSites, readAllowlists } from "./helpers/source-walk.mjs";

describe("the allow-lists of the rule checks", () => {
  it("an allow-list only shrinks: a new site fails, a gone entry fails, and each repeated site counts once", () => {
    const allowed = [
      { file: "orbit-board/src/ui.js", key: "createEl(\"button\")" },
      { file: "orbit-board/src/ui.js", key: "createEl(\"button\")" },
      { file: "orbit-board/src/rows.js", key: "is-loading" },
    ];
    const same = [
      { file: "orbit-board/src/ui.js", line: 9, key: "createEl(\"button\")" },
      { file: "orbit-board/src/ui.js", line: 30, key: "createEl(\"button\")" },
      { file: "orbit-board/src/rows.js", line: 4, key: "is-loading" },
    ];
    assert.deepEqual(compareSites(allowed, same), { fresh: [], gone: [] });
    const grown = [...same, { file: "orbit-board/src/ui.js", line: 51, key: "createEl(\"button\")" }];
    assert.deepEqual(compareSites(allowed, grown).fresh, [{ file: "orbit-board/src/ui.js", line: 51, key: "createEl(\"button\")" }]);
    const shrunk = same.slice(1);
    assert.deepEqual(compareSites(allowed, shrunk), { fresh: [], gone: [{ file: "orbit-board/src/ui.js", key: "createEl(\"button\")" }] });
    const moved = [same[0], same[1], { file: "orbit-board/src/panel.js", line: 4, key: "is-loading" }];
    assert.deepEqual(compareSites(allowed, moved), {
      fresh: [{ file: "orbit-board/src/panel.js", line: 4, key: "is-loading" }],
      gone: [{ file: "orbit-board/src/rows.js", key: "is-loading" }],
    });
  });

  it("every allow-list file names a source root, known checks and its own files, one non-empty string per site", () => {
    assert.deepEqual(allowlistProblems(), []);
  });

  it("every allow-list file lists its checks, files and sites in sorted order, two-space JSON", () => {
    const names = existsSync(ALLOWLIST_FOLDER) ? readdirSync(ALLOWLIST_FOLDER) : [];
    const unsorted = names.filter(name => name.endsWith(".json")).filter(name => {
      const text = readFileSync(path.join(ALLOWLIST_FOLDER, name), "utf8");
      return text !== canonicalAllowlist(JSON.parse(text));
    });
    assert.deepEqual(unsorted.map(name => `${ALLOWLIST_FOLDER_REL}/${name}`), []);
  });

  it("an allow-list file holds at least one site", () => {
    const empty = [...readAllowlists()].filter(([, sections]) => !Object.keys(sections ?? {}).length).map(([root]) => `${ALLOWLIST_FOLDER_REL}/${root}.json`);
    assert.deepEqual(empty, []);
  });
});

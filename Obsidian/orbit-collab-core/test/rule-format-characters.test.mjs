import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { SOURCE_ROOTS, absolutePath, checkSites, listFiles } from "./helpers/source-walk.mjs";

const FORMAT_CHARACTER_RULE = "No file of the suite holds an invisible format character literally (a byte order mark, a zero-width, joiner or direction control, a soft hyphen, a line or paragraph separator): code writes it as an escape such as \\uFEFF, so a review, a diff and a search all show it.";
const SCANNED_EXTENSIONS = Object.freeze([".js", ".mjs", ".cjs", ".css", ".json", ".sh", ".md", ".html"]);
const SCANNED_SKIP_FOLDERS = new Set(["node_modules"]);
const INVISIBLE = /[\p{Cf}\p{Zl}\p{Zp}]/gu;
const PICTOGRAPH = /\p{Extended_Pictographic}/u;
const ZERO_WIDTH_JOINER = "\u200D";
const VARIATION_SELECTOR = "\uFE0F";

const codePointName = character => `U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`;

function joinsEmoji(text, index) {
  let before = index - 1;
  if (text[before] === VARIATION_SELECTOR) before -= 1;
  const previous = String.fromCodePoint(text.codePointAt(before - (/[\uDC00-\uDFFF]/.test(text[before]) ? 1 : 0)) ?? 0);
  const next = String.fromCodePoint(text.codePointAt(index + 1) ?? 0);
  return PICTOGRAPH.test(previous) && PICTOGRAPH.test(next);
}

export function formatCharacterSites(rel, text) {
  const sites = [];
  for (const match of text.matchAll(INVISIBLE)) {
    if (match[0] === ZERO_WIDTH_JOINER && joinsEmoji(text, match.index)) continue;
    const line = text.slice(0, match.index).split("\n").length;
    sites.push({ file: rel, line, key: codePointName(match[0]) });
  }
  return sites;
}

function scannedFiles() {
  return [...SOURCE_ROOTS, "../docs"].flatMap(root => listFiles(root, { extensions: SCANNED_EXTENSIONS, skipFolders: SCANNED_SKIP_FOLDERS }))
    .filter(file => !file.startsWith("../docs/archive/"));
}

describe("invisible format characters appear only as escapes", () => {
  it("the check finds planted invisible characters and passes their escapes and joined emoji", () => {
    const planted = [
      "const bom = /^\uFEFF---/;",
      "span.append(\"\u200B\");",
      "const label = \"left\u202Eright\";",
      "const soft = \"hy\u00ADphen\";",
      "const lines = \"a\u2028b\";",
      "const escaped = /^\\uFEFF---/, space = \"\\u200B\";",
      "const family = \"\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\", heart = \"\u2764\uFE0F\u200D\u{1F525}\";",
      "const stray = \"a\u200Db\";",
    ].join("\n");
    assert.deepEqual(formatCharacterSites("orbit-board/src/planted.js", planted).map(site => `${site.line} ${site.key}`), [
      "1 U+FEFF",
      "2 U+200B",
      "3 U+202E",
      "4 U+00AD",
      "5 U+2028",
      "8 U+200D",
    ]);
  });

  it("the scan reads sources, tests, stylesheets, data and documents of every root, but no installed dependency", () => {
    const files = scannedFiles();
    for (const sample of ["orbit-core/collab/properties.js", "orbit-collab-core/test/load.cjs", "orbit-identity/test/properties-golden.json", "orbit-sync/styles.css"]) {
      assert.ok(files.includes(sample), `${sample} is scanned`);
    }
    assert.ok(files.includes("../docs/README.md"));
    assert.ok(!files.some(rel => rel.startsWith("../docs/archive/") || rel.split("/").includes("node_modules")));
  });

  it(FORMAT_CHARACTER_RULE, t => {
    const sites = scannedFiles().flatMap(rel => formatCharacterSites(rel, readFileSync(absolutePath(rel), "utf8")));
    const result = checkSites(t, { check: "format-characters", rule: FORMAT_CHARACTER_RULE, sites });
    assert.ok(result.ok, result.message);
  });
});

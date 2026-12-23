import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { frontMatterInfo, parseNote } from "../obsidian/notes.mjs";
import { parseYaml, stringifyYaml } from "../obsidian/yaml.mjs";
import { MORE_NOTES, NOTES, YAML_TEXTS, YAML_VALUES } from "./helpers/obsidian-texts.mjs";

const { obsidian, notes, more, yaml, written } = JSON.parse(readFileSync(path.join(import.meta.dirname, "helpers/obsidian-answers.json"), "utf8"));
const plain = value => JSON.parse(JSON.stringify(value));
const QUIRKS = new Set(["text", "element"]);

function comparable(cache) {
  const copy = plain(cache);
  if (copy.sections) copy.sections = copy.sections.filter(section => !QUIRKS.has(section.type));
  if (copy.footnotes) copy.footnotes = copy.footnotes.filter(note => !note.id.startsWith("[inline"));
  if (!copy.footnotes?.length) delete copy.footnotes;
  return copy;
}

describe("notes and properties are read as Obsidian " + obsidian + " reads them", () => {
  for (const [name, text] of Object.entries(NOTES)) it("a note with " + name, () => assert.deepEqual(comparable(parseNote(text)), comparable(notes[name])));

  it("and " + MORE_NOTES.length + " more that put blocks close together", () => {
    MORE_NOTES.forEach((text, index) => assert.deepEqual(comparable(parseNote(text)), comparable(more[index]), JSON.stringify(text)));
  });

  it("YAML gives the same value, or is refused where Obsidian refuses it", () => {
    YAML_TEXTS.forEach((text, index) => {
      if (yaml[index] === "throws") assert.throws(() => parseYaml(text), { name: "YAMLParseError" }, JSON.stringify(text));
      else assert.deepEqual(plain(parseYaml(text)), yaml[index].value, JSON.stringify(text));
    });
  });

  it("values are written byte for byte as Obsidian writes them", () => {
    YAML_VALUES.forEach((value, index) => assert.equal(stringifyYaml(value), written[index], JSON.stringify(value)));
  });

  it("the front matter begins with a line of exactly three dashes and ends with the next one, which since Obsidian 1.16.2 may have blanks and tabs behind it", () => {
    assert.deepEqual(frontMatterInfo("---\na: 1\n---\ntext"), { exists: true, frontmatter: "a: 1\n", from: 4, to: 9, contentStart: 13 });
    assert.deepEqual(frontMatterInfo("---\na: 1\n--- \t\ntext"), { exists: true, frontmatter: "a: 1\n", from: 4, to: 9, contentStart: 15 });
    assert.deepEqual(frontMatterInfo("---\n---"), { exists: true, frontmatter: "", from: 4, to: 4, contentStart: 7 });
    assert.equal(frontMatterInfo("--- \na: 1\n---\n").exists, false);
    assert.equal(frontMatterInfo("---\na: b---\n").exists, false);
    assert.equal(frontMatterInfo("text\n---\n---\n").exists, false);
  });
});

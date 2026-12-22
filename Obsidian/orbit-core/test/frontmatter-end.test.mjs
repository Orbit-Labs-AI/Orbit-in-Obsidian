import { describe, it } from "node:test";
import assert from "node:assert/strict";
import loader from "../../orbit-testkit/loader.cjs";
import { frontMatterInfo } from "../../orbit-testkit/obsidian/notes.mjs";
import { parseYaml, stringifyYaml } from "../../orbit-testkit/obsidian/yaml.mjs";

const { source } = loader.createSandbox({ parseYaml, stringifyYaml }), collab = name => source(`orbit-core/collab/${name}.js`);
const properties = collab("properties"), { splitFrontmatter } = source("orbit-core/markdown/frontmatter.js"), { frontmatterEnd } = collab("changes");
const { parseStructure } = collab("structure"), { noteModel, blocksOf } = collab("excerpt"), { layout } = collab("placement"), { lineContext } = collab("markdown");

const HEAD = ["---", "Author:", "  - alice", "Owner: alice"], BODY = ["Plan", ""], FIRST = HEAD.length + 1;

describe("where the properties of a page end", () => {
  for (const [name, closing] of [["alone", "---"], ["with a blank behind them", "--- "], ["with blanks and a tab behind them", "---  \t"]]) {
    it(`every reader and writer agrees with Obsidian that three dashes ${name} end them`, () => {
      for (const eol of ["\n", "\r\n"]) {
        const lines = [...HEAD, closing, ...BODY], text = lines.join(eol), written = properties.plan(text, { patch: { Author: ["alice", "bob"] } });
        const answers = {
          Obsidian: text.slice(0, frontMatterInfo(text).contentStart).split("\n").length - 1,
          "the reader of properties": splitFrontmatter(text, parseYaml).offset, "their writer": (properties.span(text)?.lines.length ?? -2) + 2,
          "the changes of a page": frontmatterEnd(lines) + 1, "its structure": parseStructure(lines.join("\n")).blocks.find(({ kind }) => kind !== "frontmatter").line, "an excerpt": blocksOf(noteModel(text)).find(({ type }) => type !== "frontmatter")?.start,
          "a block to place": layout(lines).blocked.indexOf(false) + 1,
        };
        assert.deepEqual(answers, Object.fromEntries(Object.keys(answers).map(reader => [reader, FIRST])), JSON.stringify(text));
        assert.equal(lineContext(text).yaml, false);
        assert.equal(written.text, [...HEAD.slice(0, 3), "  - bob", "Owner: alice", "---", ...BODY].join(eol));
      }
    });
  }

  it("a line that only begins with three dashes ends nothing", () => {
    const text = ["---", "Owner: alice", "--- Plan", ""].join("\n");
    assert.deepEqual([frontMatterInfo(text).exists, splitFrontmatter(text).hasFrontmatter, properties.span(text), frontmatterEnd(text.split("\n"))], [false, false, null, -1]);
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { requireWithObsidian } from "./helpers/obsidian.mjs";

const require = requireWithObsidian(import.meta.url);
const { preparePublishPayload } = require("../plugins/orbit-projects/src/publish.js");
const bodyOf = (...lines) => preparePublishPayload(lines.join("\n"), "Note").body;

describe("the text of a note that is published", () => {
  it("leaves hidden text in the vault, also around code, across lines and without an end", () => {
    for (const note of [
      ["Public", "%%", "secret plan", "```js", "secret()", "```", "secret end", "%%", "Rest"],
      ["Public %%secret `code` secret%%", "Rest"],
      ["Public", "<!-- secret `code`", "", "secret --> ", "Rest"],
      ["Public, up 5%% this year", "", "%%secret%%", "", "Rest"],
      ["Public", "> %% secret", "> secret %%", "", "Rest"],
      ["$", "Public", "$ %% secret %%", "Rest"],
      ["Public", "Rest", "%% secret", "", "secret to the end"],
      ["Public", "Rest", "<!-- secret", "```", "secret", "```"],
    ]) {
      const body = bodyOf(...note);
      assert.doesNotMatch(body, /secret/, note.join(" / "));
      assert.match(body, /Public[^]*Rest/);
    }
  });

  it("leaves the properties in the vault, whatever encoding or line ends the file has, and nothing more", () => {
    assert.equal(preparePublishPayload("\uFEFF---\r\nsource: private\r\n---\r\nText\r\n").body, "Text");
    assert.equal(preparePublishPayload("---\nsource: private\n--- \nText").body, "Text");
    assert.equal(preparePublishPayload("---\n---\nText\n\n---\n\nMore").body, "Text\n\n---\n\nMore");
    assert.equal(preparePublishPayload("---\nsource: private\n...\nmore: private\n---\nText").body, "Text");
  });

  it("leaves queries in the vault, because a page shows their answer and they name its folders", () => {
    for (const kind of ["dataview", "dataviewjs", "base", "query", "tasks", "orbit-folders"]) {
      const { body, stripped } = preparePublishPayload(`Before\n\n\`\`\`${kind}\nLIST FROM "Private"\n\`\`\`\n\`\`\`js\nshown()\n\`\`\`\n\nAfter`);
      assert.equal(body, "Before\n\n```js\nshown()\n```\n\nAfter", kind);
      assert.equal(stripped.queries, 1);
    }
    assert.equal(bodyOf("> ~~~dataview", "> LIST FROM #private", "Text"), "Text");
  });

  it("gives a link to another program on this computer as its text", () => {
    assert.equal(bodyOf("[open](vscode://file/Users/me/a.md) [paper](zotero://select/items/A1) [mail](mailto:me@example.com) vscode://file/Users/me/a.md"), "open paper [mail](mailto:me@example.com)");
    assert.equal(bodyOf('<svg><image href="Private/x.png"/></svg>'), "<svg></svg>");
  });

  it("names no folder, no file and no address of this computer", () => {
    const body = bodyOf(
      "See [the plan](../Private/Plan%20B.md), [a page](<Private/My page.md> \"title\") and [the vault](obsidian://open?vault=Mine&file=Private).",
      "Also [a file](file:///Users/me/Private/a.pdf), [another](C:/Users/me/Private/b.pdf) and obsidian://open?vault=Private here.",
      "![a chart](Private/chart.png) ![[Private/map.png|300]] ![[Private/map.png|The map]]",
      '<img src="Private/keys.svg" alt="keys"> <a href="Private/Form.md">the form</a>',
      "The [draft][d] is old.",
      "",
      "[d]: Private/Draft.md",
      "> [e]:",
      ">   <Private/Other.md>",
      "| [[Private/Plan\\|Plan]] | [[Private/Notes/Day#Evening]] |",
    );
    assert.doesNotMatch(body, /Private|Users|obsidian:|file:|300/);
    for (const text of ["the plan", "a page", "the vault", "a file", "another", "a chart", "The map", "the form", "| Plan |", "Day > Evening"]) assert.ok(body.includes(text), text);
  });

  it("keeps links to the web, code, formulas and headings as they were written", () => {
    const kept = [
      "[site](https://example.com/a_(b)) and ![photo](https://example.com/p.png) and [web][w].",
      "Use `[[example]]`, ``%%not hidden%%`` and $[[1,2],[3,4]]$.",
      "- a list",
      "",
      "  ```md",
      "  %%shown%% [[Shown]]",
      "  ```",
      "",
      "> ```md",
      "> %%shown%% [[Shown]]",
      "> ```",
      "",
      "[w]: https://example.com",
    ];
    assert.equal(bodyOf(...kept), kept.join("\n"));
    assert.equal(bodyOf("Back to [[#Start]]."), "Back to Start.");
  });

  it("keeps an address with brackets and takes the marker off a link card", () => {
    assert.equal(bodyOf('[Orbit|480](https://example.com/a_(b) "card") and [x](https://example.com "nocard")'), "[Orbit](https://example.com/a_(b)) and [x](https://example.com)");
  });

  it("leaves out the mark that ties a checkbox to its task", () => {
    assert.equal(bodyOf("- [ ] Call the shop ^orbit-0f8fad5b-d9cb-469f-a165-70867728950e", "y = x ^2"), "- [ ] Call the shop\ny = x ^2");
  });

  it("counts the pictures and embedded notes that stay behind", () => {
    assert.equal(preparePublishPayload("![[a.png]] ![b](b.png) <img src='c.png'> [[d]]").stripped.embeds, 3);
  });
});

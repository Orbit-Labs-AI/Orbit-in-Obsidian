import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import { startCards, tokens } from "./helpers/cards.mjs";

const NOTE = "Notes/Links.md";
const URL_A = "https://example.org/a";
const card = `[Report|400](${URL_A} "card")`;

const clipboard = text => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, clipboardData: { getData: () => text } });
async function withNote(t, text, options = {}) {
  const kit = await startCards(t, { ...options, files: { [NOTE]: text } });
  const request = (operation, args = {}) => kit.plugin.api.request({ operation, args: { path: NOTE, ...args } });
  return { ...kit, request, note: () => kit.disk.text(NOTE) };
}
function lineCommand(kit, text, line = 0, ch = 0) {
  const editor = createEditor({ text }), command = kit.app.commands.findCommand("orbit-tweet-card:switch-card-link");
  editor.setCursor({ line, ch });
  const offered = command.editorCheckCallback(true, editor);
  if (offered) command.editorCheckCallback(false, editor);
  return { offered, text: editor.getValue(), editor };
}

describe("editing a card changes its own link and nothing else", () => {
  it("leaves examples in code blocks, formulas, comments and properties alone, for the command and for an agent's request", async t => {
    const blocks = [
      ["~~~md", "    ~~~", card, "~~~"], ["```", card, "```"], ["$$", card, "$$"], ["%%", card, "%%"], ["> 1. ~~~md", ">        ~~~", `>    ${card}`, ">       ~~~"],
    ];
    const text = ["---", "example: |", `  ${card}`, "---", ...blocks.flat(), "", "End"].join("\n");
    const kit = await withNote(t, text), lines = text.split("\n");
    for (const [index, line] of lines.entries()) {
      if (!line.includes(card)) continue;
      assert.equal(lineCommand(kit, text, index).offered, false, `line ${index + 1}`);
      await assert.rejects(kit.request("cards.switch", { line: index + 1 }), { code: "NOT_FOUND" });
      await assert.rejects(kit.request("cards.resize", { line: index + 1, width: 500 }), { code: "NOT_FOUND" });
    }
    await assert.rejects(kit.request("cards.resize", { url: URL_A, width: 500 }), { code: "NOT_FOUND" });
    assert.equal(kit.note(), text);
  });

  it("finds the card in a note that begins with a rule or with a byte order mark, and keeps line ends and spaces", async t => {
    for (const [before, after] of [["---\n\n", "\nEnd\n"], ["\uFEFF---\r\na: 1\r\n---\r\n", "  \r\nEnd\r\n"], ["\uFEFF", "\r\n"], ["> - [ ] ", "\n"]]) {
      const kit = await withNote(t, before + card + after);
      assert.equal((await kit.request("cards.resize", { url: URL_A, width: 520 })).width, 520);
      assert.equal(kit.note(), before + card.replace("400", "520") + after);
      await kit.request("cards.switch", { url: URL_A, mode: "link" });
      assert.equal(kit.note(), `${before}[Report](${URL_A})${after}`);
    }
  });

  it("refuses to guess between two equal links, and a line whose link is another one by now", async t => {
    const text = [card, "[Other](https://example.org/b)", card].join("\n"), kit = await withNote(t, text);
    await assert.rejects(kit.request("cards.resize", { url: URL_A, width: 500 }), { code: "CONFLICT", message: /name its line/ });
    await assert.rejects(kit.request("cards.resize", { width: 500 }), { code: "CONFLICT" });
    await assert.rejects(kit.request("cards.resize", { line: 2, url: URL_A, width: 500 }), { code: "NOT_FOUND" });
    await assert.rejects(kit.request("cards.resize", { line: 9, width: 500 }), { code: "NOT_FOUND" });
    await assert.rejects(kit.request("cards.resize", { line: "3", width: 500 }), { code: "INVALID_ARGUMENT" });
    await assert.rejects(kit.request("cards.switch", { line: 3, mode: "Link" }), { code: "INVALID_ARGUMENT" });
    assert.equal(kit.note(), text);
    await kit.request("cards.resize", { line: 3, url: URL_A, width: 500 });
    assert.equal(kit.note(), [card, "[Other](https://example.org/b)", card.replace("400", "500")].join("\n"));
  });

  it("keeps a title that the person wrote and says why nothing changed", async t => {
    for (const own of [`[Manual](${URL_A} "Read the errata")`, `[Manual](${URL_A} 'Read "the" errata')`]) {
      const kit = await withNote(t, own);
      await assert.rejects(kit.request("cards.switch", { line: 1, mode: "card" }), { code: "CONFLICT", message: /already has a title/ });
      await assert.rejects(kit.request("cards.resize", { line: 1, width: 500 }), { code: "CONFLICT", message: /already has a title/ });
      assert.equal((await kit.request("cards.switch", { line: 1, mode: "link" })).mode, "link");
      assert.equal(kit.note(), own);
      assert.equal(lineCommand(kit, own).text, own);
      assert.match(kit.said().at(-1), /already has a title/);
    }
  });

  it("keeps a number that belongs to the link's text", async t => {
    const kit = await withNote(t, "");
    const { switchLineMode, resizeCardLine, parseCardLine } = kit.source("links");
    for (const [label, asLink] of [["Report|2026", "Report|2026"], ["Issue|1234", "Issue|1234"], ["Chapter|12", "Chapter\\|12"], ["Odd\\|123", "Odd\\|123"], ["[a] b", "[a] b"]]) {
      const asCard = switchLineMode(`[${label}](${URL_A})`, "card").line;
      assert.equal(parseCardLine(asCard).width, null, label);
      assert.equal(switchLineMode(asCard, "link").line, `[${asLink}](${URL_A})`, label);
      const resized = resizeCardLine(asCard, 600).line;
      assert.equal(parseCardLine(resized).width, 600, label);
      assert.equal(switchLineMode(resized, "link").line, `[${asLink}](${URL_A})`, label);
    }
  });

  it("reads and writes addresses with brackets as the person wrote them", async t => {
    const kit = await withNote(t, ""), { switchLineMode, formatPastedUrl } = kit.source("links");
    const wiki = "https://en.wikipedia.org/wiki/Orbit_(dynamics)";
    assert.equal(switchLineMode(`- [Orbit](${wiki})`, "card").line, `- [Orbit](${wiki} "card")`);
    assert.equal(switchLineMode(`[Orbit](<${wiki}> "card")`, "link").line, `[Orbit](<${wiki}>)`);
    assert.equal(switchLineMode("[Home](https://example.org)", "card").line, '[Home](https://example.org "card")');
    assert.equal(formatPastedUrl(wiki, { emptyLine: true }), `[en.wikipedia.org/wiki/Orbit_(dynamics)](<${wiki}> "card")`);
    assert.equal(formatPastedUrl("https://example.org/[x]"), "[example.org/\\[x\\]](https://example.org/[x])");
  });

  it("takes GitHub's own pages for web pages, not for repositories that are gone", async t => {
    const kit = await withNote(t, ""), { classifyUrl } = kit.source("links");
    for (const page of ["features/copilot", "orgs/acme/repositories", "marketplace/actions"]) assert.equal(classifyUrl(`https://github.com/${page}`).kind, "web", page);
    assert.equal(classifyUrl("https://github.com/acme/features").repo, "acme/features");
  });

  it("keeps what is being typed into the open note when an agent resizes a card in it", async t => {
    const kit = await withNote(t, `${card}\nText\n`);
    await kit.workspace.loadLayout();
    const leaf = kit.workspace.getLeaf(true);
    await leaf.openFile(kit.vault.getFileByPath(NOTE));
    leaf.view.editor.setValue(`${card}\nText typed a moment ago\n`);
    await kit.request("cards.resize", { line: 1, width: 500 });
    assert.equal(leaf.view.editor.getValue(), `${card.replace("400", "500")}\nText typed a moment ago\n`);
    await kit.clock.advance(3000);
    assert.equal(kit.note(), `${card.replace("400", "500")}\nText typed a moment ago\n`);
  });
});

describe("pasting an address", () => {
  const paste = (kit, editor, text = URL_A) => {
    const event = clipboard(text);
    kit.app.workspace.trigger("editor-paste", event, editor);
    if (!event.defaultPrevented) editor.replaceSelection(text);
    return editor.getValue();
  };

  it("makes a card on an empty line and a short link in a sentence", async t => {
    const kit = await startCards(t);
    assert.equal(paste(kit, createEditor()), `[example.org/a](${URL_A} "card")`);
    const editor = createEditor({ text: "See " });
    editor.setCursor({ line: 0, ch: 4 });
    assert.equal(paste(kit, editor), `See [example.org/a](${URL_A})`);
  });

  it("leaves the paste to Obsidian over selected words, in code, in a formula, in properties and inside a link", async t => {
    const inline = [{ from: 1, to: 2, name: "formatting-code_inline-code" }, { from: 2, to: 6, name: "inline-code" }];
    const kit = await startCards(t, { tree: tokens(...inline) });
    const selected = createEditor({ text: "the report" });
    selected.setSelection({ line: 0, ch: 4 }, { line: 0, ch: 10 });
    const event = clipboard(URL_A);
    kit.app.workspace.trigger("editor-paste", event, selected);
    assert.equal(event.defaultPrevented, false, "Obsidian turns the selected words into a link");
    for (const [text, line, ch] of [["~~~\n\n~~~", 1, 0], ["$$\n\n$$", 1, 0], ["---\nsource: \n---", 1, 8], ["[Report]()", 0, 9], ["[Report](", 0, 9], ["<", 0, 1], [" `curl `", 0, 4]]) {
      const editor = createEditor({ text });
      editor.setCursor({ line, ch });
      const lines = text.split("\n");
      lines[line] = lines[line].slice(0, ch) + URL_A + lines[line].slice(ch);
      assert.equal(paste(kit, editor), lines.join("\n"), text);
    }
  });

  it("does nothing when another plugin has taken the paste", async t => {
    const kit = await startCards(t), editor = createEditor(), event = { ...clipboard(URL_A), defaultPrevented: true };
    kit.app.workspace.trigger("editor-paste", event, editor);
    assert.equal(editor.getValue(), "");
  });
});

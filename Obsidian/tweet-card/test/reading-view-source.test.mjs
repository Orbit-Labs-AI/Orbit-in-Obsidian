import assert from "node:assert/strict";
import test from "node:test";
import { FakeElement, installGlobals } from "./fake-dom.mjs";
import { loadPlugin } from "./load-plugin.mjs";

const { renderLinks, noteSource } = loadPlugin(["renderLinks", "noteSource"]);

function sectionWith(anchorText, href = "https://example.com/a") {
  const paragraph = new FakeElement("p");
  const anchor = paragraph.createEl("a", { cls: "external-link", text: anchorText, attr: { href, title: "card" } });
  anchor.previousSibling = null;
  anchor.nextSibling = null;
  anchor.replaceWith = (node) => { paragraph.removeChild(anchor); paragraph.appendChild(node); };
  const root = new FakeElement("div");
  root.appendChild(paragraph);
  return root;
}

function readingPlugin() {
  const mounted = [];
  return { mounted, hydrated: true, settings: { readingView: true, namedLinks: false }, skips: () => false, mount: (host, ref, _change, where, width) => mounted.push({ ref, where, width }) };
}

test("a section without links costs no section lookup", () => {
  let lookups = 0;
  const plugin = readingPlugin();
  renderLinks(plugin, new FakeElement("div"), { sourcePath: "Note.md", getSectionInfo: () => { lookups += 1; return null; } });
  assert.equal(lookups, 0);
});

test("all sections of one render share one parse of the note", () => {
  const text = "# Title\n\n[A|480](https://example.com/a \"card\")\n";
  const first = noteSource(text);
  assert.equal(noteSource(text), first);
  assert.deepEqual(first.lines, ["# Title", "", "[A|480](https://example.com/a \"card\")", ""]);
});

test("a section without an end line still reads the card's width from the raw line", () => {
  const restore = installGlobals();
  try {
    const plugin = readingPlugin();
    const text = "[A|480](https://example.com/a \"card\")";
    renderLinks(plugin, sectionWith("A|480"), { sourcePath: "Note.md", getSectionInfo: () => ({ text, lineStart: 0 }) });
    assert.equal(plugin.mounted.length, 1);
    assert.equal(plugin.mounted[0].width, 480);
  } finally {
    restore();
  }
});

test("without the raw line a card takes the default width instead of guessing from the rendered text", () => {
  const restore = installGlobals();
  try {
    const plugin = readingPlugin();
    renderLinks(plugin, sectionWith("T|480"), { sourcePath: "Note.md", getSectionInfo: () => null });
    assert.equal(plugin.mounted.length, 1);
    assert.equal(plugin.mounted[0].width, null);
  } finally {
    restore();
  }
});

test("Reading view keeps a visible card when the long note is not parsed yet or the line has a suffix", (t) => {
  t.after(installGlobals());
  const card = '[A|480](https://example.com/a "card")';
  for (const text of ["", card + " ^id", card + " %% comment %%", "---\n" + card, "%%\n" + card]) {
    const plugin = readingPlugin();
    renderLinks(plugin, sectionWith("A|480"), {
      sourcePath: "Note.md", getSectionInfo: () => ({ text, lineStart: text ? 0 : 2, lineEnd: 2 }),
    });
    assert.equal(plugin.mounted.length, 1, text);
    assert.equal(plugin.mounted[0].width, null, text);
  }
});

test("a hidden example never supplies the width of the visible card in its section", (t) => {
  t.after(installGlobals());
  const plugin = readingPlugin();
  const hidden = '[A|480](https://example.com/a "card")';
  const text = ["%%", hidden, "%%", hidden.replace("480", "320")].join("\n");
  renderLinks(plugin, sectionWith("A|320"), { sourcePath: "Note.md", getSectionInfo: () => ({ text, lineStart: 0, lineEnd: 3 }) });
  assert.equal(plugin.mounted[0]?.width, 320);
});

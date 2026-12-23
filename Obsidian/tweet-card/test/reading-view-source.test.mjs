import assert from "node:assert/strict";
import test from "node:test";
import { cards, startCards } from "./cards.mjs";

function sectionWith(dom, anchorText, href = "https://example.com/a") {
  const root = dom.document.body.createDiv();
  root.createEl("p").createEl("a", { cls: "external-link", text: anchorText, attr: { href, title: "card" } });
  return root;
}

async function reading(t) {
  const { source, plugin, dom } = await startCards(t);
  const { renderLinks } = source("live-preview");
  const read = (label, info) => {
    const root = sectionWith(dom, label);
    renderLinks(plugin, root, { sourcePath: "Note.md", getSectionInfo: () => info });
    const mounted = root.querySelectorAll(".tweet-card-host");
    assert.equal(mounted.length, 1, info?.text);
    return mounted[0].orbitCard;
  };
  return { read, renderLinks, plugin, dom };
}

test("a section without links costs no section lookup", async (t) => {
  const { renderLinks, plugin, dom } = await reading(t);
  let lookups = 0;
  renderLinks(plugin, dom.window.createDiv(), { sourcePath: "Note.md", getSectionInfo: () => { lookups += 1; return null; } });
  assert.equal(lookups, 0);
});

test("all sections of one render share one parse of the note", (t) => {
  const { noteSource } = cards(t).source("live-preview");
  const text = "# Title\n\n[A|480](https://example.com/a \"card\")\n";
  const first = noteSource(text);
  assert.ok(noteSource(text) === first);
  assert.deepEqual(first.lines, ["# Title", "", "[A|480](https://example.com/a \"card\")", ""]);
});

test("a section without an end line still reads the card's width from the raw line", async (t) => {
  const { read } = await reading(t);
  const text = '[A|480](https://example.com/a "card")';
  assert.equal(read("A|480", { text, lineStart: 0 }).width, 480);
});

test("without the raw line a card takes the default width instead of guessing from the rendered text", async (t) => {
  const { read } = await reading(t);
  assert.equal(read("T|480", null).width, null);
});

test("Reading view keeps a visible card when the long note is not parsed yet or the line has a suffix", async (t) => {
  const { read } = await reading(t);
  const card = '[A|480](https://example.com/a "card")';
  for (const text of ["", card + " ^id", card + " %% comment %%", "---\n" + card + "\n---", "%%\n" + card]) {
    assert.equal(read("A|480", { text, lineStart: text ? 0 : 2, lineEnd: 2 }).width, null, text);
  }
});

test("in a note that begins with a rule and never closes it, a card keeps its width and can be resized and shown as a link", async (t) => {
  const url = "https://github.com/Orbit-Labs-AI/orbit-tools";
  const text = `---\n\n# Plan\n\n[Orbit|500](${url} "card")\n`;
  const { plugin, dom, source, disk } = await startCards(t, { files: { "Rule.md": text } });
  const root = sectionWith(dom, "Orbit|500", url);
  source("live-preview").renderLinks(plugin, root, { sourcePath: "Rule.md", getSectionInfo: () => ({ text, lineStart: 4, lineEnd: 4 }) });
  const host = root.querySelector(".tweet-card-host");
  assert.equal(host.orbitCard.width, 500);
  assert.equal(await plugin.resizeCard(host, 360), true);
  assert.equal(disk.text("Rule.md"), text.replace("|500", "|360"));
  assert.equal(await plugin.switchCard(host, false), true);
  assert.equal(disk.text("Rule.md"), `---\n\n# Plan\n\n[Orbit](${url})\n`);
});

test("a hidden example never supplies the width of the visible card in its section", async (t) => {
  const { read } = await reading(t);
  const hidden = '[A|480](https://example.com/a "card")';
  const text = ["%%", hidden, "%%", hidden.replace("480", "320")].join("\n");
  assert.equal(read("A|320", { text, lineStart: 0, lineEnd: 3 }).width, 320);
});

test("Reading view ignores escaped widths, retains only section data and releases the card with the render child", async (t) => {
  const { renderLinks, plugin, dom } = await reading(t);
  plugin.settings.namedLinks = true;
  const root = sectionWith(dom, "Title|480");
  const children = [];
  renderLinks(plugin, root, {
    sourcePath: "note.md",
    getSectionInfo: () => ({ lineStart: 0, lineEnd: 0, text: '[Title\\|480](https://example.com/a "card")' }),
    addChild: child => children.push(child),
  });
  assert.equal(plugin.hosts.size, 1);
  const [host] = plugin.hosts;
  const { width, where } = host.orbitCard;
  assert.equal(width, null);
  assert.equal("ctx" in where, false);
  assert.equal("el" in where, false);
  assert.equal(where.section.lineStart, 0);
  assert.equal(children.length, 1);
  children[0].load();
  children[0].unload();
  assert.ok(!plugin.hosts.has(host));
  assert.ok(!plugin.waiting.has(host));
});

test("two successive Reading view resizes use the updated section digest", async (t) => {
  const url = "https://github.com/Orbit-Labs-AI/orbit-tools";
  const text = `# Demo\n\n[Orbit](${url} "card")\n`;
  const { plugin, dom, source, disk } = await startCards(t, { files: { "Demo.md": text } });
  const { sectionDigest } = source("links");
  const { renderLinks } = source("live-preview");
  plugin.settings.namedLinks = true;
  const root = sectionWith(dom, "Orbit", url);
  renderLinks(plugin, root, { sourcePath: "Demo.md", getSectionInfo: () => ({ text, lineStart: 2, lineEnd: 2 }) });
  const host = root.querySelector(".tweet-card-host");
  const savedSection = host.orbitCard.where.section;
  assert.equal(savedSection.digest, sectionDigest(text));
  assert.equal(await plugin.resizeCard(host, 480), true);
  assert.match(disk.text("Demo.md"), /\[Orbit\|480\]/);
  assert.equal(savedSection.digest, sectionDigest(disk.text("Demo.md")));
  assert.equal(await plugin.resizeCard(host, null), true);
  assert.equal(disk.text("Demo.md"), text);
});

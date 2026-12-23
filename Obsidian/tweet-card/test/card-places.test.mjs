import assert from "node:assert/strict";
import test from "node:test";
import { startCards } from "./cards.mjs";

const path = "Page.md";
const url = "https://example.org/a";
const card = '[Report](' + url + ' "card")';
const pageWith = line => ["Intro", "", line, "", "End"].join("\n");
const page = pageWith(card);
const section = { text: page, lineStart: 2, lineEnd: 2 };
const embed = body => body.createDiv("markdown-embed").createDiv("markdown-embed-content");
const callout = body => body.createDiv("cm-embed-block cm-callout");

async function rendered(t, { sourcePath = path, info = () => null, into = body => body, line = card, label = "Report" } = {}) {
  const kit = await startCards(t, { files: { [path]: pageWith(line), "Board.canvas": JSON.stringify({ nodes: [{ id: "1", type: "text", text: card }] }) }, data: { settings: { language: "en" } } });
  kit.plugin.setOffline(true);
  const el = into(kit.dom.document.body.createDiv()).createDiv("markdown-rendered");
  el.createEl("p").createEl("a", { cls: "external-link", text: label, href: url, attr: { title: "card" } });
  kit.source("live-preview").renderLinks(kit.plugin, el, { sourcePath, getSectionInfo: element => (el.contains(element) ? info() : null), addChild() {} });
  const host = el.querySelector(".tweet-card-host");
  return { ...kit, host, handles: () => host.querySelectorAll(".tweet-card-resize").length };
}

for (const [where, options] of [
  ["a comment or a task description on the page", {}],
  ["a vote inside an embed of the page", { into: body => embed(body).createDiv("markdown-preview-view").createDiv() }],
  ["a canvas", { sourcePath: "Board.canvas" }],
]) test("a card in " + where + " never changes the same link in the page", async t => {
  const { plugin, host, handles, disk, notices } = await rendered(t, options);
  const canvas = disk.text("Board.canvas");
  assert.equal(handles(), 0);
  assert.equal(await plugin.switchCard(host, false), false);
  assert.equal(await plugin.resizeCard(host, 520), false);
  assert.deepEqual([disk.text(path), disk.text("Board.canvas")], [page, canvas]);
  assert.equal(notices.length, 2);
  for (const { messageEl } of notices) assert.match(messageEl.textContent, /could not identify a single matching link, so the note is unchanged/);
});

for (const [where, options] of [
  ["Reading view", { info: () => section }],
  ["Reading view before Obsidian has parsed the note", { info: () => ({ text: "", lineStart: 2, lineEnd: 2 }) }],
  ["an embed of the page", { into: embed }],
  ["a callout in Live Preview", { into: callout }],
]) test("a card in " + where + " keeps its handles and changes its own line", async t => {
  const { plugin, host, handles, disk, notices } = await rendered(t, options);
  assert.equal(handles(), 2);
  assert.equal(await plugin.resizeCard(host, 520), true);
  assert.equal(disk.text(path), page.replace("[Report]", "[Report|520]"));
  assert.equal(await plugin.switchCard(host, false), true);
  assert.equal(disk.text(path), page.replace(card, "[Report](" + url + ")"));
  assert.equal(notices.length, 0);
});

for (const [where, into, quote] of [["an embed of the page", embed, ""], ["a callout in Live Preview", callout, "> "]]) {
  test("a card in " + where + " has the width of its link and can be made wider and put back", async t => {
    const { plugin, host, disk, notices } = await rendered(t, { into, line: quote + card.replace("Report", "Report|400"), label: "Report|400" });
    assert.equal(host.style.getPropertyValue("--tweet-card-width"), "400px");
    assert.equal(await plugin.resizeCard(host, 520), true);
    assert.equal(disk.text(path), pageWith(quote + card.replace("Report", "Report|520")));
    assert.equal(await plugin.resizeCard(host, null), true);
    assert.equal(disk.text(path), pageWith(quote + card));
    assert.equal(notices.length, 0);
  });

  test("a card in " + where + " whose title ends like a width can still be resized", async t => {
    const line = quote + card.replace("Report", "Quarter\\|2026");
    const { plugin, host, disk, notices } = await rendered(t, { into, line, label: "Quarter|2026" });
    assert.equal(await plugin.resizeCard(host, 520), true);
    assert.equal(disk.text(path), pageWith(line.replace("2026", "2026|520")));
    assert.equal(await plugin.resizeCard(host, null), true);
    assert.equal(disk.text(path), pageWith(line));
    assert.equal(await plugin.resizeCard(host, 640), true);
    assert.equal(disk.text(path), pageWith(line.replace("2026", "2026|640")));
    assert.equal(notices.length, 0);
  });
}

for (const [outside, isFound] of [["Report|300", true], ["Report", true], ["Report|400", false]]) test("a card in a callout " + (isFound ? "changes its own line" : "changes nothing") + " when the same link also stands outside it as " + outside, async t => {
  const other = card.replace("Report", outside);
  const line = other + "\n\n> " + card.replace("Report", "Report|400");
  const { plugin, host, disk, notices } = await rendered(t, { into: callout, line, label: "Report|400" });
  assert.equal(await plugin.resizeCard(host, 520), isFound);
  assert.equal(disk.text(path), pageWith(isFound ? other + "\n\n> " + card.replace("Report", "Report|520") : line));
  assert.equal(notices.length, isFound ? 0 : 1);
});

test("a card whose section Obsidian no longer shows changes nothing", async t => {
  let info = section;
  const { plugin, host, disk, notices } = await rendered(t, { info: () => info });
  info = null;
  assert.equal(await plugin.switchCard(host, false), false);
  assert.equal(disk.text(path), page);
  assert.equal(notices.length, 1);
});

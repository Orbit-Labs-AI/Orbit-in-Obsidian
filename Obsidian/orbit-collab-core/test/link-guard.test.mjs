import { test } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { frontMatterInfo } from "../../orbit-testkit/obsidian/notes.mjs";
import { parseYaml } from "../../orbit-testkit/obsidian/yaml.mjs";

const spliced = (text, updates) => {
  let next = text;
  for (const { reference, change } of [...updates].filter(u => u.reference.position).sort((a, b) => b.reference.position.start.offset - a.reference.position.start.offset)) {
    next = next.slice(0, reference.position.start.offset) + change + next.slice(reference.position.end.offset);
  }
  return next;
};

async function vaultWith(t, files) {
  const host = createObsidian({ files });
  const { app, vault, metadataCache, disk } = host;
  let remove;
  t.after(async () => {
    remove?.();
    await host.dispose();
  });
  await host.clock.until(vault.load());

  const native = Object.create(Object.getPrototypeOf(metadataCache));
  native.updateInternalLinks = async updates => {
    for (const page of updates.keys()) {
      const file = vault.getAbstractFileByPath(page);
      if (file) await vault.process(file, text => spliced(text, updates.get(page)));
    }
  };
  Object.setPrototypeOf(metadataCache, native);
  metadataCache.linkUpdaters = {};

  const { installLinkGuard } = host.sandbox().source("orbit-collab-core/link-guard.js");
  const logged = [];
  const logger = { warn: (event, data) => logged.push({ event, ...data }) };
  return {
    app, disk, logged, at: disk.text,
    messages: () => host.notices.map(notice => notice.messageEl.textContent),
    install() {
      remove = installLinkGuard(app, { logger });
      return remove;
    },
  };
}

const recorded = (text, original, change, from = 0) => {
  const start = text.indexOf(original, from);
  assert.ok(start >= 0, `${original} stands in the page`);
  return { reference: { original, link: original, position: { start: { offset: start }, end: { offset: start + original.length } } }, change };
};
const updatesOf = pages => new Map(Object.entries(pages));

const PLAN = "[Plan](Docs/Plan.md)", MOVED = "[Plan](../Docs/2026/Plan.md)";
const BEFORE = `# Tasks\n\n- [ ] Write the plan\n\nDocument: ${PLAN}\n`;
const PULLED = `# Tasks\n\n- [x] Collect the numbers of the first week\n- [ ] Write the plan\n\nDocument: ${MOVED}\n`;

test("a rename never writes a link over other text in a page that a pull changed meanwhile", async t => {
  const h = await vaultWith(t, { "Team/Tasks.md": BEFORE }), updates = updatesOf({ "Team/Tasks.md": [recorded(BEFORE, PLAN, MOVED)] });
  h.disk.outside.write("Team/Tasks.md", PULLED);
  await h.app.metadataCache.updateInternalLinks(updates);
  assert.notEqual(h.at("Team/Tasks.md"), PULLED, "without the guard the old position is overwritten");

  h.install();
  h.disk.outside.write("Team/Tasks.md", PULLED);
  await h.app.metadataCache.updateInternalLinks(updates);
  assert.equal(h.at("Team/Tasks.md"), PULLED);
  assert.deepEqual(h.messages(), [], "the pulled page holds no link to the old place, so nobody is told anything");
  assert.deepEqual(h.logged, [{ event: "links.update-skipped", links: 1, pages: ["Team/Tasks.md"] }]);
});

test("links that stand where Obsidian recorded them are updated, in pages with CRLF, a byte order mark, emoji and several links too", async t => {
  const pages = {
    "lf.md": `a ${PLAN} b ${PLAN}\n![[pic.png]]\n`,
    "crlf.md": `a\r\n\r\n${PLAN}\r\nb\r\n`,
    "emoji.md": `\u{1F600}\u{1F600} ${PLAN}\n`,
    "bom.md": `\uFEFFa ${PLAN} b\n`,
  };
  const h = await vaultWith(t, pages);
  h.install();
  const bom = recorded(pages["bom.md"].slice(1), PLAN, MOVED);
  await h.app.metadataCache.updateInternalLinks(updatesOf({
    "lf.md": [recorded(pages["lf.md"], PLAN, MOVED), recorded(pages["lf.md"], PLAN, MOVED, 5), recorded(pages["lf.md"], "![[pic.png]]", "![[img/pic.png]]")],
    "crlf.md": [recorded(pages["crlf.md"], PLAN, MOVED)], "emoji.md": [recorded(pages["emoji.md"], PLAN, MOVED)], "bom.md": [bom],
  }));
  assert.equal(h.at("lf.md"), `a ${MOVED} b ${MOVED}\n![[img/pic.png]]\n`);
  assert.equal(h.at("crlf.md"), `a\r\n\r\n${MOVED}\r\nb\r\n`);
  assert.equal(h.at("emoji.md"), `\u{1F600}\u{1F600} ${MOVED}\n`);
  assert.equal(h.at("bom.md"), `\uFEFFa ${MOVED} b\n`);
  assert.deepEqual(h.logged, []);
});

test("a picture inside a link and the link around it are both updated and the text after them stays", async t => {
  const picture = "![alt](img/pic.png)", outer = `[${picture}](Docs/Plan.md)`, page = `${outer} and the rest of the line\n`;
  const h = await vaultWith(t, { "a.md": page });
  h.install();
  await h.app.metadataCache.updateInternalLinks(updatesOf({
    "a.md": [recorded(page, outer, `[${picture}](../Docs/Plan.md)`), recorded(page, picture, "![alt](../img/pic.png)")],
  }));
  assert.equal(h.at("a.md"), "[![alt](../img/pic.png)](../Docs/Plan.md) and the rest of the line\n");
});

test("one page that cannot be written keeps no other page from being updated, and the error names it after all pages are done", async t => {
  const page = `see ${PLAN}\n`, h = await vaultWith(t, { "a.md": page, "b.md": page, "c.md": page, "gone.md": page });
  h.disk.faults.fail("writeFile", { path: "a.md", code: "EBUSY" });
  h.disk.faults.fail("readFile", { path: "gone.md", code: "ENOENT" });
  h.install();
  const updates = updatesOf(Object.fromEntries(["a.md", "gone.md", "b.md", "c.md"].map(name => [name, [recorded(page, PLAN, MOVED)]])));
  await assert.rejects(h.app.metadataCache.updateInternalLinks(updates), error => {
    assert.equal(error.code, "LINKS_NOT_UPDATED");
    assert.deepEqual(error.paths, ["a.md"], "a page that is gone has no links to update");
    assert.equal(error.cause.code, "EBUSY");
    assert.match(error.message, /a\.md/);
    return true;
  });
  assert.deepEqual([h.at("a.md"), h.at("b.md"), h.at("c.md")], [page, `see ${MOVED}\n`, `see ${MOVED}\n`]);
});

test("a page that still links to the old place after it was skipped is named to the member", async t => {
  const h = await vaultWith(t, { "a.md": BEFORE }), updates = updatesOf({ "a.md": [recorded(BEFORE, PLAN, MOVED)] });
  h.install();
  const typed = `A new first line.\n${BEFORE}`;
  h.disk.outside.write("a.md", typed);
  await h.app.metadataCache.updateInternalLinks(updates);
  assert.equal(h.at("a.md"), typed);
  assert.equal(h.messages().length, 1);
  assert.match(h.messages()[0], /a\.md/);
});

test("a property is updated only while it still holds the recorded link", async t => {
  const page = related => `---\n${JSON.stringify({ related, up: "[[Home]]" })}\n---\ntext ${PLAN}\n`;
  const property = (key, original, change) => ({ reference: { key, original, link: original }, change });
  const before = page(["[[A]]", "[[B]]"]), h = await vaultWith(t, { "a.md": before, "b.md": before });
  h.install();
  const updates = updatesOf(Object.fromEntries(["a.md", "b.md"].map(name => [name, [property("related.0", "[[A]]", "[[Old/A]]"), property("up", "[[Home]]", "[[Start/Home]]")]])));
  h.disk.outside.write("b.md", page(["[[New]]", "[[A]]"]));
  await h.app.metadataCache.updateInternalLinks(updates);
  assert.deepEqual(parseYaml(frontMatterInfo(h.at("a.md")).frontmatter), { related: ["[[Old/A]]", "[[B]]"], up: "[[Start/Home]]" });
  assert.deepEqual(parseYaml(frontMatterInfo(h.at("b.md")).frontmatter), { related: ["[[New]]", "[[A]]"], up: "[[Start/Home]]" });
  assert.ok(h.at("b.md").endsWith(`---\ntext ${PLAN}\n`));
});

test("links in the properties of a page are updated in its own line ends, also after a byte order mark", async t => {
  const page = up => `---\nup: "${up}"\nmood: calm\n---\ntext ${PLAN}\n`, windows = text => text.replace(/\n/g, "\r\n"), moved = page("[[Start/Home]]").replace(PLAN, MOVED);
  const pages = { "lf.md": page, "crlf.md": up => windows(page(up)), "bom.md": up => `\uFEFF${page(up)}`, "both.md": up => `\uFEFF${windows(page(up))}` };
  const h = await vaultWith(t, Object.fromEntries(Object.entries(pages).map(([name, text]) => [name, text("[[Home]]")])));
  h.install();
  await h.app.metadataCache.updateInternalLinks(updatesOf(Object.fromEntries(Object.entries(pages).map(([name, text]) => [name, [
    { reference: { key: "up", original: "[[Home]]", link: "Home" }, change: "[[Start/Home]]" },
    recorded(text("[[Home]]").replace(/^\uFEFF/, ""), PLAN, MOVED),
  ]]))));
  assert.deepEqual(Object.keys(pages).map(h.at), [moved, windows(moved), `\uFEFF${moved}`, `\uFEFF${windows(moved)}`]);
  assert.deepEqual([h.logged, h.messages()], [[], []]);
});

const card = (id, text) => ({ id, type: "text", x: 0, y: 0, width: 300, height: 150, text });
const canvas = (...nodes) => `{\n\t"nodes":[\n${nodes.map(node => `\t\t${JSON.stringify(node)}`).join(",\n")}\n\t],\n\t"edges":[]\n}`;
const cardTexts = raw => JSON.parse(raw).nodes.map(node => node.text);
async function canvasWith(t, raw, places) {
  const nodeOf = new WeakMap(places.map(([update, id]) => [update.reference, id])), h = await vaultWith(t, { "a.canvas": raw });
  h.app.metadataCache.linkUpdaters.canvas = {
    canvas: { index: { refNodeIds: nodeOf } },
    applyUpdates: (file, updates) => h.app.vault.process(file, text => {
      const data = JSON.parse(text);
      for (const node of data.nodes) node.text = spliced(node.text, [...updates].filter(update => nodeOf.get(update.reference) === node.id));
      return JSON.stringify(data);
    }),
  };
  h.install();
  const updates = updatesOf({ "a.canvas": places.map(([update]) => update) });
  return { ...h, file: h.app.vault.getAbstractFileByPath("a.canvas"), rename: () => h.app.metadataCache.updateInternalLinks(updates) };
}

test("a card of a canvas is updated only while it still holds the recorded link", async t => {
  const link = () => recorded(`see ${PLAN}`, PLAN, MOVED), before = canvas(card("1", `see ${PLAN}`), card("2", "another text that a pull brought"), { id: "3", type: "file", file: "Docs/Plan.md" });
  const h = await canvasWith(t, before, [[link(), "1"], [link(), "2"], [link(), "gone"]]);
  await h.rename();
  assert.equal(h.at("a.canvas"), before.replace(PLAN, MOVED), "nothing but the link changes, in the rows that Obsidian writes");
  assert.deepEqual(h.logged, [{ event: "links.update-skipped", links: 2, pages: ["a.canvas"] }]);
  assert.deepEqual(h.messages(), []);
});

test("what a member saves in a card while its link is being updated stays as it was saved", async t => {
  const typed = canvas(card("1", "See 联系林老师确认预算，周五交稿。")), link = recorded(`See ${PLAN}`, PLAN, MOVED);
  for (const saveFirst of [false, true]) {
    const h = await canvasWith(t, canvas(card("1", `See ${PLAN}`)), [[link, "1"]]), steps = [h.rename, () => h.app.vault.modify(h.file, typed)];
    await Promise.all((saveFirst ? steps.reverse() : steps).map(step => step()));
    assert.deepEqual(cardTexts(h.at("a.canvas")), cardTexts(typed), `the save comes ${saveFirst ? "before" : "after"} the rename`);
  }
});

test("a card that Obsidian no longer knows for a link is left alone, and the member hears that the link still points to the old place", async t => {
  const link = recorded(`see ${PLAN}`, PLAN, MOVED), before = canvas(card("1", `see ${PLAN}`)), h = await canvasWith(t, before, [[link, undefined]]);
  await h.rename();
  assert.equal(h.at("a.canvas"), before);
  assert.deepEqual(h.disk.log.filter(entry => entry.write).map(entry => entry.path), []);
  assert.equal(h.messages().length, 1);
  assert.match(h.messages()[0], /a\.canvas/);
});

test("a canvas that cannot be read as one is named in the error and stays as it is", async t => {
  const h = await canvasWith(t, "{ not a canvas", [[recorded(`see ${PLAN}`, PLAN, MOVED), "1"]]);
  await assert.rejects(h.rename(), error => error.code === "LINKS_NOT_UPDATED" && error.paths.join() === "a.canvas");
  assert.equal(h.at("a.canvas"), "{ not a canvas");
});

test("Obsidian gets its own function back on unload, also when another plugin wrapped the guard later", async t => {
  const h = await vaultWith(t, { "a.md": BEFORE }), { metadataCache } = h.app, own = metadataCache.updateInternalLinks;
  h.install()();
  assert.ok(metadataCache.updateInternalLinks === own);
  assert.equal(Object.hasOwn(metadataCache, "updateInternalLinks"), false);

  const remove = h.install(), guard = metadataCache.updateInternalLinks;
  const later = function (...args) { return guard.apply(this, args); };
  metadataCache.updateInternalLinks = later;
  remove();
  assert.ok(metadataCache.updateInternalLinks === later);
  await metadataCache.updateInternalLinks(updatesOf({ "a.md": [recorded(BEFORE, PLAN, MOVED)] }));
  assert.equal(h.at("a.md"), BEFORE.replace(PLAN, MOVED));
  assert.deepEqual(h.logged, []);
});

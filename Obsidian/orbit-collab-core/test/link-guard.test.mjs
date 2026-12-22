import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const { createSandbox } = require("./load.cjs");

const frontMatterInfo = text => {
  const open = /^---\r?\n/.exec(text), close = open && /^---[ \t]*\r?$/m.exec(text.slice(open[0].length));
  if (!close) return { exists: false, frontmatter: "", from: 0, to: 0, contentStart: 0 };
  const from = open[0].length, to = from + close.index;
  return { exists: true, frontmatter: text.slice(from, to), from, to, contentStart: to + close[0].length + 1 };
};
const spliced = (text, updates) => {
  let next = text;
  for (const { reference, change } of [...updates].filter(u => u.reference.position).sort((a, b) => b.reference.position.start.offset - a.reference.position.start.offset)) {
    next = next.slice(0, reference.position.start.offset) + change + next.slice(reference.position.end.offset);
  }
  return next;
};
class Updates {
  constructor() { this.data = new Map(); }
  add(page, update) { this.data.set(page, [...(this.data.get(page) || []), update]); }
  get(page) { return this.data.get(page) || null; }
  keys() { return [...this.data.keys()]; }
}

function vaultWith(pages, { locked = {}, linkUpdaters = {} } = {}) {
  const disk = new Map(Object.entries(pages)), notices = [], logged = [], written = [];
  const vault = {
    getAbstractFileByPath: page => (disk.has(page) ? { path: page, extension: page.split(".").at(-1) } : null),
    read: async file => disk.get(file.path),
    process: async (file, change) => {
      if (locked[file.path]) throw Object.assign(new Error(`${locked[file.path]}: resource busy or locked`), { code: locked[file.path] });
      const next = change(disk.get(file.path));
      if (next !== disk.get(file.path)) written.push(file.path);
      disk.set(file.path, next);
      return next;
    },
  };
  class MetadataCache {
    constructor() { this.linkUpdaters = linkUpdaters; }
    async updateInternalLinks(updates) {
      for (const page of updates.keys()) {
        const file = vault.getAbstractFileByPath(page);
        if (file) await vault.process(file, text => spliced(text, updates.get(page)));
      }
    }
  }
  const app = { vault, metadataCache: new MetadataCache() };
  const host = {
    Notice: class { constructor(text) { notices.push(text); } },
    parseYaml: JSON.parse, stringifyYaml: value => `${JSON.stringify(value)}\n`, getFrontMatterInfo: frontMatterInfo,
  };
  const { installLinkGuard } = createSandbox(host).require(path.join(here, "../link-guard.js"));
  const logger = { warn: (event, data) => logged.push({ event, ...data }) };
  return { app, disk, notices, logged, written, install: () => installLinkGuard(app, { logger }), at: page => disk.get(page) };
}

const recorded = (text, original, change, from = 0) => {
  const start = text.indexOf(original, from);
  assert.ok(start >= 0, `${original} stands in the page`);
  return { reference: { original, link: original, position: { start: { offset: start }, end: { offset: start + original.length } } }, change };
};
const updatesOf = pages => {
  const updates = new Updates();
  for (const [page, list] of Object.entries(pages)) for (const update of list) updates.add(page, update);
  return updates;
};

const PLAN = "[Plan](Docs/Plan.md)", MOVED = "[Plan](../Docs/2026/Plan.md)";
const BEFORE = `# Tasks\n\n- [ ] Write the plan\n\nDocument: ${PLAN}\n`;
const PULLED = `# Tasks\n\n- [x] Collect the numbers of the first week\n- [ ] Write the plan\n\nDocument: ${MOVED}\n`;

test("a rename never writes a link over other text in a page that a pull changed meanwhile", async () => {
  const h = vaultWith({ "Team/Tasks.md": BEFORE }), updates = updatesOf({ "Team/Tasks.md": [recorded(BEFORE, PLAN, MOVED)] });
  h.disk.set("Team/Tasks.md", PULLED);
  await h.app.metadataCache.updateInternalLinks(updates);
  assert.notEqual(h.at("Team/Tasks.md"), PULLED, "without the guard the old position is overwritten");

  h.install();
  h.disk.set("Team/Tasks.md", PULLED);
  await h.app.metadataCache.updateInternalLinks(updates);
  assert.equal(h.at("Team/Tasks.md"), PULLED);
  assert.deepEqual(h.notices, [], "the pulled page holds no link to the old place, so nobody is told anything");
  assert.deepEqual(h.logged, [{ event: "links.update-skipped", links: 1, pages: ["Team/Tasks.md"] }]);
});

test("links that stand where Obsidian recorded them are updated, in pages with CRLF, a byte order mark, emoji and several links too", async () => {
  const pages = {
    "lf.md": `a ${PLAN} b ${PLAN}\n![[pic.png]]\n`,
    "crlf.md": `a\r\n\r\n${PLAN}\r\nb\r\n`,
    "emoji.md": `\u{1F600}\u{1F600} ${PLAN}\n`,
    "bom.md": `\uFEFFa ${PLAN} b\n`,
  };
  const h = vaultWith(pages);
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

test("a picture inside a link and the link around it are both updated and the text after them stays", async () => {
  const picture = "![alt](img/pic.png)", outer = `[${picture}](Docs/Plan.md)`, page = `${outer} and the rest of the line\n`;
  const h = vaultWith({ "a.md": page });
  h.install();
  await h.app.metadataCache.updateInternalLinks(updatesOf({
    "a.md": [recorded(page, outer, `[${picture}](../Docs/Plan.md)`), recorded(page, picture, "![alt](../img/pic.png)")],
  }));
  assert.equal(h.at("a.md"), "[![alt](../img/pic.png)](../Docs/Plan.md) and the rest of the line\n");
});

test("one page that cannot be written keeps no other page from being updated, and the error names it after all pages are done", async () => {
  const page = `see ${PLAN}\n`, h = vaultWith({ "a.md": page, "b.md": page, "c.md": page, "gone.md": page }, { locked: { "a.md": "EBUSY", "gone.md": "ENOENT" } });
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

test("a page that still links to the old place after it was skipped is named to the member", async () => {
  const h = vaultWith({ "a.md": BEFORE }), updates = updatesOf({ "a.md": [recorded(BEFORE, PLAN, MOVED)] });
  h.install();
  const typed = `A new first line.\n${BEFORE}`;
  h.disk.set("a.md", typed);
  await h.app.metadataCache.updateInternalLinks(updates);
  assert.equal(h.at("a.md"), typed);
  assert.equal(h.notices.length, 1);
  assert.match(h.notices[0], /a\.md/);
});

test("a property is updated only while it still holds the recorded link", async () => {
  const page = related => `---\n${JSON.stringify({ related, up: "[[Home]]" })}\n---\ntext ${PLAN}\n`;
  const property = (key, original, change) => ({ reference: { key, original, link: original }, change });
  const before = page(["[[A]]", "[[B]]"]), h = vaultWith({ "a.md": before, "b.md": before });
  h.install();
  const updates = updatesOf(Object.fromEntries(["a.md", "b.md"].map(name => [name, [property("related.0", "[[A]]", "[[Old/A]]"), property("up", "[[Home]]", "[[Start/Home]]")]])));
  h.disk.set("b.md", page(["[[New]]", "[[A]]"]));
  await h.app.metadataCache.updateInternalLinks(updates);
  assert.deepEqual(JSON.parse(frontMatterInfo(h.at("a.md")).frontmatter), { related: ["[[Old/A]]", "[[B]]"], up: "[[Start/Home]]" });
  assert.deepEqual(JSON.parse(frontMatterInfo(h.at("b.md")).frontmatter), { related: ["[[New]]", "[[A]]"], up: "[[Start/Home]]" });
  assert.ok(h.at("b.md").endsWith(`---\ntext ${PLAN}\n`));
});

test("a card of a canvas is updated only while it still holds the recorded link", async () => {
  const card = (id, text) => ({ id, type: "text", text }), canvas = (...nodes) => JSON.stringify({ nodes, edges: [] });
  const kept = recorded(`see ${PLAN}`, PLAN, MOVED), changed = recorded(`see ${PLAN}`, PLAN, MOVED), nodeOf = new WeakMap([[kept.reference, "1"], [changed.reference, "2"]]);
  const h = vaultWith({ "a.canvas": canvas(card("1", `see ${PLAN}`), card("2", "another text that a pull brought")) });
  h.app.metadataCache.linkUpdaters.canvas = {
    canvas: { index: { refNodeIds: nodeOf } },
    applyUpdates: (file, updates) => h.app.vault.process(file, raw => {
      const data = JSON.parse(raw);
      for (const node of data.nodes) node.text = spliced(node.text, [...updates].filter(update => nodeOf.get(update.reference) === node.id));
      return JSON.stringify(data);
    }),
  };
  h.install();
  await h.app.metadataCache.updateInternalLinks(updatesOf({ "a.canvas": [kept, changed] }));
  assert.deepEqual(JSON.parse(h.at("a.canvas")).nodes.map(node => node.text), [`see ${MOVED}`, "another text that a pull brought"]);
});

test("Obsidian gets its own function back on unload, also when another plugin wrapped the guard later", async () => {
  const h = vaultWith({ "a.md": BEFORE }), { metadataCache } = h.app, own = metadataCache.updateInternalLinks;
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

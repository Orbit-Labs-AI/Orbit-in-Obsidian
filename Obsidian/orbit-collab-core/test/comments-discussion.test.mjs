import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { loadLocal } = require("./load.cjs");
const { documentFixture, Component, host, cm, workspaceFixture } = require("./comment-dom.cjs");

const REPO_OBS = path.resolve(__dirname, "../..");
const CORE_ANCHOR_PATH = path.join(REPO_OBS, "orbit-core/collab/comment-anchor.js");
const SHIM_ANCHOR_PATH = path.join(REPO_OBS, "orbit-collab-core/comment-anchor.js");
const CORE_RENDER_PATH = path.join(REPO_OBS, "orbit-core/collab/comment-render.js");
const SHIM_RENDER_PATH = path.join(REPO_OBS, "orbit-collab-core/comment-render.js");

const tick = () => new Promise(resolve => setImmediate(resolve));
const load = (rel, options) => loadLocal(path.join(__dirname, rel), host, options);

const { captureAnchor, resolveAnchor } = require(CORE_ANCHOR_PATH);
const { formattedSectionMap, exactSectionMap } = require("../comment-ranges");
const { AnchorHints } = require("../anchor-hints");
const { discussionTopics } = require("../comment-topics");
const { SelectionToolbar } = require("../comment-selection");
const { configureI18n } = require("../i18n");

function makeDiscussionFixture({ docStatus = "attached", docAvailable = true, owner = "alice", actor = "alice", isAdmin = false, healthy = true } = {}) {
  const doc = documentFixture();
  const ownerComp = new Component(); ownerComp.load();
  const calls = { resolve: [], remove: [], purge: [] };
  const record = { id: "topic-1", values: { owner, documentId: "topic-1", text: "Root note comment", anchor: { kind: "document", path: "Notes/a.md", documentHash: "a".repeat(64), textHash: "a".repeat(64), documentKey: "", from: 0, to: 0, quote: "", prefix: "", suffix: "" } }, heads: ["h1"], conflicts: {} };
  const reply = { id: "reply-1", values: { owner: "bob", documentId: "topic-1", parentId: "topic-1", text: "Offline reply" }, heads: ["h2"], conflicts: {} };
  const records = [record, reply];
  const api = {
    version: 1,
    getActor: () => actor,
    isAdmin: login => isAdmin && login === actor,
    admins: () => isAdmin ? [actor] : [],
    errors: () => [],
    refresh: async () => {},
    workspace: { diagnostics: [], documents: docAvailable ? [{ path: "Notes/a.md", documentHash: "a".repeat(64) }] : [] },
    list: kind => kind === "comment" ? records : [],
    get: (_kind, id) => records.find(r => r.id === id) || null,
    comments: {
      healthy: () => healthy,
      available: () => docAvailable,
      location: () => ({ status: docStatus, path: "Notes/a.md", documentHash: "a".repeat(64) }),
      canWrite: () => docAvailable,
      canResolve: id => healthy && (id === "topic-1") && (isAdmin || actor === owner),
      canEdit: r => healthy && r?.values?.owner === actor,
      canDelete: r => healthy && (isAdmin || r?.values?.owner === actor),
      canPurge: r => healthy && (isAdmin || r?.values?.owner === actor),
      revision: () => ({ expectedTopicHeads: ["h1"] }),
      reactions: () => ({ like: 0, dislike: 0, own: "" }),
      resolve: async (id, resolved, opts) => calls.resolve.push({ id, resolved, opts }),
      remove: async (id, opts) => calls.remove.push({ id, opts }),
      purge: async (id, opts) => calls.purge.push({ id, opts }),
      add: async () => ({ id: "reply-new" }),
      edit: async () => {},
    },
  };
  const app = { document: doc, workspace: workspaceFixture(doc), plugins: { plugins: { "orbit-identity": { api, settings: { language: "en" } } } } };
  const hostEl = doc.createElement("article"); doc.body.appendChild(hostEl);
  return { doc, ownerComp, api, app, hostEl, calls, records, record, reply };
}

describe("Orbit Comments & Discussion regression suite", () => {
  test("V2-COMP-01: orbit-comments CSS holds its own rules only, keeps --orbit-ui-* fallbacks and scroll transition suppression", () => {
    const ownCss = fs.readFileSync(path.join(REPO_OBS, "orbit-comments/styles.css"), "utf8");
    assert.equal(ownCss.includes("orbit-core-styles"), false, "the kit reaches the page through kit-styles.js, not a core block in this sheet");
    assert.equal(/--orbit-ui-radius-s\s*:/.test(ownCss), false, "only the kit's tokens layer declares the --orbit-ui-* tokens");
    const bareTokens = [];
    for (const match of ownCss.matchAll(/var\((--orbit-ui-[a-z0-9-]+)([^)]*)\)/g)) {
      if (!match[2].trimStart().startsWith(",")) bareTokens.push(match[0]);
    }
    assert.deepEqual(bareTokens, []);
    assert.match(ownCss, /\.orbit-comments-margin\.is-scrolling\s+\.orbit-comments-note\s*\{\s*transition:\s*none;/);
  });

  test("B-04: orbit-comments CSS styles the live editor only inside its own classes, so the editor's height options apply", () => {
    const ownCss = fs.readFileSync(path.join(REPO_OBS, "orbit-comments/styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [];
    for (const match of ownCss.matchAll(/([^{}]+)\{/g)) {
      let depth = 0, start = 0;
      const list = match[1].trim();
      for (let index = 0; index <= list.length; index++) {
        const char = list[index];
        if (char === "(") depth++;
        else if (char === ")") depth--;
        else if ((char === "," && depth === 0) || index === list.length) { selectors.push(list.slice(start, index).trim()); start = index + 1; }
      }
    }
    const liveEditorRules = selectors.filter(selector => /\.orbit-live-editor/.test(selector));
    assert.ok(liveEditorRules.length > 0);
    assert.deepEqual(liveEditorRules.filter(selector => !/\.orbit-comment/.test(selector)), []);
  });

  test("V2-COMP-02: degrades cleanly without orbit-identity and orbit-board (UI locale fallback, disabled board controls, zero crashes)", async () => {
    const { renderDiscussion } = load("../discussion.js");
    const doc = documentFixture();
    const prevStorage = globalThis.localStorage;
    globalThis.localStorage = { getItem: k => k === "language" ? "en" : null };
    try {
      const f = makeDiscussionFixture();
      // Remove orbit-identity & orbit-board plugins completely.
      f.app.plugins.plugins = {};
      configureI18n(() => "en");
      const cleanup = renderDiscussion(f.hostEl, { app: f.app, owner: f.ownerComp, topicKind: "document", topicId: "topic-1", sourcePath: "Notes/a.md", collapsed: false });
      assert.ok(f.hostEl.querySelector(".orbit-discussion"));
      cleanup();

      // Plugin + MarginRail without orbit-board / orbit-identity.
      const prevStorageVal = globalThis.localStorage;
      assert.equal(prevStorageVal.getItem("language"), "en");
      const OrbitCommentsPlugin = load("../../orbit-comments/src/plugin.js");
      const { MarginRail } = load("../../orbit-comments/src/margin.js");
      const plugin = Object.assign(Object.create(OrbitCommentsPlugin.prototype), new Component());
      plugin.app = {
        plugins: { plugins: {} },
        workspace: workspaceFixture(doc),
        vault: { getConfig: () => "en", getAbstractFileByPath: () => null, read: async () => "" },
      };
      plugin.active = true; plugin.provider = () => null; plugin.requireProvider = OrbitCommentsPlugin.prototype.requireProvider;
      plugin.hasBoard = OrbitCommentsPlugin.prototype.hasBoard;
      plugin.composeDraftKey = OrbitCommentsPlugin.prototype.composeDraftKey;
      plugin.activeMarkdown = OrbitCommentsPlugin.prototype.activeMarkdown;
      plugin.captureActive = OrbitCommentsPlugin.prototype.captureActive;
      plugin.captureDocument = OrbitCommentsPlugin.prototype.captureDocument;
      plugin.rails = new Set(); plugin.bubbles = new Map(); plugin.readingRails = new Map(); plugin.readingSections = new Map(); plugin.revivedViews = new WeakMap(); plugin.sourceSnapshots = new Map();
      assert.equal(plugin.hasBoard(), false);
      assert.equal(plugin.activeMarkdown(), undefined);
      await assert.rejects(() => plugin.openBoard("Notes/a.md"), /Orbit Board/);
      plugin.app.workspace.getActiveViewOfType = () => ({ file: { path: "Notes/a.md" }, getMode: () => "preview", contentEl: doc.createElement("div") });
      await assert.rejects(() => plugin.captureActive(false), /Orbit Identity/);

      const scroller = doc.createElement("div"); doc.body.appendChild(scroller);
      const rail = new MarginRail(plugin, { kind: "reading", scroller, path: () => "Notes/a.md", source: () => ({}), content: () => scroller, extent: () => scroller, scale: () => [1, 1], ref: () => null, anchors: () => new Map(), request() {} });
      rail.sync();
      assert.equal(rail.board.disabled, true);
      assert.equal(rail.board.getAttribute("aria-disabled"), "true");
      rail.destroy();

      // Bubble disabled when orbit-board missing & identity returns document without board.
      const view = { file: { path: "Notes/b.md" }, getMode: () => "preview", contentEl: doc.createElement("div") };
      plugin.app.workspace.getLeavesOfType = () => [{ view }];
      plugin.provider = () => ({ comments: { healthy: () => true, index: () => ({ signature: "1" }), documents: () => [{ path: "Notes/b.md", documentHash: "h" }], query: () => [] }, getActor: () => "alice" });
      plugin.syncReadingRails = () => {};
      plugin.updateSnapshots = async () => {};
      plugin.reviveReadingViews = OrbitCommentsPlugin.prototype.reviveReadingViews;
      plugin.updateBubbles();
      const bubbleEntry = plugin.bubbles.get(view);
      assert.ok(bubbleEntry);
      assert.equal(bubbleEntry.button.disabled, true);
      assert.equal(bubbleEntry.button.getAttribute("aria-disabled"), "true");
    } finally {
      globalThis.localStorage = prevStorage;
    }
  });

  test("V3-22: escapes raw inline HTML tags while keeping Markdown/code/math and strips obsidian://, file:, and remote tracking beacons", async () => {
    assert.match(fs.readFileSync(SHIM_RENDER_PATH, "utf8"), /require\("\.\.\/orbit-core\/collab\/comment-render"\)/);
    assert.match(fs.readFileSync(SHIM_ANCHOR_PATH, "utf8"), /require\("\.\.\/orbit-core\/collab\/comment-anchor"\)/);
    const coreRender = load("../../orbit-core/collab/comment-render.js");
    const shimRender = load("../comment-render.js");
    assert.deepEqual(Object.keys(shimRender).sort(), Object.keys(coreRender).sort());
    const doc = documentFixture();
    const owner = new Component(); owner.load();
    const capturedMarkdown = [];
    const origRender = host.MarkdownRenderer.render;
    host.MarkdownRenderer.render = async (_app, md, el) => {
      capturedMarkdown.push(md);
      el.textContent = md;
      // Inject simulated Markdown-generated malicious & safe DOM nodes to verify sanitizeCommentDom.
      const badLink = doc.createElement("a");
      badLink.setAttribute("href", "obs\tidian://advanced-uri?commandid=app:delete");
      badLink.textContent = "click";
      const fileLink = doc.createElement("a");
      fileLink.setAttribute("href", "file:///etc/passwd");
      const vscodeLink = doc.createElement("a");
      vscodeLink.setAttribute("href", "vscode://file/etc/passwd");
      const ftpLink = doc.createElement("a");
      ftpLink.setAttribute("href", "ftp://evil.example/file");
      const protoRelLink = doc.createElement("a");
      protoRelLink.setAttribute("href", "//evil.example/bounce");
      const safeHttpsLink = doc.createElement("a");
      safeHttpsLink.setAttribute("href", "https://example.com/docs");
      const safeMailtoLink = doc.createElement("a");
      safeMailtoLink.setAttribute("href", "mailto:team@example.com");
      const safeHashLink = doc.createElement("a");
      safeHashLink.setAttribute("href", "#section-1");
      const beaconImg = doc.createElement("img");
      beaconImg.setAttribute("src", "https://evil.example/pixel.png");
      const srcsetSource = doc.createElement("source");
      srcsetSource.setAttribute("srcset", "http://evil.example/2x.png 2x");
      for (const child of [badLink, fileLink, vscodeLink, ftpLink, protoRelLink, safeHttpsLink, safeMailtoLink, safeHashLink, beaconImg, srcsetSource]) {
        el.appendChild(child);
      }
    };
    try {
      const { liveMarkdown, escapeInlineHtml, sanitizeCommentDom } = load("../comment-render.js");
      assert.equal(escapeInlineHtml("**Saved** $x < y$ and `<span>ok</span>`"), "**Saved** $x < y$ and `<span>ok</span>`");
      assert.equal(escapeInlineHtml("```html\n<script>ok</script>\n```\n> quote\n<img src=x onerror=alert(1)>"), "```html\n<script>ok</script>\n```\n> quote\n&lt;img src=x onerror=alert(1)&gt;");
      assert.match(escapeInlineHtml("<obsidian://open> <!-- hide -->"), /^&lt;obsidian:\/\/open&gt; &lt;!-- hide --&gt;$/);
      assert.equal(escapeInlineHtml("<img\nsrc=\"https://evil.com/p.png\">\n<svg\nonload=\"alert(1)\">\n<iframe\nsrc=\"https://evil.com\">"), "&lt;img\nsrc=\"https://evil.com/p.png\"&gt;\n&lt;svg\nonload=\"alert(1)\"&gt;\n&lt;iframe\nsrc=\"https://evil.com\"&gt;");
      assert.equal(escapeInlineHtml("<!-- unclosed <img src=1>\n<vscode://file/etc/passwd> <https://example.com/safe>"), "&lt;!-- unclosed &lt;img src=1&gt;\n&lt;vscode://file/etc/passwd&gt; <https://example.com/safe>");

      const target = doc.createElement("div"); doc.body.appendChild(target);
      const renderer = liveMarkdown({ workspace: workspaceFixture(doc) }, owner, target, "Notes/a.md");
      await renderer.update("Text <b>raw</b> `<code>` $$x < y$$ <a href=\"javascript:alert(1)\">x</a>");
      assert.ok(capturedMarkdown[0].includes("&lt;b&gt;raw&lt;/b&gt;"));
      assert.ok(capturedMarkdown[0].includes("`<code>`"));
      assert.ok(capturedMarkdown[0].includes("$$x < y$$"));
      const links = target.querySelectorAll("a");
      assert.equal(links.length, 8);
      assert.equal(links[0].getAttribute("href"), null); // obsidian:// stripped
      assert.equal(links[1].getAttribute("href"), null); // file:// stripped
      assert.equal(links[2].getAttribute("href"), null); // vscode:// stripped
      assert.equal(links[3].getAttribute("href"), null); // ftp:// stripped
      assert.equal(links[4].getAttribute("href"), null); // protocol-relative // stripped
      assert.equal(links[5].getAttribute("href"), "https://example.com/docs");
      assert.equal(links[6].getAttribute("href"), "mailto:team@example.com");
      assert.equal(links[7].getAttribute("href"), "#section-1");
      assert.equal(target.querySelectorAll("img").length, 0);
      assert.equal(target.querySelectorAll("source").length, 0);
      assert.equal(typeof sanitizeCommentDom, "function");
      owner.unload();
    } finally {
      host.MarkdownRenderer.render = origRender;
    }
  });

  test("PERF-05: defers selection placement, skips embedded live editors, maps CM decorations incrementally, pools Reading marks, and caches rail heights", async () => {
    const doc = documentFixture();
    doc.defaultView.innerHeight = 900;
    // 1. SelectionToolbar defers layout read to requestAnimationFrame & batches before writes.
    const origWindow = globalThis.window;
    const rafQueue = [];
    doc.defaultView.requestAnimationFrame = cb => { rafQueue.push(cb); return rafQueue.length; };
    doc.defaultView.cancelAnimationFrame = () => {};
    let anchorCalls = 0;
    const owner = new Component(); owner.load();
    const toolbar = new SelectionToolbar(doc, owner);
    const ops = [];
    let ctrlHidden = toolbar.control.hidden;
    Object.defineProperty(toolbar.control, "hidden", { get: () => ctrlHidden, set: v => { ops.push(`write:hidden=${v}`); ctrlHidden = v; } });
    Object.defineProperty(toolbar.control, "offsetWidth", { get: () => { ops.push("read:offsetWidth"); return 180; } });
    Object.defineProperty(toolbar.control, "offsetHeight", { get: () => { ops.push("read:offsetHeight"); return 30; } });
    const btn = doc.createElement("button"); doc.body.appendChild(btn);
    toolbar.show({ source: btn, anchor: () => { anchorCalls++; return { left: 10, right: 50, top: 20, bottom: 40 }; }, activate() {} });
    assert.equal(anchorCalls, 0);
    ops.length = 0;
    while (rafQueue.length) rafQueue.shift()();
    assert.equal(anchorCalls, 1);
    assert.deepEqual(ops, ["read:offsetWidth", "read:offsetHeight"]); // zero visibility writes before geometry reads!
    owner.unload();

    // 2. Editor extension: embedded .orbit-live-editor skipped; incremental map(); selection dedupe.
    const { createCommentsExtension } = load("../../orbit-comments/src/editor-extension.js", { overrides: cm });
    const plugin = {
      app: { workspace: workspaceFixture(doc) },
      sourceSnapshots: new Map([["a.md", { file: { path: "a.md" }, text: "Hello highlighted world!", hash: "hash" }]]),
      toolbars: new Map(),
      toolbar(d) { if (!this.toolbars.has(d)) this.toolbars.set(d, new SelectionToolbar(d, owner)); return this.toolbars.get(d); },
      provider: () => ({ comments: { healthy: () => true, documents: () => [{ path: "a.md", documentHash: "hash" }], location: () => ({ status: "attached", path: "a.md", documentHash: "hash", from: 6, to: 17, exact: true }) }, list: () => [{ id: "t1", values: { documentId: "t1", owner: "alice" }, conflicts: {} }] }),
    };
    const ext = createCommentsExtension(plugin);
    const liveEditorDom = doc.createElement("div"); liveEditorDom.className = "orbit-live-editor";
    const cmDom = doc.createElement("div"); liveEditorDom.appendChild(cmDom); doc.body.appendChild(liveEditorDom);
    let embeddedMeasureCount = 0;
    const embeddedView = { dom: cmDom, hasFocus: true, state: { doc: { toString: () => "x", length: 1, sliceString: () => "" }, selection: { ranges: [{}], main: { from: 0, to: 1, empty: false } } }, requestMeasure() { embeddedMeasureCount++; }, dispatch() {} };
    const embInst = new ext.Type(embeddedView);
    assert.equal(embInst.embedded, true);
    embInst.selection();
    assert.equal(embeddedMeasureCount, 0);

    // Non-embedded view: incremental map + selection dedupe.
    const viewDom = doc.createElement("div"); doc.body.appendChild(viewDom);
    const leafView = { file: { path: "a.md" }, contentEl: viewDom };
    plugin.app.workspace.getLeavesOfType = () => [{ view: leafView }];
    const text = "Hello highlighted world!";
    let docObj = { length: text.length, toString: () => text, sliceString: (a, b) => text.slice(a, b) };
    let measureCalls = 0, decorateCalls = 0;
    const noteView = {
      dom: viewDom, hasFocus: true,
      state: { get doc() { return docObj; }, selection: { ranges: [{}], main: { from: 1, to: 4, empty: false } } },
      coordsAtPos: pos => ({ left: pos, right: pos + 5, top: 10, bottom: 20 }),
      requestMeasure: () => { measureCalls++; },
      dispatch() {},
    };
    noteView.contentDOM = viewDom;
    const origCreateMark = cm["@codemirror/view"].Decoration.mark;
    const inst = new ext.Type(noteView);
    inst.anchors.set("t1", { from: 6, to: 17, mapped: true });
    inst.owners.set("t1", ["alice"]);
    let mappedCount = 0;
    inst.decorations = { map() { mappedCount++; return this; } };
    const origDecorate = inst.decorate.bind(inst);
    inst.decorate = () => { decorateCalls++; origDecorate(); };
    const text2 = "XX" + text;
    const docObj2 = { length: text2.length, toString: () => text2, sliceString: (a, b) => text2.slice(a, b) };
    const shiftChanges = {
      iterChanges: fn => fn(0, 0, 0, 2),
      mapPos: (pos, _bias) => pos + 2,
    };
    docObj = docObj2;
    inst.update({ docChanged: true, changes: shiftChanges, startState: { doc: { length: text.length, sliceString: (a, b) => text.slice(a, b) } }, state: { doc: docObj2, selection: noteView.state.selection }, transactions: [{ isUserEvent: ev => ev === "input", effects: [] }] });
    assert.equal(mappedCount, 1);
    assert.equal(decorateCalls, 0);

    // Selection dedupe when pointerup & mouseup fire before pending measure OR after measure finishes; keyup removed.
    assert.equal(ext.spec.eventHandlers.keyup, undefined);
    measureCalls = 0;
    let lastJob = null;
    noteView.requestMeasure = job => { measureCalls++; lastJob = job; };
    noteView.state.selection.main = { from: 2, to: 8, empty: false };
    inst.selection();
    ext.spec.eventHandlers.pointerup.call(inst);
    ext.spec.eventHandlers.mouseup.call(inst);
    assert.equal(measureCalls, 1);
    lastJob.write(lastJob.read());
    inst.selection();
    ext.spec.eventHandlers.mouseup.call(inst);
    assert.equal(measureCalls, 1); // deduped even after write() completes for unchanged doc & selection!
    inst.destroy();

    // 3. MarginRail height caching, style deduplication & .is-scrolling class.
    const { MarginRail } = load("../../orbit-comments/src/margin.js");
    const scroller = doc.createElement("div"); scroller.clientWidth = 900; scroller.clientHeight = 700; scroller.scrollTop = 0; scroller.scrollLeft = 0;
    scroller.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: 700, width: 900, height: 700 });
    doc.body.appendChild(scroller);
    plugin.hasBoard = () => true; plugin.composeDrafts = new Map(); plugin.drafts = new Map();
    plugin.provider = () => ({ getActor: () => "alice", getMembers: () => [{ id: "alice", label: "Alice" }], admins: () => [], list: () => [{ id: "t1", values: { owner: "alice", documentId: "t1", text: "Note", anchor: { kind: "document", path: "a.md", documentHash: "hash", textHash: "hash", documentKey: "", from: 0, to: 0, quote: "", prefix: "", suffix: "" } }, heads: ["h"], conflicts: {} }], get: () => null, comments: { healthy: () => true, query: () => [{ kind: "document", id: "t1", resolved: false, source: { status: "attached" }, comments: [{ id: "t1", values: { owner: "alice", text: "Note" }, heads: ["h"], conflicts: {} }], record: { id: "t1", values: { owner: "alice", anchor: { kind: "document" } } } }], location: () => ({ status: "attached" }), reactions: () => ({ like: 0, dislike: 0 }), canChangeRange: () => false } });
    const rail = new MarginRail(plugin, { kind: "reading", scroller, path: () => "a.md", source: () => leafView, content: () => scroller, extent: () => scroller, scale: () => [1, 1], ref: () => null, anchors: items => new Map(items.map((it, idx) => [it.id, idx * 40])), request() {} });
    rail.sync();
    const cardEl = rail.cards.get("t1").el;
    let heightReads = 0, topWrites = 0;
    Object.defineProperty(cardEl, "offsetHeight", { get() { heightReads++; return 72; } });
    let topVal = "";
    Object.defineProperty(cardEl.style, "top", { get() { return topVal; }, set(v) { topWrites++; topVal = v; } });
    rail.write(rail.read());
    assert.equal(heightReads, 1);
    assert.equal(topWrites, 1);
    rail.write(rail.read());
    assert.equal(heightReads, 1); // Cached height reused on second read!
    assert.equal(topWrites, 1); // Identical top skipped on second write!
    rail.scrolled();
    assert.equal(rail.el.classList.contains("is-scrolling"), true);
    rail.destroy();

    // 4. ReadingMarks DOM pooling.
    plugin.provider = () => ({ comments: { healthy: () => true, documents: () => [{ path: "a.md", documentHash: "hash" }], location: () => ({ status: "attached", path: "a.md", documentHash: "hash", from: 6, to: 17, exact: true }) }, list: () => [{ id: "t1", values: { documentId: "t1", owner: "alice" }, conflicts: {} }] });
    const { ReadingMarks } = load("../../orbit-comments/src/reading-selection.js");
    const marks = new ReadingMarks(plugin, doc);
    const pEl = doc.createElement("p"); const tn = doc.createElement("text"); tn.textContent = "Hello highlighted world!"; tn.parentElement = pEl; pEl.appendChild(tn); doc.body.appendChild(pEl);
    doc.createTreeWalker = () => { let done = false; return { nextNode: () => { if (done) return null; done = true; return tn; } }; };
    doc.createRange = () => ({ setStart() {}, setEnd() {}, getClientRects: () => [{ left: 10, right: 80, width: 70, top: 100, bottom: 120 }] });
    marks.add({ el: pEl, path: "a.md", info: { text: "Hello highlighted world!", lineStart: 0, lineEnd: 0 } });
    marks.draw();
    const pooled = marks.pool[0];
    assert.equal(doc.body.querySelectorAll(".orbit-comment-reading-line").length, 1);
    marks.draw();
    assert.equal(marks.pool[0], pooled); // Same pooled span reused!
    marks.dispose();
    assert.equal(doc.body.querySelectorAll(".orbit-comment-reading-line").length, 0);
    if (origWindow !== undefined) globalThis.window = origWindow;
  });

  test("S6-01: unlocks resolve/reopen, soft-delete/restore, and purge when source note is deleted, unbound, or has duplicate orbit_id", async () => {
    const origMenu = host.Menu;
    class MockMenu {
      constructor() { this.items = []; MockMenu.latest = this; }
      addItem(fn) {
        const entry = {
          title: "", icon: "", warning: false, disabled: false, onClick: null,
          setTitle(t) { entry.title = t; return entry; },
          setIcon(i) { entry.icon = i; return entry; },
          setWarning(w) { entry.warning = Boolean(w); return entry; },
          setDisabled(d) { entry.disabled = Boolean(d); return entry; },
          onClick(cb) { entry.onClick = cb; return entry; },
        };
        fn(entry);
        this.items.push(entry);
      }
      showAtPosition() {}
    }
    host.Menu = MockMenu;
    try {
      const { renderDiscussion } = load("../discussion.js");
      for (const scenario of [
        { name: "deleted note", docStatus: "detached", docAvailable: true },
        { name: "unbound note", docStatus: "detached", docAvailable: false },
        { name: "duplicate orbit_id", docStatus: "ambiguous", docAvailable: false },
      ]) {
        const f = makeDiscussionFixture({ docStatus: scenario.docStatus, docAvailable: scenario.docAvailable, actor: "alice", owner: "alice", isAdmin: false, healthy: true });
        const cleanup = renderDiscussion(f.hostEl, { app: f.app, owner: f.ownerComp, topicKind: "document", topicId: "topic-1", sourcePath: "Notes/a.md", initiallyOpen: true, collapsed: false });
        await tick();
        const resolveBtn = f.hostEl.querySelectorAll("button").find(b => /Mark as resolved|Resolve/i.test(b.textContent || b.getAttribute("aria-label") || ""));
        assert.ok(resolveBtn, `Resolve visible for ${scenario.name}`);
        assert.equal(resolveBtn.disabled, false, `Resolve enabled for ${scenario.name}`);
        resolveBtn.emit("click"); await tick();
        assert.equal(f.calls.resolve.length, 1);

        const moreBtn = f.hostEl.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "More actions");
        assert.ok(moreBtn, `More actions menu button visible for ${scenario.name}`);
        MockMenu.latest = null;
        moreBtn.emit("click");
        assert.ok(MockMenu.latest, `Menu opened for ${scenario.name}`);
        const deleteItem = MockMenu.latest.items.find(it => it.title === "Delete");
        assert.ok(deleteItem && !deleteItem.disabled, `Soft delete enabled for ${scenario.name}`);
        const purgeItem = MockMenu.latest.items.find(it => it.title === "Delete permanently");
        assert.ok(purgeItem && !purgeItem.disabled, `Purge enabled for ${scenario.name}`);
        purgeItem.onClick();
        await tick();
        const confirmDelete = f.hostEl.querySelector(".orbit-discussion-confirm-delete");
        assert.ok(confirmDelete && !confirmDelete.disabled, `Confirm delete enabled for ${scenario.name}`);
        cleanup();
      }
    } finally {
      host.Menu = origMenu;
    }
  });

  test("S6-02: tombstone convergence hides purged-topic offline-reply zombies via deletion receipts and allows orphan purge cleanup", async () => {
    // 1. discussionTopics hides orphan groups when deletion receipt marks them hidden, while keeping non-hidden missing topics for normal recovery.
    const orphanReply = { id: "r1", kind: "comment", values: { owner: "bob", documentId: "doc-purged", parentId: "doc-purged", text: "Offline reply" }, heads: ["hr1"], conflicts: {}, timestamp: "2026-11-14T10:00:00Z" };
    const unpurgedMissing = { id: "r2", kind: "comment", values: { owner: "bob", taskId: "task-missing", parentId: "task-missing", text: "Kept" }, heads: ["hr2"], conflicts: {}, timestamp: "2026-11-14T10:00:00Z" };
    const topics = discussionTopics(
      { tasks: [], decisions: [], comments: [orphanReply, unpurgedMissing], people: new Map(), me: "bob", getActor: () => "bob", list: k => k === "comment" ? [orphanReply, unpurgedMissing] : [], hidden: (kind, id) => (kind === "document" && id === "doc-purged") ? { kind: "comment", id: "doc-purged", at: "2026-11-14T10:01:00Z" } : null },
      {},
    );
    assert.equal(topics.some(t => t.id === "doc-purged"), false);
    assert.equal(topics.some(t => t.id === "task-missing"), true);

    // 2. discussion.js unlocks Delete permanently on an orphan receipt-hidden thread if mounted.
    const origMenu = host.Menu;
    class MockMenu {
      constructor() { this.items = []; MockMenu.latest = this; }
      addItem(fn) {
        const entry = {
          title: "", icon: "", warning: false, disabled: false, onClick: null,
          setTitle(t) { entry.title = t; return entry; },
          setIcon(i) { entry.icon = i; return entry; },
          setWarning(w) { entry.warning = Boolean(w); return entry; },
          setDisabled(d) { entry.disabled = Boolean(d); return entry; },
          onClick(cb) { entry.onClick = cb; return entry; },
        };
        fn(entry);
        this.items.push(entry);
      }
      showAtPosition() {}
    }
    host.Menu = MockMenu;
    try {
      const { renderDiscussion } = load("../discussion.js");
      const f = makeDiscussionFixture({ docAvailable: true, actor: "admin", owner: "alice", isAdmin: true });
      f.records.splice(0, f.records.length, { id: "r1", values: { owner: "bob", documentId: "doc-purged", parentId: "doc-purged", text: "Offline reply" }, heads: ["hr1"], conflicts: {} });
      f.api.get = (_k, id) => f.records.find(r => r.id === id) || null;
      f.api.hidden = (kind, id) => (kind === "comment" && id === "doc-purged") ? { receipt: "rec-1", actor: "admin", at: "2026-11-14T10:01:00.000Z" } : null;
      f.api.comments.canWrite = () => false;
      const cleanup = renderDiscussion(f.hostEl, { app: f.app, owner: f.ownerComp, topicKind: "document", topicId: "doc-purged", sourcePath: "Notes/a.md", initiallyOpen: true, collapsed: false });
      await tick();
      const moreBtn = f.hostEl.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "More actions");
      assert.ok(moreBtn);
      MockMenu.latest = null;
      moreBtn.emit("click");
      const purgeItem = MockMenu.latest?.items.find(it => it.title === "Delete permanently");
      assert.ok(purgeItem && !purgeItem.disabled);
      cleanup();
    } finally {
      host.Menu = origMenu;
    }
  });

  test("S6-07: formats Reading View inline underlines across Markdown syntax while keeping exact capture strict and revives startup Reading Views", async () => {
    const src = "Start **bold target** and `code` plus [link text](https://example.com) end.";
    const rendered = "Start bold target and code plus link text end.";
    const info = { text: src, lineStart: 0, lineEnd: 0 };
    assert.equal(exactSectionMap(src, info, rendered), null);

    const fMap = formattedSectionMap(src, info, rendered);
    assert.ok(fMap);
    const boldFrom = src.indexOf("**bold target**"), boldTo = boldFrom + "**bold target**".length;
    const boldRange = fMap.range(boldFrom, boldTo);
    assert.deepEqual(rendered.slice(boldRange.from, boldRange.to), "bold target");
    const hitSource = fMap.sourceRange(boldRange.from, boldRange.to);
    assert.ok(hitSource.from >= boldFrom && hitSource.to <= boldTo);
    assert.equal(rendered.slice(fMap.renderedAt(boldFrom), fMap.renderedAt(boldFrom) + 4), "bold");

    // Multiline list + blockquote + heading + inline math paragraph.
    const complexSrc = "> **Quoted** `code` and $x^2$ **after**";
    const complexRen = "Quoted code and xx after";
    const cMap = formattedSectionMap(complexSrc, { text: complexSrc, lineStart: 0, lineEnd: 0 }, complexRen);
    assert.ok(cMap);
    const afterFrom = complexSrc.indexOf("**after**"), afterTo = complexSrc.length;
    const afterSpan = cMap.range(afterFrom, afterTo);
    assert.equal(complexRen.slice(afterSpan.from, afterSpan.to), "after");

    // ReadingMarks draws underline on formatted Markdown while ReadingMarks.select refuses formatted capture.
    const doc = documentFixture();
    const owner = new Component(); owner.load();
    const { ReadingMarks, readingThreadsAt, sectionTop } = load("../../orbit-comments/src/reading-selection.js");
    const snapshot = { file: { path: "a.md" }, text: src, hash: "hash" };
    const plugin = {
      app: { workspace: workspaceFixture(doc) },
      sourceSnapshots: new Map([["a.md", snapshot]]),
      readingSections: new Map(),
      toolbar: () => new SelectionToolbar(doc, owner),
      provider: () => ({
        list: () => [{ id: "t1", values: { documentId: "t1", owner: "alice" }, conflicts: {} }],
        comments: {
          healthy: () => true,
          documents: () => [{ path: "a.md", documentHash: "hash" }],
          location: () => ({ path: "a.md", documentHash: "hash", status: "attached", from: boldFrom, to: boldTo }),
        },
      }),
    };
    const marks = new ReadingMarks(plugin, doc);
    const section = doc.createElement("p"); const textNode = doc.createElement("text"); textNode.textContent = rendered; textNode.parentElement = section; section.appendChild(textNode); doc.body.appendChild(section);
    doc.createTreeWalker = () => { let seen = false; return { nextNode: () => { if (seen) return null; seen = true; return textNode; } }; };
    doc.createRange = () => ({ setStart() {}, setEnd() {}, getClientRects: () => [{ left: 10, right: 80, width: 70, top: 88, bottom: 104 }] });
    const entry = { el: section, path: "a.md", info };
    plugin.readingSections.set("a.md", new Set([entry]));
    marks.add(entry);
    marks.draw();
    assert.equal(doc.body.querySelectorAll(".orbit-comment-reading-line").length, 1);
    assert.equal(readingThreadsAt(plugin, "a.md", { startContainer: textNode, startOffset: boldRange.from + 1, endContainer: textNode, endOffset: boldRange.to, collapsed: false })[0].id, "t1");
    assert.equal(sectionTop(section, info, snapshot, boldFrom), 88);
    marks.dispose(); owner.unload();

    // Startup Reading View revival runs even with margin off and zero range comments.
    const OrbitCommentsPlugin = load("../../orbit-comments/src/plugin.js");
    const plug = Object.create(OrbitCommentsPlugin.prototype);
    let rerenders = 0;
    const startupView = { file: { path: "Notes/startup.md" }, getMode: () => "preview", contentEl: doc.createElement("div"), previewMode: { rerender: () => { rerenders++; } } };
    plug.active = true; plug.settings = { margin: false };
    plug.app = { plugins: { plugins: {} }, workspace: { ...workspaceFixture(doc), getLeavesOfType: () => [{ view: startupView }], getActiveViewOfType: () => null } };
    plug.provider = () => ({ getActor: () => "alice", comments: { healthy: () => true, index: () => ({ signature: "s1" }), documents: () => [{ path: "Notes/startup.md", documentHash: "dh1" }], query: () => [] } });
    plug.hasBoard = () => false; plug.railShown = () => false;
    plug.updateSnapshots = async () => {}; plug.syncReadingRails = () => {};
    plug.sourceSnapshots = new Map(); plug.readingSections = new Map(); plug.bubbles = new Map(); plug.revivedViews = new WeakMap();
    plug.reviveReadingViews = OrbitCommentsPlugin.prototype.reviveReadingViews;
    plug.updateBubbles();
    plug.updateBubbles();
    assert.equal(rerenders, 1);
  });

  test("S6-08: tracks two-step Mod+X -> Mod+V across transactions and anchors <12-char Chinese phrases through moves and minor edits", () => {
    const doc = documentFixture();
    const { mapRange } = load("../../orbit-comments/src/editor-extension.js", { overrides: cm });
    // Two-step Mod+X -> Mod+V move even with duplicate phrase disambiguated by surrounding context.
    const doc0 = "Intro paragraph before target phrase in first section. Duplicate: target phrase later.";
    const cutFrom = doc0.indexOf("target phrase"), cutTo = cutFrom + "target phrase".length;
    const doc1 = doc0.slice(0, cutFrom) + doc0.slice(cutTo);
    const makeDoc = s => ({ length: s.length, sliceString: (a, b) => s.slice(a, b) });
    const afterCut = mapRange(
      { from: cutFrom, to: cutTo, mapped: true },
      { iterChanges: fn => fn(cutFrom, cutTo, cutFrom, cutFrom), mapPos: (p, side) => p <= cutFrom ? cutFrom : p },
      makeDoc(doc0), makeDoc(doc1), true,
    );
    assert.equal(afterCut.from, cutFrom);
    assert.equal(afterCut.to, cutFrom);
    assert.equal(afterCut.quote, "target phrase");

    const pasteAt = doc1.length;
    const pasteText = " target phrase";
    const doc2 = doc1 + pasteText;
    const afterPaste = mapRange(
      afterCut,
      { iterChanges: fn => fn(pasteAt, pasteAt, pasteAt, pasteAt + pasteText.length), mapPos: p => p },
      makeDoc(doc1), makeDoc(doc2), true,
    );
    assert.equal(doc2.slice(afterPaste.from, afterPaste.to), "target phrase");
    assert.equal(afterPaste.mapped, true);

    // Short Chinese phrase (< 12 chars): verbatim move to distant paragraph without collapsing at old neighbours.
    const zhOrig = "前面的描述。需要确认的核心方案在这里。后面的说明继续。";
    const zhFrom = zhOrig.indexOf("核心方案"), zhTo = zhFrom + "核心方案".length;
    const zhAnchor = captureAnchor("zh.md", zhOrig, { from: zhFrom, to: zhTo });
    const zhMoved = "前面的描述。在这里。后面的说明继续。\n\n新段落加入：核心方案。";
    const resMoved = resolveAnchor(zhAnchor, zhMoved);
    assert.equal(resMoved.status, "attached");
    assert.equal(zhMoved.slice(resMoved.from, resMoved.to), "核心方案");

    // Short Chinese phrase with minor edit and partial context surviving.
    const zhShortOrig = "前置上下文对齐：核心设计方案，后缀已经大改了。";
    const sFrom = zhShortOrig.indexOf("核心设计方案"), sTo = sFrom + "核心设计方案".length;
    const sAnchor = captureAnchor("zh.md", zhShortOrig, { from: sFrom, to: sTo });
    const zhEdited = "前置上下文对齐：核心架构方案，完全不同的后文";
    const resEdited = resolveAnchor(sAnchor, zhEdited);
    assert.equal(resEdited.status, "attached");
    assert.match(resEdited.quote, /核心架构方案/);

    // 1-2 char common Chinese word without context stays guarded against spurious match.
    const tinyAnchor = captureAnchor("zh.md", "甲乙丙的丁戊", { from: 3, to: 4 });
    assert.equal(resolveAnchor(tinyAnchor, "完全无关的一段的文字").status, "detached");
  });

  test("S6-09: AnchorHints resets memory cache on layout switch, removes stale hint files, creates dirs recursively, and coalesces cleanup", async () => {
    const { makeHint, HINTS_ROOT } = require("../anchor-hints");
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-hints-test-"));
    try {
      const toFs = p => path.join(tmpRoot, ...String(p).split("/"));
      const adapter = {
        getBasePath: () => tmpRoot,
        exists: async p => fs.existsSync(toFs(p)),
        mkdir: async p => fs.mkdirSync(toFs(p), { recursive: true }),
        list: async p => {
          const dir = toFs(p);
          if (!fs.existsSync(dir)) return { files: [], folders: [] };
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          return {
            files: entries.filter(e => e.isFile()).map(e => `${p}/${e.name}`),
            folders: entries.filter(e => e.isDirectory()).map(e => `${p}/${e.name}`),
          };
        },
        read: async p => fs.readFileSync(toFs(p), "utf8"),
        write: async (p, content) => { fs.mkdirSync(path.dirname(toFs(p)), { recursive: true }); fs.writeFileSync(toFs(p), content, "utf8"); },
        remove: async p => fs.rmSync(toFs(p), { force: true }),
      };
      let notifyCount = 0;
      const hints = new AnchorHints({ vault: { adapter } }, { onChange: () => { notifyCount++; } });
      const topicA = "123e4567-e89b-42d3-a456-426614174001";
      const topicB = "123e4567-e89b-42d3-a456-426614174002";
      const rawText = "Sample highlighted text for hint";
      const anchor = captureAnchor("Notes/a.md", rawText, { from: 7, to: 23 });
      const hintA = makeHint({ topicId: topicA, writer: "alice", device: "deadbeef", source: "mapped", anchor, path: "Notes/a.md", raw: rawText, from: 7, to: 23, at: "2026-11-14T10:00:00.000Z" });
      assert.ok(hintA);
      const writtenPath = await hints.write(hintA);
      assert.equal(fs.existsSync(toFs(writtenPath)), true);
      assert.equal(fs.existsSync(toFs(HINTS_ROOT)), true);

      // Coalesced removals trigger zero immediate onChange notifications when { notify: false }.
      const r1 = await hints.remove(topicA, "alice", "deadbeef", { notify: false });
      assert.equal(r1, true);
      assert.equal(fs.existsSync(toFs(writtenPath)), false);
      assert.equal(notifyCount, 0);

      // Write hintB and verify reset() clears cache cleanly across layout switch.
      const hintB = makeHint({ topicId: topicB, writer: "alice", device: "deadbeef", source: "mapped", anchor, path: "Notes/a.md", raw: rawText, from: 7, to: 23, at: "2026-11-14T10:00:01.000Z" });
      await hints.write(hintB);
      assert.equal(hints.get(topicB).length, 1);
      hints.reset();
      assert.equal(hints.get(topicB).length, 0);
      hints.dispose();
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("S6-12: keys new-comment drafts by note + anchor, keeps active reply/edit forms open across refreshes, and preserves unsaved edit drafts", async () => {
    // 1. Distinct draft keys per anchor in the same note.
    const OrbitCommentsPlugin = load("../../orbit-comments/src/plugin.js");
    const composeDraftKey = OrbitCommentsPlugin.prototype.composeDraftKey;
    const keyA = composeDraftKey({ kind: "range", path: "Notes/a.md", from: 10, to: 20 });
    const keyB = composeDraftKey({ kind: "range", path: "Notes/a.md", from: 40, to: 55 });
    const keyDoc = composeDraftKey({ kind: "document", path: "Notes/a.md" });
    assert.notEqual(keyA, keyB);
    assert.notEqual(keyA, keyDoc);

    // 2. Active reply/edit form survives external refresh when note body receives focus; unsaved edit drafts survive switching/re-edit.
    const { renderDiscussion } = load("../discussion.js");
    const f = makeDiscussionFixture({ actor: "alice", owner: "alice" });
    f.records.push({ id: "own-2", values: { owner: "alice", documentId: "topic-1", parentId: "topic-1", text: "Second comment" }, heads: ["h3"], conflicts: {} });
    const drafts = new Map();
    const cleanup = renderDiscussion(f.hostEl, { app: f.app, owner: f.ownerComp, topicKind: "document", topicId: "topic-1", sourcePath: "Notes/a.md", drafts, initiallyOpen: true, collapsed: false });
    await tick();

    // Open reply editor inside thread, blur/move focus outside (e.g. clicking note body), trigger external refresh with new comment.
    const replyBtn = f.hostEl.querySelectorAll("button").find(b => b.dataset.action === "reply");
    assert.ok(replyBtn);
    replyBtn.emit("click");
    const replyEditorBox = f.hostEl.querySelector(".orbit-discussion-editor");
    const replyBox = replyEditorBox.querySelector("textarea");
    assert.ok(replyBox);
    replyBox.value = "Drafting reply"; replyBox.emit("input");
    f.doc.body.focus(); // focus left discussion panel into note body
    f.records.push({ id: "carol-1", values: { owner: "carol", documentId: "topic-1", parentId: "topic-1", text: "External reply" }, heads: ["h4"], conflicts: {} });
    f.app.workspace.trigger("orbit-comments:changed");
    await new Promise(resolve => setTimeout(resolve, 30));
    const currentEditor = f.hostEl.querySelector(".orbit-discussion-editor");
    assert.equal(currentEditor.hidden, false);
    assert.equal(currentEditor.querySelector("textarea"), replyBox);
    assert.equal(replyBox.value, "Drafting reply");

    // Edit first comment, type unsaved text, open edit on second comment, then switch back -> draft preserved.
    const getEditBtns = () => f.hostEl.querySelectorAll("button").filter(b => b.getAttribute("aria-label") === "Edit");
    assert.ok(getEditBtns().length >= 2);
    getEditBtns()[0].emit("click");
    const editInput1 = f.hostEl.querySelector(".orbit-discussion-edit").querySelector("textarea");
    editInput1.value = "Edited draft one"; editInput1.emit("input");
    getEditBtns()[1].emit("click");
    getEditBtns()[0].emit("click");
    assert.equal(f.hostEl.querySelector(".orbit-discussion-edit").querySelector("textarea").value, "Edited draft one");
    cleanup();
  });

  test("V2-ARCH-06: discussion.js invokes composer.release() when hiding composer on submit, cancel, and thread close", async () => {
    let releaseCalls = 0;
    const realLiveEditor = load("../live-editor.js");
    const spyLiveEditor = {
      ...realLiveEditor,
      createLiveEditor(app, parent, options) {
        const editor = realLiveEditor.createLiveEditor(app, parent, options);
        const origRelease = editor.release;
        editor.release = () => {
          releaseCalls++;
          return origRelease?.();
        };
        return editor;
      },
    };
    const { renderDiscussion } = load("../discussion.js", { overrides: { "./live-editor": spyLiveEditor } });
    const f = makeDiscussionFixture({ actor: "alice", owner: "alice" });
    const cleanup = renderDiscussion(f.hostEl, {
      app: f.app, owner: f.ownerComp, topicKind: "document", topicId: "topic-1",
      sourcePath: "Notes/a.md", initiallyOpen: true, showComposer: false, collapsed: false,
    });
    await tick();

    // Open composer via Start button, type text, submit -> composer hides and release() is called.
    const startBtn = f.hostEl.querySelector(".orbit-discussion-start");
    assert.ok(startBtn);
    startBtn.emit("click");
    const composerEl = f.hostEl.querySelector(".orbit-discussion-composer");
    assert.ok(composerEl);
    const textarea = composerEl.querySelector("textarea");
    assert.ok(textarea);
    textarea.value = "Submitting comment";
    textarea.emit("input");
    const beforeSubmit = releaseCalls;
    const postBtn = f.hostEl.querySelector(".orbit-discussion-post");
    assert.ok(postBtn);
    postBtn.emit("click");
    await tick();
    assert.ok(releaseCalls > beforeSubmit, "submit must release active editor");

    // Re-open composer, click Cancel -> release() is called.
    startBtn.emit("click");
    const cancelBtn = f.hostEl.querySelector(".orbit-discussion-cancel");
    assert.ok(cancelBtn);
    const beforeCancel = releaseCalls;
    cancelBtn.emit("click");
    assert.ok(releaseCalls > beforeCancel, "cancel must release active editor");

    // Re-open composer and close whole discussion toggle -> release() is called.
    startBtn.emit("click");
    const beforeClose = releaseCalls;
    const toggleBtn = f.hostEl.querySelector(".orbit-discussion-toggle");
    assert.ok(toggleBtn);
    toggleBtn.emit("click");
    assert.ok(releaseCalls > beforeClose, "closing discussion toggle must release active editor");
    cleanup();
  });

  test("PERF-03: decoupled orbit-collab-core leaf modules load cleanly without pulling core.js or i18n.js", () => {
    const collabCoreDir = path.resolve(__dirname, "..");
    const fullHost = {
      ...host,
      ItemView: host.ItemView || class {},
      SuggestModal: host.SuggestModal || class {},
      EditorSuggest: host.EditorSuggest || class {},
      Modal: host.Modal || class {},
      Notice: host.Notice || class {},
      Platform: { isDesktop: true },
      parseYaml: host.parseYaml || (() => ({})),
      stringifyYaml: host.stringifyYaml || (() => ""),
    };
    const targets = [
      "changes.js", "comment-panel.js", "comment-selection.js", "discussion.js",
      "history-compact.js", "history-store.js", "member-folders.js", "reminders.js",
    ];
    for (const rel of targets) {
      const seen = new Set();
      loadLocal(path.join(collabCoreDir, rel), fullHost, {
        overrides: new Proxy({}, {
          has: (_t, key) => {
            if (typeof key === "string" && (key === "./core" || key === "./i18n" || key.endsWith("/core") || key.endsWith("/core.js") || key.endsWith("/i18n") || key.endsWith("/i18n.js"))) {
              seen.add(key);
            }
            return false;
          },
        }),
      });
      assert.deepEqual([...seen], [], `${rel} must not pull barrel ./core or ./i18n`);
    }
  });
});

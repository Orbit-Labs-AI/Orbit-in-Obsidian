import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin } from "./load-plugin.mjs";

const {
  parseLinkLine,
  splitWidth,
  renderLinks,
  insideBlock,
  CardStore,
  CACHE_VERSION,
  OrbitCardsPlugin,
} = loadPlugin(["parseLinkLine", "splitWidth", "renderLinks", "insideBlock", "CardStore", "CACHE_VERSION", "OrbitCardsPlugin"]);

test("SLICE7-12: balanced [bracket] labels, (paren) URLs, and even/odd backslash \\| width parity", () => {
  assert.deepEqual(splitWidth("hello\\|480"), { name: "hello\\|480", width: null });
  assert.deepEqual(splitWidth("hello\\\\|480"), { name: "hello\\\\", width: 480 });

  const nested = parseLinkLine(
    '[feat: [v2] parse (test)](https://en.wikipedia.org/wiki/C_(programming_language) "Wiki")',
    { linkNamed: true, linkFallback: true },
  );
  assert.equal(nested?.url, "https://en.wikipedia.org/wiki/C_(programming_language)");
  assert.equal(nested?.label, "feat: [v2] parse (test)");

  const escapedPipe = parseLinkLine(
    "[Pipe \\|480](https://example.com)",
    { linkNamed: true, linkFallback: true },
  );
  assert.equal(escapedPipe?.width, null, "escaped \\|480 must NOT be parsed as width");
  assert.equal(escapedPipe?.name, "Pipe \\|480");

  const doubledPipe = parseLinkLine(
    "[Pipe \\\\|480](https://example.com)",
    { linkNamed: true, linkFallback: true },
  );
  assert.equal(doubledPipe?.width, 480, "doubled backslash before |480 IS a width");
});

test("SLICE7-12: insideBlock honors CommonMark fence length, char type, info strings, and blockquote prefix", () => {
  const editor = (lines) => ({
    getLine: (n) => lines[n] ?? "",
  });

  // 0-based lines: outer ````markdown contains inner ```js that must NOT close the outer fence!
  const nestedDoc = editor([
    "````markdown",
    "```js",
    "https://x.com/a/status/1",
    "```",
    "https://x.com/a/status/2",
    "````",
    "https://x.com/a/status/3",
  ]);
  assert.equal(insideBlock(nestedDoc, 2), true, "inside inner fence");
  assert.equal(insideBlock(nestedDoc, 4), true, "after inner fence closing ``` but still inside ````markdown");
  assert.equal(insideBlock(nestedDoc, 6), false, "after outer ```` close");

  // Blockquote fence: tilde cannot close backtick, info string cannot close fence, matching closing fence closes it.
  const quotedDoc = editor([
    "> ```",
    "> ~~~",
    "> ```text",
    "> https://x.com/a/status/4",
    "> ```",
    "> https://x.com/a/status/5",
  ]);
  assert.equal(insideBlock(quotedDoc, 3), true, "tilde and closing fence with info string do not close blockquote fence");
  assert.equal(insideBlock(quotedDoc, 5), false, "valid blockquote closing fence closes it");
});

test("PERF-11 & SLICE7-12: renderLinks uses scalar section ref, registers MarkdownRenderChild cleanup, and matches Live Preview \\| width", () => {
  const anchorCls = new Set(["external-link"]);
  const anchor = {
    nodeType: 1,
    tagName: "A",
    classList: { contains: (c) => anchorCls.has(c), add: (c) => anchorCls.add(c) },
    getAttribute: (k) => (k === "href" ? "https://example.com/a" : k === "title" ? "card" : null),
    textContent: "Title|480",
    previousSibling: null,
    nextSibling: null,
    isConnected: true,
    replaceWith(node) { this.replacedWith = node; },
  };
  const paragraph = {
    nodeType: 1,
    tagName: "P",
    parentElement: null,
    childNodes: [anchor],
    firstChild: anchor,
    lastChild: anchor,
    replaceWith() {},
  };
  anchor.parentElement = paragraph;
  anchor.closest = () => paragraph;
  const root = {
    querySelectorAll: (sel) => (sel === "a.external-link" ? [anchor] : []),
  };

  const mounted = [];
  const children = [];
  const unwatched = [];
  const plugin = {
    settings: { readingView: true, namedLinks: true, linkFallback: true, center: false },
    skips: () => false,
    mount(host, ref, _cached, where, width) { mounted.push({ host, ref, where, width }); },
    unwatch(host) { unwatched.push(host); },
  };
  const fakeElProps = (opts = {}) => ({
    isConnected: true,
    className: opts.cls || "",
    style: { setProperty() {}, removeProperty() {} },
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {},
    removeEventListener() {},
    replaceWith() {},
  });

  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  const prevCreateDiv = globalThis.createDiv;
  globalThis.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  globalThis.document = { createElement: () => fakeElProps() };
  globalThis.createDiv = fakeElProps;
  try {
    renderLinks(plugin, root, {
      sourcePath: "note.md",
      getSectionInfo: () => ({ lineStart: 0, lineEnd: 0, text: '[Title\\|480](https://example.com/a "card")' }),
      addChild: (c) => children.push(c),
    });
    assert.equal(mounted.length, 1);
    assert.equal(mounted[0].width, null, "Reading view must see raw \\|480 and NOT treat it as width");
    assert.equal("ctx" in mounted[0].where, false, "must NOT retain ctx in where");
    assert.equal("el" in mounted[0].where, false, "must NOT retain DOM el in where");
    assert.equal(mounted[0].where.section?.lineStart, 0);
    assert.equal(children.length, 1, "must register MarkdownRenderChild");
    children[0].onunload();
    assert.deepEqual(unwatched, [mounted[0].host], "onunload must unwatch the card host");
  } finally {
    globalThis.document = prevDocument;
    globalThis.Node = prevNode;
    globalThis.createDiv = prevCreateDiv;
  }
});

test("PERF-11 & SLICE7-12: refreshViews evicts disconnected hosts and lowered cacheSize prunes persisted disk cache immediately", async () => {
  const savedPayloads = [];
  const app = {
    vault: {
      configDir: ".obsidian",
      adapter: {
        exists: async () => false,
        write: async (p, text) => { savedPayloads.push({ path: p, cache: JSON.parse(text) }); },
      },
    },
    workspace: { iterateAllLeaves: () => {} },
    plugins: { plugins: {} },
  };
  const plugin = new OrbitCardsPlugin(app, { id: "orbit-tweet-card", version: "0.0.5", dir: ".obsidian/plugins/orbit-tweet-card" });
  plugin.settings = { showMedia: true, showQuotes: true, linkNamed: true, linkFallback: true, cacheSize: 5, refreshHours: 24 };
  plugin.app = app;
  plugin.hosts = new Map();
  plugin.waiting = new Map();
  plugin.nearObservers = new Map();
  plugin.epochs = {};
  plugin.saveCache = () => plugin.writeCache();
  const fakeProviders = new Map([["fake", { valid: () => true }]]);
  plugin.store = new CardStore(
    {
      v: CACHE_VERSION,
      entries: {
        "fake:a": { fetched: 1, used: 1, data: { id: "a" } },
        "fake:b": { fetched: 2, used: 2, data: { id: "b" } },
        "fake:c": { fetched: 3, used: 3, data: { id: "c" } },
        "fake:d": { fetched: 4, used: 4, data: { id: "d" } },
      },
    },
    () => plugin.saveCache(),
    fakeProviders,
  );
  plugin.store.limit = 5;

  // 1) PERF-11: disconnected hosts are evicted immediately by refreshViews.
  const disconnectedHost = { isConnected: false, closest: () => null };
  const connectedHost = { isConnected: true, closest: () => null };
  plugin.hosts.set(disconnectedHost, Date.now());
  plugin.hosts.set(connectedHost, Date.now());
  plugin.waiting.set(disconnectedHost, {});
  plugin.refreshViews("content");
  assert.equal(plugin.hosts.has(disconnectedHost), false, "disconnected host must be evicted");
  assert.equal(plugin.waiting.has(disconnectedHost), false, "disconnected waiting host must be evicted");
  assert.equal(plugin.hosts.has(connectedHost), true, "connected host remains active");

  // 2) SLICE7-12: lowering cacheSize writes trimmed cache to disk immediately.
  plugin.settings.cacheSize = 1;
  plugin.applySettings();
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(savedPayloads.length > 0, "lowering cacheSize must persist pruned cache to disk immediately");
  const lastSaved = savedPayloads[savedPayloads.length - 1];
  assert.ok(Object.keys(lastSaved.cache?.entries || {}).length <= 1, "persisted cache must be trimmed to new cacheSize");

  // Setting cacheSize to 0 clears persisted disk cache immediately.
  plugin.settings.cacheSize = 0;
  plugin.applySettings();
  await new Promise((r) => setTimeout(r, 10));
  const zeroSaved = savedPayloads[savedPayloads.length - 1];
  assert.equal(Object.keys(zeroSaved.cache?.entries || {}).length, 0, "cacheSize 0 clears persisted disk cache");
});

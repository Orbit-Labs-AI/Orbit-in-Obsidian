import assert from "node:assert/strict";
import test from "node:test";
import { fakeWebServer, loadPlugin } from "./load-plugin.mjs";

test("dev9: githubProvider maps merged PRs to 'merged'; a Projects change that names no connection keeps GitHub failures and cache times", async () => {
  const { resolve, githubProvider, OrbitCardsPlugin } = loadPlugin(["resolve", "githubProvider", "OrbitCardsPlugin"]);

  const prRef = resolve("https://github.com/Orbit-Labs-AI/orbit-tools/pull/42", true);
  assert.ok(prRef);

  const projectsApp = {
    plugins: {
      plugins: {
        "orbit-projects": {
          api: {
            fetchCard: async () => null,
            lookup: () => ({
              kind: "pull",
              repo: "Orbit-Labs-AI/orbit-tools",
              number: 42,
              title: "Optimize notify & cards",
              state: "closed",
              merged: true,
              author: "alice",
              updatedAt: "2026-11-14T12:00:00Z",
            }),
          },
        },
      },
    },
  };

  const localData = githubProvider.local(prRef, projectsApp);
  assert.ok(localData);
  assert.equal(localData.state, "ok");
  assert.equal(localData.data.state, "merged");

  const workspaceHandlers = new Map();
  const app = {
    vault: { configDir: ".obsidian", adapter: { exists: async () => false }, getAbstractFileByPath: () => null },
    workspace: {
      on: (name, fn) => { workspaceHandlers.set(name, fn); return { name, fn }; },
      iterateAllLeaves: () => {},
    },
    plugins: projectsApp.plugins,
  };
  const prevDoc = globalThis.document;
  globalThis.document = {
    body: { style: { setProperty() {}, removeProperty() {} }, classList: { toggle() {} } },
    head: { querySelector: () => null, appendChild() {} },
    addEventListener() {},
    removeEventListener() {},
    createElement: () => ({ setAttribute() {}, remove() {}, style: {} }),
  };
  try {
    const plugin = new OrbitCardsPlugin(app, { id: "orbit-tweet-card", version: "0.1.0" });
    plugin.loadData = async () => ({});
    plugin.saveData = async () => {};
    plugin.registerEditorExtension = () => {};
    plugin.registerMarkdownPostProcessor = () => {};
    plugin.addSettingTab = () => {};
    plugin.addCommand = () => {};
    plugin.registerEvent = () => {};
    plugin.registerDomEvent = () => {};
    plugin.register = () => {};
    await plugin.onload();
    await plugin.ready;

    const fetched = Date.now();
    plugin.store.failures.set(prRef.id, { state: "connect", at: Date.now() });
    plugin.store.failures.set("x:123", { state: "error", at: Date.now() });
    plugin.store.entries.set(prRef.id, { state: "ok", data: { v: 1, kind: "pr", repo: "Orbit-Labs-AI/orbit-tools", number: 42, title: "Old", state: "open" }, fetched });

    const onProjectsChanged = workspaceHandlers.get("orbit-projects:changed");
    assert.equal(typeof onProjectsChanged, "function");
    onProjectsChanged();
    onProjectsChanged({ reason: "lists", keys: [] });
    assert.equal(plugin.store.failures.has(prRef.id), true);
    assert.equal(plugin.store.entries.get(prRef.id)?.fetched, fetched);

    onProjectsChanged({ reason: "connection" });
    assert.equal(plugin.store.failures.has(prRef.id), false);
    assert.equal(plugin.store.failures.has("x:123"), true);
    assert.equal(plugin.store.entries.get(prRef.id)?.fetched, fetched, "a connection change re-renders, it does not reset the cache");
  } finally {
    globalThis.document = prevDoc;
  }
});

test("dev9: consecutive Reading-view resizeCard calls update savedSection.digest so second resize succeeds", async () => {
  const { resolve, resizeCard, sectionDigest, OrbitCardsPlugin } = loadPlugin([
    "resolve",
    "resizeCard",
    "sectionDigest",
    "OrbitCardsPlugin",
  ]);

  let fileText = "# Demo\n\n[Orbit](https://github.com/Orbit-Labs-AI/orbit-tools \"card\")\n";
  const fakeFile = { path: "Demo.md", extension: "md" };
  const app = {
    vault: {
      configDir: ".obsidian",
      getAbstractFileByPath: p => (p === "Demo.md" ? fakeFile : null),
      async process(_file, fn) {
        fileText = fn(fileText);
        return fileText;
      },
    },
    plugins: { plugins: {} },
  };
  const plugin = new OrbitCardsPlugin(app, { id: "orbit-tweet-card", version: "0.1.0" });
  plugin.settings = { namedLinks: true };
  plugin._managedVault = false;

  const ref = resolve("https://github.com/Orbit-Labs-AI/orbit-tools", true);
  const savedSection = { lineStart: 2, lineEnd: 2, digest: sectionDigest(fileText) };
  const host = {
    isConnected: true,
    style: { setProperty() {}, removeProperty() {} },
    classList: { toggle() {} },
    orbitCard: {
      ref,
      width: null,
      where: { sourcePath: "Demo.md", inPage: () => true, section: savedSection },
    },
  };

  const first = await resizeCard(plugin, host, 480);
  assert.equal(first, true);
  assert.match(fileText, /\[Orbit\|480\]/);
  assert.equal(savedSection.digest, sectionDigest(fileText));

  const second = await resizeCard(plugin, host, null);
  assert.equal(second, true);
  assert.doesNotMatch(fileText, /\|480\]/);
});

test("dev9: webProvider survives '</head>' inside script tags, matches meta attributes case-insensitively, and skips empty content", async () => {
  const prevDOMParser = globalThis.DOMParser;
  globalThis.DOMParser = class {
    parseFromString(html) {
      const metas = [];
      const tagRe = /<meta\b([^>]*)>/gi;
      let m;
      while ((m = tagRe.exec(html))) {
        const raw = m[1];
        const attrs = new Map();
        const attrRe = /([A-Za-z_:][\w:.-]*)\s*=\s*"([^"]*)"/g;
        let am;
        while ((am = attrRe.exec(raw))) attrs.set(am[1].toLowerCase(), am[2]);
        metas.push({ getAttribute: name => attrs.get(String(name).toLowerCase()) ?? null });
      }
      const titleMatch = /<title>([^<]*)<\/title>/i.exec(html);
      return {
        title: titleMatch ? titleMatch[1] : "",
        querySelectorAll: sel => (sel === "meta" ? metas : []),
      };
    }
  };
  try {
    const html = [
      "<!doctype html><html><head>",
      "<script>const tpl = '</head>';</script>",
      '<meta property="OG:TITLE" content="">',
      '<meta name="TWITTER:TITLE" content="Actual Case-Insensitive Title">',
      '<meta property="og:description" content="Clean metadata summary">',
      "<title>Fallback Title</title>",
      "</head><body><meta property=\"og:title\" content=\"Body Poison\"></body></html>",
    ].join("");
    const { overrides } = fakeWebServer(() => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: html }));
    const { resolve, webProvider } = loadPlugin(["resolve", "webProvider"], { overrides });

    const ref = resolve("https://example.com/docs/guide", true);
    const res = await webProvider.fetch(ref);
    assert.equal(res.state, "ok");
    assert.equal(res.data.title, "Actual Case-Insensitive Title");
    assert.equal(res.data.text, "Clean metadata summary");

    const scriptBodyHtml = [
      "<!doctype html><html><head>",
      '<script>var x="<body>";</script>',
      '<meta property="og:title" content="Real OG Title">',
      '<meta property="og:description" content="Real OG Summary">',
      "<title>Fallback Title</title>",
      '</head><body><meta property="og:title" content="Body Poison"></body></html>',
    ].join("");
    const bodySrv = fakeWebServer(() => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: scriptBodyHtml }));
    const loaded2 = loadPlugin(["resolve", "webProvider"], { overrides: bodySrv.overrides });
    const res2 = await loaded2.webProvider.fetch(loaded2.resolve("https://example.com/spa", true));
    assert.equal(res2.state, "ok");
    assert.equal(res2.data.title, "Real OG Title");
    assert.equal(res2.data.text, "Real OG Summary");
  } finally {
    globalThis.DOMParser = prevDOMParser;
  }
});

test("dev9: xProvider validates handles and strips bidi/control characters across user, card, article, and communityNote fields", () => {
  const { xProvider, prunePost } = loadPlugin(["xProvider", "prunePost"]);

  assert.equal(xProvider.shortText("123", "https://x.com/alice_dev/status/123"), "X @alice_dev");
  assert.equal(xProvider.shortText("123", "https://x.com/bad..handle!/status/123"), "");

  const post = prunePost({
    id_str: "1850000000000000001",
    text: "Hello world",
    user: {
      name: "Alice\u202E\u0007Admin",
      screen_name: "invalid/handle",
      profile_image_url_https: "https://pbs.twimg.com/profile_images/1/a_normal.jpg",
    },
    article: {
      title: "Deep\u202ADive",
      preview_text: "Preview\u2066Body",
    },
    birdwatch_pivot: {
      title: "Readers\u202E context",
      subtitle: { text: "Verified note", entities: [] },
    },
  });

  assert.equal(post.user.handle, "");
  assert.equal(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(post.user.name), false);
  assert.equal(/[\u202a-\u202e\u2066-\u2069]/.test(post.article.title), false);
  assert.equal(/[\u202a-\u202e\u2066-\u2069]/.test(post.article.text), false);
  assert.equal(/[\u202a-\u202e\u2066-\u2069]/.test(post.communityNote.title), false);
});

test("dev9: CM6 editorExtension deduplicates split visibleRanges on one card line, and an edit above a card rebuilds it at its new position", () => {
  let capturedClass = null;
  let addedRanges = [];
  let lineAtCalls = 0;

  const { editorExtension } = loadPlugin(["editorExtension"], {
    overrides: {
      "@codemirror/view": {
        Decoration: {
          line: spec => ({ kind: "line", spec }),
          replace: spec => ({ kind: "replace", spec }),
          widget: spec => ({ kind: "widget", spec }),
          none: { map() { return this; } },
        },
        ViewPlugin: {
          fromClass(cls) {
            capturedClass = cls;
            return { cls };
          },
        },
        WidgetType: class {},
      },
      "@codemirror/state": {
        RangeSetBuilder: class {
          constructor() { this.items = []; }
          add(from, to, value) {
            if (this.items.length && from < this.items[this.items.length - 1].from) {
              throw new Error("Ranges must be added sorted by from position");
            }
            this.items.push({ from, to, value });
          }
          finish() {
            addedRanges = this.items;
            let mappedCount = 0;
            return {
              items: this.items,
              get mappedCount() { return mappedCount; },
              map() { mappedCount++; return this; },
            };
          }
        },
        StateEffect: { define: () => ({ of: v => v, is: () => false }) },
      },
      "@codemirror/language": {
        syntaxTree: () => ({
          length: 10000,
          resolveInner: () => ({ type: { name: "Document" }, parent: null }),
        }),
      },
    },
  });

  const makeDoc = lines => {
    const starts = [];
    let pos = 0;
    for (const l of lines) { starts.push(pos); pos += l.length + 1; }
    return {
      lines: lines.length,
      length: Math.max(0, pos - 1),
      lineAt(p) {
        lineAtCalls++;
        let idx = 0;
        for (let i = 0; i < starts.length; i++) if (starts[i] <= p) idx = i;
        return { number: idx + 1, from: starts[idx], to: starts[idx] + lines[idx].length, text: lines[idx] };
      },
      sliceString(from, to) {
        const l = this.lineAt(from);
        return l.text.slice(Math.max(0, from - l.from), Math.max(0, to - l.from));
      },
      iterLines(from, to) {
        let number = from;
        return {
          value: "",
          done: false,
          next() {
            this.done = number >= to;
            if (!this.done) this.value = lines[number - 1];
            number += 1;
            return this;
          },
        };
      },
    };
  };

  const doc1 = makeDoc([
    "Paragraph line one",
    "https://x.com/alice/status/1850000000000000001",
    "Paragraph line three",
  ]);
  const cardLine = doc1.lineAt(20);
  lineAtCalls = 0;

  editorExtension({
    hydrated: true,
    settings: { livePreview: true, namedLinks: true },
    epochs: { x: 0, github: 0, web: 0 },
    heights: new Map(),
    skips: () => false,
    mount() {},
  });

  const makeState = (doc, cursor) => ({
    doc,
    selection: { ranges: [{ from: cursor, to: cursor }] },
    field: () => true,
  });

  const view = {
    state: makeState(doc1, 0),
    visibleRanges: [
      { from: cardLine.from, to: cardLine.from + 10 },
      { from: cardLine.from + 15, to: cardLine.to },
    ],
  };

  const pluginInst = new capturedClass(view);
  const widgetItems = addedRanges.filter(r => r.value.kind === "widget");
  assert.equal(widgetItems.length, 1, "split visibleRanges on the same line must emit only 1 card widget");

  const doc2 = makeDoc([
    "Paragraph line one!",
    "https://x.com/alice/status/1850000000000000001",
    "Paragraph line three",
  ]);
  const prevDecos = pluginInst.decorations;
  const startState = view.state;
  view.state = makeState(doc2, 19);
  pluginInst.update({
    view,
    startState,
    state: view.state,
    docChanged: true,
    viewportChanged: false,
    selectionSet: true,
    transactions: [],
    changes: {
      iterChanges(fn) { fn(18, 18, 18, 19, "!"); },
      mapPos(pos) { return pos <= 18 ? pos : pos + 1; },
    },
  });
  assert.notEqual(pluginInst.decorations, prevDecos, "an edit rebuilds the decorations of the visible lines");
  assert.equal(pluginInst.lines[0][0], cardLine.from + 1);
  assert.equal(addedRanges.filter(r => r.value.kind === "widget").length, 1);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { kitRulesInStylesheet, readKitStyleRules } from "../../orbit-core/build/bundler.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OBSIDIAN_ROOT = path.resolve(__dirname, "../..");
const NOTIFY_SRC = path.resolve(OBSIDIAN_ROOT, "orbit-notify/src");

const { loadLocal } = require("./load.cjs");
const { digest, splitFrontmatter } = require("../markdown");
const { lineKey } = require("../reveal");
const { sanitizeRenderedDom } = require("../../orbit-core/markdown/safe-markdown");
const { dayTerms, rankTerms, MIN_PAGES, pathKey, addDays, dayKey } = require("../stats");
const { NotificationDelivery } = require("../notifications");
const { analyzeBatch, planBatch, rowId, sameText } = require("../activity");
const { GitHistory } = require("../git-history");

function bundledStringModule(bundle, id) {
  const head = `${JSON.stringify(id)}: (module, exports) => {\nmodule.exports = `;
  const start = bundle.indexOf(head);
  if (start < 0) return null;
  const from = start + head.length;
  return JSON.parse(bundle.slice(from, bundle.indexOf(";\n}", from)));
}

function uiFixture() {
  class AttrList extends Array {}
  class Element {
    constructor(tag, doc) {
      this.tagName = String(tag).toUpperCase();
      this.ownerDocument = doc;
      this.children = [];
      this.childNodes = this.children;
      this.dataset = {};
      this._attrs = new Map();
      this.events = new Map();
      this.className = "";
      this.hidden = false;
      this.open = false;
      this._disabled = false;
      this._text = "";
      this._value = "";
      this.scrollTop = 0;
      this.clientWidth = 320;
      this.clientHeight = 200;
      this.scrollHeight = 120;
      this.offsetWidth = 320;
      const styles = new Map();
      this.style = {
        setProperty: (k, v) => { styles.set(k, String(v)); this.style[k] = String(v); },
        getPropertyValue: k => styles.get(k) || "",
        removeProperty: k => { styles.delete(k); delete this.style[k]; },
      };
      this.classList = {
        contains: name => this.className.split(/\s+/).includes(name),
        add: (...names) => {
          this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(" ");
        },
        remove: (...names) => {
          this.className = this.className.split(/\s+/).filter(v => !names.includes(v)).join(" ");
        },
        toggle: (name, enabled) => ((enabled ?? !this.classList.contains(name)) ? this.classList.add(name) : this.classList.remove(name)),
        replace: (from, to) => { if (this.classList.contains(from)) { this.classList.remove(from); this.classList.add(to); } },
      };
    }
    get attributes() {
      const list = new AttrList();
      for (const [name, value] of this._attrs) list.push({ name, value });
      return list;
    }
    get nodeName() { return this.tagName; }
    get firstChild() { return this.children[0] || null; }
    get firstElementChild() { return this.children.find(c => !c._isText) || null; }
    get lastChild() { return this.children.at(-1) || null; }
    get lastElementChild() { return [...this.children].reverse().find(c => !c._isText) || null; }
    get childElementCount() { return this.children.filter(c => !c._isText).length; }
    get nextSibling() {
      const list = this.parentNode?.children || [];
      return list[list.indexOf(this) + 1] || null;
    }
    get isConnected() {
      let node = this;
      while (node.parentNode) node = node.parentNode;
      return node === this.ownerDocument.body;
    }
    setAttribute(key, value) { this._attrs.set(String(key), String(value)); }
    getAttribute(key) { return this._attrs.has(String(key)) ? this._attrs.get(String(key)) : null; }
    removeAttribute(key) { this._attrs.delete(String(key)); }
    hasAttribute(key) { return this._attrs.has(String(key)); }
    appendChild(node) {
      if (node._isFragment) {
        for (const child of [...node.children]) this.appendChild(child);
        return node;
      }
      node.remove?.();
      node.parentNode = this;
      this.children.push(node);
      return node;
    }
    append(...nodes) {
      for (const n of nodes) {
        this.appendChild(typeof n === "string" ? this.ownerDocument.createTextNode(n) : n);
      }
    }
    insertBefore(node, before) {
      if (!before) return this.appendChild(node);
      if (node._isFragment) {
        for (const child of [...node.children]) this.insertBefore(child, before);
        return node;
      }
      node.remove?.();
      node.parentNode = this;
      const idx = this.children.indexOf(before);
      this.children.splice(idx >= 0 ? idx : this.children.length, 0, node);
      return node;
    }
    prepend(node) { return this.insertBefore(node, this.children[0] || null); }
    before(node) { return this.parentNode.insertBefore(node, this); }
    replaceWith(node) {
      if (!this.parentNode) return;
      this.parentNode.insertBefore(node, this);
      this.remove();
    }
    remove() {
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter(c => c !== this);
      }
      this.parentNode = null;
    }
    replaceChildren(...nodes) {
      if (this.ownerDocument.activeElement !== this && this.contains(this.ownerDocument.activeElement)) {
        this.ownerDocument.activeElement = this.ownerDocument.body;
      }
      for (const child of this.children) child.parentNode = null;
      this.children = [];
      this.childNodes = this.children;
      this._text = "";
      for (const node of nodes) this.appendChild(node);
    }
    set disabled(v) {
      this._disabled = Boolean(v);
      if (v && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body;
    }
    get disabled() { return this._disabled; }
    set textContent(text) { this.replaceChildren(); this._text = String(text); }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(""); }
    set value(v) {
      this._value = String(v);
      if (this.tagName === "OPTION" && this.parentNode?.tagName === "SELECT" && this.parentNode.children[0] === this && !this.parentNode.value) {
        this.parentNode.value = v;
      }
    }
    get value() { return this._value; }
    getClientRects() { return this.hidden ? [] : [{ width: 100, height: 20 }]; }
    getBoundingClientRect() { return { left: 0, top: 0, right: this.clientWidth, bottom: this.clientHeight, width: this.clientWidth, height: this.clientHeight }; }
    scrollIntoView() {}
    focus() { this.ownerDocument.activeElement = this; }
    blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body; }
    contains(node) { return node === this || this.children.some(c => c.contains?.(node)); }
    matches(selector, scope = null) {
      if (selector === "*") return true;
      const matchSimple = (el, sel) => {
        let rest = sel.trim();
        if (!rest) return false;
        const attrs = [];
        rest = rest.replace(/\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g, (_, name, value) => {
          attrs.push([name, value]);
          return "";
        });
        const [tag, ...classes] = rest.split(".");
        if (tag && el.tagName !== tag.toUpperCase()) return false;
        if (!classes.every(c => el.classList.contains(c))) return false;
        for (const [name, expected] of attrs) {
          let val = el.getAttribute(name);
          if (val === null && name.startsWith("data-")) {
            const camel = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
            if (Object.hasOwn(el.dataset, camel)) val = String(el.dataset[camel]);
          }
          if (expected !== undefined) {
            if (val !== expected) return false;
          } else if (val === null) {
            return false;
          }
        }
        return true;
      };
      return selector.split(",").some(raw => {
        let sel = raw.trim();
        if (sel.startsWith(":scope")) {
          if (!scope || this.parentNode !== scope && !sel.startsWith(":scope ")) {
            if (sel.startsWith(":scope >")) return this.parentNode === scope && matchSimple(this, sel.slice(8));
          }
          sel = sel.replace(/^:scope\s*>?\s*/, "");
        }
        if (sel.includes(">")) {
          const parts = sel.split(">").map(s => s.trim()).filter(Boolean);
          if (!parts.length || !matchSimple(this, parts.at(-1))) return false;
          let cur = this.parentNode;
          for (let i = parts.length - 2; i >= 0; i--) {
            if (!cur || !cur.tagName || !matchSimple(cur, parts[i])) return false;
            cur = cur.parentNode;
          }
          return true;
        }
        const parts = sel.split(/\s+/).filter(Boolean);
        if (!parts.length || !matchSimple(this, parts.at(-1))) return false;
        let cur = this.parentNode;
        for (let i = parts.length - 2; i >= 0; i--) {
          while (cur && cur.tagName && !matchSimple(cur, parts[i])) cur = cur.parentNode;
          if (!cur || !cur.tagName) return false;
          cur = cur.parentNode;
        }
        return true;
      });
    }
    closest(selector) {
      let node = this;
      while (node && node.tagName) {
        if (node.matches(selector, this)) return node;
        node = node.parentNode;
      }
      return null;
    }
    querySelectorAll(selector, scope = this) {
      const out = [];
      for (const child of this.children) {
        if (child._isText) continue;
        if (child.matches(selector, scope)) out.push(child);
        out.push(...child.querySelectorAll(selector, scope));
      }
      return out;
    }
    querySelector(selector) { return this.querySelectorAll(selector, this)[0] || null; }
    addEventListener(name, fn) { this.events.set(name, [...(this.events.get(name) || []), fn]); }
    removeEventListener(name, fn) {
      if (!this.events.has(name)) return;
      this.events.set(name, this.events.get(name).filter(x => x !== fn));
    }
    emit(name, extra = {}) {
      for (const fn of [...(this.events.get(name) || [])]) {
        fn({ target: this, preventDefault() {}, stopPropagation() {}, ...extra });
      }
    }
  }
  class TextNode {
    constructor(text, doc) { this._isText = true; this.textContent = String(text); this.ownerDocument = doc; this.parentNode = null; }
    get nodeType() { return 3; }
    remove() {
      if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this);
      this.parentNode = null;
    }
    replaceWith(node) {
      if (!this.parentNode) return;
      this.parentNode.insertBefore(node, this);
      this.remove();
    }
  }
  class Fragment {
    constructor(doc) { this._isFragment = true; this.ownerDocument = doc; this.children = []; }
    appendChild(node) { this.children.push(node); return node; }
  }
  const document = {
    activeElement: null,
    hidden: false,
    addEventListener() {},
    removeEventListener() {},
    createElement: tag => new Element(tag, document),
    createElementNS: (_ns, tag) => new Element(tag, document),
    createTextNode: text => new TextNode(text, document),
    createDocumentFragment: () => new Fragment(document),
    createTreeWalker: root => {
      const list = [];
      const walk = n => { for (const c of n.children || []) { if (c._isText) list.push(c); else walk(c); } };
      walk(root);
      let idx = -1;
      return { nextNode: () => list[++idx] || null };
    },
  };
  document.body = document.createElement("body");
  document.activeElement = document.body;
  document.head = document.createElement("head");
  document.body.appendChild(document.head);
  document.defaultView = {
    document,
    innerWidth: 1200,
    innerHeight: 800,
    get ResizeObserver() { return globalThis.ResizeObserver; },
    getComputedStyle: el => ({
      columnGap: "12px",
      getPropertyValue: k => el?.style?.getPropertyValue?.(k) || "",
    }),
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: fn => setTimeout(() => fn(Date.now()), 0),
    cancelAnimationFrame: clearTimeout,
  };
  class Component {
    constructor() { this.children = []; this.cleanups = []; }
    load() { this.loaded = true; }
    unload() { for (const c of [...this.children]) c.unload(); for (const fn of this.cleanups.splice(0)) fn(); }
    addChild(c) { this.children.push(c); c.load(); return c; }
    removeChild(c) { c.unload(); this.children = this.children.filter(x => x !== c); }
    register(fn) { this.cleanups.push(fn); }
    registerEvent(ref) { this.register(() => ref?.off?.()); }
    registerDomEvent() {}
  }
  const host = {
    Component,
    Plugin: class extends Component {},
    ItemView: class extends Component { constructor(leaf) { super(); this.leaf = leaf; this.app = leaf?.app; this.contentEl = document.createElement("div"); } },
    PluginSettingTab: class {},
    Modal: class { constructor(app) { this.app = app; this.titleEl = { setText() {} }; this.contentEl = document.createElement("div"); } open() {} close() {} },
    Setting: class { setName() { return this; } setDesc() { return this; } setHeading() { return this; } addToggle() { return this; } addDropdown() { return this; } addButton() { return this; } addSlider() { return this; } addExtraButton() { return this; } },
    Menu: class { addItem() { return this; } showAtMouseEvent() {} showAtPosition() {} },
    TFile: class { constructor(p) { this.path = p; this.extension = p.split(".").pop(); } },
    Notice: class {},
    MarkdownRenderer: { render: async (_app, md, el) => { el.textContent = md; } },
    Keymap: { isModEvent: () => false },
    setIcon(el, icon) { el.dataset.icon = icon; },
    parseYaml: text => {
      const out = {};
      for (const line of String(text || "").split(/\r?\n/)) {
        const idx = line.indexOf(":");
        if (idx > 0) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
      }
      return out;
    },
    stringifyYaml: obj => Object.entries(obj || {}).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n"),
  };
  return { document, host };
}

const defaultHost = uiFixture().host;
const statsRecords = loadLocal(path.join(NOTIFY_SRC, "stats-records.js"), defaultHost);
const statsBuild = loadLocal(path.join(NOTIFY_SRC, "stats-build.js"), defaultHost);
const statsDataMod = loadLocal(path.join(NOTIFY_SRC, "stats-data.js"), defaultHost, {
  overrides: { "./stats-records": statsRecords, "./stats-build": statsBuild },
});
const releasesMod = loadLocal(path.join(NOTIFY_SRC, "releases.js"), defaultHost);
const teamFeedMod = loadLocal(path.join(NOTIFY_SRC, "team-feed.js"), defaultHost);
const todosMod = loadLocal(path.join(NOTIFY_SRC, "todos.js"), defaultHost);

function withTempGitRepo(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-notify-test-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.name", "Alice");
  git("config", "user.email", "123+alice@users.noreply.github.com");
  return Promise.resolve()
    .then(() => fn({ dir, git }))
    .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

function makeStatsHarness({ dir = "", api = null, git = null } = {}) {
  const { Stats } = statsDataMod;
  class TestStats extends Stats {
    constructor() {
      super();
      this.active = true;
      this.epoch = 0;
      this.statsVersion = 0;
      this.files = new Map();
      this.frontmatters = new Map();
      this.app = {
        vault: {
          configDir: ".obsidian",
          adapter: {
            getBasePath: () => dir,
            exists: async p => fs.existsSync(path.join(dir, p)),
            read: async p => fs.promises.readFile(path.join(dir, p), "utf8"),
            list: async () => ({ files: [], folders: [] }),
          },
          getAbstractFileByPath: p => (this.files.has(p) ? { path: p, extension: "md" } : null),
          getMarkdownFiles: () => [...this.files.keys()].map(p => ({ path: p, extension: "md" })),
        },
        metadataCache: {
          getFileCache: f => (this.frontmatters.has(f?.path) ? { frontmatter: this.frontmatters.get(f.path) } : null),
        },
      };
    }
    provider() { return api; }
    sameIdentity(actor, targetApi) { return Boolean(targetApi && targetApi.getActor?.() === actor); }
    async gitReader() {
      return (this._git ||= git || new GitHistory({ root: dir, gitPath: "git" }));
    }
    dropStats() {
      super.dropStats();
      try { this._git?.dispose?.(); } catch {}
      this._git = null;
    }
    async releases() { return []; }
  }
  return new TestStats();
}

// ---------------------------------------------------------------------------
// V2-COMP-01 & V2-COMP-02: standalone CSS + graceful operation without Identity
// ---------------------------------------------------------------------------
test("V2-COMP-01 & V2-COMP-02: the Notify bundle carries the kit's charts layer, its stylesheet holds its own rules only, and Stats runs without orbit-identity", async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-build-check-"));
  try {
    execFileSync("node", ["build.mjs", "--out", outDir], { cwd: path.resolve(OBSIDIAN_ROOT, "orbit-collab-core"), encoding: "utf8" });
    const builtBundle = fs.readFileSync(path.join(outDir, "orbit-notify/main.js"), "utf8");
    const chartsLayer = bundledStringModule(builtBundle, "orbit-core/styles/charts.css");
    assert.equal(typeof chartsLayer, "string", "orbit-notify/main.js must carry orbit-core/styles/charts.css as a string module");
    assert.ok(chartsLayer.includes(".orbit-ui-widget-grid"), "the bundled charts layer must hold the widget grid rules");
    assert.ok(chartsLayer.includes(".orbit-ui-chart"), "the bundled charts layer must hold the chart rules");
    const builtCss = fs.readFileSync(path.join(outDir, "orbit-notify/styles.css"), "utf8");
    const kitRules = await readKitStyleRules(path.join(OBSIDIAN_ROOT, "orbit-core/styles"));
    assert.deepEqual(kitRulesInStylesheet(builtCss, kitRules), [], "orbit-notify/styles.css must hold no rule of the kit");
    assert.ok(builtCss.includes(".orbit-notify-bulletin-stats"), "orbit-notify/styles.css must keep plugin chart overrides");
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }

  await withTempGitRepo(async ({ dir, git }) => {
    fs.mkdirSync(path.join(dir, "Notes"), { recursive: true });
    fs.writeFileSync(path.join(dir, "Notes/Plan.md"), "# Plan\n\nInitial draft words from git commit.\n", "utf8");
    git("add", "Notes/Plan.md");
    git("commit", "-q", "-m", "Add initial note\n\nOrbit-Editing: Notes/Plan.md");

    const instance = makeStatsHarness({ dir, api: null });
    instance.files.set("Notes/Plan.md", true);
    const result = await instance.statsData({ days: 7 });
    assert.ok(result.totals.total.commits >= 1);
    assert.ok(result.totals.total.words > 0);
    assert.equal(result.project.build, "");
    instance.dropStats();
  });
});

// ---------------------------------------------------------------------------
// V2-ARCH-02 & V2-ARCH-07: modular split & unified splitFrontmatter helpers
// ---------------------------------------------------------------------------
test("V2-ARCH-02 & V2-ARCH-07: stats modules export clean split and splitFrontmatter handles BOM/CRLF YAML", () => {
  for (const name of ["SCORE", "classOf", "frontMatterInfo", "frontMatterEnd", "copiesOf", "dayBuilder", "dayRecords", "AGENT_PAGE", "AGENT_KNOWN"]) {
    assert.equal(statsRecords[name], statsDataMod[name], `stats-data should re-export ${name}`);
  }
  assert.equal(statsDataMod.buildStats, statsBuild.buildStats);
  assert.equal(statsDataMod.statsView, statsBuild.statsView);

  const crlfAgent = "\uFEFF---\r\norigin: \"Agent\"\r\ntitle: \"X\"\r\n---\r\nFirst body line.\r\nSecond line.";
  const info = statsRecords.frontMatterInfo(crlfAgent);
  assert.equal(info.origin, "agent");
  assert.equal(info.end, 4);
  assert.equal(statsRecords.frontMatterEnd(crlfAgent), 4);
  assert.equal(statsRecords.frontMatterInfo("No frontmatter here").end, 0);

  // sameText (activity.js) ignores YAML key reordering while catching body edits.
  const a = "---\na: 1\nb: 2\n---\nBody text";
  const b = "---\nb: 2\na: 1\n---\nBody text";
  const c = "---\nb: 2\na: 1\n---\nBody changed";
  assert.equal(sameText(a, b, false), true);
  assert.equal(sameText(a, c, false), false);
  const parsed = splitFrontmatter(crlfAgent);
  assert.equal(parsed.properties.origin, "Agent");
  const changed = teamFeedMod.whatChanged("", crlfAgent);
  assert.equal(changed.added, 2);
  assert.equal(changed.sentence, "First body line.");
  const unchanged = teamFeedMod.whatChanged(crlfAgent, "---\ntitle: \"X\"\norigin: \"Agent\"\n---\nFirst body line.\nSecond line.\n");
  assert.equal(unchanged.added, 0);
  assert.equal(unchanged.removed, 0);
});

// ---------------------------------------------------------------------------
// V3-22: safe Markdown DOM sanitization in notifications/activity
// ---------------------------------------------------------------------------
test("V3-22: unsafe HTML elements, event handlers, javascript URIs and CSS expressions are stripped", () => {
  const { document } = uiFixture();
  const root = document.createElement("div");

  const p = document.createElement("p");
  p.textContent = "Safe paragraph";
  const strong = document.createElement("strong");
  strong.textContent = "bold";
  p.appendChild(strong);

  const script = document.createElement("script");
  script.textContent = "alert(1)";
  const iframe = document.createElement("iframe");
  iframe.setAttribute("srcdoc", "<script>alert(1)</script>");

  const img = document.createElement("img");
  img.setAttribute("src", "javascript:alert(1)");
  img.setAttribute("onerror", "fetch('https://evil.test')");
  img.setAttribute("style", "background:url(javascript:alert(1))");

  const link = document.createElement("a");
  link.setAttribute("href", "java\tscript:alert(2)");
  link.setAttribute("onclick", "steal()");
  link.textContent = "Click";

  const safeLink = document.createElement("a");
  safeLink.setAttribute("href", "https://example.org/docs");
  safeLink.textContent = "Docs";

  root.append(p, script, iframe, img, link, safeLink);
  sanitizeRenderedDom(root);

  assert.equal(root.querySelector("script"), null);
  assert.equal(root.querySelector("iframe"), null);
  assert.equal(img.getAttribute("src"), null);
  assert.equal(img.getAttribute("onerror"), null);
  assert.equal(img.getAttribute("style"), null);
  assert.equal(link.getAttribute("href"), null);
  assert.equal(link.getAttribute("onclick"), null);
  assert.equal(safeLink.getAttribute("href"), "https://example.org/docs");
  assert.ok(root.querySelector("strong"));
});

// ---------------------------------------------------------------------------
// PERF-01 & PERF-13: merged Git scans, locking priority, memo, lazy keywords, in-place UI updates
// ---------------------------------------------------------------------------
test("PERF-01: statsDays merges fileEvents/addedFiles across chunks and prioritizes foreground locks", async () => {
  let fileEventsCalls = 0, addedFilesCalls = 0;
  const fakeGit = {
    head: async () => "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    dayIndex: async () => [],
    commitBefore: async () => "",
    fileEvents: async () => { fileEventsCalls++; return []; },
    addedFiles: async () => { addedFilesCalls++; return []; },
    patchLog: async () => {},
    blobs: async () => new Map(),
    ignored: async () => false,
  };
  const harness = makeStatsHarness({ dir: os.tmpdir(), git: fakeGit });
  const days = [];
  const today = dayKey(Date.now());
  for (let i = 0; i < 28; i++) days.push(addDays(today, -i));
  const index = new Map(days.map(d => [d, { key: `1:${d}`, commits: 0, shas: [] }]));
  index.history = days.at(-1);
  const cache = { key: "tz:0", zone: "", tz: 0, days: new Map(), dirty: false, writable: false, epoch: 1 };

  await harness.statsDays(days, { git: fakeGit, head: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", index, cache });
  assert.equal(fileEventsCalls, 1, "28-day scan (4 chunks) must run one merged fileEvents call");
  assert.equal(addedFilesCalls, 1, "28-day scan (4 chunks) must run one merged addedFiles call");

  // Foreground queue preempts queued background tasks while lock is busy.
  const order = [];
  let releaseHold;
  const hold = harness.statsLocked(() => new Promise(resolve => { releaseHold = resolve; }), { priority: "foreground" });
  await Promise.resolve();
  const bg = harness.statsLocked(() => order.push("bg"), { priority: "background" });
  const fg = harness.statsLocked(() => order.push("fg"), { priority: "foreground" });
  releaseHold();
  await Promise.all([hold, bg, fg]);
  assert.deepEqual(order, ["fg", "bg"]);
});

test("PERF-13: statsMemo reuses results, keywords.days getters evaluate lazily, and stats widgets update in place", async () => {
  let indexCalls = 0;
  const today = dayKey(Date.now());
  const head = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const fakeGit = {
    head: async () => head,
    dayIndex: async () => { indexCalls++; return [{ sha: "c".repeat(40), at: Date.now(), login: "alice" }]; },
    commitBefore: async () => "",
    fileEvents: async () => [],
    addedFiles: async () => [],
    patchLog: async () => {},
    blobs: async () => new Map(),
    ignored: async () => false,
  };
  const harness = makeStatsHarness({ dir: os.tmpdir(), git: fakeGit });
  const first = await harness.statsData({ days: 7 });
  const second = await harness.statsData({ days: 7 });
  assert.equal(first, second, "unchanged statsData should return memoized instance");
  assert.equal(indexCalls, 1, "memo hit must skip redundant dayIndex scans");

  harness.statsVersion++;
  const third = await harness.statsData({ days: 7 });
  assert.notEqual(third, first, "invalidated statsVersion recomputes");
  harness.dropStats();

  // Lazy getters on keywords.days
  const d0 = addDays(today, -1);
  const makePageFlags = [1, 0, 8, 10, 0, 0, 0, 0, 0];
  const canonicalKeys = `${pathKey("A.md")} ${pathKey("B.md")} ${pathKey("C.md")}`;
  const r1 = statsBuild.buildStats({
    records: {
      [d0]: {
        day: d0, key: "1:x", commits: 1,
        series: {
          alice: {
            commits: 1, files: 0, hours: new Array(24).fill(0),
            pages: { "A.md": makePageFlags, "B.md": makePageFlags, "C.md": makePageFlags },
            terms: [["orbit", 3, 0, canonicalKeys]],
            mentions: [],
          },
        },
      },
    },
    facts: [],
    roster: [{ id: "alice", label: "Alice", hue: 20 }],
    range: { days: 7, to: today },
  });
  const desc = Object.getOwnPropertyDescriptor(r1.keywords.days, d0);
  assert.equal(typeof desc.get, "function", "keywords.days should use lazy getters");
  assert.equal(desc.enumerable, true);
  assert.deepEqual(r1.keywords.days[d0].total, [["orbit", 3]]);

  // In-place stats-view + stats-widgets update test on scope switch + batched ResizeObserver
  const { document, host } = uiFixture();
  globalThis.activeDocument = document;
  let scheduledRaf = 0;
  document.defaultView.requestAnimationFrame = fn => { scheduledRaf++; return setTimeout(() => fn(Date.now()), 0); };
  const observers = [];
  globalThis.ResizeObserver = class {
    constructor(cb) { this.cb = cb; this.targets = new Set(); observers.push(this); }
    observe(el) { this.targets.add(el); }
    unobserve(el) { this.targets.delete(el); }
    disconnect() { this.targets.clear(); }
  };
  let board = null;
  try {
    const viewMod = loadLocal(path.join(NOTIFY_SRC, "stats-view.js"), host);
    const { teamModel } = loadLocal(path.join(NOTIFY_SRC, "stats-team.js"), host);
    const day = addDays(today, -1);
    const statsPayload = statsBuild.buildStats({
      records: {
        [day]: {
          day, key: "1:k", commits: 2,
          series: {
            alice: { commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)], pages: { "A.md": [120, 0, 0, 0, 0, 0, 0, 0, 8] }, terms: [], mentions: [] },
            bob: { commits: 1, files: 0, hours: [2, ...new Array(23).fill(0)], pages: { "B.md": [240, 0, 0, 0, 0, 0, 0, 0, 8] }, terms: [], mentions: [] },
          },
        },
      },
      facts: [],
      roster: [{ id: "alice", label: "Alice", hue: 30 }, { id: "bob", label: "Bob", hue: 200 }],
      range: { days: 7, to: today },
    });
    const hostEl = document.createElement("div");
    document.body.appendChild(hostEl);
    const model = teamModel();
    board = viewMod.createStatsBoard({
      host: hostEl,
      model,
      load: async () => statsPayload,
      state: { range: 7, scope: null, layout: [{ id: "words", size: "1x1" }, { id: "hours", size: "2x2" }], choices: {}, hidden: [] },
      saveState: () => {},
    });
    await board.read();
    const wordsTile = hostEl.querySelector('.orbit-ui-widget[data-widget="words"]');
    const figureBefore = wordsTile.querySelector(".orbit-ui-stat-value");
    assert.ok(figureBefore, "figure value element should render");
    assert.equal(figureBefore.textContent, "360");

    board.setScope("alice");
    const figureAfter = wordsTile.querySelector(".orbit-ui-stat-value");
    assert.equal(figureAfter, figureBefore, "figure tile should update DOM in place on scope switch");
    assert.equal(figureAfter.textContent, "120");

    // Multiple ResizeObserver notifications in the same frame batch to one RAF layout cycle.
    const gridEl = hostEl.querySelector(".orbit-ui-widget-grid");
    const gridObservers = observers.filter(obs => obs.targets.has(gridEl));
    assert.ok(gridObservers.length >= 1, "grid ResizeObserver should be registered");
    const rafBefore = scheduledRaf;
    for (const obs of gridObservers) obs.cb([{ target: gridEl }]);
    for (const obs of gridObservers) obs.cb([{ target: gridEl }]);
    assert.equal(scheduledRaf, rafBefore + 1, "burst resize callbacks should batch into one frame");
    await new Promise(r => setTimeout(r, 20));
  } finally {
    board?.destroy?.();
    delete globalThis.ResizeObserver;
    delete globalThis.activeDocument;
  }
});

// ---------------------------------------------------------------------------
// PERF-08: Orbit Sync pull hooks + adaptive idle backoff
// ---------------------------------------------------------------------------
test("PERF-08: adaptive idle backoff doubles delay to 600s max and resets on Orbit Sync pull", async () => {
  await withTempGitRepo(async ({ dir, git }) => {
    fs.writeFileSync(path.join(dir, "A.md"), "# A\n", "utf8");
    git("add", "A.md");
    git("commit", "-q", "-m", "Init");

    const { host } = uiFixture();
    const OrbitNotifyPlugin = loadLocal(path.join(NOTIFY_SRC, "plugin.js"), host);
    const plugin = new OrbitNotifyPlugin();
    plugin.active = true;
    plugin.epoch = 0;
    plugin.pollDelay = 60000;
    plugin.feed = { status: { state: "ok" }, hasHeld: () => false };
    plugin.delivery = null;
    plugin.syncApi = () => ({ status: () => ({ paused: false }) });
    plugin.provider = () => ({ getActor: () => "alice" });
    let scheduleCalls = [];
    plugin.schedule = opts => scheduleCalls.push(opts);
    plugin.app = { vault: { adapter: { getBasePath: () => dir } } };
    await plugin.onSyncPulled({ at: 1, changed: [] });
    scheduleCalls = [];

    // First idle pollTick keeps 60000 -> doubles to 120000 -> 240000 -> 480000 -> capped at 600000
    await plugin.pollTick();
    assert.equal(plugin.pollDelay, 120000);
    await plugin.pollTick();
    assert.equal(plugin.pollDelay, 240000);
    await plugin.pollTick();
    assert.equal(plugin.pollDelay, 480000);
    await plugin.pollTick();
    assert.equal(plugin.pollDelay, 600000);
    await plugin.pollTick();
    assert.equal(plugin.pollDelay, 600000);
    assert.equal(scheduleCalls.length, 0, "idle polls must not trigger redundant refreshes");

    // Hidden document jumps polling interval directly to 600000
    globalThis.document = { hidden: true };
    try {
      plugin.pollDelay = 60000;
      await plugin.pollTick();
      assert.equal(plugin.pollDelay, 600000);
    } finally {
      delete globalThis.document;
    }

    // Orbit Sync pull resets poll backoff and invalidates releases on changed release path or HEAD change
    fs.writeFileSync(path.join(dir, "B.md"), "# B\n", "utf8");
    git("add", "B.md");
    git("commit", "-q", "-m", "Pull");
    let invalidated = 0;
    plugin.invalidateReleases = () => { invalidated++; };
    await plugin.onSyncPulled({ at: 2, changed: [".orbit-collab/releases/orbit-collab-v0.1.0.json"] });
    assert.equal(plugin.pollDelay, 60000);
    assert.equal(invalidated, 1);
    assert.deepEqual(scheduleCalls.at(-1), { feed: true, releases: true });
    clearTimeout(plugin.pollTimer);
    clearTimeout(plugin.timer);
  });
});

// ---------------------------------------------------------------------------
// NOTIFY-BUG-01: per-subject archive on banners + re-check on snooze expiration
// ---------------------------------------------------------------------------
test("NOTIFY-BUG-01: per-subject archive suppresses banners and expired snoozes skip read/archived rows", async () => {
  const mkRow = (key, targetId, extra = {}) => ({
    id: digest(key),
    kind: "task",
    category: "deadline",
    targetId,
    title: "Deadline task",
    reason: "Due soon",
    acknowledged: false,
    ...extra,
  });

  const archivedTargets = new Set();
  const readReminders = new Set();
  const readActivity = new Set();
  const notices = [];
  let now = 1000;

  const delivery = new NotificationDelivery({
    save: async () => {},
    notify: msg => { notices.push(msg); return { ok: true }; },
    clock: () => now,
    shared: {
      archived: row => archivedTargets.has(row.targetId),
      readReminder: id => readReminders.has(id),
      read: row => readActivity.has(row.id),
    },
  });

  const first = mkRow("task-due-soon", "task-1");
  await delivery.refresh("bob", []);
  archivedTargets.add("task-1");
  const renewed = mkRow("task-overdue", "task-1", { reason: "Overdue" });
  await delivery.refresh("bob", [first, renewed]);
  assert.equal(notices.length, 0, "per-subject archive must suppress banners for renewed reminders");

  const active = mkRow("task-snoozed", "task-2");
  await delivery.refresh("bob", [active]);
  assert.equal(notices.length, 1);
  await delivery.snooze("bob", active.id, 60000, [active]);
  readReminders.add(active.id);
  now = 70000;
  await delivery.refresh("bob", [active]);
  assert.equal(notices.length, 1, "expired snooze must not fire if marked read elsewhere");
});

// ---------------------------------------------------------------------------
// NOTIFY-BUG-02: resend inside Orbit-Editing session still triggers line blame/mention row
// ---------------------------------------------------------------------------
test("NOTIFY-BUG-02: incrementing orbit_notify_round inside an Orbit-Editing session still blames new mentions", async () => {
  const base = "1".repeat(40);
  const head = "2".repeat(40);
  const members = [
    { id: "alice", label: "Alice" },
    { id: "carol", label: "Carol" },
    { id: "bob", label: "Bob" },
  ];
  const oldText = "---\norbit_notify_round: 0\n---\n# Title\n\nExisting line.\n";
  const newText = "---\norbit_notify_round: 1\n---\n# Title\n\nExisting line.\nHello @bob please check.\n";
  const blamedQueries = [];
  const fakeGit = {
    head: async () => head,
    exists: async () => true,
    isAncestor: async () => false,
    mergeBase: async () => base,
    log: async () => [
      { sha: head, at: 1000000, login: "alice", email: "", message: "Edit round\n\nOrbit-Editing: Notes/Spec.md", paths: [{ path: "Notes/Spec.md", status: "M" }] },
      { sha: head, at: 1000005, login: "carol", email: "", message: "Edit mention\n\nOrbit-Editing: Notes/Spec.md", paths: [{ path: "Notes/Spec.md", status: "M" }] },
    ],
    diff: async () => [{ path: "Notes/Spec.md", oldPath: "Notes/Spec.md", status: "M", oldMode: "100644", newMode: "100644" }],
    blobs: async specs => new Map(specs.map(s => [s, { text: s.startsWith(base) ? oldText : newText }])),
    blame: async (_rev, _p, lines) => {
      blamedQueries.push([...lines]);
      const map = new Map();
      for (const l of lines) map.set(l, { login: l === 2 ? "alice" : "carol", email: "" });
      return map;
    },
  };

  const batch = await analyzeBatch({
    git: fakeGit,
    actor: "bob",
    base,
    head,
    allowed: () => true,
    parseYaml: defaultHost.parseYaml,
    members,
    maintainers: ["alice"],
  });
  const mentions = batch.rows.filter(r => r.kind === "mention");
  assert.equal(mentions.length, 1, "must attribute newly written @bob mention despite simultaneous round increment");
  assert.equal(mentions[0].sender, "carol", "newly added line must be blamed to carol rather than resender alice");
  assert.equal(mentions[0].id, rowId("bob", "mention", "Notes/Spec.md", "Hello @bob please check.", 0));
  assert.ok(blamedQueries.flat().includes(7), "blame query must include newly written @bob body line 7");
  assert.equal((await planBatch({ git: { head: async () => head, exists: async () => true, isAncestor: async () => false, mergeBase: async () => base }, cursor: base })).action, "analyze");
});

// ---------------------------------------------------------------------------
// NOTIFY-BUG-03: historical origin:agent + classOf precedence + bulk != agent
// ---------------------------------------------------------------------------
test("NOTIFY-BUG-03: classOf prefers Assisted-by, bulkWrites exclude Agent score, and historical origin:agent is preserved", async () => {
  assert.equal(statsRecords.classOf(true, true, { added: 10, removed: 0 }), statsRecords.ASSISTED);
  assert.equal(statsRecords.classOf(true, false, { added: 10, removed: 0 }), statsRecords.TYPED);
  assert.equal(statsRecords.classOf(false, false, { added: 250, removed: 0 }), statsRecords.BULK);
  assert.deepEqual(
    statsRecords.SCORE.dimensions.find(d => d.id === "agent"),
    { id: "agent", weight: 10, reference: 30000, dailyCap: 10000, terms: [["agentWords", 1]] },
  );

  const day = "2026-11-10";
  const dMs = Date.parse("2026-11-10T12:00:00Z");
  const blobAgent = "---\norigin: agent\n---\nLine one agent.\n";
  const commits = [
    {
      sha: "a1".repeat(20),
      at: dMs,
      login: "alice",
      message: "Agent wrote doc",
      files: [{
        path: "Notes/WasAgent.md",
        status: "A",
        oldBlob: "",
        newBlob: "b1".repeat(20),
        hunks: [{ oldStart: 1, oldCount: 0, start: 1, count: 4, removed: [], added: blobAgent.split("\n") }],
      }],
    },
    {
      sha: "a2".repeat(20),
      at: dMs + 1000,
      login: "alice",
      message: "Large manual paste",
      files: [{
        path: "Notes/ManualBulk.md",
        status: "A",
        oldBlob: "",
        newBlob: "b2".repeat(20),
        hunks: [{ oldStart: 1, oldCount: 0, start: 1, count: 1, removed: [], added: [new Array(350).fill("paste").join(" ")] }],
      }],
    },
  ];
  const blobMap = new Map([["b1".repeat(20), statsRecords.frontMatterInfo(blobAgent)]]);
  const records = await statsRecords.dayRecords(commits, {
    skip: () => false,
    skipFile: () => false,
    members: [{ id: "alice", label: "Alice" }],
    frontMatter: blobMap,
    days: new Set([day]),
  });
  const built = statsBuild.buildStats({
    records: { [day]: records[day] },
    facts: [],
    roster: [{ id: "alice", label: "Alice", hue: 10 }],
    range: { days: 7, to: "2026-11-12" },
    marks: { agentPage: () => false, kept: () => false, place: p => p },
  });
  const aliceMetrics = built.totals.series.alice;
  assert.ok(aliceMetrics.agentWords > 0, "historical origin: agent in commit snapshot keeps agent attribution");
  assert.equal(aliceMetrics.agentPages, 1);
  assert.equal(aliceMetrics.bulkWords, 350, "large untrailered manual paste counts as bulkWords");
  assert.equal(built.scores.series.alice.dimensions.find(d => d.id === "writing").points, 0);
});

// ---------------------------------------------------------------------------
// NOTIFY-BUG-04 & Decision A3.3: caps/refs, active roster denominator, blank baseline clipping
// ---------------------------------------------------------------------------
test("NOTIFY-BUG-04 & Decision A3.3: score caps/refs, active-day roster denominators, and pre-history exclusion", () => {
  const byId = Object.fromEntries(statsRecords.SCORE.dimensions.map(d => [d.id, d]));
  assert.deepEqual([byId.discussion.dailyCap, byId.discussion.reference], [8, 10]);
  assert.deepEqual([byId.decisions.dailyCap, byId.decisions.reference], [6, 12]);
  assert.deepEqual([byId.tasks.dailyCap, byId.tasks.reference], [10, 8]);

  const to = "2026-11-14";
  const earlyDay = "2026-11-08";
  const lateDay = "2026-11-13";
  const built = statsBuild.buildStats({
    records: {
      [earlyDay]: {
        day: earlyDay, key: "1:e", commits: 1,
        series: {
          alice: { commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)], pages: { "A.md": [1, 0, 8, 500, 0, 0, 0, 0, 0] }, terms: [], mentions: [] },
        },
      },
      [lateDay]: {
        day: lateDay, key: "1:l", commits: 2,
        series: {
          alice: { commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)], pages: { "A.md": [0, 0, 8, 500, 0, 0, 0, 0, 0] }, terms: [], mentions: [] },
          bob: { commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)], pages: { "B.md": [1, 0, 8, 500, 0, 0, 0, 0, 0] }, terms: [], mentions: [] },
        },
      },
    },
    facts: [],
    roster: [
      { id: "alice", label: "Alice", hue: 10 },
      { id: "bob", label: "Bob", hue: 120, joinedAt: Date.parse("2026-11-12T00:00:00Z") },
    ],
    range: { days: 7, to },
  });
  const dEarlyIdx = built.days.findIndex(d => d.day === earlyDay);
  const dLateIdx = built.days.findIndex(d => d.day === lateDay);
  assert.ok(dEarlyIdx >= 0 && dLateIdx >= 0);
  assert.equal(built.scores.daily.total[dEarlyIdx], built.scores.daily.series.alice[dEarlyIdx]);
  const expectedLateAvg = Math.round((built.scores.daily.series.alice[dLateIdx] + built.scores.daily.series.bob[dLateIdx]) / 2);
  assert.equal(built.scores.daily.total[dLateIdx], expectedLateAvg);
  assert.equal(built.coverage.from, earlyDay);
  assert.equal(built.scores.previous, null, "no previous period exists before firstKnown");

  // Trend score starts from coverage.from (`stats-widgets.js` scoredFrom) rather than pre-history days.
  const midBuilt = statsBuild.buildStats({
    records: {
      [lateDay]: {
        day: lateDay, key: "1:m", commits: 1,
        series: { alice: { commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)], pages: { "B.md": [400, 0, 0, 0, 0, 0, 0, 0, 8] }, terms: [], mentions: [] } },
      },
    },
    facts: [],
    roster: [{ id: "alice", label: "Alice", hue: 10 }],
    range: { days: 7, to },
  });
  const widgetsMod = loadLocal(path.join(NOTIFY_SRC, "stats-widgets.js"), defaultHost);
  const { teamModel } = loadLocal(path.join(NOTIFY_SRC, "stats-team.js"), defaultHost);
  const model = teamModel();
  const trendDef = widgetsMod.catalog(model).find(d => d.id === "trend");
  const trendTable = trendDef.table({
    def: trendDef,
    choice: { metric: "score" },
    model,
    text: k => k,
    stats: midBuilt,
    scope: null,
    series: () => [],
    date: d => d,
    estimated: () => false,
  });
  assert.deepEqual(trendTable.rows.map(r => r.day), [lateDay, to]);
});

// ---------------------------------------------------------------------------
// NOTIFY-BUG-05: 3-doc keyword threshold, same/cross-day renames, un-sliced daily terms
// ---------------------------------------------------------------------------
test("NOTIFY-BUG-05: keyword privacy threshold counts canonical docs cleanly across edits, renames, and deep term tails", () => {
  const singlePageLists = [
    dayTerms([["Notes/Alpha.md", new Map([["alpha", 10], ["secret", 5]])]], { nameOf: () => "Alpha" }),
    dayTerms([["Notes/Alpha.md", new Map([["alpha", 8], ["secret", 4]])]], { nameOf: () => "Alpha" }),
    dayTerms([["Notes/Alpha.md", new Map([["alpha", 6], ["secret", 3]])]], { nameOf: () => "Alpha" }),
  ];
  assert.equal(MIN_PAGES, 3);
  assert.deepEqual(rankTerms(singlePageLists), [], "1 document across 3 days (even matching title) must not bypass MIN_PAGES");

  const canonical = { "Notes/OldName.md": "canon-1", "Notes/NewName.md": "canon-1", "Notes/Other.md": "canon-2" };
  const crossDayRenamed = [
    dayTerms([["Notes/OldName.md", new Map([["obsidian", 5]])]], { keyOf: p => canonical[p] }),
    dayTerms([["Notes/NewName.md", new Map([["obsidian", 5]])]], { keyOf: p => canonical[p] }),
    dayTerms([["Notes/Other.md", new Map([["obsidian", 5]])]], { keyOf: p => canonical[p] }),
  ];
  assert.deepEqual(rankTerms(crossDayRenamed), [], "renamed note + 1 other = 2 canonical docs < 3");

  assert.ok(statsRecords.TERMS_DAY >= 200, "daily terms budget must stay deep enough for cross-day tails");
  const manyTermsA = new Map(Array.from({ length: 80 }, (_, i) => [`rare${String(i).padStart(2, "0")}`, i === 75 ? 2 : 1]));
  const day1 = dayTerms([["Notes/One.md", manyTermsA]], { max: statsRecords.TERMS_DAY });
  const day2 = dayTerms([["Notes/Two.md", new Map([["rare75", 1]])]], { max: statsRecords.TERMS_DAY });
  const day3 = dayTerms([["Notes/Three.md", new Map([["rare75", 1]])]], { max: statsRecords.TERMS_DAY });
  const ranked = rankTerms([day1, day2, day3]);
  assert.equal(ranked.find(([term]) => term === "rare75")?.[1], 3);

  const { host } = uiFixture();
  const { teamModel } = loadLocal(path.join(NOTIFY_SRC, "stats-team.js"), host);
  const collabStatsLocale = require("../locales/stats");
  const coreCollabStatsLocale = require("../../orbit-core/locales/collab/stats");
  const expectedKey = "A word that fewer than three pages hold is left out: it is those pages' own subject matter, not a subject of the team's work.";
  const expectedZh = collabStatsLocale[expectedKey];
  assert.equal(typeof expectedZh, "string");
  assert.equal(coreCollabStatsLocale[expectedKey], expectedZh);
  assert.ok(!expectedZh.includes("页面名"), "Chinese locale must not claim page-name exemption");
  const ruleText = teamModel().texts.keywordRule;
  assert.ok(!/unless a page's name|页面名/i.test(ruleText), "keywordRule must not claim page-name exemption");
  assert.ok(ruleText.includes(expectedKey) || ruleText.includes(expectedZh), "keywordRule must use shared locale copy");
});

// ---------------------------------------------------------------------------
// NOTIFY-BUG-06: CACHE_VERSION=3, forced baseline refresh, cross-midnight symmetrical moves
// ---------------------------------------------------------------------------
test("NOTIFY-BUG-06: CACHE_VERSION=3, manual refresh forces baseline days, and cross-midnight D+A keeps net zero", async () => {
  assert.equal(statsDataMod.CACHE_VERSION, 3);

  const forcedSeen = [];
  const today = dayKey(Date.now());
  const head = "cccccccccccccccccccccccccccccccccccccccc";
  const harness = makeStatsHarness({
    dir: os.tmpdir(),
    git: {
      head: async () => head,
      dayIndex: async () => [],
      commitBefore: async () => "",
      fileEvents: async () => [],
      addedFiles: async () => [],
      patchLog: async () => {},
      blobs: async () => new Map(),
      ignored: async () => false,
    },
  });
  harness.statsDays = async (days, opts) => {
    for (const d of opts.force || []) forcedSeen.push(d);
    return 0;
  };
  await harness.computeStats(7, { refresh: true });
  harness.dropStats();
  assert.equal(forcedSeen.length, 14, "manual refresh must force both 7 target days and 7 baseline days");
  assert.ok(forcedSeen.includes(addDays(today, -13)), "oldest baseline day must be forced on refresh");

  const delAt = new Date(2026, 10, 10, 23, 55, 0).getTime();
  const addAt = new Date(2026, 10, 11, 0, 5, 0).getTime();
  const blobHash = "d".repeat(40);
  const events = [
    { sha: "1".repeat(40), at: delAt, changes: [{ status: "D", path: "Inbox/Draft.md", oldPath: "", oldBlob: blobHash, newBlob: "" }] },
    { sha: "2".repeat(40), at: addAt, changes: [{ status: "A", path: "Notes/Final.md", oldPath: "", oldBlob: "", newBlob: blobHash }] },
  ];
  const moved = statsRecords.copiesOf(events);
  assert.equal(typeof moved, "function");
  assert.equal(moved({ status: "D", path: "Inbox/Draft.md", oldBlob: blobHash, newBlob: "" }, { sha: "1".repeat(40) }), "move");
  assert.equal(moved({ status: "A", path: "Notes/Final.md", oldBlob: "", newBlob: blobHash }, { sha: "2".repeat(40) }), "move");

  const records = await statsRecords.dayRecords([
    { sha: "1".repeat(40), at: delAt, login: "alice", message: "Remove old", files: [{ path: "Inbox/Draft.md", status: "D", oldBlob: blobHash, newBlob: "", hunks: [] }] },
    { sha: "2".repeat(40), at: addAt, login: "alice", message: "Add new", files: [{ path: "Notes/Final.md", status: "A", oldBlob: "", newBlob: blobHash, hunks: [] }] },
  ], {
    moved,
    skip: () => false,
    skipFile: () => false,
    members: [{ id: "alice", label: "Alice" }],
    days: new Set(["2026-11-10", "2026-11-11"]),
  });
  assert.equal((records["2026-11-10"].series.alice?.pages["Inbox/Draft.md"]?.[statsRecords.FLAGS] || 0) & statsRecords.DELETED, 0);
  assert.equal((records["2026-11-11"].series.alice?.pages["Notes/Final.md"]?.[statsRecords.FLAGS] || 0) & statsRecords.CREATED, 0);

  await withTempGitRepo(async ({ dir, git }) => {
    fs.mkdirSync(path.join(dir, ".obsidian/plugins/orbit-notify"), { recursive: true });
    fs.mkdirSync(path.join(dir, "Notes"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".gitignore"), ".obsidian/plugins/orbit-notify/stats-cache/\n", "utf8");
    fs.writeFileSync(path.join(dir, "Notes/Start.md"), "# Start\n\nInitial commit words for stats cache.\n", "utf8");
    git("add", ".gitignore", "Notes/Start.md");
    git("commit", "-q", "-m", "Init\n\nOrbit-Editing: Notes/Start.md");

    const makeApi = members => ({
      getActor: () => "alice",
      getMembers: () => members,
      list: () => [],
      journal: { revision: () => "1" },
    });
    const cacheFile = path.join(dir, ".obsidian/plugins/orbit-notify/stats-cache/days-v1.json");

    const h1 = makeStatsHarness({ dir, api: makeApi([{ id: "alice", label: "Alice" }]) });
    try {
      await h1.computeStats(7);
      await h1.saveStatsCache();
    } finally {
      h1.dropStats();
    }
    const saved1 = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    assert.equal(saved1.version, 3);
    assert.equal(typeof saved1.rules, "string");
    assert.equal(saved1.rules.length, 64);
    assert.ok(Object.keys(saved1.days || {}).length >= 1);

    const h2 = makeStatsHarness({ dir, api: makeApi([{ id: "alice", label: "Alice" }]) });
    const hitStale = [];
    const origStatsDays2 = h2.statsDays.bind(h2);
    h2.statsDays = async (daysToRun, opts) => {
      hitStale.push(...daysToRun);
      return origStatsDays2(daysToRun, opts);
    };
    try {
      await h2.computeStats(7);
    } finally {
      h2.dropStats();
    }
    assert.equal(hitStale.length, 0, "matching roster and exclusion rules digest must hit cached days");

    const h3 = makeStatsHarness({ dir, api: makeApi([{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }]) });
    const rosterStale = [];
    const origStatsDays3 = h3.statsDays.bind(h3);
    h3.statsDays = async (daysToRun, opts) => {
      rosterStale.push(...daysToRun);
      return origStatsDays3(daysToRun, opts);
    };
    try {
      await h3.computeStats(7);
      await h3.saveStatsCache();
    } finally {
      h3.dropStats();
    }
    assert.ok(rosterStale.length >= 7, "roster change must invalidate cached days");
    const saved3 = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    assert.notEqual(saved3.rules, saved1.rules, "cache rules digest must change on roster update");

    const h4 = makeStatsHarness({ dir, api: makeApi([{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }]) });
    h4.app.vault.getConfig = key => (key === "userIgnoreFilters" ? ["Drafts/"] : undefined);
    const exclusionStale = [];
    const origStatsDays4 = h4.statsDays.bind(h4);
    h4.statsDays = async (daysToRun, opts) => {
      exclusionStale.push(...daysToRun);
      return origStatsDays4(daysToRun, opts);
    };
    try {
      await h4.computeStats(7);
      await h4.saveStatsCache();
    } finally {
      h4.dropStats();
    }
    assert.ok(exclusionStale.length >= 7, "exclusion rules change must invalidate cached days");
    const saved4 = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    assert.notEqual(saved4.rules, saved3.rules, "cache rules digest must change on exclusion filter update");
  });
});

// ---------------------------------------------------------------------------
// NOTIFY-BUG-07: collaboration graph exclusions, Monday index 0, empty board state & drag discard
// ---------------------------------------------------------------------------
test("NOTIFY-BUG-07: team graph drops agent accounts, Monday weekday is 1 start-aligned, empty board shows restore CTA & exits drag cleanly", async () => {
  const { document, host } = uiFixture();
  globalThis.activeDocument = document;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  try {
    const { teamModel } = loadLocal(path.join(NOTIFY_SRC, "stats-team.js"), host);
    const widgets = loadLocal(path.join(NOTIFY_SRC, "stats-widgets.js"), host);
    const viewMod = loadLocal(path.join(NOTIFY_SRC, "stats-view.js"), host);
    const model = teamModel();

    const gAll = model.graph({
      series: [
        { id: "alice", label: "Alice", hue: 10, roster: true },
        { id: "bob", label: "Bob", hue: 100, roster: true },
        { id: "codex-bot", label: "Codex", hue: 220, roster: true, agent: true },
      ],
      links: [
        { a: "alice", b: "bob", weight: 3, kinds: { mention: 3 } },
        { a: "alice", b: "codex-bot", weight: 5, kinds: { reply: 5 } },
      ],
      scores: { series: { alice: { score: 60 }, bob: { score: 40 }, "codex-bot": { score: 80 } } },
    });
    assert.deepEqual(gAll.nodes.map(n => n.id), ["alice", "bob"]);
    assert.equal(gAll.links.length, 1);

    const day = "2026-11-12";
    const builtLinks = statsBuild.buildStats({
      records: {
        [day]: {
          day, key: "1:l", commits: 2,
          series: {
            alice: { commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)], pages: { "Memory/Team.md": [0, 0, 8, 50, 0, 0, 0, 0, 0] }, terms: [], mentions: [] },
            bob: { commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)], pages: { "Memory/Team.md": [0, 0, 8, 50, 0, 0, 0, 0, 0] }, terms: [], mentions: [] },
          },
        },
      },
      facts: [],
      roster: [{ id: "alice", label: "Alice", hue: 10 }, { id: "bob", label: "Bob", hue: 100 }],
      range: { days: 7, to: "2026-11-14" },
    });
    assert.equal(builtLinks.links.length, 0, "agent folders must not yield collaboration links");

    const mentionMembers = [{ id: "alice", label: "Alice", hue: 10 }, { id: "bob", label: "Bob", hue: 100 }];
    const assistedOrBulkMentions = statsBuild.buildStats({
      records: {
        [day]: {
          day, key: "1:ab", commits: 1,
          series: {
            alice: {
              commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)],
              pages: { "Notes/Spec.md": [0, 0, 0, 0, 100, 0, 20, 0, statsRecords.AGENT_KNOWN | statsRecords.BULK | statsRecords.ASSISTED] },
              terms: [],
              mentions: [["Notes/Spec.md", "bob", 0, 0, 3]],
            },
          },
        },
      },
      facts: [],
      roster: mentionMembers,
      range: { days: 7, to: "2026-11-14" },
    });
    assert.equal(assistedOrBulkMentions.links.length, 0, "Assisted-by and BULK mentions must not create collaboration edges");
    assert.equal(assistedOrBulkMentions.totals.series.alice?.mentions, 0);
    assert.equal(assistedOrBulkMentions.totals.series.bob?.mentioned, 3);

    const originAgentMentions = statsBuild.buildStats({
      records: {
        [day]: {
          day, key: "1:oa", commits: 1,
          series: {
            alice: {
              commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)],
              pages: { "Notes/BotDraft.md": [0, 0, 20, 0, 0, 0, 0, 0, statsRecords.AGENT_KNOWN | statsRecords.AGENT_PAGE | statsRecords.SMALL] },
              terms: [],
              mentions: [["Notes/BotDraft.md", "bob", 0, 2, 0]],
            },
          },
        },
      },
      facts: [],
      roster: mentionMembers,
      range: { days: 7, to: "2026-11-14" },
    });
    assert.equal(originAgentMentions.links.length, 0, "origin: agent small mentions under a human account must not create edges");
    assert.equal(originAgentMentions.totals.series.alice?.mentions, 0);
    assert.equal(originAgentMentions.totals.series.bob?.mentioned, 2);

    const mixedMentions = statsBuild.buildStats({
      records: {
        [day]: {
          day, key: "1:hm", commits: 1,
          series: {
            alice: {
              commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)],
              pages: { "Notes/Real.md": [30, 0, 10, 0, 50, 0, 0, 0, statsRecords.AGENT_KNOWN | statsRecords.TYPED | statsRecords.SMALL] },
              terms: [],
              mentions: [["Notes/Real.md", "bob", 2, 1, 4]],
            },
          },
        },
      },
      facts: [],
      roster: mentionMembers,
      range: { days: 7, to: "2026-11-14" },
    });
    assert.equal(mixedMentions.links.length, 1);
    assert.equal(mixedMentions.links[0].kinds.mention, 3, "only human typed + non-agent small mentions count toward collaboration edges");
    assert.equal(mixedMentions.totals.series.alice?.mentions, 3);
    assert.equal(mixedMentions.totals.series.bob?.mentioned, 7);

    const hoursDef = widgets.catalog(model).find(d => d.id === "hours");
    const mondayTable = hoursDef.table({
      scope: null,
      stats: { hours: { total: [[5, ...new Array(23).fill(0)], ...Array.from({ length: 6 }, () => new Array(24).fill(0))] } },
    });
    assert.equal(mondayTable.columns[0].align, "start");
    assert.equal(mondayTable.rows[0].weekday, 1);

    const today = dayKey(Date.now());
    const board = viewMod.createStatsBoard({
      host: document.createElement("div"),
      model,
      load: async () => statsBuild.buildStats({
        records: { [today]: { day: today, key: "1:t", commits: 1, series: { alice: { commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)], pages: { "Note.md": [100, 0, 0, 0, 0, 0, 0, 0, 8] }, terms: [], mentions: [] } } } },
        facts: [],
        roster: [{ id: "alice", label: "Alice", hue: 10 }],
        range: { days: 7, to: today },
      }),
      state: { range: 7, scope: null, layout: [], choices: {}, hidden: model.layout.map(item => item.id), version: model.version },
      saveState: () => {},
    });
    await board.read();
    const emptyText = board.el.querySelector(".orbit-ui-empty")?.textContent || "";
    assert.ok(emptyText.includes("No widgets on the board") || emptyText.includes("面板上没有组件"), `unexpected empty state text: ${emptyText}`);
    const restoreBtn = board.el.querySelector(".orbit-ui-empty button");
    assert.ok(restoreBtn, "Restore default button should exist when all widgets removed");
    board.setEditing(true);
    assert.equal(board.editing, true);
    board.destroy();
    assert.equal(board.editing, false);
  } finally {
    delete globalThis.ResizeObserver;
    delete globalThis.activeDocument;
  }
});

// ---------------------------------------------------------------------------
// NOTIFY-BUG-08: moved review paths in To-do without reviving archived, plus anchor-resilient mentions
// ---------------------------------------------------------------------------
test("NOTIFY-BUG-08: moved review targets stay archived under prior IDs and @mention excerpts match shifted anchors", async () => {
  const storeMap = new Map();
  const oldPath = "Notes/Old.md", newPath = "Notes/Moved.md";
  const oldId = digest(JSON.stringify(["bob", "page", oldPath]));
  const newId = digest(JSON.stringify(["bob", "page", newPath]));
  storeMap.set(`a:${oldId}`, 123456);

  class TestLists extends todosMod.Lists {
    constructor() {
      super();
      this.app = { vault: { getAbstractFileByPath: p => ({ path: p, extension: "md" }), adapter: {} } };
      this.device = { seen: {}, titles: {}, snapshots: {} };
    }
    store() {
      return {
        get: k => storeMap.get(k),
        setMany: obj => { for (const [k, v] of Object.entries(obj)) storeMap.set(k, v); },
        stamp: () => 123456,
        entries: () => [],
      };
    }
    provider() {
      return {
        getActor: () => "bob",
        moves: {
          resolve: p => (p === oldPath ? newPath : p),
          history: p => (p === newPath ? [{ from: oldPath, to: newPath }] : []),
        },
        reviews: { get: () => ({ state: "pending", round: 1, reviewers: ["bob"], authors: ["alice"] }) },
      };
    }
    changed() {}
    livePath(p, api) { return api?.moves?.resolve?.(p) || p; }
  }

  const lists = new TestLists();
  const api = lists.provider();
  assert.equal(lists.pageTarget(oldPath, api), newPath);
  assert.equal(lists.pageTarget("Archive/Old.md", api), "");

  const movedRow = {
    id: newId, kind: "page", category: "page-review", targetId: newPath,
    title: "Moved", reason: "Pending review", acknowledged: false,
  };
  assert.equal(lists.archivedAt(movedRow, lists.store(), { api, actor: "bob" }), 123456, "prior ID archive mark keeps moved review archived");
  const todo = lists.todoList([movedRow], api, "bob", Date.now(), { record: false });
  assert.equal(todo.open.length, 0);
  assert.equal(todo.archived.length, 1);

  const { host } = uiFixture();
  const OrbitNotifyPlugin = loadLocal(path.join(NOTIFY_SRC, "plugin.js"), host);
  const plugin = new OrbitNotifyPlugin();
  plugin.active = true;
  const shiftedDoc = "# Header\n\nInserted paragraph 1.\n\nInserted paragraph 2.\n\nPlease check @bob on this shifted line.\n";
  const target = await plugin.lineTarget(
    { kind: "mention", path: "Notes/A.md", line: 2, lineKey: lineKey("Please check @bob on this shifted line.") },
    shiftedDoc,
    { getActor: () => "bob", getMembers: () => [{ id: "bob", label: "Bob" }] },
  );
  assert.equal(target?.line, 6);
  const excerptsMod = loadLocal(path.join(NOTIFY_SRC, "excerpts.js"), host);
  assert.equal(excerptsMod.lineExcerpt(shiftedDoc, target), "Please check @bob on this shifted line.");
});

// ---------------------------------------------------------------------------
// NOTIFY-BUG-09: prerelease semver sorting & waiting for api.build readiness
// ---------------------------------------------------------------------------
test("NOTIFY-BUG-09: pre-release semver sorting and waiting for api.build readiness before prompting update", () => {
  const { compareVersions, Releases } = releasesMod;
  assert.equal(compareVersions("0.1.0-dev.7", "0.1.0"), -1);
  assert.equal(compareVersions("0.1.0-dev.7", "0.1.0-dev.8"), -1);
  assert.equal(compareVersions("0.1.0-dev.10", "0.1.0-dev.2"), 1);
  assert.equal(compareVersions("1.0.0-alpha.1", "1.0.0-alpha.beta"), -1);
  assert.deepEqual(["0.1.0", "0.1.0-dev.2", "0.1.0-dev.10", "0.1.0-alpha"].sort(compareVersions), [
    "0.1.0-alpha",
    "0.1.0-dev.2",
    "0.1.0-dev.10",
    "0.1.0",
  ]);

  const checker = new Releases();
  checker.app = {
    plugins: {
      manifests: { "orbit-identity": { version: "0.1.0" }, "orbit-notify": { version: "0.1.0" } },
      plugins: { "orbit-identity": { api: {} }, "orbit-notify": { manifest: { version: "0.1.0" } } },
    },
  };
  const devRecord = { tool: "orbit-collab", version: "0.1.0", build: "0.1.0+2026.11.14-dev.7", plugins: { "orbit-notify": "0.1.0" } };
  assert.equal(checker.upToDate(devRecord), true, "must wait cleanly while orbit-identity api.build is not ready yet");

  checker.app.plugins.plugins["orbit-identity"].api.build = "0.1.0+2026.11.13-dev.6";
  assert.equal(checker.upToDate(devRecord), false, "once api.build is reported older than record build, update notice fires");

  checker.app.plugins.plugins["orbit-identity"].api.build = "0.1.0+2026.11.14-dev.7";
  assert.equal(checker.upToDate(devRecord), true, "matching api.build clears update prompt");
});

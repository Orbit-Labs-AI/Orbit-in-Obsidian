"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");

class Node {
  constructor(tag, document) {
    this.tagName = String(tag || "div").toUpperCase();
    this.nodeType = 1;
    this.ownerDocument = document;
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this._attrs = new Map();
    this.events = new Map();
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.tabIndex = 0;
    this.type = "";
    this.title = "";
    this._text = "";
    this.style = { setProperty() {} };
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      add: (...names) => {
        this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(" ");
      },
      remove: (...names) => {
        this.className = this.className.split(/\s+/).filter(value => !names.includes(value)).join(" ");
      },
      toggle: (name, enabled) => (enabled ?? !this.classList.contains(name))
        ? this.classList.add(name)
        : this.classList.remove(name),
    };
  }
  get childNodes() { return this.children; }
  get firstElementChild() { return this.children[0] || null; }
  get childElementCount() { return this.children.length; }
  get isConnected() {
    let cur = this;
    while (cur.parentNode) cur = cur.parentNode;
    return cur === this.ownerDocument.body;
  }
  get attributes() {
    return [...this._attrs.entries()].map(([name, value]) => ({ name, value }));
  }
  setAttribute(name, value) { this._attrs.set(String(name), String(value)); }
  getAttribute(name) { return this._attrs.has(String(name)) ? this._attrs.get(String(name)) : null; }
  removeAttribute(name) { this._attrs.delete(String(name)); }
  appendChild(node) {
    if (node.remove) node.remove();
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  remove() {
    if (this.parentNode) {
      this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    }
    this.parentNode = null;
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this._text = "";
    for (const node of nodes) this.appendChild(node);
  }
  set textContent(value) {
    this.replaceChildren();
    this._text = String(value ?? "");
  }
  get textContent() {
    return this._text + this.children.map(child => child.textContent).join("");
  }
  matches(selector) {
    return selector.split(",").some(raw => {
      const trimmed = raw.trim();
      if (trimmed === "*") return true;
      const [tag, ...classes] = trimmed.split(".");
      return (!tag || this.tagName === tag.toUpperCase())
        && classes.every(cls => this.classList.contains(cls));
    });
  }
  closest(selector) {
    let cur = this;
    while (cur && cur.tagName) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    if (selector === "input[type=checkbox]") {
      return this.children.flatMap(child => [
        ...(child.tagName === "INPUT" && child.getAttribute("type") === "checkbox" ? [child] : []),
        ...child.querySelectorAll(selector),
      ]);
    }
    return this.children.flatMap(child => [
      ...(child.matches(selector) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(name, fn) { this.events.set(name, [...(this.events.get(name) || []), fn]); }
  removeEventListener() {}
}

function createDocument() {
  const doc = {
    createElement: tag => new Node(tag, doc),
    createTextNode: text => ({ nodeType: 3, textContent: String(text ?? ""), parentNode: null, remove() {} }),
  };
  doc.body = doc.createElement("body");
  doc.defaultView = { setTimeout, clearTimeout, requestAnimationFrame: fn => setImmediate(fn) };
  return doc;
}

class Component {
  constructor() { this.children = []; this.cleanups = []; }
  load() {}
  unload() { for (const child of [...this.children]) child.unload(); for (const fn of this.cleanups) fn(); this.cleanups = []; }
  addChild(child) { this.children.push(child); child.load(); return child; }
  removeChild(child) { child.unload(); this.children = this.children.filter(x => x !== child); }
  register(fn) { this.cleanups.push(fn); }
}

function makeHost({ markdownRender, lang = "en" } = {}) {
  return {
    Component,
    MarkdownRenderer: {
      render: markdownRender || (async (_app, text, el) => { el.textContent = text; }),
    },
    ItemView: class extends Component { registerDomEvent() {} },
    Plugin: class extends Component {},
    PluginSettingTab: class {},
    Setting: class {},
    Notice: class {},
    TFile: class {},
    Menu: class {},
    Keymap: {},
    parseYaml: () => ({}),
    setIcon() {},
    getLanguage: () => lang,
  };
}

test("#92.3 V2-COMP-02: todoActions gates decision and sync-conflict controls on live companion plugin APIs", () => {
  const { ReminderView } = loadLocal(
    path.resolve(__dirname, "../src/view.js"),
    makeHost()
  );
  const doc = createDocument();

  const renderActions = ({ category, decisions = null, sync = null, docPath = "", decisionValues = {} }) => {
    const decision = { id: "dec-1", archived: false, values: { document: docPath, ...decisionValues } };
    const api = {
      get: (kind, id) => (kind === "decision" && id === "dec-1" ? decision : null),
      list: () => [],
    };
    const plugin = {
      app: { workspace: {} },
      boardApi: () => null,
      decisionsApi: () => decisions,
      syncApi: () => sync,
      pageTarget: id => id,
      openDecision: () => {},
      openPath: () => {},
      openConflict: () => {},
      castVote: () => {},
      releaseOf: () => null,
      active: true,
    };
    const view = new ReminderView({ view: {} }, plugin);
    const bar = doc.createElement("div");
    const error = doc.createElement("p");
    const menu = [];
    const row = { id: "r1", kind: category === "sync-conflict" ? "sync" : "decision", category, targetId: "dec-1", sourcePath: docPath };
    view.todoActions(bar, row, { actor: "bob", api, todo: {} }, { archived: false, vote: { phase: "voting" } }, error, menu);
    return {
      buttons: bar.querySelectorAll("button").map(btn => btn.dataset.action),
      menuIds: menu.map(entry => entry[3]),
    };
  };

  for (const category of ["vote", "decision-edited", "draft", "expired", "decision-close"]) {
    const noPluginNoDoc = renderActions({ category, decisions: null, docPath: "" });
    assert.deepEqual(noPluginNoDoc.buttons, []);
    assert.deepEqual(noPluginNoDoc.menuIds, []);

    const noPluginWithDoc = renderActions({ category, decisions: null, docPath: "Notes/Decision.md" });
    assert.deepEqual(noPluginWithDoc.buttons, ["open"]);
    assert.deepEqual(noPluginWithDoc.menuIds, []);

    const expected = category === "draft" ? "start" : (category === "expired" || category === "decision-close") ? "close" : "vote";
    const withPluginNoDoc = renderActions({ category, decisions: { openDecision() {} }, docPath: "" });
    assert.deepEqual(withPluginNoDoc.buttons, [expected]);
  }

  assert.deepEqual(renderActions({ category: "sync-conflict", sync: null }).buttons, []);
  assert.deepEqual(renderActions({ category: "sync-conflict", sync: {} }).buttons, []);
  assert.deepEqual(renderActions({ category: "sync-conflict", sync: { openConflict() {} } }).buttons, ["resolve"]);
});

test("#93.10 V3-22: ReminderView.mount escapes raw HTML before MarkdownRenderer.render and sanitizes rendered DOM", async () => {
  const renderedInputs = [];
  const doc = createDocument();
  const host = makeHost({
    markdownRender: async (_app, markdown, target) => {
      renderedInputs.push(markdown);
      const script = target.ownerDocument.createElement("script");
      script.textContent = "alert(1)";
      const link = target.ownerDocument.createElement("a");
      link.setAttribute("href", "javascript:alert(2)");
      link.setAttribute("onclick", "evil()");
      link.textContent = "bad";
      target.appendChild(script);
      target.appendChild(link);
    },
  });
  const { ReminderView } = loadLocal(path.resolve(__dirname, "../src/view.js"), host);
  const view = new ReminderView({ view: {} }, { app: { workspace: {} } });
  const slot = doc.createElement("div");
  doc.body.appendChild(slot);

  const source = {
    text: '<img src=x onerror="alert(1)">\n<obsidian://open?vault=v>\n```md\n<script>literal</script>\n```',
    sourcePath: "Notes/Sample.md",
  };
  await view.mount(slot, "excerpt-key", source, "row-1", null);

  assert.equal(renderedInputs.length, 1);
  assert.ok(renderedInputs[0].includes('&lt;img src=x onerror="alert(1)">'));
  assert.ok(renderedInputs[0].includes("&lt;obsidian://open?vault=v>"));
  assert.ok(renderedInputs[0].includes("```md\n<script>literal</script>\n```"));

  const body = slot.querySelector(".orbit-ui-markdown");
  assert.ok(body);
  assert.equal(body.querySelector("script"), null);
  const link = body.querySelector("a");
  assert.ok(link);
  assert.equal(link.getAttribute("href"), null);
  assert.equal(link.getAttribute("onclick"), null);
});

test("PERF-03: orbit-notify uses leaf runtime/collab imports only and registers complete i18n coverage", async () => {
  const srcDir = path.resolve(__dirname, "../src");
  const srcFiles = fs.readdirSync(srcDir).filter(name => name.endsWith(".js"));
  const literalKeys = new Set();
  for (const name of srcFiles) {
    const content = fs.readFileSync(path.join(srcDir, name), "utf8");
    assert.equal(/orbit-collab-core\/(?:core|i18n)\b/.test(content), false, `${name} still imports monolithic core/i18n`);
    for (const m of content.matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)) {
      literalKeys.add(JSON.parse(`"${m[1]}"`));
    }
    for (const m of content.matchAll(/\bt\(\s*'((?:[^\\']|\\.)*)'/g)) {
      literalKeys.add(m[1]);
    }
  }

  const Plugin = loadLocal(
    path.resolve(srcDir, "plugin.js"),
    makeHost({ lang: "en" }),
    { append: "\nmodule.exports.__i18n = require('../../orbit-core/runtime/i18n');\nmodule.exports.__resolveLanguage = resolveLanguage;\nmodule.exports.__ensureCatalogs = ensureCatalogs;" }
  );

  // Verify default registration covers 100% of literal t(...) keys in orbit-notify/src/*.js.
  for (const key of literalKeys) {
    assert.equal(Plugin.__i18n.hasTranslation(key), true, `Missing translation for key: ${key}`);
  }
  // Verify re-registration works after resetCatalogs and translates cleanly without orbit-identity.
  Plugin.__i18n.resetCatalogs([]);
  assert.equal(Plugin.__i18n.hasTranslation("Start voting"), false);
  Plugin.__ensureCatalogs();
  Plugin.__i18n.configureI18n(() => "zh-CN");
  assert.equal(Plugin.__i18n.t("Start voting"), "开始投票");
  assert.equal(Plugin.__i18n.t("No widgets on the board."), "面板上没有组件。");
  assert.equal(Plugin.__i18n.t("{columns} × {rows}", { columns: 3, rows: 2 }), "3 列 × 2 行");

  // Without orbit-identity, resolveLanguage follows Obsidian's UI language and falls back to zh-CN.
  assert.equal(Plugin.__resolveLanguage({}), "en");
  assert.equal(Plugin.__resolveLanguage({ plugins: { plugins: { "orbit-identity": { settings: { language: "zh-CN" } } } } }), "zh-CN");
});

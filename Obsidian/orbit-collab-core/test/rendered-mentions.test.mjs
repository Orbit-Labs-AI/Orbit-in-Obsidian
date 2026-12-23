import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";

const require = createRequire(import.meta.url);
const collabDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { loadLocal } = require("./load.cjs");

const effect = { define() { const type = { of: value => ({ value, is: other => other === type }) }; return type; } };
const codemirror = {
  "@codemirror/view": {
    ViewPlugin: { define: create => create }, WidgetType: class {}, Decoration: { none: {} },
    EditorView: { updateListener: { of: listener => listener } },
  },
  "@codemirror/state": { StateEffect: effect, RangeSet: {} },
  "@codemirror/language": { syntaxTree: () => ({ resolveInner: () => null }) },
};

function textWalker(root) {
  const texts = [];
  const visit = node => { for (const child of node.childNodes || []) if (child.nodeType === 3) texts.push(child); else visit(child); };
  visit(root);
  for (const text of texts) {
    text.replaceWith = next => { for (const node of [...next.childNodes]) text.parentNode.insertBefore(node, text); text.parentNode.removeChild(text); };
  }
  return { nextNode: () => texts.shift() || null };
}

function setup(t) {
  const env = renderEnv(), previous = globalThis.MutationObserver;
  globalThis.MutationObserver = env.win.MutationObserver;
  t.after(() => { globalThis.MutationObserver = previous; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  env.doc.createTreeWalker = textWalker;
  class MarkdownView {}
  const obsidian = {
    MarkdownView, Modal: class {}, Notice: class {}, FuzzySuggestModal: class {}, EditorSuggest: class { constructor(app) { this.app = app; } },
    setIcon() {}, editorLivePreviewField: "live", editorInfoField: "info",
  };
  const { IdentityExtension } = loadLocal(path.join(collabDir, "identity-extension.js"), obsidian, { overrides: codemirror });
  const members = [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }], processors = [], editorExtensions = [], leaves = [];
  const plugin = {
    app: {
      workspace: { on: () => ({}), offref() {}, getLeavesOfType: type => (type === "markdown" ? leaves : []), getActiveViewOfType: () => null },
      metadataCache: { on: () => ({}), getFileCache: () => null }, vault: { on: () => ({}), offref() {}, getAbstractFileByPath: () => null },
      plugins: { plugins: {}, enabledPlugins: new Set() },
    },
    settings: {}, api: { getMembers: () => members }, getMembers: () => members, getActor: () => "alice", isAdmin: () => false,
    validateNotePath: notePath => notePath, registerEvent() {}, registerEditorSuggest() {}, notifyError(error) { throw error; },
    registerMarkdownPostProcessor: processor => processors.push(processor), registerEditorExtension: extension => editorExtensions.push(extension),
    workspaceService: { dispose() {} },
  };
  const extension = new IdentityExtension(plugin);
  extension.registerEditor();
  t.after(() => extension.dispose());
  assert.equal(editorExtensions.length, 2, "the mention editor is built, as in Obsidian");
  const render = text => {
    const section = env.element("div", { parent: env.doc.body });
    section.appendChild(env.doc.createTextNode(text));
    processors[0](section, { sourcePath: "Notes/a.md" });
    return section;
  };
  const open = (notePath, window = env) => {
    const root = window.element("div", { parent: window.doc.body });
    window.element("div", { className: "view-header-title-container", parent: root });
    const view = Object.assign(new MarkdownView(), { file: { path: notePath, extension: "md" }, containerEl: root, getViewData: () => "---\nAuthor:\n  - alice\n---\nText\n" });
    leaves.push({ view });
    return root;
  };
  const app = plugin.app, reported = [];
  app.orbitDiagnostics = { push: record => reported.push(record) };
  const edit = dispatch => editorExtensions[0]({ dom: env.element("div", { parent: env.doc.body }), state: { field: () => null }, dispatch });
  return { extension, plugin, members, reported, edit, render, open, pass: () => t.mock.timers.tick(100), IdentityExtension };
}

const pills = root => root.querySelectorAll(".orbit-mention").map(node => node.textContent);

test("a page rendered after Identity decorated the open pages shows its mentions", t => {
  const { render, pass } = setup(t);
  pass();
  assert.deepEqual(pills(render("Please look, @bob")), ["@Bob"]);
});

test("a rendered mention on one open page keeps no other open page from getting its people fields", t => {
  const { extension, render, open, pass } = setup(t);
  pass();
  const first = open("Notes/first.md"), second = open("Notes/second.md");
  first.appendChild(render("Please look, @bob"));
  extension.decorate();
  assert.equal(second.querySelectorAll(".orbit-author-control").length, 1);
});

test("disabling Identity removes the people controls in every window and a reload binds them to the new instance", t => {
  const { extension, plugin, open, pass, IdentityExtension } = setup(t);
  const other = renderEnv(), main = open("Notes/Here.md"), popout = open("Notes/There.md", other);
  plugin.app.workspace.containerEl = main.ownerDocument.body;
  const container = other.element("div", { className: "metadata-container", parent: popout });
  const row = other.element("div", { className: "metadata-property", parent: container, attributes: { "data-property-key": "author" } });
  other.element("div", { className: "metadata-property-value", parent: row });
  const calls = [];
  extension.pagePeople.setAuthors = async () => { calls.push("old"); };
  pass();
  assert.ok(row.querySelector(".orbit-author-remove"));
  extension.dispose();
  assert.equal(main.querySelectorAll(".orbit-author-control").length, 0);
  assert.equal(popout.querySelectorAll(".orbit-author-control").length, 0);
  assert.ok(!row.classList.contains("orbit-property-person"));
  const live = new IdentityExtension(plugin);
  t.after(() => live.dispose());
  live.pagePeople.setAuthors = async p => { calls.push(p); };
  live.registerEditor();
  pass();
  row.querySelector(".orbit-author-remove").dispatchEvent(other.event("click", { bubbles: true }));
  assert.deepEqual(calls, ["Notes/There.md"]);
});

test("open editors draw their mentions again when the member list changes, and only then", t => {
  const { extension, members, edit, render, pass } = setup(t);
  let drawn = 0;
  edit(() => { drawn += 1; });
  pass();
  assert.equal(drawn, 1);
  extension.decorate();
  assert.equal(drawn, 1);
  members[1] = { id: "bob", label: "Robert" };
  extension.decorate();
  assert.equal(drawn, 2);
  assert.deepEqual(pills(render("Please look, @bob")), ["@Robert"]);
});

test("a mention that cannot be drawn is reported under Identity's name and leaves the rest of the page to the other plugins", t => {
  const { plugin, reported, render } = setup(t), working = plugin.getMembers;
  plugin.getMembers = () => { throw new Error("The member list is broken"); };
  const text = render("Please look, @bob").textContent;
  plugin.getMembers = working;
  assert.equal(text, "Please look, @bob");
  assert.deepEqual(reported.map(record => [record.plugin, record.level, record.data.error.message]), [["orbit-identity", "error", "The member list is broken"]]);
});

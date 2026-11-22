import { describe, it, mock, afterEach } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const collabDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { loadLocal } = require("./load.cjs");
const i18n = require("../../orbit-core/runtime/i18n");

const MENTION_RESCAN_DELAY_MS = 40;

class RangeList {
  constructor(ranges) { this.ranges = ranges; }
  map(changes) {
    return new RangeList(this.ranges
      .map(range => ({ ...range, from: changes.mapPos(range.from, 1), to: changes.mapPos(range.to, -1) }))
      .filter(range => range.from < range.to));
  }
}
const valueKey = value => JSON.stringify(value.widget ? [value.widget.login, value.widget.label, value.widget.hue] : value.spec);
const sameRanges = (a, b) => a.ranges.length === b.ranges.length
  && a.ranges.every((range, index) => range.from === b.ranges[index].from && range.to === b.ranges[index].to && valueKey(range.value) === valueKey(b.ranges[index].value));
let treeReads = 0;
const codemirror = {
  "@codemirror/view": {
    ViewPlugin: { fromClass: Class => Class },
    WidgetType: class {},
    Decoration: {
      none: new RangeList([]),
      mark: spec => ({ range: (from, to) => ({ from, to, value: { spec } }) }),
      replace: spec => ({ range: (from, to) => ({ from, to, value: { widget: spec.widget } }) }),
      set: ranges => new RangeList(ranges),
    },
  },
  "@codemirror/state": {
    StateEffect: { define() { const type = { of: value => ({ value, is: other => other === type }) }; return type; } },
    RangeSet: { eq: ([a], [b]) => sameRanges(a, b) },
  },
  "@codemirror/language": { syntaxTree: () => { treeReads += 1; return { resolveInner: () => ({ name: "Paragraph", parent: null }) }; } },
};
const obsidian = {
  MarkdownView: class {},
  Modal: class {},
  EditorSuggest: class { constructor(app) { this.app = app; } close() {} },
  FuzzySuggestModal: class {},
  Notice: class {},
  setIcon() {},
  parseYaml: () => ({}),
  editorLivePreviewField: "live",
  editorInfoField: "info",
};
const loaded = loadLocal(path.join(collabDir, "identity-extension.js"), obsidian, { overrides: { "../orbit-core/runtime/i18n": i18n, "./i18n": i18n, ...codemirror } });

const members = [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }];
function docOf(text) {
  const line = { from: 0, to: text.length, number: 1, text, length: text.length };
  return { length: text.length, toString: () => text, sliceString: (from, to) => text.slice(from, to), lineAt: () => line, line: () => line, lines: 1 };
}
const stateOf = text => ({ doc: docOf(text), selection: { ranges: [] }, field: field => field === "info" ? { file: { path: "Notes/Test.md" } } : false });

function editor(text) {
  const plugin = {
    app: { vault: {}, workspace: {} },
    settings: {},
    getMembers: () => members,
    validateNotePath: notePath => notePath,
  };
  const extension = new loaded.IdentityExtension(plugin);
  const MentionPlugin = loaded.liveMentionExtension(extension);
  const view = {
    state: stateOf(text),
    visibleRanges: [{ from: 0, to: text.length }],
    dom: { closest: () => null },
    transactions: 0,
    dispatch(spec) {
      view.transactions += 1;
      view.plugin.update({ view, state: view.state, startState: view.state, transactions: [{ effects: [spec.effects] }], docChanged: false, viewportChanged: false, selectionSet: false });
    },
  };
  view.plugin = new MentionPlugin(view);
  const type = (next, at) => {
    const before = view.state, delta = next.length - before.doc.length;
    view.state = stateOf(next);
    view.visibleRanges = [{ from: 0, to: next.length }];
    view.plugin.update({ view, state: view.state, startState: before, transactions: [{ effects: [] }], docChanged: true, viewportChanged: false, selectionSet: true,
      changes: { mapPos: (position, assoc) => position < at || (position === at && assoc < 0) ? position : position + delta } });
  };
  const marks = () => view.plugin.decorations.ranges.map(range => [range.from, range.to, range.value.spec?.attributes?.["data-orbit-login"]]);
  return { view, type, marks };
}

describe("the mention editor while the member types", () => {
  afterEach(() => mock.timers.reset());

  it("adds no transaction after a typing pause that leaves the mentions as they were", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const { view, type, marks } = editor("Hi @alice");
    assert.deepEqual(marks(), [[3, 9, "alice"]]);
    type("Hi @alice and", 9);
    mock.timers.tick(MENTION_RESCAN_DELAY_MS);
    assert.equal(view.transactions, 0);
    assert.deepEqual(marks(), [[3, 9, "alice"]]);
  });

  it("adds one transaction that draws a mention the member just completed, without scanning the text twice", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const { view, type, marks } = editor("Hi @bo");
    assert.deepEqual(marks(), []);
    type("Hi @bob", 6);
    const readsBefore = treeReads;
    mock.timers.tick(MENTION_RESCAN_DELAY_MS);
    assert.equal(view.transactions, 1);
    assert.equal(treeReads - readsBefore, 1);
    assert.deepEqual(marks(), [[3, 7, "bob"]]);
  });

  it("adds one transaction that removes a mention the member typed over", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const { view, type, marks } = editor("Hi @alice");
    type("Hi @alicex", 9);
    mock.timers.tick(MENTION_RESCAN_DELAY_MS);
    assert.equal(view.transactions, 1);
    assert.deepEqual(marks(), []);
  });

  it("waits for the pause: keystrokes within the delay cost one rescan", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const { view, type } = editor("Hi @alice");
    const readsBefore = treeReads;
    type("Hi @alice a", 9);
    mock.timers.tick(MENTION_RESCAN_DELAY_MS - 1);
    type("Hi @alice an", 11);
    mock.timers.tick(MENTION_RESCAN_DELAY_MS - 1);
    type("Hi @alice and", 12);
    mock.timers.tick(MENTION_RESCAN_DELAY_MS);
    assert.equal(treeReads - readsBefore, 1);
    assert.equal(view.transactions, 0);
  });
});

import assert from "node:assert/strict";
import test from "node:test";
import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import { extensionRegistrations } from "../../orbit-testkit/obsidian/extensions.mjs";
import { cards, startCards } from "./cards.mjs";
import { recordingProvider, refOf } from "./plugin-host.mjs";

function measuringView() {
  const requests = [];
  return Object.assign(createEditor().cm, { requests, requestMeasure: request => requests.push(request) });
}

test("a card drawn from the cache records its height once the editor measures it, so off-screen card lines keep their height", async (t) => {
  const { plugin, dom, clock, source } = await startCards(t);
  const { CardWidget } = source("live-preview");
  const provider = recordingProvider();
  const ref = refOf(provider, "cached");
  plugin.store.entries.set(ref.id, { data: { v: 1, title: "Cached" }, fetched: clock.now(), used: clock.now() });
  const widget = new CardWidget(plugin, ref, 480);
  assert.equal(widget.estimatedHeight, -1);
  const view = measuringView();
  const host = widget.toDOM(view);
  assert.equal(host.isConnected, false, "toDOM renders before the editor inserts the element");
  assert.equal(view.requests.length, 1, "the measure is requested even so");
  dom.document.body.appendChild(host);
  dom.place(host, { height: 312 });
  view.requests[0].write(view.requests[0].read());
  assert.equal(widget.estimatedHeight, 312);
  assert.equal(JSON.parse(plugin.store.serialize()).heights[`${ref.id}|480`], 312, "the height is kept with the cache for the next start");
});

test("a measured height survives a restart", (t) => {
  const { CardStore } = cards(t).source("store");
  const store = new CardStore({ v: 3, entries: {}, heights: { "x:1|480": 300, "x:2": -4 } }, () => {});
  assert.equal(store.heights.get("x:1|480"), 300);
  assert.equal(store.heights.has("x:2"), false);
});

test("a width-only change keeps the card's element and measures it at its new width", async (t) => {
  const { plugin, dom, clock, source } = await startCards(t);
  const { CardWidget } = source("live-preview");
  const provider = recordingProvider();
  const ref = refOf(provider, "page");
  plugin.store.entries.set(ref.id, { data: { v: 1, title: "Page" }, fetched: clock.now(), used: clock.now() });
  const view = measuringView();
  const host = new CardWidget(plugin, ref, null).toDOM(view);
  const wider = new CardWidget(plugin, ref, 600);
  assert.equal(wider.updateDOM(host, view), true);
  assert.equal(host.orbitCard.width, 600);
  host.orbitCard.onChange();
  dom.document.body.appendChild(host);
  dom.place(host, { height: 250 });
  const last = view.requests.at(-1);
  last.write(last.read());
  assert.equal(plugin.heights.get(`${ref.id}|600`), 250, "later renders measure under the new width");
});

test("an uncached card in Live Preview loads at once unless its line is being edited", async (t) => {
  const { plugin, dom, clock, source } = await startCards(t);
  const { CardWidget } = source("live-preview");
  const provider = recordingProvider();
  const view = measuringView();
  const settled = new CardWidget(plugin, refOf(provider, "a"), null, false).toDOM(view);
  dom.document.body.appendChild(settled);
  assert.equal(provider.calls.fetch, 0);
  await clock.advance(0);
  assert.equal(provider.calls.fetch, 1, "a card off the cursor's line is requested at once");
  const typing = new CardWidget(plugin, refOf(provider, "b"), null, true).toDOM(view);
  dom.document.body.appendChild(typing);
  await clock.advance(0);
  assert.equal(provider.calls.fetch, 1, "a link still being typed waits");
  await clock.advance(500);
  assert.equal(provider.calls.fetch, 2);
});

test("split visible ranges draw one widget per link and an edit above it moves the widget", async (t) => {
  const overrides = extensionRegistrations();
  const decorations = overrides["@codemirror/view"].Decoration;
  for (const kind of ["line", "replace", "widget"]) decorations[kind] = spec => ({ kind, spec });
  overrides["@codemirror/language"].syntaxTree = () => ({
    length: 10000,
    resolveInner: () => ({ type: { name: "Document" }, parent: null }),
  });
  overrides["@codemirror/state"].RangeSetBuilder = class {
    items = [];
    add(from, to, value) {
      assert.ok(!this.items.length || from >= this.items.at(-1).from, "ranges must be added in order");
      this.items.push({ from, to, value });
    }
    finish() { return this.items; }
  };
  const { plugin, extensions } = await startCards(t, { overrides });
  plugin.settings.namedLinks = true;
  const [{ type: Extension }] = extensions;
  const editor = createEditor({ text: ["Paragraph line one", "https://x.com/alice/status/1850000000000000001", "Paragraph line three"].join("\n"), livePreview: true });
  const view = editor.cm;
  function exposeLines() {
    view.state.field = () => true;
    const { doc } = view.state;
    doc.iterLines = (from, to) => {
      const iterator = { value: "", done: false, next() {
        this.done = from >= to;
        if (!this.done) this.value = doc.line(from++).text;
        return this;
      } };
      return iterator;
    };
  }
  exposeLines();
  const line = view.state.doc.lineAt(20);
  view.visibleRanges = [{ from: line.from, to: line.from + 10 }, { from: line.from + 15, to: line.to }];
  const instance = new Extension(view);
  const widgets = () => instance.decorations.filter(range => range.value.kind === "widget");
  assert.equal(widgets().length, 1, "split visible ranges on one line must emit only one widget");
  const previous = instance.decorations;
  const startState = view.state;
  view.dispatch({ changes: { from: 18, insert: "!" }, selection: { anchor: 19 } });
  exposeLines();
  instance.update({
    view, startState, state: view.state, docChanged: true, viewportChanged: false, selectionSet: true, transactions: [],
    changes: {
      iterChanges(fn) { fn(18, 18, 18, 19, "!"); },
      mapPos(pos) { return pos <= 18 ? pos : pos + 1; },
    },
  });
  assert.ok(instance.decorations !== previous, "an edit rebuilds the decorations of the visible lines");
  assert.equal(instance.lines[0][0], line.from + 1);
  assert.equal(widgets().length, 1);
});

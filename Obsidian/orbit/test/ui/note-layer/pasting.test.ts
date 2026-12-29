import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { runScopeHandlers, ViewPlugin, type EditorView } from "@codemirror/view";
import {
  createPastingExtension,
  isAloneOnLine,
  isPasteBlocked,
  isPlainClipboardHtml,
  PastingRegistry,
  runPasteIntoState,
  type PasteStripSession,
} from "../../../src/ui/note-layer/pasting.ts";
import type { Host, Pasted, PastedAt, PasteOffer } from "../../../src/ui/host.ts";
import { fakeClock } from "../fakes.ts";

test("PastingRegistry picks first instead, combines offers from all modules in order, isolates errors, and unregisters", { tags: ["card.paste"] }, () => {
  const reported: unknown[] = [];
  const registry = new PastingRegistry(err => reported.push(err));
  const offer = (id: string, order?: number): PasteOffer => ({
    id,
    label: [id, id],
    icon: "link",
    ...(order !== undefined ? { order } : {}),
    onPress() {},
  });

  const endBroken = registry.register({
    instead() { throw new Error("boom-instead"); },
    offers() { throw new Error("boom-offers"); },
  });
  const endCite = registry.register({
    offers: () => [offer("cite.paper", 40)],
  });
  const endCard = registry.register({
    instead: p => (p.isAlone ? `[c](${p.text} "card")` : `[c](${p.text})`),
    offers: () => [offer("card.short", 20), offer("card.card", 10)],
  });

  const sample: Pasted = { text: "https://arxiv.org/abs/2401.00001", path: "Note.md", isAlone: true };
  assert.equal(registry.resolveInstead(sample), '[c](https://arxiv.org/abs/2401.00001 "card")');
  assert.deepEqual(
    registry.collectOffers(sample).map(o => o.id),
    ["card.card", "card.short", "cite.paper"],
  );
  assert.equal(reported.length, 2);

  endCard();
  assert.equal(registry.resolveInstead(sample), null);
  assert.deepEqual(registry.collectOffers(sample).map(o => o.id), ["cite.paper"]);
  endCite();
  endBroken();
  assert.equal(registry.hasAny, false);
});

test("isAloneOnLine recognizes empty lines, lists, task items, and blockquotes, and rejects surrounding prose", { tags: ["card.paste"] }, () => {
  assert.equal(isAloneOnLine("", 0), true);
  assert.equal(isAloneOnLine("   ", 3), true);
  assert.equal(isAloneOnLine("- ", 2), true);
  assert.equal(isAloneOnLine("  * ", 4), true);
  assert.equal(isAloneOnLine("12. ", 4), true);
  assert.equal(isAloneOnLine("- [ ] ", 6), true);
  assert.equal(isAloneOnLine("> ", 2), true);
  assert.equal(isAloneOnLine("> > - ", 6), true);
  assert.equal(isAloneOnLine(">   ", 2), true);

  assert.equal(isAloneOnLine("See ", 4), false);
  assert.equal(isAloneOnLine("See  here", 4), false);
  assert.equal(isAloneOnLine("- item", 2), false);
  assert.equal(isAloneOnLine("> quote ", 8), false);
  assert.equal(isAloneOnLine("- ", 0), false);
});

test("isPasteBlocked blocks code, formula, comment, properties, and link contexts, and allows prose, list, and quote", { tags: ["card.paste"] }, () => {
  const blockedCases: readonly [string, string, number][] = [
    ["frontmatter", "---\ntitle: Test\n---\n\nBody", 12],
    ["fenced code", "```ts\n\n```", 6],
    ["unclosed fence", "```ts\nconst x = 1;\n", 19],
    ["inline code closed", "See `code` here", 7],
    ["inline code unclosed", "See `code ", 10],
    ["math block", "$$\nx + 1\n$$", 5],
    ["inline math closed", "Let $x+y$ be", 6],
    ["inline math unclosed", "Let $x+", 7],
    ["obsidian comment closed", "Hi %%secret%% ok", 8],
    ["obsidian comment unclosed", "Hi %%secret", 11],
    ["html comment closed", "Hi <!-- note --> ok", 10],
    ["html comment unclosed", "Hi <!-- note", 12],
    ["markdown link destination", "[title](https://a.com)", 12],
    ["markdown link empty parens", "[title]()", 8],
    ["markdown link unclosed parens", "[title](", 8],
    ["wikilink closed", "See [[Note]]", 8],
    ["wikilink unclosed", "See [[Note", 10],
    ["bare url end", "https://example.com", 19],
    ["autolink inside", "<https://example.com>", 10],
    ["link definition", "[id]: https://example.com", 6],
  ];
  for (const [label, doc, pos] of blockedCases) {
    assert.equal(isPasteBlocked(doc, pos), true, `expected blocked: ${label}`);
  }

  const allowedCases: readonly [string, string, number][] = [
    ["empty doc", "", 0],
    ["after frontmatter", "---\ntitle: Test\n---\n\n", 20],
    ["prose sentence", "Look at ", 8],
    ["list item", "- ", 2],
    ["blockquote", "> ", 2],
    ["after closed inline code", "See `x` ", 8],
    ["after closed inline math", "Let $x$ ", 8],
    ["currency dollar amount", "It costs $5 see ", 16],
    ["after closed link", "[a](https://a.com) ", 19],
    ["after closed fence", "```\nhi\n```\n", 11],
  ];
  for (const [label, doc, pos] of allowedCases) {
    assert.equal(isPasteBlocked(doc, pos), false, `expected allowed: ${label}`);
  }
});

test("isPlainClipboardHtml accepts plain wrappers and matching anchor URLs, and rejects rich formatted HTML", { tags: ["card.paste"] }, () => {
  assert.equal(isPlainClipboardHtml("", "https://example.com"), true);
  assert.equal(isPlainClipboardHtml('<meta charset="utf-8"><span>https://example.com</span>', "https://example.com"), true);
  assert.equal(isPlainClipboardHtml('<a href="https://example.com">https://example.com</a>', "https://example.com"), true);
  assert.equal(isPlainClipboardHtml("<p>Hello <b>world</b></p>", "Hello world"), false);
  assert.equal(isPlainClipboardHtml('<a href="https://other.com">Click here</a>', "Click here"), false);
  assert.equal(isPlainClipboardHtml('<img src="https://example.com/a.png">', ""), false);
});

test("paste with instead inserts in one undo step, tracks BOM-free PastedAt, and replace swaps in one undo step", { tags: ["card.paste"] }, () => {
  const registry = new PastingRegistry();
  const sessions: PasteStripSession[] = [];
  let capturedAt: PastedAt | null = null;

  registry.register({
    instead: p => (p.isAlone ? `[Site](${p.text} "card")` : `[Site](${p.text})`),
    offers: p => [
      {
        id: "plain",
        label: ["原来的网址", "Plain address"],
        icon: "globe",
        onPress(at) {
          capturedAt = at;
          at.replace(p.text);
        },
      },
    ],
  });

  let state = EditorState.create({
    doc: "\uFEFF> ",
    selection: EditorSelection.cursor(3),
    extensions: [history()],
  });
  const dispatch = (spec: TransactionSpec) => {
    state = state.update(spec).state;
  };

  const result = runPasteIntoState({
    state,
    raw: "https://example.com",
    html: "",
    path: "Note.md",
    registry,
    dispatch,
    openStrip(session) {
      sessions.push(session);
      return () => {};
    },
  });
  assert.equal(result, "handled");
  assert.equal(state.doc.toString(), '\uFEFF> [Site](https://example.com "card")');
  const session = sessions[0];
  assert.ok(session);

  const at = session.at();
  assert.equal(at.from, 2);
  assert.equal(at.to, 2 + '[Site](https://example.com "card")'.length);
  assert.equal(at.isAlone, true);
  assert.equal(at.path, "Note.md");

  session.offers[0]!.onPress(at, {} as never);
  assert.ok(capturedAt);
  assert.equal(state.doc.toString(), "\uFEFF> https://example.com");

  const undoTarget = { get state() { return state; }, dispatch: (tr: ReturnType<EditorState["update"]>) => { state = tr.state; } };
  undo(undoTarget);
  assert.equal(state.doc.toString(), '\uFEFF> [Site](https://example.com "card")');
  undo(undoTarget);
  assert.equal(state.doc.toString(), "\uFEFF> ");
});

test("offers-only paste measures strip placement via requestMeasure outside ViewPlugin.update and cancels on early user edit", { tags: ["card.paste"] }, () => {
  const dummyPlugin = ViewPlugin.fromClass(class {});
  const viewPluginFacet = (dummyPlugin.extension as unknown as [{ facet: Parameters<EditorState["facet"]>[0] }])[0].facet;
  const registry = new PastingRegistry();
  registry.register({
    offers: p => [{
      id: "card.paste.card",
      label: ["链接卡片", "Link card"],
      icon: "panel-top",
      onPress: at => at.replace(`[card](${p.text} "card")`),
    }],
  });

  const opened: PasteStripSession[] = [];
  let focused = 0;
  const clock = fakeClock();
  const ext = createPastingExtension({
    host: { clock } as unknown as Host,
    registry,
    pathOf: () => "Note.md",
    openStrip: (_view, _place, session) => {
      opened.push(session);
      return { close() {}, focus() { focused++; return true; } };
    },
  });

  let state = EditorState.create({ doc: "", selection: EditorSelection.cursor(0), extensions: [ext] });
  let inUpdate = false;
  const measureQueue: Array<{ read(): unknown; write?(val: unknown): void }> = [];
  const plugins: { value: { update?(u: unknown): void; destroy?(): void } }[] = [];
  const fakeDom = { getBoundingClientRect: () => ({ left: 10, top: 20, right: 100, bottom: 40 }) };
  const view = {
    get state() { return state; },
    dom: fakeDom,
    contentDOM: fakeDom,
    coordsAtPos() {
      if (inUpdate) throw new Error("Reading the editor layout isn't allowed during an update");
      return { left: 20, top: 30, right: 80, bottom: 50 };
    },
    domAtPos: () => ({ node: fakeDom, offset: 0 }),
    requestMeasure(req: { read(): unknown; write?(val: unknown): void }) {
      measureQueue.push(req);
    },
    dispatch(spec: TransactionSpec) {
      const prev = state;
      const tr = state.update(spec);
      state = tr.state;
      inUpdate = true;
      try {
        for (const p of plugins) {
          p.value.update?.({ view, startState: prev, state, changes: tr.changes, docChanged: tr.docChanged, selectionSet: Boolean(tr.selection), transactions: [tr] });
        }
      } finally {
        inUpdate = false;
      }
    },
  };

  type Entry = { readonly plugin: { create?(v: unknown): { update?(u: unknown): void; destroy?(): void }; domEventHandlers?: { paste?(e: ClipboardEvent, v: unknown): boolean } } };
  const specs = state.facet(viewPluginFacet) as readonly Entry[];
  for (const { plugin } of specs) if (typeof plugin?.create === "function") plugins.push({ value: plugin.create(view) });

  const triggerPaste = (plain: string) => {
    let prevented = false;
    const event = {
      get defaultPrevented() { return prevented; },
      preventDefault() { prevented = true; },
      clipboardData: { files: [], getData: (t: string) => (t === "text/plain" ? plain : "") },
    } as unknown as ClipboardEvent;
    for (const { plugin } of specs) plugin.domEventHandlers?.paste?.(event, view);
    const head = state.selection.main.head;
    view.dispatch({ changes: { from: head, to: head, insert: plain }, selection: EditorSelection.cursor(head + plain.length), userEvent: "input.paste" });
  };

  const down = (altKey: boolean) => runScopeHandlers(view as unknown as EditorView, { key: "ArrowDown", altKey } as KeyboardEvent, "editor");
  triggerPaste("https://example.com/a");
  assert.equal(down(true), false);
  assert.equal(opened.length, 0, "strip must wait for requestMeasure instead of reading layout during update");
  assert.equal(measureQueue.length, 1);
  const first = measureQueue.shift()!;
  first.write?.(first.read());
  assert.equal(opened.length, 1, "strip opens cleanly once requestMeasure runs");
  assert.equal(down(false), false);
  assert.equal(down(true), true);
  assert.equal(focused, 1);
  opened[0]!.dismiss();
  assert.equal(down(true), false);

  view.dispatch({ changes: { from: 0, to: state.doc.length, insert: "" }, selection: EditorSelection.cursor(0) });
  triggerPaste("https://example.com/b");
  assert.equal(measureQueue.length, 1);
  const head = state.selection.main.head;
  view.dispatch({ changes: { from: head, to: head, insert: "!" }, selection: EditorSelection.cursor(head + 1), userEvent: "input.type" });
  const second = measureQueue.shift()!;
  second.write?.(second.read());
  assert.equal(opened.length, 1, "typing before requestMeasure cancels opening the stale strip");

  for (const p of plugins) p.value.destroy?.();
});

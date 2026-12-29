import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { undo, undoDepth } from "@codemirror/commands";
import { StreamLanguage, syntaxTree } from "@codemirror/language";
import { EditorState, Facet, Text, type TransactionSpec } from "@codemirror/state";
import { installObsidianStub } from "./obsidian-stub.ts";

installObsidianStub();

const CM_VIEW_STUB_SOURCE = `
export const Decoration = {
  none: {},
  mark() { return { range() { return {}; } }; },
  set() { return {}; },
};
export const keymap = { of() { return []; } };
export function placeholder() { return []; }
export class EditorView {
  static lineWrapping = [];
  static decorations = { compute() { return []; }, from() { return []; } };
  static contentAttributes = { of() { return []; } };
  static domEventHandlers() { return []; }
  static updateListener = { of() { return []; } };
  state;
  destroyed = false;
  hasFocus = false;
  composing = false;
  contentDOM = { setAttribute() {} };
  dom = { isConnected: true };
  constructor(config) {
    this.state = config.state;
  }
  dispatch(...specs) {
    const tr = this.state.update(...specs);
    this.state = tr.state;
  }
  focus() {
    this.hasFocus = true;
  }
  setTabFocusMode() {}
  destroy() {
    this.destroyed = true;
  }
}
`;

const capturedSources: Array<Array<(ctx: unknown) => unknown>> = [];

const CM_AUTOCOMPLETE_STUB_SOURCE = `
export const completionKeymap = [];
export function autocompletion(config) {
  if (config && Array.isArray(config.override)) {
    globalThis.__orbitPlainCapturedSources.push(config.override);
  }
  return [];
}
`;

(globalThis as unknown as { __orbitPlainCapturedSources: typeof capturedSources }).__orbitPlainCapturedSources =
  capturedSources;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@codemirror/view") {
      return { url: "orbit-test://cm-view-stub", shortCircuit: true };
    }
    if (specifier === "@codemirror/autocomplete") {
      return { url: "orbit-test://cm-autocomplete-stub", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "orbit-test://cm-view-stub") {
      return { format: "module", source: CM_VIEW_STUB_SOURCE, shortCircuit: true };
    }
    if (url === "orbit-test://cm-autocomplete-stub") {
      return { format: "module", source: CM_AUTOCOMPLETE_STUB_SOURCE, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { isInsideCodeFence, markdownParser, plainContinuesEnter, plainCore } = await import(
  "../../../src/ui/rich-field/plain.ts"
);
const { createField } = await import("../../../src/ui/rich-field/field.ts");
const { Triggers } = await import("../../../src/ui/rich-field/triggers.ts");

function makePlainHost() {
  const doc = {
    activeElement: null,
    defaultView: {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      localStorage: { getItem: () => "en" },
      document: { documentElement: { lang: "en" } },
    },
    createElement: () => ({
      textContent: "",
      childNodes: [],
      replaceChildren() {},
    }),
  };
  const makeEl = () => ({
    isConnected: true,
    ownerDocument: doc,
    dataset: {} as Record<string, string>,
    contains: () => false,
    addEventListener() {},
    createDiv() {
      return makeEl();
    },
    empty() {},
    remove() {},
    toggleClass() {},
    replaceChildren() {},
  });
  const suggests: unknown[] = [];
  const app = {
    vault: {
      getFileByPath: () => null,
      getMarkdownFiles: () => [],
    },
    scope: { register: () => ({}), unregister() {}, keys: [] },
    keymap: { pushScope() {}, popScope() {} },
    workspace: {
      containerEl: { ownerDocument: doc },
      editorSuggest: { suggests },
    },
    embedRegistry: undefined,
  };
  return { app, parent: makeEl(), suggests };
}

function tokenNames(doc: string, inlineOnly: boolean): string[] {
  const state = EditorState.create({
    doc,
    extensions: [StreamLanguage.define(markdownParser(inlineOnly))],
  });
  const names: string[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== "Document") names.push(node.name);
    },
  });
  return names;
}

test("markdownParser(true) keeps # 1, - item, > quote and fences inline while still styling inline marks", () => {
  assert.equal(tokenNames("# 1", true).some(name => name.includes("heading")), false);
  assert.equal(tokenNames("# 1", false).some(name => name.includes("heading")), true);

  assert.equal(tokenNames("- item", true).includes("list"), false);
  assert.equal(tokenNames("- item", false).includes("list"), true);

  assert.equal(tokenNames("> quote", true).includes("quote"), false);
  assert.equal(tokenNames("> quote", false).includes("quote"), true);

  assert.equal(tokenNames("~~~js\nconst a = 1;", true).includes("monospace"), false);
  assert.equal(tokenNames("~~~js\nconst a = 1;", false).includes("monospace"), true);

  const inlineStyled = tokenNames("**bold** $x^2$ [[note]] #tag", true);
  assert.equal(inlineStyled.includes("strong"), true);
  assert.equal(inlineStyled.includes("number"), true);
  assert.equal(inlineStyled.includes("link"), true);
  assert.equal(inlineStyled.includes("labelName"), true);
});

test("isInsideCodeFence tracks backtick and tilde fences including unclosed fences and ignores shorter closers", () => {
  const unclosed = Text.of(["intro", "```js", "const a = 1;"]);
  assert.equal(isInsideCodeFence(unclosed, 1), false);
  assert.equal(isInsideCodeFence(unclosed, 2), true);
  assert.equal(isInsideCodeFence(unclosed, 3), true);

  const closed = Text.of(["```js", "const a = 1;", "```", "after"]);
  assert.equal(isInsideCodeFence(closed, 2), true);
  assert.equal(isInsideCodeFence(closed, 3), false);
  assert.equal(isInsideCodeFence(closed, 4), false);

  const longer = Text.of(["~~~~md", "```", "~~~", "still inside", "~~~~", "outside"]);
  assert.equal(isInsideCodeFence(longer, 2), true);
  assert.equal(isInsideCodeFence(longer, 3), true);
  assert.equal(isInsideCodeFence(longer, 4), true);
  assert.equal(isInsideCodeFence(longer, 5), false);
  assert.equal(isInsideCodeFence(longer, 6), false);
});

test("plainContinuesEnter continues Enter in lists, tables, code fences, and multi-line selections, and submits on prose", { tags: ["editor.live-field-fallback", "editor.submit-keys"] }, () => {
  const atEnd = (doc: string) => EditorState.create({ doc, selection: { anchor: doc.length } });

  assert.equal(plainContinuesEnter(atEnd("plain chat message")), false);
  assert.equal(plainContinuesEnter(atEnd("- item one")), true);
  assert.equal(plainContinuesEnter(atEnd("1. numbered")), true);
  assert.equal(plainContinuesEnter(atEnd("  - [ ] task")), true);
  assert.equal(plainContinuesEnter(atEnd("| a | b |")), true);
  assert.equal(plainContinuesEnter(atEnd("  | 1 | 2 |")), true);
  assert.equal(plainContinuesEnter(atEnd("```js\nconst a = 1;")), true);
  assert.equal(plainContinuesEnter(atEnd("```js\nconst a = 1;\n```\ndone")), false);

  const multiLineSel = EditorState.create({
    doc: "line one\nline two",
    selection: { anchor: 2, head: 12 },
  });
  assert.equal(plainContinuesEnter(multiLineSel), true);
});

test("plainCore destroys view on close, resets undo history on text assignment, and aborts pending trigger searches", async () => {
  capturedSources.length = 0;
  const { app, parent } = makePlainHost();
  const seenSignals: AbortSignal[] = [];
  let resolveSlow: ((items: readonly string[]) => void) | undefined;
  const slowTrigger = {
    id: "test.slow",
    opens: "%",
    find: ({ signal }: { signal: AbortSignal }) => {
      seenSignals.push(signal);
      return new Promise<readonly string[]>(resolve => {
        resolveSlow = resolve;
      });
    },
    show: (item: string, row: HTMLElement) => {
      row.textContent = item;
    },
    text: (item: string) => item,
  };

  const core = plainCore(
    app as never,
    parent as never,
    {
      parent: parent as never,
      shape: "short",
      text: "Person A",
      hint: [],
      enterSends: false,
      sends: false,
      note: () => "",
      onChange() {},
      onSubmit: () => false,
      onEscape: () => false,
    },
    [slowTrigger],
  );

  core.view.dispatch({ changes: { from: 8, insert: "你好" }, userEvent: "input.type" });
  assert.equal(core.text, "Person A你好");
  assert.equal(undoDepth(core.view.state) > 0, true);

  core.text = "Person B";
  assert.equal(core.text, "Person B");
  assert.equal(undoDepth(core.view.state), 0);
  undo({
    state: core.view.state,
    dispatch(tr: TransactionSpec) {
      core.view.dispatch(tr);
    },
  });
  assert.equal(core.text, "Person B");

  core.view.dispatch({ changes: { from: 8, insert: " %x" }, userEvent: "input.type" });
  const contributed = capturedSources.at(-1)?.[1];
  assert.ok(contributed);
  const pending = contributed({
    state: core.view.state,
    pos: core.view.state.doc.length,
    addEventListener() {},
  }) as Promise<unknown>;

  assert.equal(seenSignals.length, 1);
  assert.equal(seenSignals[0]!.aborted, false);
  assert.equal((core.view as unknown as { destroyed: boolean }).destroyed, false);

  core.close();
  assert.equal((core.view as unknown as { destroyed: boolean }).destroyed, true);
  assert.equal(seenSignals[0]!.aborted, true);

  resolveSlow?.(["late"]);
  assert.equal(await pending, null);
});

test("createField without triggers passes registered Triggers to the plain fallback editor", async () => {
  capturedSources.length = 0;
  const { app, parent, suggests } = makePlainHost();
  const { Component } = await import("obsidian");
  const triggers = new Triggers(app as never);
  suggests.push(triggers);
  triggers.add<string>({
    id: "mention.name",
    opens: "@",
    find: ({ query }) => ["AlphainO"].filter(name => name.toLowerCase().includes(query.toLowerCase())),
    show: (item, row) => {
      row.textContent = item;
    },
    text: item => `@${item} `,
  });

  const owner = new Component();
  owner.load();
  const field = createField({ app: app as never, owner }, parent as never, { label: "Plain reply" });
  assert.equal(field.kind, "plain");

  field.view.dispatch({ changes: { from: 0, insert: "@al" }, userEvent: "input.type" });
  const contributed = capturedSources.at(-1)?.[1];
  assert.ok(contributed);
  const result = (await contributed({
    state: field.view.state,
    pos: 3,
    addEventListener() {},
  })) as { options: Array<{ label: string }> } | null;

  assert.ok(result);
  assert.deepEqual(
    result.options.map(option => option.label),
    ["AlphainO"],
  );
  owner.unload();
});

test("plainCore and createFields attach the shared pasting extension to fallback fields", { tags: ["card.paste"] }, async () => {
  const { app, parent } = makePlainHost();
  const { Component } = await import("obsidian");
  const { createFields, Writings } = await import("../../../src/ui/rich-field/index.ts");
  const { FakeClock, MemoryDraftStore } = await import("./test-standins.ts");
  const marker = Facet.define<string, readonly string[]>({ combine: v => v });

  const owner = new Component();
  owner.load();
  const writings = new Writings(new MemoryDraftStore(), new FakeClock());
  const factory = createFields({
    triggers: [],
    writings,
    pasting: marker.of("orbit.pasting"),
  });

  const field = factory.field({ app: app as never, owner }, parent as never, { label: "Field" });
  assert.equal(field.kind, "plain");
  assert.deepEqual(field.view.state.facet(marker), ["orbit.pasting"]);

  owner.unload();
});

test("plain [[ link completion stays under 4 ms on 10,000 notes and calls fileToLinktext only on accept", () => {
  capturedSources.length = 0;
  const { app, parent } = makePlainHost();
  const files = Array.from({ length: 10_000 }, (_, i) => {
    const basename = i === 9_999 ? "Harbour Ledger" : `Note-${String(i).padStart(5, "0")}`;
    const folder = i % 2 === 0 ? "Notes" : "Projects";
    return {
      basename,
      path: `${folder}/${basename}.md`,
      extension: "md",
      parent: { path: folder },
    };
  });
  const handlers = new Map<string, Set<(...args: unknown[]) => void>>();
  let offrefCalls = 0;
  (app.vault as Record<string, unknown>)["getMarkdownFiles"] = () => files;
  (app.vault as Record<string, unknown>)["on"] = (name: string, cb: (...args: unknown[]) => void) => {
    let set = handlers.get(name);
    if (!set) handlers.set(name, (set = new Set()));
    set.add(cb);
    return { name, cb };
  };
  (app.vault as Record<string, unknown>)["offref"] = (ref: { name: string; cb: (...args: unknown[]) => void }) => {
    offrefCalls++;
    handlers.get(ref.name)?.delete(ref.cb);
  };
  let linktextCalls = 0;
  (app as Record<string, unknown>)["metadataCache"] = {
    fileToLinktext(file: { path: string; basename: string }, _source: string) {
      linktextCalls++;
      return file.basename;
    },
  };

  const core = plainCore(
    app as never,
    parent as never,
    {
      parent: parent as never,
      shape: "short",
      text: "",
      hint: [],
      enterSends: false,
      sends: false,
      note: () => "Notes/Current.md",
      onChange() {},
      onSubmit: () => false,
      onEscape: () => false,
    },
    [],
  );

  const linkSource = capturedSources.at(-1)?.[0];
  assert.ok(linkSource);

  const query = (text: string) => {
    const state = EditorState.create({ doc: text });
    const pos = text.length;
    return linkSource({
      state,
      pos,
      matchBefore(re: RegExp) {
        const match = re.exec(text);
        return match ? { from: match.index, to: pos, text: match[0] } : null;
      },
    }) as {
      from: number;
      filter?: boolean;
      options: Array<{ label: string; detail?: string; apply: unknown }>;
    } | null;
  };

  const queries = ["[[", "[[h", "[[ha", "[[harb", "[[harbour", "[[zzzz-none"];
  const timings: number[] = [];
  let harbourResult: ReturnType<typeof query> = null;
  for (const q of queries) {
    const t0 = performance.now();
    const res = query(q);
    timings.push(performance.now() - t0);
    assert.ok(res);
    assert.equal(res.filter, false, "plain link completion should pre-filter and cap candidates");
    assert.ok(res.options.length <= 50, `expected <= 50 options for ${q}, got ${res.options.length}`);
    if (q === "[[harb") harbourResult = res;
  }

  assert.equal(linktextCalls, 0, "typing after [[ must never call fileToLinktext eagerly");
  const worstMs = Math.max(...timings.slice(1));
  assert.ok(worstMs < 4, `keystroke after [[ took ${worstMs.toFixed(2)} ms (limit 4 ms), timings=${JSON.stringify(timings.map(t => +t.toFixed(2)))}`);

  assert.ok(harbourResult);
  const picked = harbourResult.options.find(o => o.label === "Harbour Ledger");
  assert.ok(picked, "tail note at index 9999 must be found");
  assert.equal(typeof picked.apply, "function", "apply must resolve linktext lazily on accept");

  core.view.dispatch({ changes: { from: 0, insert: "See [[harb" } });
  (picked.apply as (view: unknown, comp: unknown, from: number, to: number) => void)(core.view, picked, 6, 10);
  assert.equal(linktextCalls, 1, "fileToLinktext must run exactly once when a note is chosen");
  assert.equal(core.text, "See [[Harbour Ledger]]");

  const added = { basename: "Zebra Bay", path: "Notes/Zebra Bay.md", extension: "md", parent: { path: "Notes" } };
  files.push(added);
  for (const cb of handlers.get("create") ?? []) cb(added);
  const afterCreate = query("[[zebra");
  assert.ok(afterCreate?.options.some(o => o.label === "Zebra Bay"), "newly created note must appear in cached index");

  core.close();
  assert.ok(offrefCalls >= 3, "closing plain field must unregister vault listeners");
});

test("plain [[ link completion puts recently opened and recently modified notes first, deprioritizes current note, and ranks exact > prefix > contains > path", { tags: ["editor.insert-menu"] }, () => {
  capturedSources.length = 0;
  const { app, parent } = makePlainHost();
  const mkFile = (path: string, mtime: number) => {
    const slash = path.lastIndexOf("/");
    const folder = slash >= 0 ? path.slice(0, slash) : "";
    const name = slash >= 0 ? path.slice(slash + 1) : path;
    const basename = name.endsWith(".md") ? name.slice(0, -3) : name;
    return { basename, path, extension: "md", parent: folder ? { path: folder } : null, stat: { ctime: 0, mtime, size: 1 } };
  };
  const files = [
    mkFile("Notes/Current.md", 500),
    mkFile("Archive/Old.md", 10),
    mkFile("Notes/Harbour Notes.md", 200),
    mkFile("Notes/Harbour.md", 100),
    mkFile("Projects/My Harbour Plan.md", 300),
    mkFile("Harbour/Budget.md", 400),
    mkFile("Notes/Tide.md", 250),
  ];
  (app.vault as Record<string, unknown>)["getMarkdownFiles"] = () => files;
  (app.workspace as Record<string, unknown>)["getLastOpenFiles"] = () => ["Notes/Current.md", "Notes/Tide.md", "Archive/Old.md"];
  (app as Record<string, unknown>)["metadataCache"] = { fileToLinktext: (f: { basename: string }) => f.basename };

  const core = plainCore(
    app as never,
    parent as never,
    {
      parent: parent as never,
      shape: "short",
      text: "",
      hint: [],
      enterSends: false,
      sends: false,
      note: () => "Notes/Current.md",
      onChange() {},
      onSubmit: () => false,
      onEscape: () => false,
    },
    [],
  );

  const linkSource = capturedSources.at(-1)?.[0];
  assert.ok(linkSource);
  const query = (text: string) =>
    linkSource({
      state: EditorState.create({ doc: text }),
      pos: text.length,
      matchBefore(re: RegExp) {
        const match = re.exec(text);
        return match ? { from: match.index, to: text.length, text: match[0] } : null;
      },
    }) as { options: Array<{ label: string; detail?: string }> } | null;

  const empty = query("[[")!.options.map(o => o.label);
  assert.deepEqual(empty.slice(0, 3), ["Tide", "Old", "Budget"]);
  assert.equal(empty.at(-1), "Current");

  const ranked = query("[[harbour")!.options.map(o => o.label);
  assert.deepEqual(ranked, ["Harbour", "Harbour Notes", "My Harbour Plan", "Budget"]);

  core.close();
});

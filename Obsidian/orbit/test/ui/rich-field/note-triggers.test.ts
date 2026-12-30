import assert from "node:assert/strict";
import { test } from "node:test";
import { history, undo } from "@codemirror/commands";
import { EditorState, Text, type Extension } from "@codemirror/state";
import { StreamLanguage } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import type { EditorView } from "@codemirror/view";
import type { App, Editor } from "obsidian";
import { domHost } from "../dom-host.ts";
import { installObsidianStub } from "./obsidian-stub.ts";
import type { EditorCommand, InternalApp, SuggestList } from "../../../src/ui/rich-field/internals.ts";
import type { Picked, Trigger } from "../../../src/ui/rich-field/types.ts";

installObsidianStub();
const { EditorCalls } = await import("../../../src/ui/rich-field/editor-calls.ts");

const { editorInfoField } = await import("../../../src/ui/rich-field/internals.ts");
const { choose, opened, readTriggerPrefix, textCommands, Triggers } = await import("../../../src/ui/rich-field/triggers.ts");
const { addPicks, picked, picksOf, pickStands } = await import("../../../src/ui/rich-field/picks.ts");

function makeFakeView(docText: string, head: number, notePath = "Note.md", language: Extension = []) {
  let charsRead = 0;
  let state = EditorState.create({
    doc: docText,
    selection: { anchor: head },
    extensions: [
      history(),
      language,
      picked,
      editorInfoField.init(() => ({ file: { path: notePath } }) as never),
    ],
  });
  const wrapDoc = (doc: Text): Text =>
    new Proxy(doc, {
      get(target, prop, receiver) {
        if (prop === "sliceString") {
          return (from: number, to?: number, lineSep?: string) => {
            const out = target.sliceString(from, to, lineSep);
            charsRead += out.length;
            return out;
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  const dom = {
    isConnected: true,
    contains: (other: unknown) => other === dom,
    ownerDocument: null,
  } as unknown as HTMLElement;
  const view = {
    dom,
    get state() {
      const current = state;
      return new Proxy(current, {
        get(target, prop, receiver) {
          if (prop === "doc") return wrapDoc(target.doc);
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    },
    dispatch(spec: Parameters<EditorState["update"]>[0]) {
      state = state.update(spec).state;
    },
  } as unknown as EditorView;
  const editor = {
    cm: view,
    getLine(line: number) {
      const text = state.doc.line(line + 1).text;
      charsRead += text.length;
      return text;
    },
  } as unknown as Editor;
  return {
    view,
    editor,
    getState: () => state,
    getCharsRead: () => charsRead,
    resetCharsRead: () => {
      charsRead = 0;
    },
  };
}

test("only an explicit orbit-fence trigger sees the block and may replace the current line prefix", { tags: ["editor.insert-menu"] }, async () => {
  const code = StreamLanguage.define({
    token(stream) { stream.skipToEnd(); return "codeblock"; },
    tokenTable: { codeblock: tags.monospace },
  });
  const list = new Triggers({ workspace: {} } as App);
  const requests: string[][] = [];
  list.add({ id: "ordinary", opens: "@", find() { assert.fail("ordinary menu in a code block"); }, show() {}, text: () => "" });
  list.add({
    id: "block", opens: "", where: ["orbit-fence"],
    async find({ query, where, fence }) { requests.push([where, fence!, query]); return ["type: bars"]; },
    show() {}, text: () => "type: bars",
  });
  const cursor = { line: 2, ch: 7 };
  for (const marker of ["~~~orbit", "````orbit"]) {
    const prefix = marker + "\nchart: Sales\ntype: b";
    const fake = makeFakeView(prefix + "\n" + marker.slice(0, -5), prefix.length, "N.md", code);
    const opened = list.onTrigger(cursor, fake.editor);
    assert.deepEqual(opened?.start, { line: 2, ch: 0 });
    const row = (await list.getSuggestions())[0]!;
    if (marker.startsWith("~")) fake.view.dispatch({ changes: { from: 3, to: 8, insert: "other" } });
    const before = fake.getState().doc.toString();
    list.selectSuggestion(row);
    assert.equal(fake.getState().doc.toString(), marker.startsWith("~") ? before : before.replace("type: b", "type: bars"));
  }
  const changed = "~~~orbit\nchart: Sales\ntype: b";
  const stale = makeFakeView(changed, changed.length, "N.md", code);
  assert.ok(list.onTrigger(cursor, stale.editor));
  const oldRow = (await list.getSuggestions())[0]!;
  stale.view.dispatch({ changes: { from: changed.length - 1, to: changed.length, insert: "x" } });
  list.selectSuggestion(oldRow, { button: 0 } as MouseEvent);
  assert.equal(stale.getState().doc.toString(), changed.slice(0, -1) + "x");
  for (const prefix of ["~~~other\nchart: Sales\n@a", "~~~orbit\n~~~\n@a", "~~~orbit\nchart: Sales\n~~~", "~~~orbit\n" + "x".repeat(9000) + "\n@a"]) {
    const fake = makeFakeView(prefix, prefix.length, "N.md", code);
    assert.ok(!list.onTrigger({ line: 2, ch: 2 }, fake.editor));
  }
  assert.deepEqual(requests, Array(3).fill(["orbit-fence", "chart: Sales\n", "type: b"]));
  list.close();
});

for (const place of ["canvas", "cell", "frontmatter"] as const) {
  test(`no hidden waiting action or block command in ${place}`, { tags: ["editor.insert-menu"] }, () => {
    const opens = place === "frontmatter" ? "/" : "@";
    const yaml = StreamLanguage.define({
      token(stream) { stream.skipToEnd(); return "frontmatter"; },
      tokenTable: { frontmatter: tags.meta },
    });
    const fake = makeFakeView(opens, 1, place === "canvas" ? "" : "N.md", place === "frontmatter" ? yaml : []);
    if (place === "cell") Object.assign(fake.editor, { inTableCell: true });
    const list = new Triggers({ workspace: {} } as App);
    let searches = 0;
    list.add({
      id: "test.menu", opens, find() { searches++; return ["row"]; }, show() {}, text: () => "row",
      ...(opens === "@" ? { waiting: () => ({ label: "Ask" }) } : {}),
    });
    assert.ok(!list.onTrigger({ line: 0, ch: 1 }, fake.editor));
    assert.equal(searches, 0);
    list.close();
  });
}

test("fast Enter replaces through the live caret, but a stale menu cannot erase other text", { tags: ["editor.insert-menu"] }, async () => {
  const chosen: string[] = [];
  for (const action of ["type", "jump", "replace"]) {
    const fake = makeFakeView("Ask @a later", 6);
    const list = new Triggers({ workspace: {} } as App);
    list.add({
      id: "mention.at", opens: "@", blanks: true, find: () => ["Al"], show() {}, text: () => "@Al ",
      value: () => "Al", chosen: (_, { asking }) => { chosen.push(asking.query); },
    });
    assert.ok(list.onTrigger({ line: 0, ch: 6 }, fake.editor));
    const row = (await list.getSuggestions())[0]!;
    if (action === "type") fake.view.dispatch({ changes: { from: 6, insert: "l" }, selection: { anchor: 7 } });
    if (action === "jump") fake.view.dispatch({ selection: { anchor: 12 } });
    if (action === "replace") fake.view.dispatch({ changes: { from: 4, to: 5, insert: "#" } });
    const before = fake.getState().doc.toString();
    list.selectSuggestion(row);
    assert.equal(fake.getState().doc.toString(), action === "type" ? "Ask @Al  later" : before);
    assert.equal(picksOf(fake.getState()).length, action === "type" ? 1 : 0);
  }
  assert.deepEqual(chosen, ["al"]);
});

for (const [how, suffix, expected] of [
  ["Enter", "a", "@Alan Wu "],
  ["pending input", "a", "@Alan Wu "],
  ["Enter", "x", "@Alx"],
  ["late", "a", "@Ala"],
  ["Mod+Enter", "a", "@Alan Wu "],
  ["click", "a", "@AlphainO "],
] as const) {
  test(`${how} on stale suggestions after typing @Al${suffix} selects only the intended row`, { tags: ["editor.insert-menu"] }, async () => {
    const fake = makeFakeView("@Al", 3);
    const list = new Triggers({ workspace: {} } as App);
    const calls: string[] = [];
    const chosen: string[] = [];
    list.add<string>({
      id: "mention.at", opens: "@", now: "Ask",
      find({ query }) {
        calls.push(query);
        if (query === "Al") return ["AlphainO", "Alan Wu"];
        if (how === "late") return Promise.resolve(["Alan Wu"]);
        return { items: query === "Ala" ? ["Alan Wu"] : [], more: Promise.resolve([]) };
      },
      show() {}, text: name => "@" + name + " ", value: name => name,
      chosen: name => { chosen.push(name); },
    });
    assert.ok(list.onTrigger({ line: 0, ch: 3 }, fake.editor));
    const rows = await list.getSuggestions();
    (list as unknown as SuggestList).suggestions!.setSuggestions!(rows);
    const type = () => fake.view.dispatch({ changes: { from: 3, insert: suffix }, selection: { anchor: 4 } });
    if (how === "pending input") Object.assign(fake.view, { observer: { forceFlush: type } });
    else type();
    if (how === "late") list.onTrigger({ line: 0, ch: 4 }, fake.editor);
    if (how === "Mod+Enter") {
      const keys = (list.scope as unknown as { keys: { key: string; modifiers: string[]; func(e: unknown): unknown }[] }).keys;
      keys.find(k => k.key === "Enter" && k.modifiers.includes("Mod"))!.func({ key: "Enter" });
    } else {
      list.selectSuggestion(rows[0]!, how === "click" ? { type: "click", button: 0 } as MouseEvent : { key: "Enter" } as KeyboardEvent);
    }
    await Promise.resolve();
    assert.equal(fake.getState().doc.toString(), expected);
    assert.deepEqual(chosen, expected.endsWith(" ") ? [expected.slice(1, -1)] : []);
    assert.equal(calls.at(-1), how === "click" ? "Al" : "Al" + suffix);
  });
}

test("a failing find leaves the next trigger on the same character available", { tags: ["editor.insert-menu"] }, () => {
  const fake = makeFakeView("@", 1);
  const faults: string[] = [];
  const list = new Triggers({ workspace: {} } as App, new EditorCalls(where => faults.push(where)));
  const good = { id: "mention.at", opens: "@", find: () => ["Ada"], show() {}, text: () => "@Ada" };
  list.add({ ...good, id: "bad.at", find() { throw Error("find"); } });
  list.add(good);
  for (let i = 0; i < 2; i++) {
    assert.ok(list.onTrigger({ line: 0, ch: 1 }, fake.editor));
    assert.equal((list.getSuggestions() as { item: string }[])[0]?.item, "Ada");
  }
  assert.deepEqual(faults, ["bad.at.find"]);
  list.close();
});

test("an async find that yields nothing leaves the next trigger on the same character available", { tags: ["editor.insert-menu"] }, async () => {
  const fake = makeFakeView("/chart", 6);
  const list = new Triggers({ workspace: {} } as App);
  const calls: string[] = [];
  list.add({ id: "decision.slash", opens: "/", async find() { calls.push("decision.slash"); return []; }, show() {}, text: () => "" });
  list.add({ id: "genui.insert", opens: "/", async find() { calls.push("genui.insert"); return ["chart"]; }, show() {}, text: item => item });
  assert.ok(list.onTrigger({ line: 0, ch: 6 }, fake.editor));
  const rows = await list.getSuggestions() as { trigger: { id: string }; item: string; query: string }[];
  assert.deepEqual(rows.map(row => [row.trigger.id, row.item, row.query]), [["genui.insert", "chart", "chart"]]);
  assert.deepEqual(calls, ["decision.slash", "genui.insert"]);
  list.close();
});

test(
  "slash textCommands opens in notes as well as fields and allows only safe text-insert commands",
  { tags: ["editor.insert-menu"] },
  () => {
    const mk = (id: string, name: string): EditorCommand => ({
      id,
      name,
      editorCallback: () => {},
    });
    const app = {
      commands: {
        editorCommands: {
          "editor:insert-table": mk("editor:insert-table", "Insert table"),
          "editor:insert-callout": mk("editor:insert-callout", "Insert callout"),
          "editor:toggle-bold": mk("editor:toggle-bold", "Toggle bold"),
          "app:delete-file": mk("app:delete-file", "Delete current file"),
          "command-palette:open": mk("command-palette:open", "Open command palette"),
        },
      },
    } as unknown as InternalApp;

    const slash = textCommands(app);
    const hit = opened([slash as Trigger], "Hello /", "note");
    assert.ok(hit, "/ must open in notes");
    assert.equal(hit.trigger.id, "editor.text");

    const found = slash.find({
      query: "",
      note: "Note.md",
      where: "note",
      sends: false,
      inside: [],
      signal: new AbortController().signal,
    });
    assert.ok(Array.isArray(found));
    const ids = found.map(c => c.id);
    assert.ok(ids.includes("editor:insert-table"));
    assert.ok(ids.includes("editor:insert-callout"));
    assert.equal(ids.includes("app:delete-file"), false);
    assert.equal(ids.includes("command-palette:open"), false);

    const searchDelete = slash.find({
      query: "delete",
      note: "Note.md",
      where: "note",
      sends: false,
      inside: [],
      signal: new AbortController().signal,
    });
    assert.ok(Array.isArray(searchDelete));
    assert.equal(searchDelete.some(c => c.id === "app:delete-file"), false);
  },
);

test(
  "triggering on a 1 MB note (both multi-line and single-line) reads at most 80 characters, never from start of note",
  { tags: ["editor.insert-menu"] },
  () => {
    const atTrigger: Trigger<string> = {
      id: "mention.at",
      opens: "@",
      notAfter: /[A-Za-z0-9_@/\\.+-]/,
      blanks: true,
      find: ({ query }) => ["AlphainO"].filter(name => name.toLowerCase().startsWith(query.toLowerCase())),
      show: () => {},
      text: name => `@${name} `,
      value: name => name,
    };

    const bigMultiLine = "a".repeat(100) + "\n".repeat(1) + ("word ".repeat(20) + "\n").repeat(10_000) + "请 @Al";
    assert.ok(bigMultiLine.length > 1_000_000);
    const multi = makeFakeView(bigMultiLine, bigMultiLine.length);
    const appMulti = {
      workspace: {
        activeEditor: {
          editor: multi.editor,
          file: { path: "Big.md" },
        },
      },
    } as unknown as App;
    const triggersMulti = new Triggers(appMulti);
    triggersMulti.add(atTrigger);
    const lineNum = multi.getState().doc.lines - 1;
    const ch = multi.getState().doc.line(lineNum + 1).length;
    multi.resetCharsRead();
    const infoMulti = triggersMulti.onTrigger({ line: lineNum, ch }, multi.editor);
    assert.ok(infoMulti);
    assert.equal(infoMulti.query, "Al");
    assert.ok(multi.getCharsRead() <= 80, `multi-line 1 MB note read ${multi.getCharsRead()} chars`);

    const bigSingleLine = "x".repeat(1_000_000) + " @Al";
    const single = makeFakeView(bigSingleLine, bigSingleLine.length);
    const appSingle = {
      workspace: {
        activeEditor: {
          editor: single.editor,
          file: { path: "Single.md" },
        },
      },
    } as unknown as App;
    const triggersSingle = new Triggers(appSingle);
    triggersSingle.add(atTrigger);
    single.resetCharsRead();
    const infoSingle = triggersSingle.onTrigger({ line: 0, ch: bigSingleLine.length }, single.editor);
    assert.ok(infoSingle);
    assert.equal(infoSingle.query, "Al");
    assert.ok(single.getCharsRead() <= 80, `single-line 1 MB note read ${single.getCharsRead()} chars`);
  },
);

test(
  "progressive find() shows immediate rows now and appends later batches behind without moving the marked row",
  { tags: ["editor.insert-menu"] },
  async () => {
    let releaseBatch1!: (rows: readonly string[]) => void;
    let releaseBatch2!: (rows: readonly string[]) => void;
    const batch1 = new Promise<readonly string[]>(resolve => {
      releaseBatch1 = resolve;
    });
    const batch2 = new Promise<readonly string[]>(resolve => {
      releaseBatch2 = resolve;
    });

    const progressive: Trigger<string> = {
      id: "mention.at",
      opens: "@",
      blanks: true,
      find() {
        async function* stream() {
          yield await batch1;
          yield await batch2;
        }
        return {
          items: ["AlphainO", "Beta"],
          more: stream(),
        };
      },
      show: () => {},
      text: item => `@${item} `,
      value: item => item,
    };

    const fake = makeFakeView("Hello @", 7);
    const app = {
      workspace: {
        activeEditor: {
          editor: fake.editor,
          file: { path: "Note.md" },
        },
      },
    } as unknown as App;
    const triggers = new Triggers(app);
    triggers.add(progressive);

    const triggered = triggers.onTrigger({ line: 0, ch: 7 }, fake.editor);
    assert.ok(triggered);
    const immediate = triggers.getSuggestions();
    assert.ok(Array.isArray(immediate), "immediate items must be returned synchronously");
    assert.deepEqual(
      immediate.map(r => r.item),
      ["AlphainO", "Beta"],
    );

    const list = triggers as unknown as SuggestList;
    list.suggestions!.setSuggestions!(immediate);
    list.suggestions!.setSelectedItem!(1);
    assert.equal(list.suggestions!.selectedItem, 1);

    releaseBatch1(["Note A", "Note B"]);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(
      (list.suggestions!.values as { item: string }[]).map(r => r.item),
      ["AlphainO", "Beta", "Note A", "Note B"],
    );
    assert.equal(list.suggestions!.selectedItem, 1, "marked row must not move when late rows arrive");

    releaseBatch2(["Heading 1"]);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(
      (list.suggestions!.values as { item: string }[]).map(r => r.item),
      ["AlphainO", "Beta", "Note A", "Note B", "Heading 1"],
    );
    assert.equal(list.suggestions!.selectedItem, 1, "marked row must stay fixed across multiple batches");
    assert.ok((list.suggestions!.values as { query: string }[]).every(row => row.query === ""));

    triggers.close();
  },
);

for (const end of ["pointercancel", "pointerup", "blur"] as const) test(`the next search stays still during a press and resumes in order after ${end}`, { tags: ["editor.insert-menu"] }, async t => {
  const dom = domHost(), fake = makeFakeView("@Al", 3), list = new Triggers({ workspace: {} } as App);
  t.after(() => { list.dispose(); dom.dispose(); });
  const menu = dom.win.document.createElement("div"), target = dom.win.document.createElement("div");
  target.className = "suggestion-item";
  menu.appendChild(target);
  dom.win.document.body.appendChild(menu);
  Object.assign(list, { suggestEl: menu });
  const suggestions = (list as unknown as SuggestList).suggestions!;
  const shown = () => (suggestions.values as { item: string }[]).map(row => row.item);
  const pointer = (type: string, pointerId = 1) => target.dispatchEvent(new dom.win.PointerEvent(type, {
    pointerId, isPrimary: true, button: 0, bubbles: true,
  }));
  const late = Promise.withResolvers<readonly string[]>(), pending = end === "blur";
  list.add<string>({
    id: "mention.at", opens: "@",
    find: ({ query }) => query === "Al" ? ["Alice", "AlphainO"] : pending ? late.promise : { items: ["Alan"], more: late.promise },
    show() {}, text: name => "@" + name,
  });
  assert.ok(list.onTrigger({ line: 0, ch: 3 }, fake.editor));
  suggestions.setSuggestions!(await list.getSuggestions());
  suggestions.setSelectedItem!(1);
  if (!pending) pointer("pointerdown");
  fake.view.dispatch({ changes: { from: 3, insert: "a" }, selection: { anchor: 4 } });
  assert.ok(list.onTrigger({ line: 0, ch: 4 }, fake.editor));
  const update = Promise.resolve(list.getSuggestions()).then(rows => suggestions.setSuggestions!(rows));
  if (pending) pointer("pointerdown");
  late.resolve(pending ? ["Alan", "Alana"] : ["Alana"]);
  pointer("pointercancel", 2);
  await new Promise<void>(done => queueMicrotask(done));
  assert.deepEqual(shown(), ["Alice", "AlphainO"]);
  assert.equal(suggestions.selectedItem, 1);
  if (end === "blur") dom.win.dispatchEvent(new dom.win.Event("blur"));
  else pointer(end);
  if (end === "pointerup") {
    await Promise.resolve();
    assert.deepEqual(shown(), ["Alice", "AlphainO"], "pointerup still precedes the native click");
    dom.flushFrames();
  }
  await update;
  await Promise.resolve();
  assert.deepEqual(shown(), ["Alan", "Alana"]);
  assert.equal(fake.getState().doc.toString(), "@Ala");
});

test(
  "Space never chooses in the list, choosing never starts anybody, and Mod+Enter without trigger.now only closes",
  { tags: ["editor.insert-menu", "editor.submit-keys"] },
  () => {
    const chosenCalls: { item: string; now: boolean; pick?: Picked }[] = [];
    const at: Trigger<string> = {
      id: "mention.at",
      opens: "@",
      blanks: true,
      find: ({ query }) => ["AlphainO"].filter(x => x.toLowerCase().startsWith(query.toLowerCase())),
      show: () => {},
      text: item => `@${item} `,
      value: item => item,
      chosen: (item, choice) => chosenCalls.push({ item, now: choice.now, ...(choice.pick ? { pick: choice.pick } : {}) }),
    };

    const fake = makeFakeView("Ask @Al", 7);
    const app = {
      workspace: {
        activeEditor: { editor: fake.editor, file: { path: "Note.md" } },
      },
    } as unknown as App;
    const triggers = new Triggers(app);
    triggers.add(at);

    const scopeKeys = (triggers.scope as unknown as { keys: { modifiers: string[]; key: string; func: (e: unknown) => unknown }[] }).keys;
    assert.equal(scopeKeys.some(k => k.key === " " || k.key === "Space"), false, "Space must never be bound to choose");

    assert.equal(triggers.hasOpenList(), false);
    triggers.onTrigger({ line: 0, ch: 7 }, fake.editor);
    assert.equal(triggers.hasOpenList(), true);
    const rows = triggers.getSuggestions() as { trigger: Trigger; item: string }[];
    (triggers as unknown as SuggestList).suggestions!.setSuggestions!(rows);

    const modEnter = scopeKeys.find(k => k.key === "Enter" && k.modifiers.includes("Mod"));
    assert.ok(modEnter);
    const modRes = modEnter.func({ isComposing: false, keyCode: 13 });
    assert.equal(modRes, false, "Mod+Enter in a note without trigger.now must consume the key and only close");
    assert.equal(triggers.hasOpenList(), false);
    assert.equal(chosenCalls.length, 0, "Mod+Enter in list without trigger.now must close without choosing or starting");
    assert.equal(fake.getState().doc.toString(), "Ask @Al");

    triggers.onTrigger({ line: 0, ch: 7 }, fake.editor);
    const rows2 = triggers.getSuggestions();
    assert.ok(Array.isArray(rows2));
    triggers.selectSuggestion(rows2[0]!);
    assert.equal(chosenCalls.length, 1);
    assert.equal(chosenCalls[0]?.now, false, "choosing in the list must never start anybody");
    assert.equal(fake.getState().doc.toString(), "Ask @AlphainO ");
    assert.equal(picksOf(fake.getState()).length, 1);
  },
);

test(
  "a name picked by hand as a link stands as a pick, while pasting the exact same link produces zero picks",
  { tags: ["editor.insert-menu", "editor.live-field"] },
  () => {
    const linkText = "[@Sam](obsidian://orbit?agent=sam%2Falphaino)";
    const at: Trigger<string> = {
      id: "mention.at",
      opens: "@",
      find: () => ["Sam"],
      show: () => {},
      text: () => `${linkText} `,
      value: () => JSON.stringify({ target: { to: "agent", person: "sam", agent: "alphaino" } }),
    };

    const fake = makeFakeView("请@Sa", 4);
    choose(
      fake.view,
      { trigger: at as Trigger, item: "Sam" },
      { query: "Sa", note: "Note.md", where: "note", sends: false, inside: [], signal: new AbortController().signal },
      1,
      4,
    );
    assert.equal(fake.getState().doc.toString(), `请${linkText} `);
    assert.equal(picksOf(fake.getState()).length, 1, "hand-picked link must be tracked as a Picked");
    assert.equal(picksOf(fake.getState())[0]?.text, linkText);

    fake.view.dispatch({ changes: { from: 0, insert: "word " }, userEvent: "input.type" });
    assert.equal(picksOf(fake.getState()).length, 1, "link pick remains valid with surrounding text");

    assert.equal(
      pickStands(Text.of([`请${linkText}看`]), {
        id: "p-link",
        trigger: "mention.at",
        value: "agent:sam",
        text: linkText,
        from: 1,
        to: 1 + linkText.length,
      }),
      true,
      "hand-picked link stands between CJK characters",
    );

    const pasted = makeFakeView("", 0);
    pasted.view.dispatch({
      changes: { from: 0, insert: linkText },
      userEvent: "input.paste",
    });
    assert.equal(pasted.getState().doc.toString(), linkText);
    assert.equal(picksOf(pasted.getState()).length, 0, "pasted link must never become a pick");

    const undoneState = fake.getState();
    const pick = picksOf(undoneState)[0]!;
    fake.view.dispatch({ changes: { from: pick.from, to: pick.to }, userEvent: "delete" });
    assert.equal(picksOf(fake.getState()).length, 0);
    undo({ state: fake.getState(), dispatch: tr => fake.view.dispatch(tr as never) });
    assert.equal(picksOf(fake.getState()).length, 1);
  },
);

test(
  "Triggers resolves a note pane in a popout or second split via editorInfoField when activeEditor differs",
  { tags: ["editor.insert-menu", "editor.live-field"] },
  () => {
    const at: Trigger<string> = {
      id: "mention.at",
      opens: "@",
      find: ({ note }) => [note],
      show: () => {},
      text: item => `@${item} `,
    };
    const pane1 = makeFakeView("Pane 1 text", 11, "First.md");
    const pane2 = makeFakeView("Popout @", 8, "Popout.md");
    const app = {
      workspace: {
        activeEditor: { editor: pane1.editor, file: { path: "First.md" } },
      },
    } as unknown as App;
    const triggers = new Triggers(app);
    triggers.add(at);

    const info = triggers.onTrigger({ line: 0, ch: 8 }, pane2.editor);
    assert.ok(info, "popout/second pane must open trigger list via editorInfoField");
    const rows = triggers.getSuggestions() as { item: string }[];
    assert.deepEqual(
      rows.map(r => r.item),
      ["Popout.md"],
      "Asking.note must come from the popout pane's own note, not activeEditor",
    );
  },
);

test(
  "readTriggerPrefix reads at most 80 chars on a 1 MB single-line note without calling lineAt, and wikilink picks stand beside text",
  { tags: ["editor.insert-menu", "editor.live-field"] },
  () => {
    const singleLine = "a".repeat(1_050_000) + " @Al";
    const doc = Text.of([singleLine]);
    let lineAtCalls = 0;
    let charsSliced = 0;
    const watchedDoc = new Proxy(doc, {
      get(target, prop, receiver) {
        if (prop === "lineAt") {
          return (...args: unknown[]) => {
            lineAtCalls++;
            return (target.lineAt as (...a: unknown[]) => unknown)(...args);
          };
        }
        if (prop === "sliceString") {
          return (from: number, to?: number) => {
            const res = target.sliceString(from, to);
            charsSliced += res.length;
            return res;
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as Text;

    const prefix = readTriggerPrefix(watchedDoc, doc.length);
    assert.equal(lineAtCalls, 0, "readTriggerPrefix must never call doc.lineAt");
    assert.ok(charsSliced <= 80, `expected <= 80 chars sliced on 1 MB single-line note, got ${charsSliced}`);
    assert.equal(prefix.endsWith(" @Al"), true);

    const infoOnly: Trigger<string> = {
      id: "mention.info",
      opens: "@",
      find: () => ["Notice"],
      show: () => {},
      text: () => "",
      value: () => undefined,
    };
    const infoFake = makeFakeView("@No", 3);
    choose(
      infoFake.view,
      { trigger: infoOnly as Trigger, item: "Notice" },
      { query: "No", note: "Note.md", where: "note", sends: false, inside: [], signal: new AbortController().signal },
      0,
      3,
    );
    assert.equal(picksOf(infoFake.getState()).length, 0, "Trigger.value returning undefined must make no pick");

    const wikilink = "[[Design Note]]";
    assert.equal(
      pickStands(Text.of([`请${wikilink}看`]), {
        id: "p-wiki",
        trigger: "mention.at",
        value: "note:design",
        text: wikilink,
        from: 1,
        to: 1 + wikilink.length,
      }),
      true,
      "hand-picked wikilink stands between CJK characters",
    );
  },
);

test(
  "progressive find with already-resolved more Promise delivers late rows after Obsidian applies initial rows without moving selection",
  { tags: ["editor.insert-menu"] },
  async () => {
    const at: Trigger<string> = {
      id: "mention.at",
      opens: "@",
      find: () => ({
        items: ["AlphainO", "林澈"],
        more: Promise.resolve(["LateResolvedNote"]),
      }),
      show: () => {},
      text: item => `@${item} `,
    };
    const fake = makeFakeView("@", 1);
    const app = {
      workspace: {
        activeEditor: { editor: fake.editor, file: { path: "Note.md" } },
      },
    } as unknown as App;
    const triggers = new Triggers(app);
    triggers.add(at);

    const suggestList = triggers as unknown as SuggestList;
    triggers.onTrigger({ line: 0, ch: 1 }, fake.editor);
    const initial = await Promise.resolve(triggers.getSuggestions());
    suggestList.suggestions!.setSuggestions!(initial as unknown[]);
    suggestList.suggestions!.setSelectedItem!(1, false);
    await new Promise(resolve => setTimeout(resolve, 10));

    const labels = (suggestList.suggestions!.values as { item: string }[]).map(r => r.item);
    assert.deepEqual(labels, ["AlphainO", "林澈", "LateResolvedNote"]);
    assert.equal(suggestList.suggestions!.selectedItem, 1);
    triggers.close();
  },
);

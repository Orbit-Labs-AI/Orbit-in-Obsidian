import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState } from "@codemirror/state";
import { installObsidianStub } from "./obsidian-stub.ts";
import type { EditorCommand, InternalApp } from "../../../src/ui/rich-field/internals.ts";
import type { Trigger } from "../../../src/ui/rich-field/types.ts";

installObsidianStub();

const { opened, openedAll, registeredTriggers, textCommands, Triggers } = await import(
  "../../../src/ui/rich-field/triggers.ts"
);
const {
  allowFieldCommand,
  attachFieldScope,
  canRunCommand,
  collectSafePaletteCommands,
  isSafePaletteCommand,
  isSafeSlashCommand,
  isSafeTextCommand,
  openTextCommandPalette,
  prependScopeHandler,
} = await import("../../../src/ui/rich-field/commands.ts");

function makeTrigger(partial: Partial<Trigger> & Pick<Trigger, "id" | "opens">): Trigger {
  return {
    find: () => [],
    show: () => {},
    text: () => undefined,
    ...partial,
  };
}

test("openedAll orders multiple triggers on one line by descending from, then longer opens, then registration order", () => {
  const slash = makeTrigger({ id: "editor.text", opens: "/", where: ["line", "short", "long"] });
  const mention = makeTrigger({ id: "mention.name", opens: "@", notAfter: /[A-Za-z0-9_@/\\.+-]/, blanks: true });
  const tilde = makeTrigger({ id: "atk.tilde", opens: "~" });
  const doubleColon = makeTrigger({ id: "emoji.double", opens: "::" });
  const singleColon = makeTrigger({ id: "emoji.single", opens: ":" });

  const slashThenAt = openedAll([slash, mention], "/中文@Al", "short");
  assert.deepEqual(
    slashThenAt.map(entry => entry.trigger.id),
    ["mention.name", "editor.text"],
  );
  assert.equal(slashThenAt[0]?.query, "Al");

  const parenAt = openedAll([slash, mention], "/dir(@Al", "short");
  assert.equal(parenAt[0]?.trigger.id, "mention.name");
  assert.equal(parenAt[0]?.query, "Al");

  const emailLike = openedAll([slash, mention], "/dir@Al", "short");
  assert.equal(emailLike.some(entry => entry.trigger.id === "mention.name"), false);

  const atThenSlash = openedAll([mention, slash], "@陈一 /", "short");
  assert.deepEqual(
    atThenSlash.map(entry => entry.trigger.id),
    ["editor.text", "mention.name"],
  );

  const atThenTilde = openedAll([slash, mention, tilde], "@AlphainO ~Be", "short");
  assert.deepEqual(
    atThenTilde.map(entry => entry.trigger.id),
    ["atk.tilde", "mention.name"],
  );
  assert.equal(opened([slash, mention, tilde], "@AlphainO ~Be", "short")?.trigger.id, "atk.tilde");

  const tieLength = openedAll([singleColon, doubleColon], "::sm", "short");
  assert.equal(tieLength[0]?.trigger.id, "emoji.double");
});

test("openedAll stays quiet inside open wikilinks and respects notAfter, blanks, where and length limits", () => {
  const slash = makeTrigger({ id: "editor.text", opens: "/", where: ["line", "short", "long"] });
  const mention = makeTrigger({ id: "mention.name", opens: "@", notAfter: /[A-Za-z0-9_@/\\.+-]/, blanks: true });

  assert.deepEqual(openedAll([slash, mention], "[[#Part 1 /", "short"), []);
  assert.deepEqual(openedAll([slash, mention], "[[note@al", "short"), []);
  assert.equal(opened([slash, mention], "[[note]] @al", "short")?.trigger.id, "mention.name");
  assert.equal(opened([mention], "mail@al", "short"), null);
  assert.equal(opened([mention], "请@al", "short")?.query, "al");
  assert.equal(opened([mention], "@Claude Co", "short")?.query, "Claude Co");
  assert.equal(opened([slash], "/two words", "short"), null);
  assert.equal(opened([slash], "/bold", "note"), null);
  assert.equal(opened([mention], `@${"a".repeat(61)}`, "short"), null);
});

test("command safety guards block command-palette:open, file/vault/plugin-mutating commands, and line block commands", () => {
  const mk = (id: string, extra: Partial<EditorCommand> = {}): EditorCommand => ({
    id,
    name: id,
    editorCallback: () => {},
    ...extra,
  });

  const dangerous = [
    mk("command-palette:open"),
    mk("bookmarks:bookmark-block"),
    mk("bookmarks:bookmark-heading"),
    mk("bases:insert"),
    mk("note-composer:extract-current-selection"),
    mk("templates:insert-template"),
    mk("templater-obsidian:insert-templater"),
    mk("quickadd:runQuickAdd"),
    mk("app:delete-file"),
    mk("file-explorer:move-file"),
    mk("workspace:close"),
    mk("editor:save-file"),
    mk("editor:download-attachments"),
    mk("editor:rename-heading"),
    mk("editor:toggle-source"),
    mk("editor:follow-link"),
    mk("editor:open-link-in-new-leaf"),
    mk("editor:context-menu"),
    mk("editor:focus"),
    mk("editor:focus-top"),
  ];
  for (const cmd of dangerous) {
    assert.equal(isSafeTextCommand(cmd, "short"), false, cmd.id);
    assert.equal(isSafeSlashCommand(cmd, "short"), false, cmd.id);
    assert.equal(isSafePaletteCommand(cmd, "short", true), false, cmd.id);
  }

  const noEditorCallback: EditorCommand = { id: "editor:toggle-bold", name: "Bold", checkCallback: () => true };
  assert.equal(isSafeTextCommand(noEditorCallback, "short"), false);

  assert.equal(isSafeTextCommand(mk("editor:toggle-bold"), "short"), true);
  assert.equal(isSafeTextCommand(mk("editor:toggle-bold"), "line"), true);
  assert.equal(isSafeSlashCommand(mk("editor:toggle-bold"), "line"), true);
  assert.equal(isSafeTextCommand(mk("editor:set-heading-2"), "short"), true);
  assert.equal(isSafeTextCommand(mk("editor:set-heading-2"), "line"), false);
  assert.equal(isSafeTextCommand(mk("editor:toggle-bullet-list"), "line"), false);
  assert.equal(isSafeTextCommand(mk("editor:insert-table"), "line"), false);
  assert.equal(isSafeSlashCommand(mk("editor:undo"), "short"), false);
  assert.equal(isSafeTextCommand(mk("editor:undo"), "short"), true);

  assert.equal(isSafeTextCommand(mk("adversary:adversary-shout"), "short"), false);
  assert.equal(isSafeSlashCommand(mk("adversary:adversary-shout"), "short"), false);
  assert.equal(isSafePaletteCommand(mk("adversary:adversary-shout"), "short", true), false);
  assert.equal(isSafeTextCommand(mk("adversary:stamp"), "short"), false);
  assert.equal(isSafeSlashCommand(mk("adversary:stamp"), "short"), false);
  assert.equal(isSafePaletteCommand(mk("adversary:stamp"), "short", true), false);

  const app = {} as never;
  const dispose = allowFieldCommand(app, {
    id: "orbit:insert-citation",
    shapes: ["short", "long"],
    slash: true,
  });
  const orbitCmd = mk("orbit:insert-citation");
  assert.equal(isSafeTextCommand(orbitCmd, "short", app), true);
  assert.equal(isSafeSlashCommand(orbitCmd, "short", app), true);
  assert.equal(isSafePaletteCommand(orbitCmd, "short", true, app), true);
  assert.equal(isSafeTextCommand(orbitCmd, "line", app), false);
  assert.equal(isSafeSlashCommand(orbitCmd, "line", app), false);
  dispose();
  assert.equal(isSafeTextCommand(orbitCmd, "short", app), false);
});

test("openTextCommandPalette closes on abort and never runs a chosen command after abort or failed restoreFocus", () => {
  const executed: string[] = [];
  const bold: EditorCommand = {
    id: "editor:toggle-bold",
    name: "Toggle bold",
    editorCallback: () => {},
    checkCallback: () => true,
  };
  const app = {
    commands: {
      commands: { "editor:toggle-bold": bold },
      editorCommands: { "editor:toggle-bold": bold },
      executeCommandById(id: string) {
        executed.push(id);
        return true;
      },
    },
  } as unknown as InternalApp;

  const aborted = new AbortController();
  aborted.abort();
  assert.equal(openTextCommandPalette(app, "short", null, () => true, aborted.signal), null);

  const stop = new AbortController();
  let restoredCount = 0;
  const modal = openTextCommandPalette(
    app,
    "short",
    null,
    () => {
      restoredCount++;
      return true;
    },
    stop.signal,
  ) as unknown as { isOpen: boolean; onChooseItem(item: EditorCommand): void } | null;
  assert.ok(modal);
  assert.equal(modal.isOpen, true);

  stop.abort();
  assert.equal(modal.isOpen, false);
  assert.equal(restoredCount, 0);
  modal.onChooseItem(bold);
  assert.deepEqual(executed, []);

  const stop2 = new AbortController();
  const modal2 = openTextCommandPalette(app, "short", null, () => false, stop2.signal) as unknown as {
    isOpen: boolean;
    onChooseItem(item: EditorCommand): void;
  };
  modal2.onChooseItem(bold);
  assert.deepEqual(executed, []);
  stop2.abort();

  const stop3 = new AbortController();
  const modal3 = openTextCommandPalette(app, "short", null, () => true, stop3.signal) as unknown as {
    isOpen: boolean;
    onChooseItem(item: EditorCommand): void;
  };
  modal3.onChooseItem(bold);
  assert.deepEqual(executed, ["editor:toggle-bold"]);
  stop3.abort();
});

test("collectSafePaletteCommands includes safe text and search commands and excludes file commands and throwing checks", () => {
  const editorCommands: Record<string, EditorCommand> = {
    "editor:toggle-bold": { id: "editor:toggle-bold", name: "Toggle bold", editorCallback: () => {}, checkCallback: () => true },
    "editor:set-heading-2": { id: "editor:set-heading-2", name: "Heading 2", editorCallback: () => {}, checkCallback: () => true },
    "command-palette:open": { id: "command-palette:open", name: "Open command palette", editorCallback: () => {}, checkCallback: () => true },
    "bookmarks:bookmark-block": { id: "bookmarks:bookmark-block", name: "Bookmark block", editorCheckCallback: () => true, checkCallback: () => true },
    "bases:insert": { id: "bases:insert", name: "Insert new base", editorCheckCallback: () => true, checkCallback: () => true },
    "broken:cmd": {
      id: "broken:cmd",
      name: "Throws",
      editorCallback: () => {},
      checkCallback: () => {
        throw new Error("boom");
      },
    },
    "disabled:cmd": { id: "disabled:cmd", name: "Disabled", editorCallback: () => {}, checkCallback: () => false },
  };
  const commands: Record<string, EditorCommand> = {
    ...editorCommands,
    "app:delete-file": { id: "app:delete-file", name: "Delete current file", checkCallback: () => true },
    "editor:open-search": { id: "editor:open-search", name: "Search current file", checkCallback: () => true },
  };
  const app = { commands: { commands, editorCommands } } as unknown as InternalApp;

  const shortIds = collectSafePaletteCommands(app, "short", true).map(cmd => cmd.id).sort();
  assert.deepEqual(shortIds, ["editor:open-search", "editor:set-heading-2", "editor:toggle-bold"]);

  const lineIds = collectSafePaletteCommands(app, "line", false).map(cmd => cmd.id).sort();
  assert.deepEqual(lineIds, ["editor:toggle-bold"]);

  assert.equal(canRunCommand(editorCommands["broken:cmd"]), false);
  assert.equal(canRunCommand(editorCommands["disabled:cmd"]), false);
});

test("attachFieldScope prepends an app.scope guard for open popovers, ignores other windows, and unregisters on leave", async () => {
  const { Scope } = await import("obsidian");
  const rootScope = new Scope();
  const baseHandler = rootScope.register(null, null, () => "base" as unknown as boolean);
  const pushed: unknown[] = [];
  const popped: unknown[] = [];
  const app = {
    scope: rootScope,
    keymap: {
      pushScope(s: unknown) {
        pushed.push(s);
      },
      popScope(s: unknown) {
        popped.push(s);
      },
    },
    commands: { commands: {}, editorCommands: {} },
    hotkeyManager: { getHotkeys: () => [], getDefaultHotkeys: () => [] },
  };
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const activeNode = {};
  const doc = { activeElement: activeNode, defaultView: null };
  const otherDoc = { activeElement: {} };
  const parent = {
    isConnected: true,
    ownerDocument: doc,
    contains: (node: unknown) => node === activeNode,
    addEventListener(type: string, fn: (ev: unknown) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
  };
  const view = { hasFocus: true, setTabFocusMode() {} };
  const stop = new AbortController();

  const handle = attachFieldScope(app as never, parent as never, view as never, {
    shape: "short",
    allowCommands: true,
    restoreFocus: () => true,
    signal: stop.signal,
  });
  handle.enter();

  const keys = (rootScope as unknown as { keys: Array<{ func: (ev: KeyboardEvent) => unknown }> }).keys;
  assert.equal(keys.length, 2);
  assert.equal(keys[1], baseHandler as unknown);
  assert.equal(keys[0]!.func({ target: { ownerDocument: doc } } as unknown as KeyboardEvent), true);
  assert.equal(keys[0]!.func({ target: { ownerDocument: otherDoc } } as unknown as KeyboardEvent), undefined);

  handle.leave();
  assert.equal(keys.length, 1);
  assert.equal(pushed.length, 1);
  assert.equal(popped.length, 1);

  handle.enter();
  assert.equal(keys.length, 2);
  stop.abort();
  assert.equal(keys.length, 1);

  const extra = new Scope();
  const first = extra.register([], "Escape", () => false);
  const prepended = prependScopeHandler(extra, null, null, () => true);
  const extraKeys = (extra as unknown as { keys: unknown[] }).keys;
  assert.equal(extraKeys[0], prepended);
  assert.equal(extraKeys[1], first);
});

test("field scope hotkeys and palette shortcut do not run while composing and run when not composing", { tags: ["editor.submit-keys"] }, async () => {
  const { Scope } = await import("obsidian");
  const executed: string[] = [];
  const bold: EditorCommand = {
    id: "editor:toggle-bold",
    name: "Toggle bold",
    editorCallback: () => {},
  };
  const pushed: Array<{ keys: Array<{ modifiers: string[] | null; key: string | null; func: (ev: KeyboardEvent) => unknown }> }> = [];
  const app = {
    scope: new Scope(),
    keymap: {
      pushScope(s: (typeof pushed)[number]) {
        pushed.push(s);
      },
      popScope() {},
    },
    commands: {
      commands: { "editor:toggle-bold": bold },
      editorCommands: { "editor:toggle-bold": bold },
      executeCommandById(id: string) {
        executed.push(id);
        return true;
      },
    },
    hotkeyManager: {
      getHotkeys: (id: string) => (id === "editor:toggle-bold" ? [{ modifiers: ["Mod"], key: "b" }] : undefined),
      getDefaultHotkeys: () => [],
    },
  };
  const doc = { activeElement: null, defaultView: null };
  const parent = {
    isConnected: true,
    ownerDocument: doc,
    contains: () => true,
    addEventListener() {},
  };
  const view = { hasFocus: true, composing: false, setTabFocusMode() {} };
  const stop = new AbortController();

  const handle = attachFieldScope(app as never, parent as never, view as never, {
    shape: "short",
    allowCommands: true,
    restoreFocus: () => true,
    signal: stop.signal,
  });
  handle.enter();

  const fieldScope = pushed[0]!;
  const boldHandler = fieldScope.keys.find(entry => entry.key === "b");
  assert.ok(boldHandler);

  assert.equal(boldHandler.func({ isComposing: true, keyCode: 66 } as KeyboardEvent), true);
  assert.equal(boldHandler.func({ isComposing: false, keyCode: 229 } as KeyboardEvent), true);
  view.composing = true;
  assert.equal(boldHandler.func({ isComposing: false, keyCode: 66 } as KeyboardEvent), true);
  assert.deepEqual(executed, []);

  view.composing = false;
  assert.equal(boldHandler.func({ isComposing: false, keyCode: 66 } as KeyboardEvent), false);
  assert.deepEqual(executed, ["editor:toggle-bold"]);
  stop.abort();
});

test("disposing an old suggestion cannot unregister the replacement fallback in the same app", () => {
  const app = { workspace: {} } as never;
  const old = new Triggers(app), current = new Triggers(app);
  current.add(makeTrigger({ id: "current", opens: "@" }));
  old.dispose();
  assert.deepEqual([...registeredTriggers(app)].map(one => one.id), ["current"]);
  current.dispose();
  assert.deepEqual([...registeredTriggers(app)], []);
});

test("Triggers aborts in-flight Asking.signal on close and on field unload, and registeredTriggers exposes active triggers", () => {
  const signals: AbortSignal[] = [];
  const fieldStop = new AbortController();
  const dom = { isConnected: true, contains: () => true };
  const cm = {
    dom,
    state: EditorState.create({ doc: "%x", selection: { anchor: 2 } }),
  };
  const editor = { cm, getLine: () => "%x" };
  const suggests: unknown[] = [];
  const app = {
    workspace: {
      activeEditor: {
        editor,
        orbitField: true,
        shape: "short",
        path: "",
        sends: false,
        signal: fieldStop.signal,
      },
      editorSuggest: { suggests },
    },
  } as never;

  const triggers = new Triggers(app);
  suggests.push(triggers);
  const slow: Trigger<string> = {
    id: "test.slow",
    opens: "%",
    find: ({ signal }) => {
      signals.push(signal);
      return new Promise(() => {});
    },
    show: () => {},
    text: item => item,
  };
  triggers.add(slow);

  assert.deepEqual(
    [...registeredTriggers(app)].map(t => t.id),
    ["test.slow"],
  );

  const info1 = triggers.onTrigger({ line: 0, ch: 2 }, editor as never);
  assert.ok(info1);
  assert.equal(signals.length, 1);
  assert.equal(signals[0]!.aborted, false);
  triggers.close();
  assert.equal(signals[0]!.aborted, true);

  const info2 = triggers.onTrigger({ line: 0, ch: 2 }, editor as never);
  assert.ok(info2);
  assert.equal(signals.length, 2);
  assert.equal(signals[1]!.aborted, false);
  fieldStop.abort();
  assert.equal(signals[1]!.aborted, true);

  suggests.length = 0;
  assert.deepEqual([...registeredTriggers(app)], []);
});

test("textCommands ranks most likely command first: exact > prefix > word-start > fuzzy, preferring recent and common", { tags: ["editor.insert-menu"] }, () => {
  const executed: string[] = [];
  const mk = (id: string, name: string): EditorCommand => ({
    id,
    name,
    editorCallback: () => {},
  });
  const app = {
    commands: {
      editorCommands: {
        "editor:insert-wikilink": mk("editor:insert-wikilink", "Insert wikilink"),
        "editor:set-heading-2": mk("editor:set-heading-2", "Set heading 2"),
        "editor:set-heading-3": mk("editor:set-heading-3", "Set heading 3"),
        "editor:set-heading-6": mk("editor:set-heading-6", "Set heading 6"),
        "editor:insert-table": mk("editor:insert-table", "Insert table"),
        "editor:table-delete": mk("editor:table-delete", "Delete table"),
        "editor:insert-callout": mk("editor:insert-callout", "Insert callout"),
        "editor:toggle-bold": mk("editor:toggle-bold", "Toggle bold"),
        "editor:clear-formatting": mk("editor:clear-formatting", "Clear formatting"),
      },
      executeCommandById(id: string) {
        executed.push(id);
        return true;
      },
    },
  } as unknown as InternalApp;

  const slash = textCommands(app);
  const ask = (query: string, trigger = slash) =>
    trigger.find({
      query,
      note: "Note.md",
      where: "short",
      sends: false,
      inside: [],
      signal: new AbortController().signal,
    }) as readonly EditorCommand[];

  assert.equal(ask("table")[0]?.id, "editor:insert-table");
  assert.equal(ask("heading")[0]?.id, "editor:set-heading-2");
  assert.equal(ask("set heading 6")[0]?.id, "editor:set-heading-6");
  assert.equal(ask("delete")[0]?.id, "editor:table-delete");

  assert.equal(ask("")[0]?.id, "editor:insert-wikilink");
  const callout = ask("callout")[0]!;
  slash.chosen!(callout, {
    asking: { query: "callout", note: "Note.md", where: "short", sends: false, inside: [], signal: new AbortController().signal },
    view: {} as never,
    at: 0,
    now: false,
  });
  assert.deepEqual(executed, ["editor:insert-callout"]);
  assert.equal(ask("")[0]?.id, "editor:insert-callout");
  assert.equal(ask("insert")[0]?.id, "editor:insert-callout");
  assert.equal(ask("", textCommands(app))[0]?.id, "editor:insert-wikilink");
});

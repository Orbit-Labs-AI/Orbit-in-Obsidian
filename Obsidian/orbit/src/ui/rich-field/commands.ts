import { FuzzySuggestModal, Scope, type App, type Hotkey, type KeymapEventHandler, type Modifier } from "obsidian";
import type { EditorView } from "@codemirror/view";
import { isComposingKey } from "./core.ts";
import type { EditorCommand, InternalApp } from "./internals.ts";
import type { Shape } from "./types.ts";
import { detectLanguage, FIELD_WORDS, say } from "./words.ts";

export const FIRST_TEXT_COMMANDS: readonly string[] = [
  "insert-wikilink",
  "set-heading-2",
  "set-heading-3",
  "toggle-bullet-list",
  "toggle-numbered-list",
  "toggle-checklist-status",
  "toggle-blockquote",
  "insert-callout",
  "insert-table",
  "insert-codeblock",
  "insert-mathblock",
  "attach-file",
  "insert-horizontal-rule",
].map(id => `editor:${id}`);

export const INLINE_TEXT_COMMANDS: readonly string[] = [
  "insert-wikilink",
  "insert-link",
  "insert-tag",
  "toggle-bold",
  "toggle-italics",
  "toggle-strikethrough",
  "toggle-highlight",
  "toggle-code",
  "toggle-inline-math",
].map(id => `editor:${id}`);

const SEARCH_COMMANDS: readonly string[] = ["editor:open-search", "editor:open-search-replace"];

const UNSAFE_COMMAND =
  /^(bookmarks|bases|note-composer|command-palette|file-explorer|workspace|switcher|templates|templater-obsidian|quickadd|app|markdown|window|theme|graph|outline|backlink|outgoing-link|daily-notes|zk-prefixer|random-note|slides|audio-recorder|workspaces|file-recovery|publish|sync|webviewer):|^insert-template$|^editor:(save-file|download-attachments|rename-heading|toggle-source|toggle-fold-properties|toggle-line-numbers|toggle-readable-line-length|toggle-spellcheck|configure-toolbar|toggle-keyboard|focus($|-)|follow-link|open-link-in-|context-menu)/;

const BLOCK_COMMAND =
  /^editor:(set-heading|toggle-bullet-list|toggle-numbered-list|toggle-checklist-status|cycle-list-checklist|toggle-blockquote|insert-callout|insert-codeblock|insert-horizontal-rule|insert-mathblock|insert-table|insert-footnote|indent-list|unindent-list|table-)/;

const NOT_SLASH_MENU =
  /^editor:(fold|unfold|toggle-fold|add-cursor|select|swap|delete-paragraph|undo|redo|copy|cut|paste|move-caret|go-start|go-end|indent-list|unindent-list)/;

export function isSafeTextCommand(command: EditorCommand | undefined, shape: Shape): command is EditorCommand {
  if (!command || (!command.editorCallback && !command.editorCheckCallback)) return false;
  if (UNSAFE_COMMAND.test(command.id)) return false;
  if (shape === "line" && BLOCK_COMMAND.test(command.id)) return false;
  return true;
}

export function isSafeSlashCommand(command: EditorCommand | undefined, shape: Shape): command is EditorCommand {
  if (!isSafeTextCommand(command, shape)) return false;
  if (shape === "line") return INLINE_TEXT_COMMANDS.includes(command.id);
  return !NOT_SLASH_MENU.test(command.id);
}

export function isSafePaletteCommand(
  command: EditorCommand | undefined,
  shape: Shape,
  allowSearch: boolean,
): command is EditorCommand {
  if (!command) return false;
  if (allowSearch && SEARCH_COMMANDS.includes(command.id)) return true;
  return isSafeTextCommand(command, shape);
}

export function canRunCommand(command: EditorCommand | undefined): command is EditorCommand {
  if (!command) return false;
  try {
    if (command.checkCallback) return Boolean(command.checkCallback(true));
    return Boolean(command.editorCallback || command.editorCheckCallback);
  } catch {
    return false;
  }
}

export function collectSafePaletteCommands(
  app: InternalApp,
  shape: Shape,
  allowSearch: boolean,
): readonly EditorCommand[] {
  const byId = new Map<string, EditorCommand>();
  for (const command of Object.values(app.commands?.editorCommands ?? {})) {
    if (isSafePaletteCommand(command, shape, allowSearch) && canRunCommand(command)) {
      byId.set(command.id, command);
    }
  }
  if (allowSearch) {
    for (const id of SEARCH_COMMANDS) {
      const command = app.commands?.commands?.[id];
      if (command && canRunCommand(command)) byId.set(command.id, command);
    }
  }
  return [...byId.values()];
}

class TextCommandModal extends FuzzySuggestModal<EditorCommand> {
  readonly #items: readonly EditorCommand[];
  readonly #restore: () => void;
  readonly #run: (command: EditorCommand) => void;

  constructor(
    app: App,
    items: readonly EditorCommand[],
    win: Window | null,
    restore: () => void,
    run: (command: EditorCommand) => void,
  ) {
    super(app);
    this.#items = items;
    this.#restore = restore;
    this.#run = run;
    const lang = detectLanguage(win);
    this.setPlaceholder(say(FIELD_WORDS.palettePlaceholder, lang));
    this.emptyStateText = say(FIELD_WORDS.paletteEmpty, lang);
  }

  override getItems(): EditorCommand[] {
    return [...this.#items];
  }

  override getItemText(item: EditorCommand): string {
    return item.name;
  }

  override onChooseItem(item: EditorCommand): void {
    this.#restore();
    this.#run(item);
  }

  override onClose(): void {
    super.onClose();
    this.#restore();
  }
}

export function openTextCommandPalette(
  app: InternalApp,
  shape: Shape,
  win: Window | null,
  restoreFocus: () => void,
): void {
  const items = collectSafePaletteCommands(app, shape, true);
  const modal = new TextCommandModal(app, items, win, restoreFocus, command => {
    app.commands?.executeCommandById?.(command.id);
  });
  modal.open();
}

export interface ScopeOptions {
  readonly shape: Shape;
  readonly allowCommands: boolean;
  readonly restoreFocus: () => void;
  readonly signal: AbortSignal;
}

export interface FieldScopeHandle {
  enter(): void;
  leave(): void;
  replay(event: { readonly key: string; readonly code: string }): void;
}

export function prependScopeHandler(
  scope: Scope,
  modifiers: Modifier[] | null,
  key: string | null,
  func: (event: KeyboardEvent) => boolean | void,
): KeymapEventHandler {
  const handler = scope.register(modifiers, key, func);
  const keys = (scope as unknown as { keys?: KeymapEventHandler[] }).keys;
  if (Array.isArray(keys)) {
    const at = keys.lastIndexOf(handler);
    if (at > 0) {
      keys.splice(at, 1);
      keys.unshift(handler);
    }
  }
  return handler;
}

function hotkeysOf(app: InternalApp, id: string): readonly Hotkey[] {
  return app.hotkeyManager?.getHotkeys?.(id) ?? app.hotkeyManager?.getDefaultHotkeys?.(id) ?? [];
}

function buildFieldScope(
  app: InternalApp,
  view: EditorView,
  win: Window | null,
  options: ScopeOptions,
): Scope {
  const scope = new Scope(undefined);
  scope.register(["Mod"], "Enter", () => true);
  scope.register([], "Escape", () => true);
  if (!options.allowCommands) return scope;

  const { commands } = app;
  const eligible = new Set<string>(SEARCH_COMMANDS);
  for (const command of Object.values(commands?.editorCommands ?? {})) {
    if (isSafeTextCommand(command, options.shape)) eligible.add(command.id);
  }
  for (const id of eligible) {
    for (const { modifiers, key } of hotkeysOf(app, id)) {
      if (key === "Enter" && modifiers.includes("Mod")) continue;
      scope.register(modifiers, key, event => {
        if (isComposingKey(event, view)) return true;
        commands?.executeCommandById?.(id);
        return false;
      });
    }
  }
  const paletteHotkeys = hotkeysOf(app, "command-palette:open");
  const bindings: readonly Hotkey[] = paletteHotkeys.length
    ? paletteHotkeys
    : [{ modifiers: ["Mod"], key: "p" }];
  for (const { modifiers, key } of bindings) {
    scope.register(modifiers, key, event => {
      if (isComposingKey(event, view)) return true;
      openTextCommandPalette(app, options.shape, win, options.restoreFocus);
      return false;
    });
  }
  return scope;
}

export function attachFieldScope(
  app: App,
  parent: HTMLElement,
  view: EditorView,
  options: ScopeOptions,
): FieldScopeHandle {
  const internal = app as InternalApp;
  const doc = parent.ownerDocument;
  const win = doc.defaultView ?? null;
  let scope: Scope | undefined;
  let rootGuard: KeymapEventHandler | undefined;

  const enter = (): void => {
    if (!scope) {
      scope = buildFieldScope(internal, view, win, options);
      app.keymap.pushScope(scope);
    }
    if (!rootGuard && app.scope) {
      rootGuard = prependScopeHandler(app.scope, null, null, event => {
        if (!parent.isConnected) return undefined;
        const target = event.target as { ownerDocument?: Document } | null;
        if (target?.ownerDocument && target.ownerDocument !== doc) return undefined;
        return parent.contains(doc.activeElement) ? true : undefined;
      });
    }
  };
  const leave = (): void => {
    if (rootGuard) {
      app.scope?.unregister(rootGuard);
      rootGuard = undefined;
    }
    if (scope) {
      app.keymap.popScope(scope);
      scope = undefined;
    }
  };

  options.signal.addEventListener("abort", leave, { once: true });
  parent.addEventListener("focusin", enter, { signal: options.signal });
  parent.addEventListener(
    "focusout",
    event => {
      if (!parent.contains(event.relatedTarget as Node | null)) {
        leave();
        view.setTabFocusMode(false);
      }
    },
    { signal: options.signal },
  );

  return {
    enter,
    leave,
    replay({ key, code }) {
      leave();
      const EventCtor = win?.KeyboardEvent ?? KeyboardEvent;
      parent.parentElement?.dispatchEvent(
        new EventCtor("keydown", { key, code, bubbles: true, cancelable: true }),
      );
      if (view.hasFocus && parent.isConnected) enter();
    },
  };
}

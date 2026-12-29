import type { App, Hotkey, KeymapEventHandler, Modifier } from "obsidian";
import type { EditorView } from "@codemirror/view";
import { isComposingKey } from "./core.ts";
import { FuzzySuggestModal, Scope, type EditorCommand, type InternalApp } from "./internals.ts";
import { fieldLife } from "./ports.ts";
import type { Shape } from "./types.ts";
import { standalone, type FieldLocale, FIELD_WORDS, say } from "./words.ts";

export interface FieldMenuSpec {
  readonly title: string;
  readonly icon?: string;
  readonly section?: string;
}

export interface FieldCommandEntry {
  readonly id: string;
  readonly shapes: readonly Shape[];
  readonly slash: boolean;
  readonly search?: boolean;
  readonly menu?: FieldMenuSpec;
}

export interface FieldCommandRegistration {
  readonly id: string;
  readonly shapes?: readonly Shape[];
  readonly slash?: boolean;
  readonly menu?: FieldMenuSpec;
}

export interface InspectableMenuItem {
  readonly section?: string;
  readonly icon?: string;
  readonly dom?: HTMLElement;
}

const ALL_SHAPES: readonly Shape[] = ["line", "short", "long"];
const BLOCK_SHAPES: readonly Shape[] = ["short", "long"];

const INLINE_IDS = [
  "insert-wikilink", "insert-link", "insert-tag", "toggle-bold", "toggle-italics",
  "toggle-strikethrough", "toggle-highlight", "toggle-code", "toggle-inline-math",
];
const editorId = (id: string) => `editor:${id}`;

function editorCommands(shapes: readonly Shape[], slash: boolean, ids: readonly string[], search = false): FieldCommandEntry[] {
  return ids.map(name => {
    const id = editorId(name);
    return search ? { id, shapes, slash, search } : { id, shapes, slash };
  });
}

export const OBSIDIAN_FIELD_COMMANDS: readonly FieldCommandEntry[] = [
  ...editorCommands(ALL_SHAPES, true, [
    ...INLINE_IDS,
    "toggle-comments", "clear-formatting",
  ]),
  ...editorCommands(ALL_SHAPES, false, [
    "undo", "redo", "cut", "copy", "paste", "go-start", "go-end", "move-caret-up", "move-caret-down",
    "move-caret-left", "move-caret-right",
  ]),
  ...editorCommands(ALL_SHAPES, false, [
    "open-search", "open-search-replace",
  ], true),
  ...editorCommands(BLOCK_SHAPES, true, [
    "set-heading", "set-heading-0", "set-heading-1", "set-heading-2", "set-heading-3",
    "set-heading-4", "set-heading-5", "set-heading-6", "toggle-bullet-list", "toggle-numbered-list",
    "toggle-checklist-status", "cycle-list-checklist", "toggle-blockquote", "insert-callout",
    "insert-codeblock", "insert-mathblock", "insert-table", "insert-horizontal-rule",
    "insert-footnote", "insert-embed", "attach-file", "table-row-before", "table-row-after",
    "table-col-before", "table-col-after", "table-row-up", "table-row-down", "table-col-left",
    "table-col-right", "table-row-copy", "table-col-copy", "table-row-delete", "table-col-delete",
    "table-col-align-left", "table-col-align-center", "table-col-align-right",
    "table-col-align-default", "table-delete",
  ]),
  ...editorCommands(BLOCK_SHAPES, false, [
    "indent-list", "unindent-list", "swap-line-up", "swap-line-down", "delete-paragraph",
    "add-cursor-above", "add-cursor-below", "toggle-fold", "fold-more", "fold-less", "fold-all",
    "unfold-all",
  ]),
];

const BUILTIN_FIELD_COMMANDS: ReadonlyMap<string, FieldCommandEntry> = new Map(
  OBSIDIAN_FIELD_COMMANDS.map(entry => [entry.id, entry]),
);

const MODULE_FIELD_COMMANDS = new WeakMap<App, Map<string, FieldCommandEntry>>();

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
].map(editorId);

export const INLINE_TEXT_COMMANDS: readonly string[] = INLINE_IDS.map(editorId);

export function allowFieldCommand(app: App, registration: FieldCommandRegistration): () => void {
  let map = MODULE_FIELD_COMMANDS.get(app);
  if (!map) {
    map = new Map<string, FieldCommandEntry>();
    MODULE_FIELD_COMMANDS.set(app, map);
  }
  const entry: FieldCommandEntry = {
    id: registration.id,
    shapes: registration.shapes ?? ALL_SHAPES,
    slash: registration.slash ?? true,
    ...(registration.menu ? { menu: registration.menu } : {}),
  };
  map.set(entry.id, entry);
  return () => {
    const current = MODULE_FIELD_COMMANDS.get(app);
    if (current?.get(entry.id) === entry) {
      current.delete(entry.id);
      if (current.size === 0) MODULE_FIELD_COMMANDS.delete(app);
    }
  };
}

export function resolveFieldCommand(id: string, app?: App): FieldCommandEntry | undefined {
  return BUILTIN_FIELD_COMMANDS.get(id) ?? (app ? MODULE_FIELD_COMMANDS.get(app)?.get(id) : undefined);
}

export function allowedFieldEntries(app?: App): readonly FieldCommandEntry[] {
  const extra = app ? MODULE_FIELD_COMMANDS.get(app) : undefined;
  return extra?.size ? [...OBSIDIAN_FIELD_COMMANDS, ...extra.values()] : OBSIDIAN_FIELD_COMMANDS;
}

function textEntry(command: EditorCommand | undefined, shape: Shape, app?: App): FieldCommandEntry | undefined {
  if (!command || (!command.editorCallback && !command.editorCheckCallback)) return undefined;
  const entry = resolveFieldCommand(command.id, app);
  return entry && !entry.search && entry.shapes.includes(shape) ? entry : undefined;
}

export function isSafeTextCommand(
  command: EditorCommand | undefined,
  shape: Shape,
  app?: App,
): command is EditorCommand {
  return !!textEntry(command, shape, app);
}

export function isSafeSlashCommand(
  command: EditorCommand | undefined,
  shape: Shape,
  app?: App,
): command is EditorCommand {
  return !!textEntry(command, shape, app)?.slash;
}

export function isSafePaletteCommand(
  command: EditorCommand | undefined,
  shape: Shape,
  allowSearch: boolean,
  app?: App,
): command is EditorCommand {
  if (!command) return false;
  const entry = resolveFieldCommand(command.id, app);
  if (!entry || !entry.shapes.includes(shape)) return false;
  if (entry.search) return allowSearch;
  return Boolean(command.editorCallback || command.editorCheckCallback);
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

function lookupAppCommand({ commands }: InternalApp, { search, id }: FieldCommandEntry): EditorCommand | undefined {
  return search
    ? commands?.commands?.[id] ?? commands?.editorCommands?.[id]
    : commands?.editorCommands?.[id] ?? commands?.commands?.[id];
}

export function collectSafePaletteCommands(
  app: InternalApp,
  shape: Shape,
  allowSearch: boolean,
): readonly EditorCommand[] {
  const byId = new Map<string, EditorCommand>();
  for (const entry of allowedFieldEntries(app)) {
    if (!entry.shapes.includes(shape)) continue;
    if (entry.search && !allowSearch) continue;
    const command = lookupAppCommand(app, entry);
    if (isSafePaletteCommand(command, shape, allowSearch, app) && canRunCommand(command)) {
      byId.set(command.id, command);
    }
  }
  return [...byId.values()];
}

const INLINE_MENU_SECTIONS = new Set([
  "correction",
  "spellcheck",
  "title",
  "link",
  "selection",
  "selection-link",
  "selection.format",
  "selection.format.basic",
  "selection.format.advanced",
  "selection.format.danger",
]);

const BLOCK_MENU_SECTIONS = new Set([
  "selection.paragraph",
  "selection.paragraph.list",
  "selection.paragraph.heading",
  "selection.paragraph.block",
]);

const INSERT_MENU_SECTIONS = new Set([
  "selection.insert",
  "selection.insert.basic",
  "selection.insert.advanced",
]);

const ALLOWED_OPEN_ICONS = new Set([
  "lucide-file-plus",
  "lucide-separator-vertical",
  "lucide-picture-in-picture-2",
  "lucide-globe-2",
  "lucide-external-link",
]);

const ALLOWED_CLIPBOARD_ICONS = new Set([
  "lucide-scissors",
  "lucide-copy",
  "lucide-clipboard-check",
  "lucide-clipboard-type",
]);

const ALLOWED_INSERT_ICONS = new Set([
  "lucide-list-plus",
  "lucide-file-signature",
  "lucide-table",
  "lucide-notepad-text",
  "lucide-minus",
  "lucide-code",
  "lucide-sigma-square",
]);

export function isAllowedBuiltinMenuItem(
  item: InspectableMenuItem | null | undefined,
  shape: Shape = "short",
): boolean {
  if (!item?.section || item.dom?.classList?.contains("is-warning")) return false;
  const { section, icon } = item;
  if (INLINE_MENU_SECTIONS.has(section)) return true;
  if (section === "clipboard") return !icon || ALLOWED_CLIPBOARD_ICONS.has(icon);
  if (section === "open") return Boolean(icon && ALLOWED_OPEN_ICONS.has(icon));
  if (section === "info") return icon === "lucide-link";
  return shape !== "line" && (BLOCK_MENU_SECTIONS.has(section) ||
    INSERT_MENU_SECTIONS.has(section) && (!icon || ALLOWED_INSERT_ICONS.has(icon)));
}

export function isUnsafeMenuItem(
  item: InspectableMenuItem | null | undefined,
  shape: Shape = "short",
): boolean {
  return !isAllowedBuiltinMenuItem(item, shape);
}

export function sanitizeEditorMenu(menu: unknown, shape: Shape = "short"): void {
  const items = (menu as { items?: InspectableMenuItem[] } | null | undefined)?.items;
  if (!Array.isArray(items)) return;
  for (let i = items.length - 1; i >= 0; i--) {
    if (!isAllowedBuiltinMenuItem(items[i], shape)) items.splice(i, 1);
  }
}

interface MenuItemBuilder {
  setTitle(title: string): MenuItemBuilder;
  setIcon(icon: string): MenuItemBuilder;
  setSection(section: string): MenuItemBuilder;
  onClick(cb: () => void): MenuItemBuilder;
}

interface ExtensibleMenu {
  addItem?(cb: (item: MenuItemBuilder) => void): void;
}

export function appendFieldMenuItems(
  app: InternalApp,
  menu: unknown,
  shape: Shape,
  canAct: () => boolean,
): void {
  const addItem = (menu as ExtensibleMenu | null | undefined)?.addItem;
  if (typeof addItem !== "function") return;
  const entries = MODULE_FIELD_COMMANDS.get(app);
  if (!entries?.size) return;
  for (const entry of entries.values()) {
    if (!entry.menu || !entry.shapes.includes(shape)) continue;
    const command = lookupAppCommand(app, entry);
    if (!command || !isSafeTextCommand(command, shape, app) || !canRunCommand(command)) continue;
    const spec = entry.menu;
    addItem.call(menu, item => {
      item.setTitle(spec.title);
      if (spec.icon) item.setIcon(spec.icon);
      item.setSection(spec.section ?? "selection");
      item.onClick(() => {
        if (!canAct()) return;
        app.commands?.executeCommandById?.(entry.id);
      });
    });
  }
}

class TextCommandModal extends FuzzySuggestModal<EditorCommand> {
  readonly #items: readonly EditorCommand[];
  readonly #restore: () => boolean;
  readonly #run: (command: EditorCommand) => void;
  readonly #signal: AbortSignal;
  readonly #onAbort: () => void;
  #life = fieldLife(null);
  #aborted = false;

  constructor(
    app: App,
    items: readonly EditorCommand[],
    language: FieldLocale,
    restore: () => boolean,
    run: (command: EditorCommand) => void,
    signal: AbortSignal,
  ) {
    super(app);
    this.#items = items;
    this.#restore = restore;
    this.#run = run;
    this.#signal = signal;
    this.#onAbort = () => {
      this.#aborted = true;
      this.close();
    };
    this.#life.own(language.subscribe(now => {
      this.setPlaceholder(say(FIELD_WORDS.palettePlaceholder, now));
      this.emptyStateText = say(FIELD_WORDS.paletteEmpty, now);
    }));
  }

  override onOpen(): void {
    super.onOpen();
    if (this.#signal.aborted) {
      this.#aborted = true;
      this.close();
      return;
    }
    this.#life.on(this.#signal, "abort", this.#onAbort, { once: true });
  }

  override getItems(): EditorCommand[] {
    return [...this.#items];
  }

  override getItemText(item: EditorCommand): string {
    return item.name;
  }

  override onChooseItem(item: EditorCommand): void {
    if (this.#aborted || this.#signal.aborted) return;
    if (!this.#restore()) return;
    if (this.#aborted || this.#signal.aborted) return;
    this.#run(item);
  }

  override onClose(): void {
    super.onClose();
    this.#life.end();
    if (!this.#aborted && !this.#signal.aborted) this.#restore();
  }
}

export function openTextCommandPalette(
  app: InternalApp,
  shape: Shape,
  language: FieldLocale | null,
  restoreFocus: () => boolean,
  signal: AbortSignal,
): FuzzySuggestModal<EditorCommand> | null {
  if (signal.aborted) return null;
  const items = collectSafePaletteCommands(app, shape, true);
  const modal = new TextCommandModal(
    app,
    items,
    language ?? standalone,
    restoreFocus,
    command => {
      if (signal.aborted) return;
      if (!isSafePaletteCommand(command, shape, true, app)) return;
      app.commands?.executeCommandById?.(command.id);
    },
    signal,
  );
  modal.open();
  return modal;
}

export interface ScopeOptions {
  readonly language?: FieldLocale | undefined;
  readonly shape: Shape;
  readonly allowCommands: boolean;
  readonly restoreFocus: () => boolean;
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
  options: ScopeOptions,
): Scope {
  const scope = new Scope(undefined);
  scope.register(["Mod"], "Enter", () => true);
  scope.register([], "Escape", () => true);
  if (!options.allowCommands) return scope;

  const { commands } = app;
  const eligible = new Set<string>();
  for (const entry of allowedFieldEntries(app)) {
    if (!entry.shapes.includes(options.shape)) continue;
    if (entry.search) {
      eligible.add(entry.id);
      continue;
    }
    const command = lookupAppCommand(app, entry);
    if (isSafeTextCommand(command, options.shape, app)) eligible.add(entry.id);
  }
  for (const id of eligible) {
    for (const { modifiers, key } of hotkeysOf(app, id)) {
      if (key === "Enter" && modifiers.includes("Mod")) continue;
      scope.register(modifiers, key, event => {
        if (isComposingKey(event, view)) return true;
        if (options.signal.aborted) return false;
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
      openTextCommandPalette(app, options.shape, options.language ?? standalone, options.restoreFocus, options.signal);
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
    if (options.signal.aborted) return;
    if (!scope) {
      scope = buildFieldScope(internal, view, options);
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

  const life = fieldLife(parent);
  life.on(options.signal, "abort", () => {
    leave();
    life.end();
  }, { once: true });
  life.on(parent, "focusin", enter);
  life.on(parent, "focusout", event => {
    if (!parent.contains(event.relatedTarget as Node | null)) {
      leave();
      view.setTabFocusMode(false);
    }
  });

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

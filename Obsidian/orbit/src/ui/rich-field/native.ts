import type { App, EventRef, TFile } from "obsidian";
import { Prec, type Extension } from "@codemirror/state";
import { EditorView, keymap, placeholder, type ViewUpdate } from "@codemirror/view";
import { Language, StreamLanguage, syntaxTree, type StreamParser } from "@codemirror/language";
import {
  appendFieldMenuItems,
  attachFieldScope,
  isAllowedBuiltinMenuItem,
  isUnsafeMenuItem,
  sanitizeEditorMenu,
  type InspectableMenuItem,
} from "./commands.ts";
import {
  flattenOneLine,
  inDialog,
  isComposingKey,
  isInsideCodeFence,
  oneLine,
  unlocked,
  type Core,
  type CoreOptions,
} from "./core.ts";
import {
  getter,
  inlineMode,
  Keymap,
  parseLinktext,
  standIn,
  type InternalApp,
  type ObsidianEditor,
  type ObsidianEditorClass,
  type Owner,
  type TableCell,
} from "./internals.ts";
import { fieldLife } from "./ports.ts";
import { picked, repicked } from "./picks.ts";

let cachedInline: Extension | null | undefined;
function inlineLanguage(win: Window | null): Extension | null {
  if (cachedInline === undefined) {
    const mode = inlineMode(win);
    cachedInline = mode && StreamLanguage.define(mode as StreamParser<unknown>);
  }
  return cachedInline;
}

const NO_NOTE = "Orbit: no note.md";
const IN_LINK = /\[\[[^\]]*$/;
const OWN_MENU = /(^|\s)\/[^\s/]*$/;
const FOOTNOTE = /\[\^[^\]]*$/;
const INDENTS = /HyperMD-list-line|HyperMD-codeblock/;
const CONTINUES = /HyperMD-list-line|HyperMD-codeblock|HyperMD-table/;
const MARKER = /^\s*([-*+]|\d+[.)])\s/;
const TABLE_ROW = /^\s*\|/;
const FENCE_LINE = /^\s{0,3}(`{3,}|~{3,})/;

export function blocksSuggestFile(before: string): boolean {
  if (IN_LINK.test(before)) return false;
  return OWN_MENU.test(before) || FOOTNOTE.test(before);
}

export { isAllowedBuiltinMenuItem, isUnsafeMenuItem, sanitizeEditorMenu, type InspectableMenuItem };

export interface ClickableToken {
  readonly type?: string;
  readonly text?: string;
}

export function resolvesInternalLink(
  app: App,
  token: ClickableToken | null | undefined,
  sourcePath: string,
): boolean {
  if (!token || token.type !== "internal-link") return true;
  const raw = token.text?.trim() ?? "";
  if (!raw) return false;
  const { path } = parseLinktext(raw);
  return Boolean(app.metadataCache.getFirstLinkpathDest(path, sourcePath));
}

interface WorkspaceTriggerHost {
  trigger(name: string, ...args: unknown[]): void;
}

const menuGuards = new WeakMap<object, { original: WorkspaceTriggerHost["trigger"]; owners: Set<Owner> }>();

function suppressThirdPartyMenus(app: App, owner: Owner): () => void {
  const workspace = app.workspace as unknown as WorkspaceTriggerHost;
  let state = menuGuards.get(workspace);
  if (!state) {
    const original = workspace.trigger;
    const owners = new Set<Owner>();
    state = { original, owners };
    menuGuards.set(workspace, state);
    workspace.trigger = function (name: string, ...args: unknown[]): void {
      if (name === "editor-menu" && owners.has(args[2] as Owner)) return;
      if (
        owners.size > 0
        && (
          (name === "file-menu" && args[2] === "link-context-menu" && args[3] === "editor")
          || name === "link-menu"
          || name === "url-menu"
        )
      ) {
        return;
      }
      return original.call(this, name, ...args);
    };
  }
  state.owners.add(owner);
  return () => {
    const current = menuGuards.get(workspace);
    if (!current) return;
    current.owners.delete(owner);
    if (current.owners.size === 0) {
      workspace.trigger = current.original;
      menuGuards.delete(workspace);
    }
  };
}

function classOf(Base: ObsidianEditorClass) {
  return class OrbitEditor extends Base {
    options!: CoreOptions;
    canAct: () => boolean = () => false;
    #standIn: TFile | null | undefined;
    #settling = false;
    #inContextMenu = false;
    #destroyed = false;

    override get file(): TFile | null {
      if (this.#inContextMenu) return null;
      const { cm, options } = this;
      const { main } = cm.state.selection;
      const line = cm.state.doc.lineAt(main.head);
      const before = line.text.slice(Math.max(0, main.head - line.from - 200), main.head - line.from);
      if (blocksSuggestFile(before)) return null;
      const path = options.note() || NO_NOTE;
      if (this.#standIn === undefined || (this.#standIn && this.#standIn.path !== path)) {
        this.#standIn = standIn(this.app, path);
      }
      return this.#standIn;
    }

    override get path(): string {
      return this.#settling || !this.options ? "" : this.options.note();
    }

    override set(text: string, fresh = false): void {
      this.#settling = true;
      try {
        if (fresh) this.destroyTableCell?.();
        super.set(this.options?.shape === "line" ? flattenOneLine(text) : text, fresh);
      } finally {
        this.#settling = false;
      }
    }

    override onUpdate(update: ViewUpdate, typed: boolean): void {
      if (update.docChanged) {
        if (this.tableCell && !this.tableCell.containerEl.isConnected) this.destroyTableCell?.();
        this.search?.onDocChange?.(update.changes);
      }
      const picks = repicked(update.transactions);
      if (update.docChanged || picks) this.options.onChange(typed || picks, update);
      if (update.selectionSet || typed || update.focusChanged) {
        this.app.workspace.trigger("editor-selection-change", this.editor, this.owner);
      }
    }

    override buildLocalExtensions(): Extension[] {
      const { options } = this;
      const line = options.shape === "line";
      const words = line ? inlineLanguage(options.parent.ownerDocument.defaultView) : null;
      const found = super.buildLocalExtensions().map(each => (words && each instanceof Language ? words : each));
      found.push(
        picked,
        unlocked,
        Prec.highest(
          EditorView.domEventHandlers({
            keydown: (event, view) =>
              isComposingKey(event, view)
              && (event.key === "Escape" || event.key === "Enter" || event.key === "Tab"),
          }),
        ),
        Prec.highest(
          keymap.of([
            { key: "Mod-Enter", run: view => !view.composing && options.onSubmit() },
            ...(options.enterSends
              ? [
                  {
                    key: "Enter",
                    run: (view: EditorView) => {
                      if (!line && continuesEnter(view)) return false;
                      if (!view.composing) options.onSubmit();
                      return true;
                    },
                  },
                ]
              : []),
            ...(line
              ? []
              : [
                  {
                    key: "Ctrl-m",
                    mac: "Ctrl-Shift-m",
                    run: (view: EditorView) => {
                      view.setTabFocusMode();
                      return true;
                    },
                  },
                ]),
          ]),
        ),
        Prec.lowest(keymap.of([{ key: "Escape", run: view => !view.composing && options.onEscape() }])),
      );
      if (line) found.push(oneLine);
      if (options.hint) found.push(placeholder(options.hint));
      if (options.pasting) found.push(options.pasting);
      return found;
    }

    override editTableCell(table: unknown, cell: unknown): TableCell | undefined {
      const made = super.editTableCell?.(table, cell);
      const field = this;
      if (made) {
        Object.defineProperties(made, {
          file: { get: () => field.file, configurable: true },
          path: { get: () => field.path, configurable: true },
        });
      }
      return made;
    }

    override triggerClickableToken(token: unknown, pane: unknown): void {
      if (!resolvesInternalLink(this.app, token as ClickableToken | null | undefined, this.options.note())) {
        return;
      }
      super.triggerClickableToken?.(token, pane || (inDialog(this.options.parent) && "tab"));
    }

    override async onContextMenu(event: MouseEvent, ...rest: unknown[]): Promise<void> {
      const release = suppressThirdPartyMenus(this.app, this.owner);
      this.#inContextMenu = true;
      try {
        await super.onContextMenu?.(event, ...rest);
      } finally {
        this.#inContextMenu = false;
        release();
      }
    }

    override onMenu(menu: unknown): void {
      super.onMenu?.(menu);
      sanitizeEditorMenu(menu, this.options.shape);
      appendFieldMenuItems(this.app as InternalApp, menu, this.options.shape, this.canAct);
    }

    override destroy(): void {
      if (this.#destroyed) return;
      this.#destroyed = true;
      super.destroy();
    }

    override onunload(): void {
      super.onunload();
      this.destroy();
    }
  };
}

const made = new WeakMap<ObsidianEditorClass, ReturnType<typeof classOf>>();

export function indents(view: EditorView, back: boolean): boolean {
  const { state } = view;
  const { main } = state.selection;
  const first = state.doc.lineAt(main.from);
  if (first.number !== state.doc.lineAt(main.to).number) return true;
  if (
    !MARKER.test(first.text)
    && !isInsideCodeFence(state.doc, first.number)
    && !INDENTS.test(syntaxTree(state).resolveInner(first.from, 1).type.name)
  ) {
    return false;
  }
  return !back || /^\s/.test(first.text);
}

export function continuesEnter(view: EditorView): boolean {
  const { state } = view;
  const { main } = state.selection;
  const first = state.doc.lineAt(main.from);
  if (first.number !== state.doc.lineAt(main.to).number) return true;
  if (
    MARKER.test(first.text)
    || TABLE_ROW.test(first.text)
    || FENCE_LINE.test(first.text)
    || isInsideCodeFence(state.doc, first.number)
  ) {
    return true;
  }
  return CONTINUES.test(syntaxTree(state).resolveInner(first.from, 1).type.name);
}

export function nativeCore(
  app: App,
  parent: HTMLElement,
  options: CoreOptions,
  Base: ObsidianEditorClass,
): Core {
  let Own = made.get(Base);
  if (!Own) {
    Own = classOf(Base);
    made.set(Base, Own);
  }
  const internal = app as InternalApp;
  const { workspace } = internal;
  const doc = parent.ownerDocument;
  const nothing = (): void => {};
  const life = fieldLife(parent, options.clock);
  const stop = new AbortController();
  const { signal } = stop;
  const owner: Owner = {
    app,
    file: null,
    orbitField: true,
    shape: options.shape,
    sends: options.sends, asksAgents: options.asksAgents === true,
    signal,
    hoverPopover: null,
    scroll: 0,
    editor: undefined,
    editMode: undefined,
    get path() {
      return options.note();
    },
    getMode: () => "source",
    getHoverSource: () => "editor",
    showSearch: replace => owner.editMode?.showSearch(replace),
    toggleMode: nothing,
    syncScroll: nothing,
    onMarkdownScroll: nothing,
    onMarkdownFold: nothing,
    applyScope: nothing,
  };
  const editor: ObsidianEditor = Object.assign(new Own(app, parent, owner), {
    options,
    sourceMode: false,
    parseFrontmatter: false,
  });
  try {
    owner.editor = editor.editor;
    owner.editMode = editor;
    if (editor.clipboardManager) {
      Object.defineProperty(editor.clipboardManager, "getSourceFile", {
        value: () => app.vault.getFileByPath(options.note()),
        configurable: true,
      });
    }
    if (options.shape === "line" && getter(editor.editor, "inTableCell")) {
      Object.defineProperty(editor.editor, "inTableCell", { value: true, configurable: true });
    }
    editor.load();
    editor.set(options.text, true);
  } catch (error) {
    stop.abort();
    life.end();
    try {
      editor.unload();
    } catch {
      undefined;
    }
    try {
      editor.destroy();
    } catch {
      undefined;
    }
    throw error;
  }

  const { cm } = editor;
  const inside = (target: EventTarget | null): boolean => parent.contains(target as Node | null);
  const active = workspace as unknown as { activeEditor: unknown };
  const letGo = (): void => {
    if (workspace.unsetActiveEditor) workspace.unsetActiveEditor(owner);
    else if (active.activeEditor === owner) active.activeEditor = null;
  };
  const restoreFocus = (): boolean => {
    if (signal.aborted || !parent.isConnected) return false;
    editor.focus();
    try {
      if (active.activeEditor !== owner) active.activeEditor = owner;
    } catch {
      return false;
    }
    return parent.isConnected && active.activeEditor === owner;
  };
  (editor as unknown as { canAct: () => boolean }).canAct = restoreFocus;

  const scope = attachFieldScope(app, parent, cm, {
    shape: options.shape,
    allowCommands: true,
    restoreFocus,
    signal,
  });

  life.on(
    parent,
    "keydown",
    event => {
      if (
        event.key !== "Tab"
        || event.ctrlKey
        || event.altKey
        || event.metaKey
        || isComposingKey(event, cm)
      ) {
        return;
      }
      if (event.target === cm.contentDOM && (options.shape === "line" || !indents(cm, event.shiftKey))) {
        event.stopPropagation();
      }
    },
    { capture: true },
  );

  life.on(
    parent,
    "keydown",
    event => {
      if (
        event.key !== "Enter"
        || !Keymap.isModifier(event, "Mod")
        || isComposingKey(event, cm)
        || !(event.target as Element | null)?.closest?.(".table-cell-wrapper")
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      options.onSubmit();
    },
    { capture: true },
  );

  const watchedDocs = new WeakSet<Document>();
  const watchDoc = (targetDoc: Document | null | undefined): void => {
    if (!targetDoc || watchedDocs.has(targetDoc)) return;
    watchedDocs.add(targetDoc);
    life.on(
      targetDoc,
      "focusin",
      event => {
        if (targetDoc !== doc) {
          scope.leave();
          letGo();
          return;
        }
        if (!inside(event.target) && (event.target as Element | null)?.closest?.(".cm-editor, .workspace-leaf")) {
          letGo();
        }
      },
      { capture: true },
    );
    if (targetDoc !== doc && targetDoc.defaultView) {
      life.on(targetDoc.defaultView, "focus", () => {
        scope.leave();
        letGo();
      });
    }
  };

  watchDoc(doc);
  watchDoc(workspace.containerEl?.ownerDocument);
  workspace.iterateAllLeaves(leaf => {
    watchDoc(leaf.view?.containerEl?.ownerDocument);
  });

  const refs: EventRef[] = [
    workspace.on("window-open", (_wsWin, openedWin) => {
      watchDoc(openedWin?.document);
    }),
    workspace.on("active-leaf-change", leaf => {
      const leafDoc = leaf?.view?.containerEl?.ownerDocument;
      if ((leafDoc && leafDoc !== doc) || !inside(doc.activeElement)) {
        if (leafDoc && leafDoc !== doc) scope.leave();
        letGo();
      }
    }),
    (workspace as unknown as { on(name: string, cb: (...args: unknown[]) => void): EventRef }).on(
      "editor-selection-change",
      (_otherEditor: unknown, info: unknown) => {
        if (!info || info === owner) return;
        const infoDoc = (info as { containerEl?: HTMLElement; editMode?: { cm?: { dom?: HTMLElement } } })
          .containerEl?.ownerDocument
          ?? (info as { editMode?: { cm?: { dom?: HTMLElement } } }).editMode?.cm?.dom?.ownerDocument;
        if ((infoDoc && infoDoc !== doc) || !inside(doc.activeElement)) {
          if (infoDoc && infoDoc !== doc) scope.leave();
          letGo();
        }
      },
    ),
  ];

  return {
    kind: "native",
    view: cm,
    get text() {
      return cm.state.doc.toString();
    },
    set text(value) {
      editor.set(value, true);
    },
    focus: () => editor.focus(),
    search: replace => editor.showSearch(replace),
    replay: event => scope.replay(event),
    close: () => {
      stop.abort();
      life.end();
      for (const ref of refs) workspace.offref(ref);
      scope.leave();
      letGo();
      editor.unload();
      parent.empty();
    },
  };
}

import { Keymap, type App, type EventRef, type TFile } from "obsidian";
import { Prec, type Extension } from "@codemirror/state";
import { EditorView, keymap, placeholder, type ViewUpdate } from "@codemirror/view";
import { Language, StreamLanguage, syntaxTree, type StreamParser } from "@codemirror/language";
import { attachFieldScope } from "./commands.ts";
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
  standIn,
  type InternalApp,
  type ObsidianEditor,
  type ObsidianEditorClass,
  type Owner,
  type TableCell,
} from "./internals.ts";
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

export interface InspectableMenuItem {
  readonly section?: string;
  readonly icon?: string;
  readonly dom?: HTMLElement;
}

const UNSAFE_MENU_SECTIONS = new Set(["danger", "action", "action-primary", "system"]);

export function isUnsafeMenuItem(item: InspectableMenuItem | null | undefined): boolean {
  if (!item) return false;
  if (item.section && UNSAFE_MENU_SECTIONS.has(item.section)) return true;
  if (item.dom?.classList?.contains("is-warning")) return true;
  if (item.section === "selection.insert.advanced" && item.icon === "lucide-layout-list") return true;
  if (item.section === "open" && item.icon === "lucide-file") return true;
  return false;
}

export function sanitizeEditorMenu(menu: unknown): void {
  const items = (menu as { items?: InspectableMenuItem[] } | null | undefined)?.items;
  if (!Array.isArray(items)) return;
  for (let i = items.length - 1; i >= 0; i--) {
    if (isUnsafeMenuItem(items[i])) items.splice(i, 1);
  }
}

function classOf(Base: ObsidianEditorClass) {
  return class OrbitEditor extends Base {
    options!: CoreOptions;
    #standIn: TFile | null | undefined;
    #settling = false;
    #inContextMenu = false;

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
      super.triggerClickableToken?.(token, pane || (inDialog(this.options.parent) && "tab"));
    }

    override onContextMenu(event: MouseEvent, ...rest: unknown[]): void {
      this.#inContextMenu = true;
      try {
        super.onContextMenu?.(event, ...rest);
      } finally {
        this.#inContextMenu = false;
      }
    }

    override onMenu(menu: unknown): void {
      super.onMenu?.(menu);
      sanitizeEditorMenu(menu);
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
  const owner: Owner = {
    app,
    file: null,
    orbitField: true,
    shape: options.shape,
    sends: options.sends,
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

  const { cm } = editor;
  const stop = new AbortController();
  const { signal } = stop;
  const inside = (target: EventTarget | null): boolean => parent.contains(target as Node | null);
  const active = workspace as unknown as { activeEditor: unknown };
  const letGo = (): void => {
    if (workspace.unsetActiveEditor) workspace.unsetActiveEditor(owner);
    else if (active.activeEditor === owner) active.activeEditor = null;
  };
  const restoreFocus = (): void => {
    if (!parent.isConnected) return;
    editor.focus();
    if (active.activeEditor !== owner) active.activeEditor = owner;
  };

  const scope = attachFieldScope(app, parent, cm, {
    shape: options.shape,
    allowCommands: true,
    restoreFocus,
    signal,
  });

  parent.addEventListener(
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
    { capture: true, signal },
  );

  parent.addEventListener(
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
    { capture: true, signal },
  );

  const watchedDocs = new WeakSet<Document>();
  const watchDoc = (targetDoc: Document | null | undefined): void => {
    if (!targetDoc || watchedDocs.has(targetDoc)) return;
    watchedDocs.add(targetDoc);
    targetDoc.addEventListener(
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
      { capture: true, signal },
    );
    if (targetDoc !== doc) {
      targetDoc.defaultView?.addEventListener(
        "focus",
        () => {
          scope.leave();
          letGo();
        },
        { signal },
      );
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
      editor.set(value);
    },
    focus: () => editor.focus(),
    search: replace => editor.showSearch(replace),
    replay: event => scope.replay(event),
    close: () => {
      stop.abort();
      for (const ref of refs) workspace.offref(ref);
      scope.leave();
      letGo();
      editor.unload();
      parent.empty();
    },
  };
}

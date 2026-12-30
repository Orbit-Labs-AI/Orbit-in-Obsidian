import {
  Component,
  EditorSuggest,
  FuzzySuggestModal,
  Keymap,
  MarkdownPreviewRenderer,
  MarkdownRenderChild,
  MarkdownRenderer,
  MarkdownView,
  Notice,
  Platform,
  Scope,
  TFile,
  editorInfoField,
  editorLivePreviewField,
  htmlToMarkdown,
  parseLinktext,
  prepareFuzzySearch,
  setIcon,
  type App,
  type Editor,
  type Hotkey,
  type MarkdownPostProcessor,
  type MarkdownPostProcessorContext,
} from "obsidian";

export {
  Component,
  EditorSuggest,
  FuzzySuggestModal,
  Keymap,
  MarkdownPreviewRenderer,
  MarkdownRenderChild,
  MarkdownRenderer,
  MarkdownView,
  Notice,
  Platform,
  Scope,
  TFile,
  editorInfoField,
  editorLivePreviewField,
  htmlToMarkdown,
  parseLinktext,
  prepareFuzzySearch,
  setIcon,
  type MarkdownPostProcessor,
  type MarkdownPostProcessorContext,
};
import { Language } from "@codemirror/language";
import type { ChangeSet, Extension } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import type { Asking, Shape } from "./types.ts";
import { standalone, type FieldLocale, FIELD_WORDS, say, type FieldWords } from "./words.ts";

export interface Owner {
  readonly app: App;
  readonly file: null;
  readonly path: string;
  readonly orbitField: true;
  readonly shape: Shape;
  readonly sends: boolean;
  readonly asksAgents?: Asking["asksAgents"];
  readonly signal?: AbortSignal;
  editor: Editor | undefined;
  editMode: ObsidianEditor | undefined;
  hoverPopover: unknown;
  readonly scroll: number;
  getMode(): "source";
  toggleMode(): void;
  showSearch(replace: boolean): void;
  syncScroll(): void;
  onMarkdownScroll(): void;
  onMarkdownFold(): void;
  applyScope(): void;
  getHoverSource(): string;
}

export interface TableCell {
  cm: EditorView;
  containerEl: HTMLElement;
}

export interface ObsidianEditor extends Component {
  readonly app: App;
  readonly owner: Owner;
  readonly cm: EditorView;
  readonly editor: Editor;
  readonly clipboardManager?: { getSourceFile?(): TFile | null };
  readonly search?: { onDocChange?(changes: ChangeSet): void };
  readonly tableCell?: TableCell | null;
  destroyTableCell?(): void;
  sourceMode: boolean;
  parseFrontmatter: boolean;
  readonly file: TFile | null;
  readonly path: string;
  set(text: string, fresh?: boolean): void;
  buildLocalExtensions(): Extension[];
  onUpdate(update: ViewUpdate, typed: boolean): void;
  editTableCell?(table: unknown, cell: unknown): TableCell | undefined;
  triggerClickableToken?(token: unknown, pane: unknown): void;
  onContextMenu?(event: MouseEvent, ...rest: unknown[]): void | Promise<void>;
  onMenu?(menu: unknown): void;
  showSearch(replace: boolean): void;
  focus(): void;
  destroy(): void;
}

export type ObsidianEditorClass = new (app: App, parent: HTMLElement, owner: Owner) => ObsidianEditor;

interface Embed extends Component {
  editable: boolean;
  editMode?: object;
  showEditor(): void;
}

export interface SuggestList {
  readonly suggestEl?: HTMLElement;
  readonly suggestions?: {
    values?: unknown[];
    selectedItem?: number;
    containerEl?: HTMLElement;
    setSuggestions?(values: unknown[]): void;
    setSelectedItem?(index: number, event?: Event | boolean): void;
  };
}

export interface EditorCommand {
  id: string;
  name: string;
  icon?: string;
  checkCallback?(checking: boolean): boolean | null | void;
  editorCallback?: unknown;
  editorCheckCallback?: unknown;
}

export interface InternalApp extends App {
  embedRegistry?: {
    embedByExtension?: {
      md?: (info: { app: App; containerEl: HTMLElement; state: object }, file: null, subpath: string) => Embed;
    };
  };
  hotkeyManager?: {
    getHotkeys?(id: string): Hotkey[] | undefined;
    getDefaultHotkeys?(id: string): Hotkey[] | undefined;
  };
  commands?: {
    commands?: Record<string, EditorCommand>;
    editorCommands?: Record<string, EditorCommand>;
    executeCommandById?(id: string): boolean;
  };
  internalPlugins?: {
    getEnabledPluginById?(id: "global-search"): { openGlobalSearch?(query: string): void } | null;
  };
  workspace: App["workspace"] & {
    containerEl?: HTMLElement;
    unsetActiveEditor?(owner: unknown): void;
  };
}

export interface MissingInternal {
  readonly name: string;
  readonly without: string;
}

export interface Found {
  readonly Base: ObsidianEditorClass | null;
  readonly gone: readonly MissingInternal[];
}

interface PartCheck {
  readonly name: string;
  readonly without: FieldWords;
  there(app: InternalApp, probe: ObsidianEditor, win: Window | null): boolean;
}

const NEEDED = ["set", "buildLocalExtensions", "onUpdate", "showSearch", "focus", "destroy"] as const;

const PARTS: readonly PartCheck[] = [
  {
    name: "editor.clipboardManager.getSourceFile",
    without: FIELD_WORDS.missingClipboard,
    there: (_, probe) => typeof probe.clipboardManager?.getSourceFile === "function",
  },
  {
    name: "editor.editTableCell",
    without: FIELD_WORDS.missingEditTableCell,
    there: (_, probe) => typeof probe.editTableCell === "function",
  },
  {
    name: "editor.destroyTableCell",
    without: FIELD_WORDS.missingDestroyTableCell,
    there: (_, probe) => typeof probe.destroyTableCell === "function",
  },
  {
    name: "editor.search.onDocChange",
    without: FIELD_WORDS.missingSearchChange,
    there: (_, probe) => typeof probe.search?.onDocChange === "function",
  },
  {
    name: "Editor.inTableCell",
    without: FIELD_WORDS.missingInTableCell,
    there: (_, probe) => getter(probe.editor, "inTableCell"),
  },
  {
    name: "Editor.cm",
    without: FIELD_WORDS.missingEditorCm,
    there: (_, probe) => Boolean(probe.editor && "cm" in probe.editor && (probe.editor as { cm?: unknown }).cm),
  },
  {
    name: "editor.parseFrontmatter",
    without: FIELD_WORDS.missingParseFrontmatter,
    there: (_, probe) => "parseFrontmatter" in probe,
  },
  {
    name: "Language in buildLocalExtensions()",
    without: FIELD_WORDS.missingInlineLanguage,
    there: (_, probe) => probe.buildLocalExtensions().some(each => each instanceof Language),
  },
  {
    name: 'CodeMirror.getMode("hypermd")',
    without: FIELD_WORDS.missingInlineLanguage,
    there: (_app, _probe, win) => inlineMode(win) !== null,
  },
  {
    name: "workspace.activeEditor",
    without: FIELD_WORDS.missingActiveEditor,
    there: app => getterAndSetter(app.workspace, "activeEditor"),
  },
  {
    name: "editor.triggerClickableToken",
    without: FIELD_WORDS.missingClickableToken,
    there: (_, probe) => typeof probe.triggerClickableToken === "function",
  },
  {
    name: "hotkeyManager.getHotkeys",
    without: FIELD_WORDS.missingHotkeys,
    there: app => Boolean(app.hotkeyManager?.getHotkeys && app.hotkeyManager.getDefaultHotkeys),
  },
  {
    name: "new TFile(vault, path)",
    without: FIELD_WORDS.missingStandInFile,
    there: app => standIn(app, "a/b.md") !== null,
  },
  {
    name: "EditorSuggest.suggestEl and .suggestions",
    without: FIELD_WORDS.missingSuggestList,
    there: app => hasList(app),
  },
  {
    name: "internalPlugins.getEnabledPluginById",
    without: FIELD_WORDS.missingInternalPlugins,
    there: app => typeof app.internalPlugins?.getEnabledPluginById === "function",
  },
  {
    name: "commands.editorCommands",
    without: FIELD_WORDS.missingEditorCommands,
    there: app =>
      Object.keys(app.commands?.editorCommands ?? {}).length > 0
      && typeof app.commands?.executeCommandById === "function",
  },
];

export function standIn(app: App, path: string): TFile | null {
  try {
    const file = new (TFile as unknown as new (vault: App["vault"], path: string) => TFile)(app.vault, path);
    const real = app.vault.getFileByPath(path);
    file.parent = real?.parent ?? app.vault.getRoot();
    file.stat = real ? { ...real.stat } : { ctime: 0, mtime: 0, size: 0 };
    return file.path === path && file.extension === "md" ? file : null;
  } catch {
    return null;
  }
}

function hasList(app: App): boolean {
  try {
    const { suggestEl, suggestions } = new (EditorSuggest as unknown as new (app: App) => SuggestList)(app);
    return (
      Boolean(suggestEl && typeof suggestEl === "object" && "nodeType" in suggestEl)
      && typeof suggestions?.selectedItem === "number"
      && "values" in suggestions
    );
  } catch {
    return false;
  }
}

interface LegacyCodeMirror {
  getMode(config: object, mode: object): { name?: string } | null;
}

const INLINE_MODE_SPEC = {
  name: "hypermd",
  front_matter: false,
  table: false,
  fencedCodeBlockHighlighting: false,
  taskLists: false,
  headers: false,
  blockquotes: false,
  indentedCode: false,
  lists: false,
  hr: false,
  blockId: false,
};

export function inlineMode(win?: Window | null): object | null {
  try {
    const cm = (win as (Window & { CodeMirror?: LegacyCodeMirror }) | null | undefined)?.CodeMirror;
    const mode = cm?.getMode({}, INLINE_MODE_SPEC);
    return mode && mode.name !== "null" ? mode : null;
  } catch {
    return null;
  }
}

function hostDocument(app: InternalApp): Document | null {
  const fromWorkspace = app.workspace?.containerEl?.ownerDocument;
  if (fromWorkspace) return fromWorkspace;
  const activeEditor = (app.workspace as { activeEditor?: { editMode?: { cm?: { dom?: HTMLElement } } } } | undefined)?.activeEditor;
  return activeEditor?.editMode?.cm?.dom?.ownerDocument ?? null;
}

function makeProbeContainer(app: InternalApp): HTMLElement {
  const doc = hostDocument(app);
  if (doc) return doc.createElement("div");
  return createDiv();
}

const found = new WeakMap<App, Found>();

export function look(app: App, language = standalone): Found {
  const known = found.get(app);
  if (known) return known;
  const internal = app as InternalApp;
  const win = hostDocument(internal)?.defaultView ?? null;
  const Base = editorClass(internal);
  let result: Found = { Base: null, gone: [{ name: String(Base), get without() { return say(FIELD_WORDS.missingPlain, language.peek()); } }] };
  if (typeof Base !== "string") {
    try {
      result = { Base, gone: parts(internal, Base, win, language) };
    } catch (error) {
      giveUp(app, error, language);
      return look(app, language);
    }
  }
  found.set(app, result);
  return result;
}

export function giveUp(app: App, error: unknown, language = standalone): void {
  found.set(app, {
    Base: null,
    gone: [{ name: error instanceof Error ? error.message : String(error), get without() { return say(FIELD_WORDS.missingPlain, language.peek()); } }],
  });
}

export function lookAgain(app: App): void {
  found.delete(app);
}

function editorClass(app: InternalApp): ObsidianEditorClass | string {
  const create = app.embedRegistry?.embedByExtension?.md;
  if (typeof create !== "function") return "app.embedRegistry.embedByExtension.md";
  let embed: Embed | undefined;
  try {
    embed = create({ app, containerEl: makeProbeContainer(app), state: {} }, null, "");
    embed.load();
    embed.editable = true;
    embed.showEditor();
    if (!embed.editMode) return "embed.editMode after embed.showEditor()";
    const Base = Object.getPrototypeOf(Object.getPrototypeOf(embed.editMode))?.constructor as
      | ObsidianEditorClass
      | undefined;
    const missing: string[] = NEEDED.filter(name => typeof Base?.prototype?.[name] !== "function");
    if (Base) {
      for (const name of ["file", "path"]) {
        if (!getter(Base.prototype, name)) missing.push(`get ${name}`);
      }
    }
    return !Base || missing.length ? `editor class: ${missing.join(", ")}` : Base;
  } catch (error) {
    return `embed.showEditor(): ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    try {
      embed?.unload();
    } catch {
      undefined;
    }
  }
}

function parts(
  app: InternalApp,
  Base: ObsidianEditorClass,
  win: Window | null,
  language: FieldLocale,
): readonly MissingInternal[] {
  const nothing = (): void => {};
  const owner = {
    app,
    file: null,
    path: "",
    getMode: () => "source",
    showSearch: nothing,
    syncScroll: nothing,
    onMarkdownScroll: nothing,
  } as unknown as Owner;
  const probe = new Base(app, makeProbeContainer(app), owner);
  try {
    return PARTS
      .filter(part => !part.there(app, probe, win))
      .map(({ name, without }) => ({ name, get without() { return say(without, language.peek()); } }));
  } finally {
    try {
      probe.destroy();
    } catch {
      undefined;
    }
  }
}

export function descriptorOf(from: object, name: string): PropertyDescriptor | undefined {
  for (let proto: object | null = from; proto; proto = Object.getPrototypeOf(proto)) {
    const desc = Object.getOwnPropertyDescriptor(proto, name);
    if (desc) return desc;
  }
  return undefined;
}

export function getter(from: object, name: string): boolean {
  return Boolean(descriptorOf(from, name)?.get);
}

export function getterAndSetter(from: object, name: string): boolean {
  const desc = descriptorOf(from, name);
  return Boolean(desc?.get && desc?.set);
}

import { Transaction, type Extension, type StateField } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { App, EventRef, MarkdownView, TAbstractFile, TFile, WorkspaceLeaf } from "obsidian";
import type { Clock } from "../../kernel/index.ts";
import { normalizeVaultPath, type OriginTracker } from "../services/files.ts";
import { pageChanged, type Origin, type PageChange, type Pages, type Pane } from "./contract.ts";
import { PagesEngine, type ManagedPane } from "./engine.ts";
import type { JoinFn } from "./join.ts";
import { bare, cursorBehindSplit, minimalChanges, plain } from "./text.ts";

export interface PageInternalsReport {
  readonly available: readonly string[];
  readonly missing: readonly string[];
}

export interface ObsidianPagesController {
  readonly service: Pages;
  readonly engine: PagesEngine;
  readonly extension: Extension;
  readonly internals: PageInternalsReport;
  flush(): void;
  dispose(): void;
}

interface InternalMarkdownView {
  file: TFile | null;
  data?: string;
  lastSavedData?: string | null;
  dirty?: boolean;
  saving?: boolean;
  containerEl?: HTMLElement;
  editor?: {
    cm?: EditorView & { Transaction?: typeof Transaction };
    getValue?: () => string;
  };
  getViewType?: () => string;
  getMode?: () => string;
  getViewData?: () => string;
  setViewData?: (data: string, clear: boolean) => void;
  loadFrontmatter?: (data: string) => void;
  writeData?: (file: TFile, data: string, before: string) => Promise<void>;
  loadFileInternal?: (file: TFile, clear: boolean) => Promise<void>;
  onClose?: () => Promise<void>;
}

interface PendingTrustedInput {
  readonly kind: "text" | "delete" | "newline" | "compose";
  readonly data: string;
  readonly timeStamp: number;
  readonly win: Window | null;
  readonly event: Event;
}

const DIALOG_SELECTOR = ".modal-container, .orbit-dialog, .orbit-modal, [role='dialog'], [aria-modal='true']";
const TRUSTED_WINDOW_MS = 250;

function isVaultFile(file: TAbstractFile | null | undefined): file is TFile {
  if (!file) return false;
  if (Array.isArray((file as { children?: unknown }).children)) return false;
  return typeof file.path === "string";
}

function isMarkdownPath(path: string): boolean {
  return /\.(?:md|markdown)$/i.test(path);
}

function isInsideDialog(el: Element | null | undefined): boolean {
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(el.closest(DIALOG_SELECTOR));
}

function isPageMarkdownView(view: unknown, markdownViewClass?: abstract new (...args: never[]) => unknown): view is InternalMarkdownView {
  if (!view || typeof view !== "object") return false;
  if (typeof markdownViewClass === "function" && view instanceof markdownViewClass) return true;
  const maybe = view as InternalMarkdownView;
  return typeof maybe.getViewData === "function"
    && typeof maybe.setViewData === "function"
    && maybe.getViewType?.() === "markdown";
}

function isPageEditorOf(view: InternalMarkdownView, cm: unknown): cm is EditorView & Pane {
  if (!cm || typeof cm !== "object") return false;
  const candidate = cm as Partial<EditorView>;
  if (typeof candidate.dispatch !== "function" || typeof candidate.state?.doc?.toString !== "function") return false;
  if (view.editor?.cm !== cm) return false;
  if (view.containerEl && view.containerEl.isConnected === false) return false;
  const dom = candidate.contentDOM ?? candidate.dom;
  if (dom) {
    if (view.containerEl && typeof view.containerEl.contains === "function" && !view.containerEl.contains(dom)) {
      return false;
    }
    if (isInsideDialog(dom)) return false;
  }
  return true;
}

function resolveTransaction(cm: Pane & { Transaction?: typeof Transaction }): typeof Transaction {
  return cm.Transaction ?? Transaction;
}

function applyToView(
  view: InternalMarkdownView,
  cm: Pane & { Transaction?: typeof Transaction; state: EditorView["state"] },
  nextText: string,
  options: { readonly addToHistory: boolean; readonly userEvent: string },
): boolean {
  try {
    if (cm.composing) return false;
    const before = cm.state.doc.toString();
    const changes = minimalChanges(before, nextText);
    if (changes.length) {
      const Tr = resolveTransaction(cm);
      const annotations = !options.addToHistory && Tr?.addToHistory?.of ? [Tr.addToHistory.of(false)] : undefined;
      cm.dispatch({
        changes: changes.length === 1 ? changes[0] : changes,
        userEvent: options.userEvent,
        ...cursorBehindSplit(cm.state, changes),
        ...(annotations ? { annotations } : {}),
      });
    }
    if (view.getMode?.() === "preview") {
      view.data = nextText;
      view.setViewData?.(nextText, false);
      view.loadFrontmatter?.(nextText);
    } else if (typeof view.data === "string" && plain(view.data) !== nextText) {
      view.data = nextText;
      view.loadFrontmatter?.(nextText);
    }
    if (cm.state.doc.toString() !== nextText) return false;
    return true;
  } catch {
    return false;
  }
}

export function probePageInternals(proto: Record<string, unknown> | null | undefined): PageInternalsReport {
  const names = ["writeData", "loadFileInternal", "onClose"];
  const available: string[] = [];
  const missing: string[] = [];
  for (const name of names) {
    if (proto && typeof proto[name] === "function") available.push(name);
    else missing.push(name);
  }
  return { available, missing };
}

export function createObsidianPages(options: {
  readonly app: App;
  readonly clock: Clock;
  readonly emit: (sig: typeof pageChanged, change: PageChange) => void;
  readonly signal: AbortSignal;
  readonly origins?: OriginTracker;
  readonly onTypedEdit?: (file: TFile, doc: { toString(): string } | null) => void;
  readonly join?: JoinFn;
  readonly restMs?: number;
  readonly composePollMs?: number;
  readonly viewPrototype?: Record<string, unknown>;
  readonly markdownViewClass?: abstract new (...args: never[]) => unknown;
  readonly editorInfoField?: StateField<unknown>;
  readonly registerEditorExtension?: (extension: Extension) => void;
}): ObsidianPagesController {
  const { app, clock, emit, signal, origins, onTypedEdit, markdownViewClass, editorInfoField } = options;
  const lastFocus = new WeakMap<object, number>();
  const pendingInputs = new WeakMap<EditorView, PendingTrustedInput>();
  const taintedSinceSave = new WeakSet<TFile>();
  const loadingViews = new WeakSet<InternalMarkdownView>();
  let focusTick = 0;
  let active = true;

  const markFocused = (view: object | null | undefined) => {
    if (view) lastFocus.set(view, ++focusTick);
  };

  const collectMarkdownViews = (cleanPath: string): { readonly view: InternalMarkdownView; readonly cm: EditorView & Pane }[] => {
    const seen = new Set<InternalMarkdownView>();
    const out: { readonly view: InternalMarkdownView; readonly cm: EditorView & Pane }[] = [];
    const inspectLeaf = (leaf: WorkspaceLeaf | null | undefined) => {
      const view = leaf?.view;
      if (!isPageMarkdownView(view, markdownViewClass) || seen.has(view)) return;
      if (!isVaultFile(view.file)) return;
      if (normalizeVaultPath(view.file.path) !== cleanPath) return;
      const cm = view.editor?.cm;
      if (!isPageEditorOf(view, cm)) return;
      seen.add(view);
      out.push({ view, cm });
    };
    for (const leaf of app.workspace?.getLeavesOfType?.("markdown") ?? []) inspectLeaf(leaf);
    app.workspace?.iterateAllLeaves?.(leaf => inspectLeaf(leaf));

    const activeView: unknown = markdownViewClass
      ? (app.workspace?.getActiveViewOfType?.(markdownViewClass as typeof MarkdownView) ?? null)
      : null;
    out.sort((a, b) => {
      const aActive = (a.view as unknown) === activeView || a.cm.hasFocus ? 1 : 0;
      const bActive = (b.view as unknown) === activeView || b.cm.hasFocus ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      return (lastFocus.get(b.view) ?? 0) - (lastFocus.get(a.view) ?? 0);
    });
    return out;
  };

  const toManagedPane = (view: InternalMarkdownView, cm: EditorView & Pane): ManagedPane => ({
    pane: cm,
    view,
    text: () => {
      if (view.getMode?.() === "preview" && typeof view.getViewData === "function") {
        return plain(view.getViewData());
      }
      return cm.state.doc.toString();
    },
    isComposing: () => cm.composing === true,
    apply: (nextText, opts) => applyToView(view, cm, nextText, opts),
    markSaved: (raw, plainText) => {
      const bareRaw = bare(raw);
      view.lastSavedData = bareRaw;
      const current = view.getMode?.() === "preview" && typeof view.getViewData === "function"
        ? plain(view.getViewData())
        : cm.state.doc.toString();
      if (current === plainText) {
        view.data = plainText;
        view.dirty = false;
        if (isVaultFile(view.file)) taintedSinceSave.delete(view.file);
      } else {
        view.dirty = true;
      }
    },
    markDirty: () => {
      view.dirty = true;
    },
    waitComposeEnd: waitSignal => {
      const dom = cm.contentDOM;
      if (!dom || typeof dom.addEventListener !== "function") {
        return new Promise<void>(resolve => {
          waitSignal.addEventListener("abort", () => resolve(), { once: true });
        });
      }
      return new Promise<void>(resolve => {
        const done = () => resolve();
        dom.addEventListener("compositionend", done, { once: true, signal: waitSignal });
        waitSignal.addEventListener("abort", done, { once: true });
      });
    },
  });

  const findFile = (cleanPath: string): TFile | null => {
    const found = app.vault.getAbstractFileByPath(cleanPath);
    return isVaultFile(found) ? found : null;
  };

  const engine = new PagesEngine({
    clock,
    signal,
    ...(options.join ? { join: options.join } : {}),
    ...(options.restMs !== undefined ? { restMs: options.restMs } : {}),
    ...(options.composePollMs !== undefined ? { composePollMs: options.composePollMs } : {}),
    emit: change => emit(pageChanged, change),
    readDisk: async cleanPath => {
      const file = findFile(cleanPath);
      if (file) {
        try {
          return await app.vault.read(file);
        } catch {
          return undefined;
        }
      }
      try {
        if (await app.vault.adapter.exists(cleanPath)) return await app.vault.adapter.read(cleanPath);
      } catch {}
      return undefined;
    },
    processDisk: async (cleanPath, origin, work) => {
      const file = findFile(cleanPath);
      if (!file) return { found: false };
      let finalRaw: string | undefined;
      try {
        await app.vault.process(file, found => {
          const decision = work(found);
          if (decision.write === null || decision.write === found) {
            finalRaw = found;
            return found;
          }
          if (origin.is === "orbit") {
            origins?.markOrbit(cleanPath, origin.by, origin.module);
          }
          finalRaw = decision.write;
          return decision.write;
        });
        return { found: true, ...(finalRaw !== undefined ? { raw: finalRaw } : {}) };
      } catch (error) {
        const code = (error as { code?: string } | null)?.code;
        if (code === "ENOENT") return { found: false };
        throw error;
      }
    },
    panesOf: cleanPath => collectMarkdownViews(cleanPath).map(({ view, cm }) => toManagedPane(view, cm)),
  });

  const initialSeen = new Set<InternalMarkdownView>();
  const registerInitialLeaf = (leaf: WorkspaceLeaf | null | undefined) => {
    const view = leaf?.view;
    if (!isPageMarkdownView(view, markdownViewClass) || initialSeen.has(view) || !isVaultFile(view.file)) return;
    const cm = view.editor?.cm;
    if (!isPageEditorOf(view, cm)) return;
    initialSeen.add(view);
    const base = typeof view.lastSavedData === "string" ? view.lastSavedData : cm.state.doc.toString();
    engine.onPaneOpened(view.file.path, toManagedPane(view, cm), base);
  };
  for (const leaf of app.workspace?.getLeavesOfType?.("markdown") ?? []) registerInitialLeaf(leaf);
  app.workspace?.iterateAllLeaves?.(leaf => registerInitialLeaf(leaf));

  const classifyTrusted = (
    view: EditorView,
    pending: PendingTrustedInput | undefined,
    transactions: readonly Transaction[],
    inserted: string,
    deleted: number,
  ): boolean => {
    if (!pending || pending.event.defaultPrevented) return false;
    const ownerDoc = view.contentDOM?.ownerDocument;
    const focused = view.hasFocus || Boolean(
      ownerDoc && (ownerDoc.activeElement === view.contentDOM || view.contentDOM.contains(ownerDoc.activeElement)),
    );
    if (!focused) return false;
    const perf = pending.win?.performance ?? (typeof performance !== "undefined" ? performance : null);
    if (perf && perf.now() - pending.timeStamp > TRUSTED_WINDOW_MS) return false;
    const docChanging = transactions.filter(tr => tr.docChanged);
    if (!docChanging.length) return false;
    if (docChanging.some(tr => tr.isUserEvent("input.paste") || tr.isUserEvent("input.drop"))) return false;
    if (pending.kind === "text") {
      return docChanging.every(tr => tr.isUserEvent("input.type")) && inserted === pending.data;
    }
    if (pending.kind === "compose") {
      return docChanging.every(tr => tr.isUserEvent("input.type") || tr.isUserEvent("input.compose"))
        && (pending.data ? pending.data.includes(inserted) : deleted > 0 && inserted === "");
    }
    if (pending.kind === "newline") {
      return docChanging.every(tr => tr.isUserEvent("input.type") || tr.isUserEvent("input"))
        && inserted.includes("\n");
    }
    if (pending.kind === "delete") {
      return docChanging.every(tr => (tr.isUserEvent("delete") || tr.isUserEvent("input.type")) && !tr.isUserEvent("delete.cut"))
        && deleted > 0 && inserted === "";
    }
    return false;
  };

  const extension: Extension = [
    EditorView.domEventObservers({
      focus(_event, view) {
        if (!active) return;
        const info = (editorInfoField ? view.state.field(editorInfoField, false) : undefined);
        if (isPageMarkdownView(info, markdownViewClass) && isPageEditorOf(info, view)) markFocused(info);
      },
      paste(_event, view) {
        pendingInputs.delete(view);
      },
      drop(_event, view) {
        pendingInputs.delete(view);
      },
      beforeinput(event, view) {
        if (!active) return;
        pendingInputs.delete(view);
        if (!event.isTrusted) return;
        const win = view.contentDOM.ownerDocument?.defaultView ?? null;
        const inputType = event.inputType ?? "";
        if (inputType.includes("Paste") || inputType.includes("Drop") || inputType === "insertFromYank") {
          return;
        }
        if (inputType === "insertText" && typeof event.data === "string" && event.data.length > 0) {
          pendingInputs.set(view, { kind: "text", data: event.data, timeStamp: event.timeStamp, win, event });
        } else if (inputType === "insertCompositionText" || inputType === "insertFromComposition") {
          pendingInputs.set(view, { kind: "compose", data: event.data ?? "", timeStamp: event.timeStamp, win, event });
        } else if (inputType === "insertLineBreak" || inputType === "insertParagraph") {
          pendingInputs.set(view, { kind: "newline", data: "\n", timeStamp: event.timeStamp, win, event });
        } else if (/^delete(?:Content|Word|SoftLine|HardLine)/.test(inputType)) {
          pendingInputs.set(view, { kind: "delete", data: "", timeStamp: event.timeStamp, win, event });
        }
      },
      keydown(event, view) {
        if (!active || !event.isTrusted) return;
        const win = view.contentDOM.ownerDocument?.defaultView ?? null;
        if (event.key === "Enter") {
          pendingInputs.set(view, { kind: "newline", data: "\n", timeStamp: event.timeStamp, win, event });
        } else if (event.key === "Backspace" || event.key === "Delete") {
          pendingInputs.set(view, { kind: "delete", data: "", timeStamp: event.timeStamp, win, event });
        }
      },
      compositionend(event, view) {
        if (!active) return;
        const info = (editorInfoField ? view.state.field(editorInfoField, false) : undefined);
        if (!isPageMarkdownView(info, markdownViewClass) || !isVaultFile(info.file) || !isPageEditorOf(info, view)) return;
        if (event.isTrusted) {
          const win = view.contentDOM.ownerDocument?.defaultView ?? null;
          pendingInputs.set(view, { kind: "compose", data: event.data ?? "", timeStamp: event.timeStamp, win, event });
        }
        const path = info.file.path;
        queueMicrotask(() => {
          if (active) engine.onCompositionEnd(path);
        });
      },
    }),
    EditorView.updateListener.of(update => {
      if (!active || !update.docChanged) return;
      const { view, state } = update;
      const pending = pendingInputs.get(view);
      pendingInputs.delete(view);
      const info = (editorInfoField ? state.field(editorInfoField, false) : undefined);
      if (!isPageMarkdownView(info, markdownViewClass) || !isVaultFile(info.file) || !isPageEditorOf(info, view)) return;
      if (loadingViews.has(info)) return;
      const path = info.file.path;
      if (engine.isInTurn(path)) return;
      const docText = state.doc.toString();
      if (!pending && !update.startState.doc.length && typeof info.data === "string" && docText === plain(info.data)) {
        engine.onPaneMirrored(view, docText);
        return;
      }
      let inserted = "";
      let deleted = 0;
      update.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
        deleted += toA - fromA;
        inserted += text.toString();
      });
      const isTyped = classifyTrusted(view, pending, update.transactions, inserted, deleted);
      if (!isTyped && !view.hasFocus && engine.isMirroredText(path, view, docText)) {
        engine.onPaneMirrored(view, docText);
        return;
      }
      if (view.hasFocus || isTyped) markFocused(info);
      if (!isTyped) taintedSinceSave.add(info.file);
      onTypedEdit?.(info.file, isTyped && !taintedSinceSave.has(info.file) ? state.doc : null);
      engine.onPaneEdited(path, view, docText, isTyped);
    }),
  ];

  options.registerEditorExtension?.(extension);

  const proto = options.viewPrototype
    ?? (typeof markdownViewClass === "function" ? (markdownViewClass.prototype as unknown as Record<string, unknown>) : undefined);
  const internals = probePageInternals(proto);
  const restores: (() => void)[] = [];

  const wrapMethod = (
    name: string,
    handler: (view: InternalMarkdownView, native: (...args: unknown[]) => unknown, args: unknown[]) => unknown,
  ) => {
    if (!proto || typeof proto[name] !== "function") return;
    const own = Object.hasOwn(proto, name);
    const native = proto[name] as (...args: unknown[]) => unknown;
    const wrapped = function (this: InternalMarkdownView, ...args: unknown[]) {
      if (!active) return native.apply(this, args);
      return handler(this, native, args);
    };
    proto[name] = wrapped;
    restores.push(() => {
      if (proto[name] === wrapped) {
        if (own) proto[name] = native;
        else delete proto[name];
      }
    });
  };

  wrapMethod("writeData", async (view, native, args) => {
    const file = args[0] as TFile | undefined;
    const data = args[1] as string | undefined;
    const before = args[2] as string | undefined;
    if (!isVaultFile(file) || !isMarkdownPath(file.path)) return await native.apply(view, args);
    if (typeof before === "string") engine.seedOpen(file.path, before);
    const cleanPath = normalizeVaultPath(file.path);
    const stillOpen = collectMarkdownViews(cleanPath).some(item => item.view === view);
    let saved = false;
    const modify = async () => {
      saved = stillOpen
        ? await engine.saveOpen(file.path, { is: "other" })
        : await engine.onPaneClosing(file.path, plain(data ?? ""), typeof before === "string" ? before : undefined);
    };
    const proxyVault = Object.create(app.vault, { modify: { value: modify } });
    const proxyApp = Object.create(app, { vault: { value: proxyVault } });
    const proxyView = Object.create(view, { app: { value: proxyApp } });
    try {
      const result = await native.call(proxyView, file, data, before);
      if (view.file === file) {
        if (saved) {
          const latest = engine.diskBase(file.path);
          if (latest !== undefined) {
            view.lastSavedData = bare(latest);
            const current = view.getMode?.() === "preview" && typeof view.getViewData === "function"
              ? plain(view.getViewData())
              : (view.editor?.cm?.state.doc.toString() ?? plain(data ?? ""));
            view.dirty = current !== plain(latest);
            if (!view.dirty) taintedSinceSave.delete(file);
          }
        } else {
          if (typeof before === "string") view.lastSavedData = before;
          view.dirty = true;
        }
      }
      return result;
    } catch (error) {
      if (view.file === file) {
        if (typeof before === "string") view.lastSavedData = before;
        view.dirty = true;
      }
      throw error;
    }
  });

  wrapMethod("loadFileInternal", async (view, native, args) => {
    const file = args[0] as TFile | undefined;
    const clear = Boolean(args[1]);
    if (!isVaultFile(file) || !isMarkdownPath(file.path)) return await native.apply(view, args);
    if (!clear) {
      if (view.file === file) {
        await engine.onExternalDiskChange(file.path);
        return;
      }
      return await native.apply(view, args);
    }
    const previousFile = view.file && view.file !== file && isMarkdownPath(view.file.path) ? view.file : null;
    if (previousFile) {
      const currentText = typeof view.getViewData === "function" ? plain(view.getViewData()) : null;
      const lastSaved = typeof view.lastSavedData === "string" ? view.lastSavedData : undefined;
      const knownBase = engine.diskBase(previousFile.path);
      const needsFlush = currentText !== null && (
        (lastSaved !== undefined && currentText !== plain(lastSaved))
        || (knownBase !== undefined && currentText !== plain(knownBase))
      );
      if (needsFlush) {
        await engine.onPaneClosing(previousFile.path, currentText, lastSaved);
      }
    }
    loadingViews.add(view);
    try {
      const result = await native.apply(view, args);
      const cm = view.editor?.cm;
      if (view.file === file && isPageEditorOf(view, cm)) {
        const base = typeof view.lastSavedData === "string" ? view.lastSavedData : cm.state.doc.toString();
        engine.onPaneOpened(file.path, toManagedPane(view, cm), base);
      }
      return result;
    } finally {
      loadingViews.delete(view);
      if (previousFile) engine.onPaneClosed(previousFile.path, view);
    }
  });

  wrapMethod("onClose", async (view, native, args) => {
    const file = view.file;
    const closingPath = isVaultFile(file) && isMarkdownPath(file.path) ? file.path : null;
    if (closingPath) {
      const currentText = typeof view.getViewData === "function" ? plain(view.getViewData()) : null;
      const lastSaved = typeof view.lastSavedData === "string" ? view.lastSavedData : undefined;
      const knownBase = engine.diskBase(closingPath);
      const needsFlush = currentText !== null && (
        (lastSaved !== undefined && currentText !== plain(lastSaved))
        || (knownBase !== undefined && currentText !== plain(knownBase))
      );
      if (needsFlush) {
        await engine.onPaneClosing(closingPath, currentText, lastSaved);
      }
    }
    try {
      return await native.apply(view, args);
    } finally {
      if (closingPath) engine.onPaneClosed(closingPath, view);
    }
  });

  const refs: EventRef[] = [
    app.vault.on("modify", file => {
      if (!active || !isVaultFile(file) || !isMarkdownPath(file.path)) return;
      void engine.onExternalDiskChange(file.path).catch(() => {});
    }),
    app.vault.on("delete", file => {
      if (!active || !isVaultFile(file)) return;
      engine.onFileDeleted(file.path);
    }),
    app.vault.on("rename", (file, oldPath) => {
      if (!active || !isVaultFile(file)) return;
      engine.onFileRenamed(oldPath, file.path);
    }),
    app.workspace.on("active-leaf-change", leaf => {
      if (!active) return;
      if (isPageMarkdownView(leaf?.view, markdownViewClass)) markFocused(leaf.view);
    }),
  ];

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    active = false;
    for (const restore of restores.splice(0)) restore();
    for (const ref of refs.splice(0)) {
      app.vault.offref(ref);
      app.workspace.offref(ref);
    }
    engine.dispose();
  };
  signal.addEventListener("abort", dispose, { once: true });

  return {
    service: engine.service,
    engine,
    extension,
    internals,
    flush: () => engine.flushChanges(),
    dispose,
  };
}

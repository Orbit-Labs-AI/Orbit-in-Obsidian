import { Transaction, type Extension, type StateField } from "@codemirror/state";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import type { App, EventRef, MarkdownView, TAbstractFile, TFile, WorkspaceLeaf } from "obsidian";
import type { Protection } from "../host/protection.ts";
import { Refusal, type Clock } from "../../kernel/index.ts";
import { normalizeVaultPath, type OriginTracker } from "../services/files.ts";
import { carriedMoves } from "./carried-moves.ts";
import type { ClashStore } from "./clash.ts";
import { isRenameTurn, pageChanged, type PageChange, type Pages, type Pane } from "./contract.ts";
import { PagesEngine, type EditSource, type LooseWords, type ManagedPane } from "./engine.ts";
import { bytesEqual, encodeUtf8, isTruncatedBytes, isTruncatedText, sameStamp, type FileStamp, type RecoveryReport, type WriteJournal } from "./journal.ts";
import type { JoinFn } from "./join.ts";
import { bare, cursorBehindSplit, minimalChanges, plain, type TextChange } from "./text.ts";

export interface PageInternalsReport {
  readonly available: readonly string[];
  readonly missing: readonly string[];
}

export interface ObsidianPagesController {
  readonly service: Pages;
  readonly engine: PagesEngine;
  readonly note: PagesEngine["note"];
  readonly carriedMoves: ReturnType<typeof carriedMoves>;
  readonly extension: Extension;
  readonly internals: PageInternalsReport;
  recover(): Promise<RecoveryReport>;
  flush(): void;
  close(): Promise<void>;
  dispose(): void;
}

type Editor = EditorView & Pane & { Transaction?: typeof Transaction };

interface Saves {
  file: TFile | null;
  lastSavedData?: string | null;
  dirty?: boolean;
  containerEl?: HTMLElement;
  requestSave?: () => void;
}

interface InternalMarkdownView extends Saves {
  data?: string;
  editor?: { cm?: Editor };
  getViewType?: () => string;
  getMode?: () => string;
  getViewData?: () => string;
  setViewData?: (data: string, clear: boolean) => void;
  loadFrontmatter?: (data: string) => void;
}

interface Card extends Saves {
  data: string;
  before?: string;
  after?: string;
  text?: string;
  subpath?: string;
  editMode?: { cm?: Editor } | null;
  register?: (end: () => void) => void;
}

interface Internals {
  readonly embedRegistry?: { readonly embedByExtension?: Record<string, (...args: unknown[]) => unknown> };
}

interface PendingTrustedInput {
  readonly kind: "text" | "delete" | "newline" | "compose" | "paste" | "drop" | "undo" | "redo";
  readonly data: string;
  readonly timeStamp: number;
  readonly win: Window | null;
  readonly event: Event;
}

type Prototype = Record<string, unknown>;
type Native = (...args: unknown[]) => unknown;

const DIALOG_SELECTOR = ".modal-container, .orbit-dialog, .orbit-modal, [role='dialog'], [aria-modal='true']";
const TRUSTED_WINDOW_MS = 250;
const PANE_METHODS = ["save", "writeData", "loadFileInternal"];
const LINE_BREAK = /^\n[ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[^\]\n]\][ \t]+)?)?$/;

function isVaultFile(file: TAbstractFile | null | undefined): file is TFile {
  if (!file) return false;
  if (Array.isArray((file as { children?: unknown }).children)) return false;
  return typeof file.path === "string";
}

function isGone(file: TFile): boolean {
  return (file as { deleted?: boolean }).deleted === true;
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

function isEditorIn(owner: Saves, cm: unknown): cm is Editor {
  const candidate = cm as Partial<EditorView> | null | undefined;
  return typeof candidate?.dispatch === "function" && typeof candidate.state?.doc?.toString === "function"
    && owner.containerEl?.isConnected !== false;
}

function isPageEditorOf(owner: Saves, cm: unknown): cm is Editor {
  if (!isEditorIn(owner, cm)) return false;
  const { containerEl } = owner;
  const candidate = cm as Partial<EditorView>;
  const dom = candidate.contentDOM ?? candidate.dom;
  return !dom || (!isInsideDialog(dom) && (typeof containerEl?.contains !== "function" || containerEl.contains(dom)));
}

function shownIn(view: InternalMarkdownView): string {
  if (view.getMode?.() !== "preview" && view.editor?.cm) return view.editor.cm.state.doc.toString();
  return plain(view.getViewData?.() ?? view.data ?? "");
}

function saveLater(owner: Saves): void {
  owner.dirty = true;
  owner.requestSave?.();
}

function bringAround(card: Card, was: string, whole: string): boolean {
  const from = card.before?.length ?? 0;
  const tail = card.after?.length ?? 0;
  const to = was.length - tail;
  const changes = minimalChanges(was, whole);
  if (!changes.every(change => change.to <= from || change.from >= to)) return false;
  const shift = changes.reduce((sum, change) => change.to <= from ? sum + change.insert.length - (change.to - change.from) : sum, 0);
  const shown = card.data.slice(from, card.data.length - tail);
  card.before = whole.slice(0, from + shift);
  card.after = whole.slice(to + shift);
  card.data = card.before + shown + card.after;
  card.lastSavedData = whole;
  card.dirty = card.data !== whole;
  return true;
}

function changeEditor(cm: Editor, nextText: string, options: { readonly addToHistory: boolean; readonly userEvent: string; readonly changes?: readonly TextChange[] }): void {
  const changes = options.changes ?? minimalChanges(cm.state.doc.toString(), nextText);
  if (!changes.length) return;
  const { addToHistory } = cm.Transaction ?? Transaction;
  cm.dispatch({
    changes,
    userEvent: options.userEvent,
    ...cursorBehindSplit(cm.state, changes),
    ...(options.addToHistory ? {} : { annotations: [addToHistory.of(false)] }),
  });
}

export function probePageInternals(proto: Prototype | null | undefined): PageInternalsReport {
  const isThere = (name: string) => typeof proto?.[name] === "function";
  return { available: PANE_METHODS.filter(isThere), missing: PANE_METHODS.filter(name => !isThere(name)) };
}

export function createObsidianPages(options: {
  readonly app: App;
  readonly mobile: boolean;
  readonly clock: Clock;
  readonly emit: (sig: typeof pageChanged, change: PageChange) => void;
  readonly signal: AbortSignal;
  readonly origins: OriginTracker;
  readonly clashes: ClashStore;
  readonly journal?: WriteJournal;
  readonly protection: Pick<Protection, "excluded" | "check" | "keep" | "verify">;
  readonly keptAside: (path: string, others: readonly string[]) => void;
  readonly outlived: (path: string) => void;
  readonly join?: JoinFn;
  readonly restMs?: number;
  readonly composePollMs?: number;
  readonly viewPrototype?: Prototype;
  readonly markdownViewClass?: abstract new (...args: never[]) => unknown;
  readonly editorInfoField?: StateField<unknown>;
  readonly registerEditorExtension?: (extension: Extension) => void;
}): ObsidianPagesController {
  const { app, clock, emit, signal, origins, markdownViewClass, editorInfoField } = options;
  const stopping = new AbortController();
  const lastFocus = new WeakMap<object, number>();
  const pendingInputs = new WeakMap<EditorView, PendingTrustedInput>();
  const leaving = new WeakSet<Saves>();
  const departing = new Set<InternalMarkdownView>();
  let ending: TFile | undefined;
  const cards = new Set<Card>();
  /** A view of Obsidian has an `editMode` as well. */
  const isCard = (owner: Saves): owner is Card => cards.has(owner as Card);
  let focusTick = 0;
  let active = true;

  const markFocused = (view: object | null | undefined) => {
    if (view) lastFocus.set(view, ++focusTick);
  };
  const isOf = (owner: Saves, cleanPath: string) => isVaultFile(owner.file) && normalizeVaultPath(owner.file.path) === cleanPath
    && typeof owner.lastSavedData === "string" && (owner.file === ending || !isGone(owner.file));
  const shows = (owner: Saves, cleanPath: string) => isOf(owner, cleanPath) && !leaving.has(owner);
  const editorOfCard = (card: Card): Editor | undefined => {
    const cm = card.editMode?.cm;
    return !card.subpath && isEditorIn(card, cm) && !isInsideDialog(card.containerEl) ? cm : undefined;
  };

  const collectOpen = (cleanPath: string): { readonly owner: InternalMarkdownView | Card; readonly cm: Editor }[] => {
    const seen = new Set<InternalMarkdownView | Card>();
    const out: { readonly owner: InternalMarkdownView | Card; readonly cm: Editor }[] = [];
    const inspectLeaf = (leaf: WorkspaceLeaf | null | undefined) => {
      const view = leaf?.view;
      if (!isPageMarkdownView(view, markdownViewClass) || seen.has(view) || !shows(view, cleanPath)) return;
      const cm = view.editor?.cm;
      if (!isPageEditorOf(view, cm)) return;
      seen.add(view);
      out.push({ owner: view, cm });
    };
    for (const leaf of app.workspace?.getLeavesOfType?.("markdown") ?? []) inspectLeaf(leaf);
    app.workspace?.iterateAllLeaves?.(leaf => inspectLeaf(leaf));
    for (const card of cards) {
      const cm = shows(card, cleanPath) ? editorOfCard(card) : undefined;
      if (cm) out.push({ owner: card, cm });
    }

    const activeView: unknown = markdownViewClass
      ? (app.workspace?.getActiveViewOfType?.(markdownViewClass as typeof MarkdownView) ?? null)
      : null;
    out.sort((a, b) => {
      const aActive = (a.owner as unknown) === activeView || a.cm.hasFocus ? 1 : 0;
      const bActive = (b.owner as unknown) === activeView || b.cm.hasFocus ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      return (lastFocus.get(b.owner) ?? 0) - (lastFocus.get(a.owner) ?? 0);
    });
    return out;
  };

  const managedPane = (owner: Saves, cm: Editor, text: () => string, bring: (next: string) => void): ManagedPane => ({
    pane: cm,
    view: owner,
    text,
    base: () => owner.lastSavedData ?? undefined,
    holds: path => isVaultFile(owner.file) && normalizeVaultPath(owner.file.path) === path && typeof owner.lastSavedData === "string"
      && (isCard(owner) ? owner.editMode?.cm : (owner as InternalMarkdownView).editor?.cm) === cm,
    isComposing: () => cm.composing === true,
    apply: (next, opts) => {
      if (cm.composing) return false;
      try {
        changeEditor(cm, next, opts);
        bring(next);
        return cm.state.doc.toString() === next && text() === next;
      } catch {
        return false;
      }
    },
    withdraw: written => {
      const steps = cm.composing ? null : written.withdraw(cm.state, [cm.scrollSnapshot()]);
      if (!steps) return false;
      cm.dispatch(steps);
      bring(cm.state.doc.toString());
      return true;
    },
    markSaved: (raw, plainText) => {
      owner.lastSavedData = bare(raw);
      owner.dirty = text() !== plainText;
    },
    markDirty: () => saveLater(owner),
    waitComposeEnd: waitSignal => new Promise<void>(resolve => {
      waitSignal.addEventListener("abort", () => resolve(), { once: true });
      cm.contentDOM?.addEventListener?.("compositionend", () => resolve(), { once: true, signal: waitSignal });
    }),
  });
  const viewPane = (view: InternalMarkdownView, cm: Editor) => managedPane(view, cm, () => shownIn(view), next => {
    const isPreview = view.getMode?.() === "preview";
    if (!isPreview && (typeof view.data !== "string" || plain(view.data) === next)) return;
    if (isPreview) view.setViewData?.(next, false);
    view.data = next;
    view.loadFrontmatter?.(next);
  });
  const cardPane = (card: Card, cm: Editor) => managedPane(card, cm, () => cm.state.doc.toString(), next => {
    card.data = next;
    card.text = next;
  });

  const looseOf = (cleanPath: string): LooseWords[] => [...cards].flatMap(card => {
    if (!shows(card, cleanPath) || editorOfCard(card) || card.dirty === false) return [];
    const text = plain(card.data);
    const base = plain(card.lastSavedData ?? "");
    if (text === base) return [];
    return { base, text, saved: whole => {
      if (bringAround(card, text, whole)) return;
      card.lastSavedData = text;
      card.dirty = plain(card.data) !== text;
    } };
  });

  const findFile = (cleanPath: string): TFile | null => {
    const found = app.vault.getAbstractFileByPath(cleanPath);
    return isVaultFile(found) ? found : null;
  };

  const stamp = async (path: string): Promise<FileStamp | undefined> => {
    const info = await app.vault.adapter.stat?.(path);
    if (info && Number.isFinite(info.ctime) && Number.isFinite(info.mtime)) return { ctime: info.ctime, mtime: info.mtime };
    return undefined;
  };

  const engine = new PagesEngine({
    stamp,
    clock,
    signal: AbortSignal.any([signal, stopping.signal]),
    clashes: options.clashes,
    ...(options.journal ? { journal: options.journal } : {}),
    protection: options.protection,
    requiresLanding: !options.mobile,
    ...(options.join ? { join: options.join } : {}),
    ...(options.restMs !== undefined ? { restMs: options.restMs } : {}),
    ...(options.composePollMs !== undefined ? { composePollMs: options.composePollMs } : {}),
    emit: change => emit(pageChanged, change),
    exists: path => app.vault.adapter.exists(path),
    read: path => {
      const file = findFile(path);
      return file ? app.vault.read(file) : app.vault.adapter.read(path);
    },
    readBytes: async path => await app.vault.adapter.exists(path) ? new Uint8Array(await app.vault.adapter.readBinary(path)) : null,
    writeBytes: async (path, bytes, install) => {
      origins.markCarrier(path);
      if (install) return install();
      const { adapter } = app.vault;
      const folder = path.slice(0, path.lastIndexOf("/"));
      if (!bytes) await adapter.remove(path);
      else {
        if (path.includes("/") && !await adapter.exists(folder)) await adapter.mkdir(folder);
        await adapter.writeBinary(path, new Uint8Array(bytes).buffer);
      }
    },
    restoreText: async (path, was, wanted, expected, seen) => {
      options.protection.check(path);
      const file = findFile(path);
      if (file) {
        let restored = false;
        await app.vault.process(file, found => {
          options.protection.check(path);
          if (file.path !== path || expected && !sameStamp(expected, file.stat)
            || seen !== undefined && seen !== found || !isTruncatedText(found, was, wanted)) return found;
          restored = true;
          return was;
        });
        return restored;
      }
      const { adapter } = app.vault;
      if (await adapter.exists(path)) {
        const diskBytes = new Uint8Array(await adapter.readBinary(path));
        if (expected && !sameStamp(expected, await stamp(path)) || seen !== undefined && !bytesEqual(diskBytes, encodeUtf8(seen))
          || !isTruncatedBytes(diskBytes, encodeUtf8(was), encodeUtf8(wanted))) return false;
        options.protection.check(path);
        await adapter.writeBinary(path, new Uint8Array(encodeUtf8(was)).buffer);
        return true;
      }
      if (expected || seen !== undefined || !was.length) return false;
      const folder = path.slice(0, path.lastIndexOf("/"));
      if (path.includes("/") && !await adapter.exists(folder)) await adapter.mkdir(folder);
      options.protection.check(path);
      if (await adapter.exists(path)) return false;
      if (typeof app.vault.create === "function") await app.vault.create(path, was);
      else await adapter.writeBinary(path, new Uint8Array(encodeUtf8(was)).buffer);
      return true;
    },
    restoreBytes: async (path, was, wanted, expected, seen) => {
      options.protection.check(path);
      const { adapter } = app.vault;
      if (await adapter.exists(path)) {
        const diskBytes = new Uint8Array(await adapter.readBinary(path));
        if (expected && !sameStamp(expected, await stamp(path)) || seen && !bytesEqual(diskBytes, seen)
          || !isTruncatedBytes(diskBytes, was, wanted)) return false;
        options.protection.check(path);
        await adapter.writeBinary(path, new Uint8Array(was).buffer);
        return true;
      }
      if (expected || seen !== undefined || !was.byteLength) return false;
      const folder = path.slice(0, path.lastIndexOf("/"));
      if (path.includes("/") && !await adapter.exists(folder)) await adapter.mkdir(folder);
      options.protection.check(path);
      if (await adapter.exists(path)) return false;
      await adapter.writeBinary(path, new Uint8Array(was).buffer);
      return true;
    },
    process: async (path, origin, work, ownBase) => {
      const file = findFile(path);
      if (!file) throw new Error("There is no file at " + path);
      const rename = isRenameTurn(path, origin);
      if (!rename) options.protection.check(path, origin);
      await options.protection.verify?.(path);
      const before = new Uint8Array(await app.vault.readBinary(file));
      const saved = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(before);
      if ((!rename || !options.protection.excluded(path)) && (ownBase === undefined || plain(ownBase) !== plain(saved))) {
        await options.protection.keep(path, before, origin.is === "orbit" ? "module" : "merge");
      }
      let retire: (() => void) | undefined;
      try {
        await options.protection.verify?.(path);
        await app.vault.process(file, found => {
          if (!rename) options.protection.check(path, origin);
          if (file.path !== path || origin.is !== "orbit" && saved !== found)
            throw new Refusal("changed", { en: "This note has changed. Save it again.", zh: "这篇笔记已被修改，请重新保存。" });
          const wanted = work(found);
          if (wanted === null) return found;
          if (saved !== found) throw new Refusal("changed", { en: "This note has changed. Save it again.", zh: "这篇笔记已被修改，请重新保存。" });
          if (origin.is === "orbit") retire = origins.markOrbit(file.path, origin.by, origin.module);
          return wanted;
        });
      } finally {
        retire?.();
      }
    },
    panesOf: path => collectOpen(path).map(({ owner, cm }) => isCard(owner) ? cardPane(owner, cm) : viewPane(owner, cm)),
    looseOf,
    departing: path => [...departing].filter(view => isOf(view, path)).map(view => ({ pane: view.editor?.cm, base: plain(view.lastSavedData!), text: shownIn(view) })),
    carries: path => origins.carries(path),
    keptAside: options.keptAside,
    outlived: options.outlived,
  });
  const noticed = (path: string) => engine.onExternalDiskChange(path).catch(() => {});

  const classifyTrusted = (
    view: EditorView,
    pending: PendingTrustedInput | undefined,
    transactions: readonly Transaction[],
    inserted: string,
    removed: string,
  ): EditSource => {
    if (!pending) return false;
    const ownerDoc = view.contentDOM?.ownerDocument;
    const focused = view.hasFocus || Boolean(
      ownerDoc && (ownerDoc.activeElement === view.contentDOM || view.contentDOM.contains(ownerDoc.activeElement)),
    );
    if (!focused) return false;
    const perf = pending.win?.performance ?? (typeof performance !== "undefined" ? performance : null);
    if (perf && perf.now() - pending.timeStamp > TRUSTED_WINDOW_MS) return false;
    const docChanging = transactions.filter(tr => tr.docChanged);
    if (!docChanging.length) return false;
    if (pending.kind === "paste" || pending.kind === "drop") {
      return pending.event.eventPhase !== Event.NONE && inserted !== "" && inserted === pending.data
        && docChanging.every(tr => tr.isUserEvent("input." + pending.kind)) && "pasted";
    }
    if (pending.kind === "undo" || pending.kind === "redo") {
      return pending.event.eventPhase !== Event.NONE && docChanging.every(tr => tr.isUserEvent(pending.kind)) && "history";
    }
    if (pending.event.defaultPrevented || docChanging.some(tr => tr.isUserEvent("input.paste") || tr.isUserEvent("input.drop"))) return false;
    let common = 0;
    while (common < inserted.length && inserted[common] === removed[common]) common++;
    inserted = inserted.slice(common);
    removed = removed.slice(common);
    const deleted = removed.length;
    if (pending.kind === "text") {
      return docChanging.every(tr => tr.isUserEvent("input.type")) && inserted === pending.data;
    }
    if (pending.kind === "compose") {
      return docChanging.every(tr => tr.isUserEvent("input.type") || tr.isUserEvent("input.compose"))
        && (pending.data ? pending.data.includes(inserted) : deleted > 0 && inserted === "");
    }
    if (pending.kind === "newline") {
      return LINE_BREAK.test(removed ? "\n" + removed : inserted) && (!removed || !inserted);
    }
    if (pending.kind === "delete") {
      return docChanging.every(tr => (tr.isUserEvent("delete") || tr.isUserEvent("input.type")) && !tr.isUserEvent("delete.cut"))
        && deleted > 0 && inserted === "";
    }
    return false;
  };

  const pageOwner = (cm: EditorView): { readonly owner: InternalMarkdownView | Card; readonly file: TFile } | undefined => {
    const info: unknown = editorInfoField ? cm.state.field(editorInfoField, false) : undefined;
    const owner = isPageMarkdownView(info, markdownViewClass)
      ? (isPageEditorOf(info, cm) && info.editor?.cm === cm ? info : undefined)
      : [...cards].find(card => editorOfCard(card) === cm);
    return owner && isVaultFile(owner.file) && !isGone(owner.file) && typeof owner.lastSavedData === "string" ? { owner, file: owner.file } : undefined;
  };

  const edited = (update: ViewUpdate) => {
    if (!active || !update.docChanged) return;
    const { view, state } = update;
    const pending = pendingInputs.get(view);
    pendingInputs.delete(view);
    const at = pageOwner(view);
    if (!at) return;
    const { owner, file: { path } } = at;
    engine.onPaneChanged(path, view, update);
    if (engine.isInTurn(path)) return;
    const docText = state.doc.toString();
    if (!pending && !update.startState.doc.length && typeof owner.data === "string" && docText === plain(owner.data)) {
      engine.onPaneMirrored(view, docText);
      return;
    }
    let inserted = "";
    let removed = "";
    update.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
      removed += update.startState.sliceDoc(fromA, toA);
      inserted += text.toString();
    });
    const isTyped = classifyTrusted(view, pending, update.transactions, inserted, removed);
    if (!isTyped && !view.hasFocus && engine.isMirroredText(path, view, docText)) {
      engine.onPaneMirrored(view, docText);
      return;
    }
    if (view.hasFocus || isTyped) markFocused(owner);
    engine.onPaneEdited(path, view, docText, isTyped, view.compositionStarted, () => update.startState.doc.toString());
  };

  const transfer = (view: EditorView, event: ClipboardEvent | DragEvent, kind: "paste" | "drop", contents: DataTransfer | null) => {
    pendingInputs.delete(view);
    if (!active || !event.isTrusted || !contents) return;
    const data = contents.getData("text/plain").replace(/\r\n?/g, "\n");
    if (data) pendingInputs.set(view, { kind, data, event, timeStamp: event.timeStamp, win: view.contentDOM.ownerDocument.defaultView });
  };
  const extension: Extension = [
    EditorView.domEventObservers({
      focus(_event, view) {
        if (active) markFocused(pageOwner(view)?.owner);
      },
      paste(event, view) { transfer(view, event, "paste", event.clipboardData); },
      drop(event, view) { transfer(view, event, "drop", event.dataTransfer); },
      beforeinput(event, view) {
        if (!active) return;
        pendingInputs.delete(view);
        if (!event.isTrusted) return;
        const win = view.contentDOM.ownerDocument?.defaultView ?? null;
        const inputType = event.inputType ?? "";
        if (inputType.includes("Paste") || inputType.includes("Drop") || inputType === "insertFromYank") {
          return;
        }
        if (inputType === "historyUndo" || inputType === "historyRedo") {
          pendingInputs.set(view, { kind: inputType === "historyUndo" ? "undo" : "redo", data: "", timeStamp: event.timeStamp, win, event });
        } else if (inputType === "insertText" && typeof event.data === "string" && event.data.length > 0) {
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
        const key = event.key.toLowerCase();
        if ((event.metaKey || event.ctrlKey) && (key === "z" || key === "y")) {
          pendingInputs.set(view, { kind: key === "y" || event.shiftKey ? "redo" : "undo", data: "", timeStamp: event.timeStamp, win, event });
        } else if (event.key === "Enter") {
          pendingInputs.set(view, { kind: "newline", data: "\n", timeStamp: event.timeStamp, win, event });
        } else if (event.key === "Backspace" || event.key === "Delete") {
          pendingInputs.set(view, { kind: "delete", data: "", timeStamp: event.timeStamp, win, event });
        }
      },
      compositionend(event, view) {
        if (!active) return;
        const at = pageOwner(view);
        if (!at) return;
        if (event.isTrusted) {
          const win = view.contentDOM.ownerDocument?.defaultView ?? null;
          pendingInputs.set(view, { kind: "compose", data: event.data ?? "", timeStamp: event.timeStamp, win, event });
        }
        queueMicrotask(() => {
          if (active) engine.onCompositionEnd(at.file.path);
        });
      },
    }),
    EditorView.updateListener.of(edited),
  ];

  const restores: (() => void)[] = [];
  const guarded = new Set<Prototype>();
  const wrap = <V extends Saves>(proto: Prototype, name: string, handler: (view: V, native: Native, args: unknown[]) => unknown) => {
    if (typeof proto[name] !== "function") return;
    const own = Object.hasOwn(proto, name);
    const native = proto[name] as Native;
    const wrapped = function (this: V, ...args: unknown[]) {
      return active ? handler(this, native, args) : native.apply(this, args);
    };
    proto[name] = wrapped;
    restores.push(() => {
      if (proto[name] !== wrapped) return;
      if (own) proto[name] = native;
      else delete proto[name];
    });
  };

  const saveThroughPages = (textOf: (owner: Saves) => string) => async (owner: Saves, native: Native, args: unknown[]) => {
    const [file, data, before] = args as [TFile | undefined, string, string];
    if (!isVaultFile(file) || !isMarkdownPath(file.path) || typeof data !== "string" || typeof before !== "string") return await native.apply(owner, args);
    if (options.protection.excluded(file.path, { is: "typed" })) return await native.apply(owner, args);
    owner.lastSavedData = before;
    const pane = isCard(owner) ? editorOfCard(owner) : (owner as InternalMarkdownView).editor?.cm;
    const modify = async () => {
      if (isGone(file)) return;
      const isCard = cards.has(owner as Card);
      if (isCard || (owner.file === file && shows(owner, normalizeVaultPath(file.path)))) {
        if (!await (isCard ? engine.onPaneClosing(file.path, plain(data), before, pane) : engine.saveOpen(file.path))) saveLater(owner);
        return;
      }
      let base = before;
      for (let text = plain(data); text !== plain(base) && !isGone(file); text = owner.file === file && typeof owner.lastSavedData === "string" ? textOf(owner) : text) {
        await engine.onPaneClosing(file.path, text, base, pane);
        base = text;
        if (typeof owner.lastSavedData === "string") owner.lastSavedData = text;
      }
    };
    const vault = Object.create(app.vault, { modify: { value: modify } });
    const guardedOwner = Object.create(owner, { app: { value: Object.create(app, { vault: { value: vault } }) } });
    try {
      return await native.call(guardedOwner, file, data, before);
    } catch (error) {
      owner.dirty = true;
      throw error;
    }
  };

  const proto = options.viewPrototype
    ?? (typeof markdownViewClass === "function" ? (markdownViewClass.prototype as unknown as Prototype) : undefined);
  const internals = probePageInternals(proto);
  if (proto) {
    wrap<InternalMarkdownView>(proto, "save", async (view, native, args) => {
      if (args[0] !== true) return await native.apply(view, args);
      leaving.add(view);
      departing.add(view);
      try {
        return await native.apply(view, args);
      } finally {
        leaving.delete(view);
        departing.delete(view);
        if (view.file) engine.onPaneClosed(view.file.path);
      }
    });
    wrap<InternalMarkdownView>(proto, "writeData", saveThroughPages(owner => shownIn(owner as InternalMarkdownView)));
    wrap<InternalMarkdownView>(proto, "loadFileInternal", async (view, native, args) => {
      const [file, clear] = args as [TFile | undefined, boolean];
      if (!isVaultFile(file) || !isMarkdownPath(file.path)) return await native.apply(view, args);
      if (options.protection.excluded(file.path, { is: "typed" })) return await native.apply(view, args);
      if (!clear) return view.file === file ? await noticed(file.path) : await native.apply(view, args);
      leaving.add(view);
      try {
        await native.apply(view, args);
      } finally {
        leaving.delete(view);
      }
      const cm = view.editor?.cm;
      if (view.file !== file || typeof view.lastSavedData !== "string" || !isPageEditorOf(view, cm)) return;
      engine.onPaneOpened(file.path, viewPane(view, cm), view.lastSavedData);
      if (engine.panes(file.path).length > 1) await engine.saveOpen(file.path).catch(() => saveLater(view));
    });
  }

  const welcome = (made: unknown) => {
    const card = made as Card & { writeData?: unknown } | null | undefined;
    if (!card || typeof card.writeData !== "function" || cards.has(card)) return;
    const cardProto = Object.getPrototypeOf(card) as Prototype;
    if (!guarded.has(cardProto)) {
      guarded.add(cardProto);
      wrap<Card>(cardProto, "writeData", saveThroughPages(owner => plain((owner as Card).data)));
      wrap<Card>(cardProto, "loadFileInternal", (card, native, args) => {
        const [raw] = args;
        const clean = card.dirty === false && typeof raw === "string";
        if (clean && card.subpath && card.editMode && typeof card.lastSavedData === "string" && bringAround(card, plain(card.data), plain(raw))) return;
        const result = native.apply(card, args);
        if (clean && !card.dirty && card.lastSavedData === raw) card.data = raw;
        return result;
      });
    }
    cards.add(card);
    card.register?.(() => {
      cards.delete(card);
      if (active && isVaultFile(card.file)) engine.onPaneClosed(card.file.path);
    });
  };
  const makers = (app as unknown as Internals).embedRegistry?.embedByExtension;
  const maker = makers?.["md"];
  if (makers && maker) {
    const greeting = function (this: unknown, ...args: unknown[]) {
      const made = maker.apply(this, args);
      if (active) welcome(made);
      return made;
    };
    makers["md"] = greeting;
    restores.push(() => { if (makers["md"] === greeting) makers["md"] = maker; });
  }

  app.workspace?.iterateAllLeaves?.(leaf => {
    const view: unknown = leaf?.view;
    const nodes = (view as { canvas?: { nodes?: Map<string, { child?: unknown }> } } | null)?.canvas?.nodes;
    if (nodes) for (const node of nodes.values()) welcome(node.child);
    if (!isPageMarkdownView(view, markdownViewClass) || !isVaultFile(view.file) || typeof view.lastSavedData !== "string") return;
    const cm = view.editor?.cm;
    if (isPageEditorOf(view, cm)) engine.onPaneOpened(view.file.path, viewPane(view, cm), view.lastSavedData);
  });

  options.registerEditorExtension?.(extension);
  const refs: EventRef[] = [
    app.vault.on("modify", file => {
      if (active && isVaultFile(file) && isMarkdownPath(file.path)) void noticed(file.path);
    }),
    app.vault.on("delete", file => {
      if (!active || !isVaultFile(file)) return;
      ending = file;
      void engine.onFileDeleted(file.path);
      ending = undefined;
    }),
    app.vault.on("rename", (file, oldPath) => {
      if (active && isVaultFile(file)) void engine.onFileRenamed(oldPath, file.path);
    }),
    app.workspace.on("active-leaf-change", leaf => {
      if (active && isPageMarkdownView(leaf?.view, markdownViewClass)) markFocused(leaf.view);
    }),
  ];

  const dispose = () => {
    if (!active) return;
    active = false;
    for (const restore of restores.splice(0).reverse()) restore();
    for (const ref of refs.splice(0)) {
      app.vault.offref(ref);
      app.workspace.offref(ref);
    }
    cards.clear();
    engine.dispose();
  };
  signal.addEventListener("abort", dispose, { once: true });

  return {
    service: engine.service,
    engine,
    note: engine.note.bind(engine),
    carriedMoves: carriedMoves({ engine, vault: app.vault, origins }),
    extension,
    internals,
    recover: () => engine.recover(),
    flush: () => engine.flushChanges(),
    async close() {
      stopping.abort();
      try {
        await engine.settled();
      } finally {
        dispose();
      }
    },
    dispose,
  };
}

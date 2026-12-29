import { Annotation, ChangeSet, EditorState, StateField, Transaction, type TransactionSpec } from "@codemirror/state";
import { pageChanged, type PageChange } from "../../../src/contracts/services.ts";
import { offer, type Clock, type Module, type Orbit, type Service, type Setup } from "../../../src/kernel/index.ts";
import { createSignalBridge, normalizeVaultPath, OriginTracker, type SignalBridge } from "../../../src/platform/services/index.ts";
import {
  bare,
  cursorBehindSplit,
  deviceClashes,
  minimalChanges,
  pages,
  PagesEngine,
  pagesModule,
  plain,
  type JoinFn,
  type LooseWords,
  type ManagedPane,
  type Pages,
  type Pane,
} from "../../../src/platform/pages/index.ts";

export const isolateHistory = Annotation.define<"full" | "before" | "after">();

interface HistoryEntry {
  readonly inverted: ChangeSet;
  readonly isolate: boolean;
}

interface HistoryState {
  readonly done: readonly HistoryEntry[];
  readonly undone: readonly HistoryEntry[];
}

function mapStack(stack: readonly HistoryEntry[], tr: Transaction): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  let forward = tr.changes;
  for (let i = stack.length - 1; i >= 0; i--) {
    const entry = stack[i]!;
    const mapped = entry.inverted.map(forward);
    forward = forward.map(entry.inverted, true);
    out.push({ inverted: mapped, isolate: entry.isolate });
  }
  return out.reverse();
}

const historyField = StateField.define<HistoryState>({
  create: () => ({ done: [], undone: [] }),
  update(value, tr) {
    if (!tr.docChanged) return value;
    if (tr.isUserEvent("undo") || tr.isUserEvent("redo")) return value;
    if (tr.annotation(Transaction.addToHistory) === false) {
      return {
        done: mapStack(value.done, tr),
        undone: mapStack(value.undone, tr),
      };
    }
    const inverted = tr.changes.invert(tr.startState.doc);
    const iso = tr.annotation(isolateHistory) === "full";
    const prev = value.done.at(-1);
    const canJoin = !iso && prev && !prev.isolate && tr.isUserEvent("input.type");
    if (canJoin) {
      const merged = inverted.compose(prev.inverted);
      return {
        done: [...value.done.slice(0, -1), { inverted: merged, isolate: false }],
        undone: [],
      };
    }
    return {
      done: [...value.done, { inverted, isolate: iso }],
      undone: [],
    };
  },
});

export class MemoryPane implements Pane {
  state: EditorState;
  composing = false;
  refuses = false;
  gone = false;
  readonly windowId: string;
  path: string;
  lastSavedData = "";
  dirty = false;
  readonly isDialog: boolean;
  readonly #onEdit: (pane: MemoryPane, text: string, typed: boolean) => void;
  readonly #onComposeEnd: (pane: MemoryPane) => void;

  constructor(options: {
    readonly path: string;
    readonly text: string;
    readonly windowId: string;
    readonly isDialog?: boolean;
    readonly onEdit: (pane: MemoryPane, text: string, typed: boolean) => void;
    readonly onComposeEnd: (pane: MemoryPane) => void;
  }) {
    this.path = options.path;
    this.windowId = options.windowId;
    this.isDialog = options.isDialog ?? false;
    this.#onEdit = options.onEdit;
    this.#onComposeEnd = options.onComposeEnd;
    this.state = EditorState.create({
      doc: options.text,
      extensions: [historyField, EditorState.allowMultipleSelections.of(true)],
    });
  }

  get text(): string {
    return this.state.doc.toString();
  }

  get cursor(): number {
    return this.state.selection.main.head;
  }

  setCursor(anchor: number): void {
    const clamped = Math.max(0, Math.min(anchor, this.state.doc.length));
    this.state = this.state.update({ selection: { anchor: clamped } }).state;
  }

  dispatch(spec: {
    readonly changes?: unknown;
    readonly effects?: unknown;
    readonly annotations?: unknown;
    readonly userEvent?: string;
    readonly selection?: { readonly anchor: number; readonly head?: number };
  }): void {
    if (this.refuses) throw new RangeError("editor refused transaction");
    const tr = this.state.update(spec as TransactionSpec);
    this.state = tr.state;
    if (tr.docChanged && !this.isDialog) {
      this.#onEdit(this, this.text, false);
    }
  }

  dispatchInternal(spec: TransactionSpec): void {
    if (this.refuses) throw new RangeError("editor refused transaction");
    this.state = this.state.update(spec).state;
  }

  type(insert: string, from = this.cursor, to = from): void {
    if (this.refuses) throw new RangeError("editor refused transaction");
    const tr = this.state.update({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      userEvent: "input.type",
    });
    this.state = tr.state;
    if (!this.isDialog) this.#onEdit(this, this.text, true);
  }

  replace(from: number, to: number, insert: string, typed = true): void {
    if (this.refuses) throw new RangeError("editor refused transaction");
    const tr = this.state.update({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      userEvent: typed ? "input.type" : "input.paste",
    });
    this.state = tr.state;
    if (!this.isDialog) this.#onEdit(this, this.text, typed);
  }

  paste(insert: string, from = this.cursor, to = from): void {
    this.replace(from, to, insert, false);
  }

  pluginInsert(insert: string, from = this.cursor, to = from): void {
    if (this.refuses) throw new RangeError("editor refused transaction");
    const tr = this.state.update({
      changes: { from, to, insert },
      userEvent: "input.type",
    });
    this.state = tr.state;
    if (!this.isDialog) this.#onEdit(this, this.text, false);
  }

  setComposing(value: boolean): void {
    const was = this.composing;
    this.composing = value;
    if (was && !value && !this.isDialog) this.#onComposeEnd(this);
  }

  undo(): boolean {
    const hist = this.state.field(historyField);
    const top = hist.done.at(-1);
    if (!top) return false;
    const forward = top.inverted.invert(this.state.doc);
    const tr = this.state.update({
      changes: top.inverted,
      userEvent: "undo",
    });
    this.state = tr.state;
    const nextHist: HistoryState = {
      done: hist.done.slice(0, -1),
      undone: [...hist.undone, { inverted: forward, isolate: top.isolate }],
    };
    const field = historyField as unknown as { init: () => HistoryState };
    void field;
    this.#replaceHistory(nextHist);
    if (!this.isDialog) this.#onEdit(this, this.text, false);
    return true;
  }

  redo(): boolean {
    const hist = this.state.field(historyField);
    const top = hist.undone.at(-1);
    if (!top) return false;
    const backward = top.inverted.invert(this.state.doc);
    const tr = this.state.update({
      changes: top.inverted,
      userEvent: "redo",
    });
    this.state = tr.state;
    const nextHist: HistoryState = {
      done: [...hist.done, { inverted: backward, isolate: top.isolate }],
      undone: hist.undone.slice(0, -1),
    };
    this.#replaceHistory(nextHist);
    if (!this.isDialog) this.#onEdit(this, this.text, false);
    return true;
  }

  get undoDepth(): number {
    return this.state.field(historyField).done.length;
  }

  #replaceHistory(next: HistoryState): void {
    const state = this.state as unknown as { values: unknown[] };
    const values = state.values;
    const idx = values.findIndex(v => v && typeof v === "object" && "done" in v && "undone" in v);
    if (idx >= 0) values[idx] = next;
  }
}

export type DiskFaultKind = "" | "read" | "write" | "cut";

export class MemorySection {
  readonly path: string;
  data: string;
  lastSavedData: string;
  constructor(path: string, raw: string) {
    this.path = path;
    this.data = this.lastSavedData = plain(raw);
  }

  type(find: string, by: string): void {
    this.data = this.data.replace(find, by);
  }
}

export class MemoryPages {
  readonly files = new Map<string, string>();
  readonly bridge: SignalBridge;
  readonly modules: readonly Module[];
  readonly entries: readonly (readonly [Service, unknown])[];
  readonly engine: PagesEngine;
  readonly service: Pages;
  readonly events: PageChange[] = [];
  readonly #open = new Map<string, MemoryPane[]>();
  readonly #leaving = new Set<MemoryPane>();
  readonly #dialogs = new Map<string, MemoryPane[]>();
  readonly #sections = new Set<MemorySection>();
  readonly #paths = new Map<string, { path: string }>();
  readonly origins: OriginTracker;
  readonly outlived: string[] = [];
  readonly told: { readonly path: string; readonly others: readonly string[] }[] = [];
  readonly #lifetime: AbortController;
  readonly #clock: Clock;
  beforeProcess: ((path: string) => void | Promise<void>) | null = null;
  fault: DiskFaultKind = "";

  constructor(options: {
    readonly clock: Clock;
    readonly join?: JoinFn;
    readonly restMs?: number;
    readonly composePollMs?: number;
    readonly emit?: (change: PageChange) => void;
  }) {
    this.#clock = options.clock;
    this.#lifetime = new AbortController();
    this.bridge = createSignalBridge();
    this.origins = new OriginTracker(options.clock);
    const { files } = this;
    const clashes = deviceClashes(() => ({
      read: async keys => new Map(keys.map(key => [key, files.get("device:" + key)])),
      async write(put, remove = []) {
        for (const key of remove) files.delete("device:" + key);
        for (const [key, value] of put) files.set("device:" + key, String(value));
      },
      keys: async prefix => [...files.keys()].filter(key => key.startsWith("device:" + prefix)).map(key => key.slice("device:".length)),
    }));
    this.modules = [this.bridge.module, pagesModule(clashes)];
    this.engine = new PagesEngine({
      clock: options.clock,
      signal: this.#lifetime.signal,
      ...(options.join ? { join: options.join } : {}),
      ...(options.restMs !== undefined ? { restMs: options.restMs } : {}),
      ...(options.composePollMs !== undefined ? { composePollMs: options.composePollMs } : {}),
      clashes,
      carries: path => this.origins.carries(path),
      keptAside: (path, others) => { this.told.push({ path, others }); },
      outlived: path => { this.outlived.push(path); },
      emit: change => {
        this.events.push(change);
        this.bridge.emit(pageChanged, change);
        options.emit?.(change);
      },
      exists: async path => this.files.has(path),
      read: async path => {
        if (this.fault === "read") {
          this.fault = "";
          throw new Error("EBUSY: resource busy");
        }
        return bare(this.#found(path));
      },
      readBytes: async path => {
        const raw = this.files.get(path);
        return raw === undefined ? null : new TextEncoder().encode(raw);
      },
      writeBytes: async (path, bytes) => {
        if (bytes) this.files.set(path, new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes));
        else this.delete(path);
      },
      process: async (path, _origin, work) => {
        const file = this.#file(path);
        if (this.beforeProcess) await this.beforeProcess(path);
        const wanted = work(this.#found(file.path));
        if (wanted === null) return;
        if (this.fault === "write" || this.fault === "cut") {
          const kind = this.fault;
          this.fault = "";
          if (kind === "cut") {
            const cutLen = Math.max(1, Math.floor(wanted.length * 0.4));
            this.files.set(file.path, wanted.slice(0, cutLen));
            throw new Error("ENOSPC: disk full");
          }
          throw new Error("EBUSY: disk busy");
        }
        this.files.set(file.path, wanted);
      },
      panesOf: cleanPath => (this.#open.get(cleanPath) ?? []).map(pane => this.#wrapPane(pane)),
      departing: path => [...this.#leaving].filter(pane => pane.path === path).map(pane => ({ base: plain(pane.lastSavedData), text: pane.text })),
      looseOf: path => [...this.#sections].filter(card => card.path === path).map((card): LooseWords => {
        const { data } = card;
        return { base: plain(card.lastSavedData), text: data, saved: whole => {
          if (card.data === data) card.data = whole;
          card.lastSavedData = card.data === whole ? whole : data;
        } };
      }),
    });
    this.service = this.engine.service;
    this.entries = [offer<Pages>(pages, this.service)];
  }

  #found(path: string): string {
    const raw = this.files.get(path);
    if (raw === undefined) throw new Error("ENOENT: no such file");
    return raw;
  }

  #file(path: string): { path: string } {
    let file = this.#paths.get(path);
    if (!file) this.#paths.set(path, file = { path });
    return file;
  }

  openSection(path: string): MemorySection {
    const card = new MemorySection(normalizeVaultPath(path), this.#found(normalizeVaultPath(path)));
    this.#sections.add(card);
    return card;
  }

  seed(path: string, raw: string): void {
    const clean = normalizeVaultPath(path);
    this.files.set(clean, raw);
  }

  readRaw(path: string): string | undefined {
    return this.files.get(normalizeVaultPath(path));
  }

  openPane(path: string, windowId = "main"): MemoryPane {
    const clean = normalizeVaultPath(path);
    const diskRaw = this.files.get(clean);
    if (diskRaw === undefined) throw new Error(`No page seeded at ${clean}`);
    const existing = this.#open.get(clean) ?? [];
    const text = existing[0]?.text ?? plain(diskRaw);
    const pane = new MemoryPane({
      path: clean,
      text,
      windowId,
      onEdit: (target, nextText, typed) => {
        this.focusPane(target);
        target.dirty = true;
        this.engine.onPaneEdited(target.path, target, nextText, typed, target.composing);
      },
      onComposeEnd: target => {
        this.engine.onCompositionEnd(target.path);
      },
    });
    pane.lastSavedData = existing[0]?.lastSavedData ?? bare(diskRaw);
    this.#open.set(clean, [pane, ...existing]);
    this.engine.onPaneOpened(clean, this.#wrapPane(pane), diskRaw);
    return pane;
  }

  openDialogField(path: string, text = "", windowId = "main"): MemoryPane {
    const clean = normalizeVaultPath(path);
    const pane = new MemoryPane({
      path: clean,
      text,
      windowId,
      isDialog: true,
      onEdit: () => {},
      onComposeEnd: () => {},
    });
    const list = this.#dialogs.get(clean) ?? [];
    list.push(pane);
    this.#dialogs.set(clean, list);
    return pane;
  }

  focusPane(pane: MemoryPane): void {
    const list = this.#open.get(pane.path);
    if (!list || !list.includes(pane)) return;
    this.#open.set(pane.path, [pane, ...list.filter(p => p !== pane)]);
  }

  async detachPane(pane: MemoryPane): Promise<boolean> {
    const saved = this.engine.saveOpen(pane.path);
    this.#open.set(pane.path, (this.#open.get(pane.path) ?? []).filter(p => p !== pane));
    this.#leaving.add(pane);
    await saved;
    this.#leaving.delete(pane);
    return await this.closePane(pane);
  }

  async closePane(pane: MemoryPane): Promise<boolean> {
    if (pane.gone) {
      await this.engine.settled();
      return true;
    }
    const clean = pane.path;
    const text = pane.text;
    const list = this.#open.get(clean) ?? [];
    const remaining = list.filter(p => p !== pane);
    if (remaining.length) this.#open.set(clean, remaining);
    else this.#open.delete(clean);
    try {
      return await this.engine.onPaneClosing(clean, text, pane.lastSavedData);
    } finally {
      this.engine.onPaneClosed(clean);
    }
  }

  async save(path: string): Promise<boolean> {
    return await this.engine.saveOpen(path);
  }

  async externalWrite(path: string, nextRaw: string): Promise<void> {
    const clean = normalizeVaultPath(path);
    this.files.set(clean, nextRaw);
    await this.engine.onExternalDiskChange(clean);
  }

  async carrierWrite(path: string, nextRaw: string): Promise<void> {
    const end = this.origins.beginCarrier();
    try {
      await this.externalWrite(path, nextRaw);
    } finally {
      end();
    }
  }

  rename(from: string, to: string): void {
    const cleanFrom = normalizeVaultPath(from);
    const cleanTo = normalizeVaultPath(to);
    const raw = this.files.get(cleanFrom);
    if (raw === undefined) return;
    this.files.delete(cleanFrom);
    this.files.set(cleanTo, raw);
    const file = this.#file(cleanFrom);
    this.#paths.delete(cleanFrom);
    file.path = cleanTo;
    this.#paths.set(cleanTo, file);
    const open = this.#open.get(cleanFrom);
    if (open) {
      this.#open.delete(cleanFrom);
      for (const pane of open) pane.path = cleanTo;
      this.#open.set(cleanTo, open);
    }
    void this.engine.onFileRenamed(cleanFrom, cleanTo);
  }

  delete(path: string): void {
    const clean = normalizeVaultPath(path);
    this.files.delete(clean);
    this.#paths.delete(clean);
    void this.engine.onFileDeleted(clean);
    for (const pane of [...this.#open.get(clean) ?? [], ...this.#leaving]) if (pane.path === clean) pane.gone = true;
    for (const card of this.#sections) if (card.path === clean) this.#sections.delete(card);
    this.#open.delete(clean);
  }

  flush(path?: string): void {
    this.engine.flushChanges(path);
  }

  setup(base: Partial<Setup> = {}): Setup {
    return {
      workspace: { kind: "solo", name: "" },
      ...base,
      services: [...this.entries, ...(base.services ?? [])],
    };
  }

  async attach(orbit: Orbit): Promise<void> {
    await orbit.part(this.bridge.module.of.id).start();
  }

  dispose(): void {
    this.#lifetime.abort();
    this.engine.dispose();
    this.#open.clear();
    this.#dialogs.clear();
  }

  get clock(): Clock {
    return this.#clock;
  }

  #wrapPane(pane: MemoryPane): ManagedPane {
    return {
      pane,
      view: pane,
      text: () => pane.text,
      base: () => pane.lastSavedData,
      markSaved: (raw, plainText) => {
        pane.lastSavedData = bare(raw);
        pane.dirty = pane.text !== plainText;
      },
      markDirty: () => { pane.dirty = true; },
      holds: path => pane.path === path && (this.#leaving.has(pane) || Boolean(this.#open.get(path)?.includes(pane))),
      isComposing: () => pane.composing,
      apply: (nextText, options) => {
        if (pane.composing) return false;
        const changes = minimalChanges(pane.text, nextText);
        if (!changes.length) return true;
        try {
          pane.dispatchInternal({
            changes: changes.length === 1 ? changes[0]! : changes,
            userEvent: options.userEvent,
            ...cursorBehindSplit(pane.state, changes),
            ...(options.addToHistory ? {} : { annotations: Transaction.addToHistory.of(false) }),
          });
          return pane.text === nextText;
        } catch {
          return false;
        }
      },
    };
  }
}

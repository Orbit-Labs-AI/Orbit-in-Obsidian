import { history, redo, undo, undoDepth } from "@codemirror/commands";
import { EditorState, Transaction, type StateCommand, type TransactionSpec } from "@codemirror/state";
import { offer, type Clock, type Module, type Orbit, type Service, type Setup } from "../../../src/kernel/index.ts";
import { createSignalBridge, normalizeVaultPath, OriginTracker, type SignalBridge } from "../../../src/platform/services/index.ts";
import {
  bare,
  cursorBehindSplit,
  deviceClashes,
  deviceJournal,
  isTruncatedBytes,
  isTruncatedText,
  minimalChanges,
  type WriteJournal,
  pageChanged,
  pages,
  PagesEngine,
  pagesModule,
  plain,
  type JoinFn,
  type LooseWords,
  type ManagedPane,
  type PagesHostAdapter,
  type PageChange,
  type Pages,
  type Pane,
} from "../../../src/platform/pages/index.ts";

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
  readonly #onChange: (pane: MemoryPane, tr: Transaction) => void;
  readonly #onEdit: (pane: MemoryPane, text: string, typed: boolean) => void;
  readonly #onComposeEnd: (pane: MemoryPane) => void;

  constructor(options: {
    readonly path: string;
    readonly text: string;
    readonly windowId: string;
    readonly isDialog?: boolean;
    readonly onChange?: (pane: MemoryPane, tr: Transaction) => void;
    readonly onEdit: (pane: MemoryPane, text: string, typed: boolean) => void;
    readonly onComposeEnd: (pane: MemoryPane) => void;
  }) {
    this.path = options.path;
    this.windowId = options.windowId;
    this.isDialog = options.isDialog ?? false;
    this.#onChange = options.onChange ?? (() => {});
    this.#onEdit = options.onEdit;
    this.#onComposeEnd = options.onComposeEnd;
    this.state = EditorState.create({
      doc: options.text,
      extensions: [history(), EditorState.allowMultipleSelections.of(true)],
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

  /** Several finished transactions at once, or one that is described, as in an editor. */
  dispatch(spec: readonly Transaction[] | {
    readonly changes?: unknown;
    readonly effects?: unknown;
    readonly annotations?: unknown;
    readonly userEvent?: string;
    readonly selection?: { readonly anchor: number; readonly head?: number };
  }): void {
    if (this.refuses) throw new RangeError("editor refused transaction");
    const was = this.state.doc;
    for (const tr of Array.isArray(spec) ? spec as readonly Transaction[] : [this.state.update(spec as TransactionSpec)]) this.take(tr);
    if (this.state.doc !== was && !this.isDialog) this.#onEdit(this, this.text, false);
  }

  dispatchInternal(spec: TransactionSpec): void {
    if (this.refuses) throw new RangeError("editor refused transaction");
    this.take(this.state.update(spec));
  }

  take(tr: Transaction): void {
    this.state = tr.state;
    if (tr.docChanged) this.#onChange(this, tr);
  }

  type(insert: string, from = this.cursor, to = from): void {
    if (this.refuses) throw new RangeError("editor refused transaction");
    const tr = this.state.update({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      userEvent: "input.type",
    });
    this.take(tr);
    if (!this.isDialog) this.#onEdit(this, this.text, true);
  }

  replace(from: number, to: number, insert: string, typed = true): void {
    if (this.refuses) throw new RangeError("editor refused transaction");
    const tr = this.state.update({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      userEvent: typed ? "input.type" : "input.paste",
    });
    this.take(tr);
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
    this.take(tr);
    if (!this.isDialog) this.#onEdit(this, this.text, false);
  }

  setComposing(value: boolean): void {
    const was = this.composing;
    this.composing = value;
    if (was && !value && !this.isDialog) this.#onComposeEnd(this);
  }

  undo(): boolean {
    return this.#step(undo);
  }

  redo(): boolean {
    return this.#step(redo);
  }

  #step(command: StateCommand): boolean {
    const isDone = command({ state: this.state, dispatch: tr => { this.take(tr); } });
    if (isDone && !this.isDialog) this.#onEdit(this, this.text, false);
    return isDone;
  }

  get undoDepth(): number {
    return undoDepth(this.state);
  }
}

export type DiskFaultKind = "" | "read" | "write" | "cut" | "device";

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
  readonly journal: WriteJournal;
  readonly outlived: string[] = [];
  readonly told: { readonly path: string; readonly others: readonly string[] }[] = [];
  readonly #lifetime: AbortController;
  readonly #clock: Clock;
  beforeProcess: ((path: string) => void | Promise<void>) | null = null;
  fault: DiskFaultKind = "";

  constructor(options: {
    readonly clock: Clock;
    readonly join?: JoinFn;
    readonly protection?: PagesHostAdapter["protection"];
    readonly restMs?: number;
    readonly composePollMs?: number;
    readonly emit?: (change: PageChange) => void;
  }) {
    this.#clock = options.clock;
    this.#lifetime = new AbortController();
    this.bridge = createSignalBridge();
    this.origins = new OriginTracker(options.clock);
    const { files } = this;
    const deviceLocal = {
      read: async (keys: readonly string[]) => new Map(keys.filter(key => files.has("device:" + key)).map(key => [key, files.get("device:" + key)])),
      async write(put: ReadonlyMap<string, unknown>, remove: readonly string[] = []) {
        for (const key of remove) files.delete("device:" + key);
        for (const [key, value] of put) files.set("device:" + key, String(value));
      },
      keys: async (prefix: string) => [...files.keys()].filter(key => key.startsWith("device:" + prefix)).map(key => key.slice("device:".length)),
    };
    const storage = () => this.fault === "device" ? undefined : deviceLocal;
    const clashes = deviceClashes(storage);
    const journal = this.journal = deviceJournal(storage);
    this.modules = [this.bridge.module, pagesModule(clashes)];
    this.engine = new PagesEngine({
      clock: options.clock,
      signal: this.#lifetime.signal,
      ...(options.join ? { join: options.join } : {}),
      ...(options.protection ? { protection: options.protection } : {}),
      ...(options.restMs !== undefined ? { restMs: options.restMs } : {}),
      ...(options.composePollMs !== undefined ? { composePollMs: options.composePollMs } : {}),
      clashes,
      journal,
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
      writeBytes: async (path, bytes, install) => {
        if (install) await install();
        if (bytes) this.files.set(path, new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes));
        else this.delete(path);
      },
      restoreText: async (path, was, wanted) => {
        const current = this.files.get(path);
        if (current === undefined) {
          if (!was.length) return false;
          this.files.set(path, was);
          return true;
        }
        if (!isTruncatedText(current, was, wanted)) return false;
        this.files.set(path, was);
        return true;
      },
      restoreBytes: async (path, was, wanted) => {
        const current = this.files.get(path);
        if (current === undefined) {
          if (!was.byteLength) return false;
          this.files.set(path, new TextDecoder("utf-8", { ignoreBOM: true }).decode(was));
          return true;
        }
        const curBytes = new TextEncoder().encode(current);
        if (!isTruncatedBytes(curBytes, was, wanted)) return false;
        this.files.set(path, new TextDecoder("utf-8", { ignoreBOM: true }).decode(was));
        return true;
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
      departing: path => [...this.#leaving].filter(pane => pane.path === path).map(pane => ({ pane, base: plain(pane.lastSavedData), text: pane.text })),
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
      onChange: (target, tr) => this.engine.onPaneChanged(target.path, target, tr),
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

  switchPane(pane: MemoryPane, path: string): void {
    const clean = normalizeVaultPath(path);
    const diskRaw = this.#found(clean);
    const previous = (this.#open.get(pane.path) ?? []).filter(item => item !== pane);
    if (previous.length) this.#open.set(pane.path, previous); else this.#open.delete(pane.path);
    pane.path = clean;
    pane.state = EditorState.create({ doc: plain(diskRaw), extensions: [history(), EditorState.allowMultipleSelections.of(true)] });
    pane.lastSavedData = bare(diskRaw);
    pane.dirty = false;
    pane.composing = false;
    this.#open.set(clean, [pane, ...(this.#open.get(clean) ?? []).filter(item => item !== pane)]);
    this.engine.onPaneOpened(clean, this.#wrapPane(pane), diskRaw);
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
      return await this.engine.onPaneClosing(clean, text, pane.lastSavedData, pane);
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
      withdraw: written => {
        const steps = pane.composing || pane.refuses ? null : written.withdraw(pane.state);
        for (const tr of steps ?? []) pane.take(tr);
        return steps !== null;
      },
      apply: (nextText, options) => {
        if (pane.composing) return false;
        const changes = options.changes ?? minimalChanges(pane.text, nextText);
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

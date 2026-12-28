import { Annotation, ChangeSet, EditorState, StateField, Transaction, type TransactionSpec } from "@codemirror/state";
import { offer, type Clock, type Module, type Orbit, type Service, type Setup } from "../../../src/kernel/index.ts";
import { createSignalBridge, normalizeVaultPath, type SignalBridge } from "../../../src/platform/services/index.ts";
import {
  cursorBehindSplit,
  minimalChanges,
  pageChanged,
  pages,
  PagesEngine,
  plain,
  type JoinFn,
  type ManagedPane,
  type Origin,
  type PageChange,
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
  readonly windowId: string;
  readonly path: string;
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

export class MemoryPages {
  readonly files = new Map<string, string>();
  readonly bridge: SignalBridge;
  readonly modules: readonly Module[];
  readonly entries: readonly (readonly [Service, unknown])[];
  readonly engine: PagesEngine;
  readonly service: Pages;
  readonly events: PageChange[] = [];
  readonly #open = new Map<string, MemoryPane[]>();
  readonly #dialogs = new Map<string, MemoryPane[]>();
  readonly #lifetime: AbortController;
  readonly #clock: Clock;
  #carrierActive = 0;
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
    this.modules = [this.bridge.module];
    this.engine = new PagesEngine({
      clock: options.clock,
      signal: this.#lifetime.signal,
      ...(options.join ? { join: options.join } : {}),
      ...(options.restMs !== undefined ? { restMs: options.restMs } : {}),
      ...(options.composePollMs !== undefined ? { composePollMs: options.composePollMs } : {}),
      isCarrierActive: () => this.#carrierActive > 0,
      emit: change => {
        this.events.push(change);
        this.bridge.emit(pageChanged, change);
        options.emit?.(change);
      },
      readDisk: async cleanPath => {
        if (this.fault === "read") {
          this.fault = "";
          throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
        }
        return this.files.get(cleanPath);
      },
      processDisk: async (cleanPath, _origin, work) => {
        if (this.beforeProcess) await this.beforeProcess(cleanPath);
        const found = this.files.get(cleanPath);
        if (found === undefined) return { found: false };
        const decision = work(found);
        if (decision.write === null || decision.write === found) {
          return { found: true, raw: found };
        }
        if (this.fault === "write" || this.fault === "cut") {
          const kind = this.fault;
          this.fault = "";
          if (kind === "cut") {
            const cutLen = Math.max(1, Math.floor(decision.write.length * 0.4));
            this.files.set(cleanPath, decision.write.slice(0, cutLen));
            throw Object.assign(new Error("ENOSPC: disk full"), { code: "ENOSPC" });
          }
          throw Object.assign(new Error("EBUSY: disk busy"), { code: "EBUSY" });
        }
        this.files.set(cleanPath, decision.write);
        return { found: true, raw: decision.write };
      },
      panesOf: cleanPath => (this.#open.get(cleanPath) ?? []).map(pane => this.#wrapPane(pane)),
    });
    this.service = this.engine.service;
    this.entries = [offer<Pages>(pages, this.service)];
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
        this.engine.onPaneEdited(clean, target, nextText, typed);
      },
      onComposeEnd: () => {
        this.engine.onCompositionEnd(clean);
      },
    });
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

  async closePane(pane: MemoryPane): Promise<boolean> {
    const clean = pane.path;
    const text = pane.text;
    const list = this.#open.get(clean) ?? [];
    const remaining = list.filter(p => p !== pane);
    if (remaining.length) this.#open.set(clean, remaining);
    else this.#open.delete(clean);
    try {
      return await this.engine.onPaneClosing(clean, text, this.files.get(clean));
    } finally {
      this.engine.onPaneClosed(clean);
    }
  }

  async save(path: string, origin: Origin = { is: "other" }): Promise<boolean> {
    return await this.engine.saveOpen(path, origin);
  }

  async externalWrite(path: string, nextRaw: string, origin: Origin = { is: "other" }): Promise<void> {
    const clean = normalizeVaultPath(path);
    this.files.set(clean, nextRaw);
    await this.engine.onExternalDiskChange(clean, origin);
  }

  async carrierWrite(path: string, nextRaw: string): Promise<void> {
    this.#carrierActive++;
    try {
      await this.externalWrite(path, nextRaw, { is: "carrier" });
    } finally {
      this.#carrierActive = Math.max(0, this.#carrierActive - 1);
    }
  }

  rename(from: string, to: string): void {
    const cleanFrom = normalizeVaultPath(from);
    const cleanTo = normalizeVaultPath(to);
    const raw = this.files.get(cleanFrom);
    if (raw === undefined) return;
    this.files.delete(cleanFrom);
    this.files.set(cleanTo, raw);
    const open = this.#open.get(cleanFrom);
    if (open) {
      this.#open.delete(cleanFrom);
      for (const pane of open) (pane as { path: string }).path = cleanTo;
      this.#open.set(cleanTo, open);
    }
    this.engine.onFileRenamed(cleanFrom, cleanTo);
  }

  delete(path: string): void {
    const clean = normalizeVaultPath(path);
    this.files.delete(clean);
    this.engine.onFileDeleted(clean);
  }

  flush(path?: string): void {
    this.engine.flushChanges(path);
  }

  setup(base: Setup = {}): Setup {
    return {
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
      text: () => pane.text,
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

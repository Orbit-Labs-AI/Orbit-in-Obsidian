import type { Clock } from "../../kernel/index.ts";
import { normalizeVaultPath, PathLocks } from "../services/files.ts";
import type { Origin, PageChange, PageNow, Pages, PageWork, Pane } from "./contract.ts";
import { joinPages, type JoinFn } from "./join.ts";
import { PageRestEmitter } from "./rest.ts";
import { patchRaw, plain } from "./text.ts";

export interface ManagedPane {
  readonly pane: Pane;
  readonly view?: unknown;
  text(): string;
  isComposing(): boolean;
  apply(nextText: string, options: { readonly addToHistory: boolean; readonly userEvent: string }): boolean;
  markSaved?(raw: string, plainText: string): void;
  markDirty?(): void;
  waitComposeEnd?(signal: AbortSignal): Promise<void>;
}

export interface ProcessDiskResult {
  readonly found: boolean;
  readonly raw?: string;
}

export interface PagesHostAdapter {
  readonly clock: Clock;
  readonly signal: AbortSignal;
  readonly join?: JoinFn;
  readonly restMs?: number;
  readonly composePollMs?: number;
  emit(change: PageChange): void;
  readDisk(path: string): Promise<string | undefined>;
  processDisk(
    path: string,
    origin: Origin,
    work: (found: string) => { readonly write: string | null },
  ): Promise<ProcessDiskResult>;
  panesOf(path: string): readonly ManagedPane[];
  isCarrierActive?(path: string): boolean;
}

interface ClosingSnapshot {
  readonly base: string;
  readonly text: string;
}

interface TornWrite {
  readonly was: string;
  readonly wanted: string;
  readonly kept: string;
}

const MAX_TURN_ROUNDS = 24;

function isValidPagePath(path: string): string | null {
  const clean = normalizeVaultPath(path);
  if (!clean) return null;
  for (const part of clean.split("/")) {
    if (!part || part === "." || part === ".." || /\0/.test(part)) return null;
  }
  return clean;
}

function isTorn(found: string, cut: TornWrite): boolean {
  return found !== cut.was && found !== cut.wanted && cut.wanted.startsWith(found.replace(/\uFFFD+$/, ""));
}

export class PagesEngine {
  readonly #adapter: PagesHostAdapter;
  readonly #join: JoinFn;
  readonly #locks = new PathLocks();
  readonly #rest: PageRestEmitter;
  readonly #diskBase = new Map<string, string>();
  readonly #closing = new Map<string, ClosingSnapshot[]>();
  readonly #paneKnown = new WeakMap<Pane, string>();
  readonly #paneHistory = new WeakMap<Pane, string[]>();
  readonly #paneTick = new WeakMap<Pane, number>();
  #tick = 0;
  readonly #inTurn = new Set<string>();
  readonly #selfWrites = new Map<string, string[]>();
  readonly #pendingExternal = new Set<string>();
  readonly #torn = new Map<string, TornWrite>();
  readonly #composeWaiters = new Map<string, Set<() => void>>();
  readonly #composePollMs: number;
  readonly service: Pages;

  constructor(adapter: PagesHostAdapter) {
    this.#adapter = adapter;
    this.#join = adapter.join ?? joinPages;
    this.#composePollMs = adapter.composePollMs ?? 20;
    this.#rest = new PageRestEmitter({
      clock: adapter.clock,
      emit: change => adapter.emit(change),
      signal: adapter.signal,
      ...(adapter.restMs !== undefined ? { restMs: adapter.restMs } : {}),
    });
    this.service = {
      turn: <T>(
        path: string,
        origin: Origin,
        work: (now: PageNow) => PageWork<T>,
        signal: AbortSignal,
      ) => this.turn(path, origin, work, signal),
      panes: path => this.panes(path),
    };
  }

  panes(path: string): readonly Pane[] {
    const clean = isValidPagePath(path);
    if (!clean) return [];
    return this.#adapter.panesOf(clean).map(item => item.pane);
  }

  diskBase(path: string): string | undefined {
    const clean = isValidPagePath(path);
    return clean ? this.#diskBase.get(clean) : undefined;
  }

  heldSnapshots(path: string): readonly string[] {
    const clean = isValidPagePath(path);
    if (!clean) return [];
    return (this.#closing.get(clean) ?? []).map(item => item.text);
  }

  isInTurn(path: string): boolean {
    const clean = isValidPagePath(path);
    return clean !== null && this.#inTurn.has(clean);
  }

  seedOpen(path: string, diskRaw: string, paneText?: string): void {
    const clean = isValidPagePath(path);
    if (!clean) return;
    if (!this.#diskBase.has(clean)) this.#diskBase.set(clean, diskRaw);
    this.#rest.seedKnown(clean, paneText ?? plain(diskRaw));
  }

  isMirroredText(path: string, pane: Pane, text: string): boolean {
    const clean = isValidPagePath(path);
    if (!clean) return false;
    for (const item of this.#adapter.panesOf(clean)) {
      if (item.pane === pane) continue;
      if (item.text() === text || this.#paneKnown.get(item.pane) === text) return true;
    }
    return false;
  }

  onPaneOpened(path: string, managed: ManagedPane, diskRaw: string): void {
    const clean = isValidPagePath(path);
    if (!clean) return;
    const hasOthers = this.#adapter.panesOf(clean).some(item => item.pane !== managed.pane);
    if (!this.#diskBase.has(clean) || (!hasOthers && !this.#hasClosing(clean))) {
      this.#diskBase.set(clean, diskRaw);
    }
    const text = managed.text();
    this.#paneKnown.set(managed.pane, text);
    this.#paneTick.set(managed.pane, 0);
    this.#resetHistory(managed.pane, text);
    this.#rest.seedKnown(clean, text);
  }

  onPaneClosed(path: string, closingView?: unknown): void {
    const clean = isValidPagePath(path);
    if (!clean) return;
    const remaining = this.#adapter.panesOf(clean).filter(
      item => closingView === undefined || item.view !== closingView,
    );
    if (!remaining.length && !this.#hasClosing(clean)) {
      this.#diskBase.delete(clean);
    }
  }

  onPaneMirrored(pane: Pane, text: string): void {
    this.#paneKnown.set(pane, text);
    this.#paneTick.set(pane, this.#tick);
    this.#pushHistory(pane, text);
  }

  onPaneEdited(path: string, pane: Pane, text: string, typed: boolean): void {
    const clean = isValidPagePath(path);
    if (!clean || this.#inTurn.has(clean)) return;
    const prev = this.#paneKnown.get(pane);
    if (prev !== undefined) this.#pushHistory(pane, prev);
    this.#paneKnown.set(pane, text);
    this.#paneTick.set(pane, ++this.#tick);
    this.#pushHistory(pane, text);
    this.#rest.schedule(clean, text, typed ? { is: "typed" } : { is: "other" }, false);
  }

  onCompositionEnd(path: string): void {
    const clean = isValidPagePath(path);
    if (!clean) return;
    const waiters = this.#composeWaiters.get(clean);
    if (waiters) {
      this.#composeWaiters.delete(clean);
      for (const wake of waiters) wake();
    }
    if (this.#pendingExternal.has(clean)) {
      this.#pendingExternal.delete(clean);
      void this.onExternalDiskChange(clean).catch(() => {
        this.#pendingExternal.add(clean);
      });
    }
  }

  async onPaneClosing(path: string, snapshotText: string, fallbackBaseRaw?: string): Promise<boolean> {
    const clean = isValidPagePath(path);
    if (!clean || this.#adapter.signal.aborted) return false;
    return await this.#locks.run([clean], async () => {
      const baseRaw = this.#diskBase.get(clean) ?? fallbackBaseRaw;
      if (baseRaw !== undefined) {
        if (!this.#diskBase.has(clean)) this.#diskBase.set(clean, baseRaw);
        const list = this.#closing.get(clean) ?? [];
        list.push({ base: plain(baseRaw), text: snapshotText });
        this.#closing.set(clean, list);
      }
      return await this.#saveOpenLocked(clean, { is: "other" });
    });
  }

  async saveOpen(path: string, origin: Origin = { is: "other" }): Promise<boolean> {
    const clean = isValidPagePath(path);
    if (!clean || this.#adapter.signal.aborted) return false;
    return await this.#locks.run([clean], () => this.#saveOpenLocked(clean, origin));
  }

  async onExternalDiskChange(path: string, originHint?: Origin): Promise<void> {
    const clean = isValidPagePath(path);
    if (!clean || this.#adapter.signal.aborted) return;
    await this.#locks.run([clean], async () => {
      if (this.#adapter.signal.aborted) return;
      const diskRaw = await this.#adapter.readDisk(clean);
      if (diskRaw === undefined) {
        this.#forget(clean);
        return;
      }
      if (this.#consumeSelfWrite(clean, diskRaw)) return;
      const effectiveDisk = this.#recoverTorn(clean, diskRaw);
      const origin: Origin = originHint
        ?? (this.#adapter.isCarrierActive?.(clean) ? { is: "carrier" } : { is: "other" });
      const managed = this.#adapter.panesOf(clean);
      if (!managed.length && !this.#hasClosing(clean)) {
        this.#diskBase.delete(clean);
        this.#rest.schedule(clean, plain(effectiveDisk), origin, true);
        return;
      }
      if (managed.some(p => p.isComposing())) {
        this.#pendingExternal.add(clean);
        return;
      }
      const beforeText = managed[0]?.text() ?? this.#rest.known(clean) ?? null;
      const rec = this.#reconcile(clean, effectiveDisk, managed);
      if (!rec.ok) return;
      if (beforeText !== null && rec.paneText !== beforeText) {
        this.#rest.schedule(clean, rec.paneText, origin, rec.paneText === plain(effectiveDisk), beforeText);
      } else if (beforeText === null) {
        this.#rest.schedule(clean, rec.paneText, origin, rec.paneText === plain(effectiveDisk), null);
      }
    });
  }

  onFileDeleted(path: string): void {
    const clean = isValidPagePath(path);
    if (clean) this.#forget(clean);
  }

  onFileRenamed(from: string, to: string): void {
    const cleanFrom = isValidPagePath(from);
    const cleanTo = isValidPagePath(to);
    if (!cleanFrom || !cleanTo || cleanFrom === cleanTo) return;
    const base = this.#diskBase.get(cleanFrom);
    if (base !== undefined) {
      this.#diskBase.delete(cleanFrom);
      this.#diskBase.set(cleanTo, base);
    }
    const closing = this.#closing.get(cleanFrom);
    if (closing) {
      this.#closing.delete(cleanFrom);
      this.#closing.set(cleanTo, closing);
    }
    const torn = this.#torn.get(cleanFrom);
    if (torn) {
      this.#torn.delete(cleanFrom);
      this.#torn.set(cleanTo, torn);
    }
    if (this.#pendingExternal.delete(cleanFrom)) this.#pendingExternal.add(cleanTo);
    this.#rest.rename(cleanFrom, cleanTo);
  }

  flushChanges(path?: string): void {
    this.#rest.flush(path);
  }

  dispose(): void {
    this.#rest.clear();
    for (const waiters of this.#composeWaiters.values()) {
      for (const wake of waiters) wake();
    }
    this.#composeWaiters.clear();
    this.#diskBase.clear();
    this.#closing.clear();
    this.#selfWrites.clear();
    this.#pendingExternal.clear();
    this.#torn.clear();
  }

  async turn<T>(
    path: string,
    origin: Origin,
    work: (now: PageNow) => PageWork<T>,
    signal: AbortSignal,
  ): Promise<T | null> {
    const clean = isValidPagePath(path);
    if (!clean || signal.aborted || this.#adapter.signal.aborted) return null;
    return await this.#locks.run([clean], async () => {
      let retryRaw: string | undefined;
      for (let round = 0; round < MAX_TURN_ROUNDS; round++) {
        if (signal.aborted || this.#adapter.signal.aborted) return null;
        const managed = this.#adapter.panesOf(clean);
        if (!managed.length && !this.#hasClosing(clean)) {
          const readRaw = retryRaw ?? await this.#adapter.readDisk(clean);
          retryRaw = undefined;
          if (readRaw === undefined) return null;
          if (signal.aborted || this.#adapter.signal.aborted) return null;
          if (this.#adapter.panesOf(clean).length > 0) continue;
          const effectiveRead = this.#recoverTorn(clean, readRaw);
          const beforePlain = plain(effectiveRead);
          this.#rest.seedKnown(clean, beforePlain);
          const step = work({ raw: effectiveRead, panes: [] });
          if (step.write === null) {
            return signal.aborted || this.#adapter.signal.aborted ? null : step.then(true);
          }
          if (signal.aborted || this.#adapter.signal.aborted) return null;

          let aborted = false;
          let opened = false;
          let changedRaw: string | undefined;
          let saved = false;
          const wanted = step.write;
          const proc = await this.#adapter.processDisk(clean, origin, found => {
            if (signal.aborted || this.#adapter.signal.aborted) {
              aborted = true;
              return { write: null };
            }
            if (this.#adapter.panesOf(clean).length > 0) {
              opened = true;
              return { write: null };
            }
            const current = this.#recoverTorn(clean, found);
            if (current !== effectiveRead) {
              changedRaw = current;
              return { write: null };
            }
            saved = true;
            if (wanted === found) return { write: null };
            this.#rememberSelfWrite(clean, wanted);
            this.#torn.set(clean, { was: current, wanted, kept: plain(wanted) });
            return { write: wanted };
          });
          this.#torn.delete(clean);
          if (!proc.found || aborted) return null;
          if (opened) continue;
          if (changedRaw !== undefined) {
            retryRaw = changedRaw;
            continue;
          }
          if (saved) {
            const afterPlain = plain(wanted);
            if (afterPlain !== beforePlain) {
              this.#rest.emitImmediate(clean, beforePlain, afterPlain, origin, true);
            }
            return step.then(true);
          }
          continue;
        }

        const ready = await this.#waitNotComposing(clean, signal);
        if (!ready || signal.aborted || this.#adapter.signal.aborted) return null;
        const diskRaw = await this.#adapter.readDisk(clean);
        if (diskRaw === undefined) return null;
        if (signal.aborted || this.#adapter.signal.aborted) return null;
        const effectiveDisk = this.#recoverTorn(clean, diskRaw);
        const livePanes = this.#adapter.panesOf(clean);
        if (!livePanes.length && !this.#hasClosing(clean)) {
          retryRaw = effectiveDisk;
          continue;
        }
        if (livePanes.some(p => p.isComposing())) continue;

        const preReconcileText = livePanes[0]?.text() ?? this.#rest.known(clean) ?? null;
        const rec = this.#reconcile(clean, effectiveDisk, livePanes);
        if (!rec.ok) return null;
        if (rec.diskMerged && preReconcileText !== null && rec.paneText !== preReconcileText) {
          this.#rest.flush(clean);
          const externalOrigin: Origin = this.#adapter.isCarrierActive?.(clean) ? { is: "carrier" } : { is: "other" };
          this.#rest.emitImmediate(clean, preReconcileText, rec.paneText, externalOrigin, rec.paneText === plain(effectiveDisk));
        } else if (origin.is !== "typed") {
          this.#rest.flush(clean);
        }
        if (signal.aborted || this.#adapter.signal.aborted) return null;
        if (livePanes.some(p => p.isComposing())) continue;

        const beforeText = rec.paneText;
        this.#rest.seedKnown(clean, beforeText);
        const rawPanes = livePanes.map(item => item.pane);
        this.#inTurn.add(clean);
        let step: PageWork<T>;
        try {
          step = work({ raw: rec.nowRaw, panes: rawPanes });
        } finally {
          this.#inTurn.delete(clean);
        }

        const workMutated = livePanes.some(item => item.text() !== beforeText);
        if (step.write === null) {
          return signal.aborted || this.#adapter.signal.aborted ? null : step.then(true);
        }
        if (signal.aborted || this.#adapter.signal.aborted) {
          if (!workMutated) this.#syncPanesTo(clean, livePanes, beforeText, "orbit.abort");
          return null;
        }

        const targetPlain = plain(step.write);
        if (!this.#syncPanesTo(clean, livePanes, targetPlain, origin.is === "orbit" ? "orbit.write" : "orbit.sync")) {
          return null;
        }
        if (signal.aborted || this.#adapter.signal.aborted) {
          if (!workMutated) this.#syncPanesTo(clean, livePanes, beforeText, "orbit.abort");
          return null;
        }

        let aborted = false;
        let diskChanged = false;
        let saved = false;
        const wanted = step.write;
        const proc = await this.#adapter.processDisk(clean, origin, found => {
          if (signal.aborted || this.#adapter.signal.aborted) {
            aborted = true;
            return { write: null };
          }
          const current = this.#recoverTorn(clean, found);
          if (current !== effectiveDisk) {
            diskChanged = true;
            return { write: null };
          }
          saved = true;
          if (wanted === found) return { write: null };
          this.#rememberSelfWrite(clean, wanted);
          this.#torn.set(clean, { was: current, wanted, kept: targetPlain });
          return { write: wanted };
        });
        this.#torn.delete(clean);
        if (aborted) {
          if (!workMutated) this.#syncPanesTo(clean, livePanes, beforeText, "orbit.abort");
          return null;
        }
        if (!proc.found) return null;
        if (diskChanged) {
          for (const item of livePanes) {
            this.#paneKnown.set(item.pane, targetPlain);
            this.#paneTick.set(item.pane, ++this.#tick);
            this.#resetHistory(item.pane, targetPlain);
            item.markDirty?.();
          }
          if (targetPlain !== beforeText) {
            this.#rest.emitImmediate(clean, beforeText, targetPlain, origin, false);
          }
          return step.then(false);
        }
        if (saved) {
          this.#diskBase.set(clean, wanted);
          this.#closing.delete(clean);
          for (const item of livePanes) {
            this.#paneKnown.set(item.pane, targetPlain);
            this.#paneTick.set(item.pane, ++this.#tick);
            this.#resetHistory(item.pane, targetPlain);
            item.markSaved?.(wanted, targetPlain);
          }
          if (targetPlain !== beforeText) {
            this.#rest.emitImmediate(clean, beforeText, targetPlain, origin, true);
          }
          if (!this.#adapter.panesOf(clean).length) this.#diskBase.delete(clean);
          return step.then(true);
        }
      }
      return null;
    });
  }

  async #saveOpenLocked(clean: string, origin: Origin): Promise<boolean> {
    const managed = this.#adapter.panesOf(clean);
    if (!managed.length && !this.#hasClosing(clean)) return true;
    if (managed.some(p => p.isComposing())) {
      this.#pendingExternal.add(clean);
      return false;
    }

    let conflict = false;
    let applied = false;
    let finalRaw: string | undefined;
    let finalPlain: string | undefined;
    let beforeText: string | null = managed[0]?.text() ?? this.#rest.known(clean) ?? null;

    const proc = await this.#adapter.processDisk(clean, origin, found => {
      const effectiveDisk = this.#recoverTorn(clean, found);
      const livePanes = this.#adapter.panesOf(clean);
      if (livePanes.some(p => p.isComposing())) {
        this.#pendingExternal.add(clean);
        conflict = true;
        return { write: null };
      }
      const rec = this.#reconcile(clean, effectiveDisk, livePanes);
      if (!rec.ok) {
        conflict = true;
        return { write: null };
      }
      finalPlain = rec.paneText;
      finalRaw = patchRaw(effectiveDisk, rec.paneText);
      applied = true;
      if (finalRaw === found) return { write: null };
      this.#rememberSelfWrite(clean, finalRaw);
      this.#torn.set(clean, { was: effectiveDisk, wanted: finalRaw, kept: rec.paneText });
      return { write: finalRaw };
    });
    this.#torn.delete(clean);

    if (!proc.found || conflict || !applied || finalRaw === undefined || finalPlain === undefined) {
      return false;
    }

    this.#diskBase.set(clean, finalRaw);
    this.#closing.delete(clean);
    for (const item of this.#adapter.panesOf(clean)) {
      this.#paneKnown.set(item.pane, finalPlain);
      this.#resetHistory(item.pane, finalPlain);
      item.markSaved?.(finalRaw, finalPlain);
    }
    if (beforeText !== null && finalPlain !== beforeText) {
      const effectiveOrigin: Origin = this.#adapter.isCarrierActive?.(clean) ? { is: "carrier" } : origin;
      this.#rest.schedule(clean, finalPlain, effectiveOrigin, true, beforeText);
    } else {
      this.#rest.markSaved(clean, finalPlain);
    }
    if (!this.#adapter.panesOf(clean).length) this.#diskBase.delete(clean);
    return true;
  }

  #reconcile(
    clean: string,
    diskRaw: string,
    managed: readonly ManagedPane[],
  ): { readonly ok: true; readonly paneText: string; readonly nowRaw: string; readonly diskMerged: boolean } | { readonly ok: false } {
    const baseRaw = this.#diskBase.get(clean) ?? diskRaw;
    if (!this.#diskBase.has(clean)) this.#diskBase.set(clean, baseRaw);
    const basePlain = plain(baseRaw);
    const diskPlain = plain(diskRaw);

    const unified = this.#unifyPaneTexts(clean, basePlain, managed);
    if (!unified.ok) return { ok: false };
    let paneText = unified.text;

    if (diskRaw === baseRaw) {
      if (!this.#syncPanesTo(clean, managed, paneText, "orbit.sync")) return { ok: false };
      return { ok: true, paneText, nowRaw: patchRaw(diskRaw, paneText), diskMerged: false };
    }

    if (diskPlain === basePlain) {
      if (!this.#syncPanesTo(clean, managed, paneText, "orbit.sync")) return { ok: false };
      this.#diskBase.set(clean, diskRaw);
      return { ok: true, paneText, nowRaw: patchRaw(diskRaw, paneText), diskMerged: false };
    }

    if (paneText === basePlain) {
      if (!this.#syncPanesTo(clean, managed, diskPlain, "orbit.sync")) return { ok: false };
      this.#diskBase.set(clean, diskRaw);
      for (const item of managed) {
        this.#paneKnown.set(item.pane, diskPlain);
        item.markSaved?.(diskRaw, diskPlain);
      }
      return { ok: true, paneText: diskPlain, nowRaw: diskRaw, diskMerged: true };
    }

    if (paneText === diskPlain) {
      if (!this.#syncPanesTo(clean, managed, diskPlain, "orbit.sync")) return { ok: false };
      this.#diskBase.set(clean, diskRaw);
      for (const item of managed) {
        this.#paneKnown.set(item.pane, diskPlain);
        item.markSaved?.(diskRaw, diskPlain);
      }
      return { ok: true, paneText: diskPlain, nowRaw: diskRaw, diskMerged: true };
    }

    const joined = this.#join(clean, basePlain, paneText, diskPlain);
    if (!joined.clean) return { ok: false };
    paneText = joined.text;
    if (!this.#syncPanesTo(clean, managed, paneText, "orbit.sync")) return { ok: false };
    this.#diskBase.set(clean, diskRaw);
    for (const item of managed) {
      this.#paneKnown.set(item.pane, paneText);
      this.#resetHistory(item.pane, paneText);
    }
    return { ok: true, paneText, nowRaw: patchRaw(diskRaw, paneText), diskMerged: true };
  }

  #unifyPaneTexts(
    clean: string,
    basePlain: string,
    managed: readonly ManagedPane[],
  ): { readonly ok: true; readonly text: string } | { readonly ok: false } {
    const snapshots: { readonly base: string; readonly history: readonly string[]; readonly text: string; readonly tick: number }[] = [];
    for (const item of managed) {
      const text = item.text();
      const history = this.#paneHistory.get(item.pane) ?? [basePlain];
      const tick = this.#paneTick.get(item.pane) ?? 0;
      snapshots.push({ base: basePlain, history, text, tick });
    }
    for (const closed of this.#closing.get(clean) ?? []) {
      snapshots.push({ base: closed.base, history: [closed.base], text: closed.text, tick: 0 });
    }
    if (!snapshots.length) return { ok: true, text: basePlain };

    const texts = new Set(snapshots.map(s => s.text));
    if (texts.size === 1) return { ok: true, text: snapshots[0]!.text };

    const maxTickFor = new Map<string, number>();
    for (const s of snapshots) {
      const prev = maxTickFor.get(s.text) ?? -1;
      if (s.tick > prev) maxTickFor.set(s.text, s.tick);
    }

    const subsumed = new Set<string>();
    const ordered = snapshots.map(s => {
      let ancestor: string | null = null;
      for (let i = s.history.length - 1; i >= 0; i--) {
        const past = s.history[i]!;
        if (past !== s.text && texts.has(past) && s.tick > (maxTickFor.get(past) ?? -1)) {
          ancestor = past;
          subsumed.add(past);
          break;
        }
      }
      const effectiveBase = ancestor ?? s.base;
      return { base: effectiveBase, text: s.text, changed: s.text !== effectiveBase, fromOther: ancestor !== null };
    });

    const active = ordered.filter(s => !subsumed.has(s.text));
    const pool = active.length ? active : ordered;
    const lead = pool.find(s => s.fromOther && s.changed) ?? pool.find(s => s.changed) ?? pool[0]!;
    let current = lead.text;
    let currentChanged = lead.changed;
    for (const next of pool) {
      if (next === lead || next.text === current) continue;
      if (!next.changed) continue;
      if (!currentChanged) {
        current = next.text;
        currentChanged = true;
        continue;
      }
      const joined = this.#join(clean, next.base, current, next.text);
      if (!joined.clean) return { ok: false };
      current = joined.text;
    }
    return { ok: true, text: current };
  }

  #syncPanesTo(
    clean: string,
    managed: readonly ManagedPane[],
    targetPlain: string,
    userEvent: string,
  ): boolean {
    if (!managed.length) return true;
    for (const item of managed) {
      if (item.text() !== targetPlain && item.isComposing()) return false;
    }
    const applied: { readonly item: ManagedPane; readonly prev: string }[] = [];
    this.#inTurn.add(clean);
    try {
      for (const item of managed) {
        const prev = item.text();
        if (prev === targetPlain) {
          this.#paneKnown.set(item.pane, targetPlain);
          this.#resetHistory(item.pane, targetPlain);
          continue;
        }
        const ok = item.apply(targetPlain, { addToHistory: false, userEvent });
        if (!ok || item.text() !== targetPlain) {
          for (const done of applied.reverse()) {
            if (!done.item.isComposing()) {
              done.item.apply(done.prev, { addToHistory: false, userEvent: "orbit.rollback" });
              this.#paneKnown.set(done.item.pane, done.prev);
              this.#resetHistory(done.item.pane, done.prev);
            }
          }
          return false;
        }
        applied.push({ item, prev });
        this.#paneKnown.set(item.pane, targetPlain);
        this.#resetHistory(item.pane, targetPlain);
      }
      return true;
    } finally {
      this.#inTurn.delete(clean);
    }
  }

  async #waitNotComposing(clean: string, signal: AbortSignal): Promise<boolean> {
    for (;;) {
      if (signal.aborted || this.#adapter.signal.aborted) return false;
      const composing = this.#adapter.panesOf(clean).filter(item => item.isComposing());
      if (!composing.length) return true;
      const stop = new AbortController();
      const scope = AbortSignal.any([this.#adapter.signal, signal, stop.signal]);
      const manualWake = new Promise<void>(resolve => {
        let set = this.#composeWaiters.get(clean);
        if (!set) {
          set = new Set();
          this.#composeWaiters.set(clean, set);
        }
        const wake = () => {
          set?.delete(wake);
          if (set && !set.size) this.#composeWaiters.delete(clean);
          resolve();
        };
        set.add(wake);
        scope.addEventListener("abort", wake, { once: true });
      });
      const domWaits = composing
        .map(item => item.waitComposeEnd?.(scope))
        .filter((p): p is Promise<void> => p !== undefined);
      const pollWait = this.#adapter.clock.wait(this.#composePollMs, scope).catch(() => {});
      await Promise.race([manualWake, pollWait, ...domWaits]);
      stop.abort();
    }
  }

  #resetHistory(pane: Pane, text: string): void {
    this.#paneHistory.set(pane, [text]);
  }

  #pushHistory(pane: Pane, text: string): void {
    const list = this.#paneHistory.get(pane);
    if (!list) {
      this.#paneHistory.set(pane, [text]);
      return;
    }
    if (list.at(-1) === text) return;
    list.push(text);
    if (list.length > 256) list.shift();
  }

  #hasClosing(clean: string): boolean {
    const list = this.#closing.get(clean);
    return Boolean(list && list.length > 0);
  }

  #recoverTorn(clean: string, found: string): string {
    const cut = this.#torn.get(clean);
    return cut && isTorn(found, cut) ? cut.was : found;
  }

  #rememberSelfWrite(clean: string, raw: string): void {
    const list = this.#selfWrites.get(clean) ?? [];
    list.push(raw);
    if (list.length > 8) list.shift();
    this.#selfWrites.set(clean, list);
  }

  #consumeSelfWrite(clean: string, raw: string): boolean {
    const list = this.#selfWrites.get(clean);
    if (!list) return false;
    const idx = list.indexOf(raw);
    if (idx < 0) return false;
    list.splice(idx, 1);
    if (!list.length) this.#selfWrites.delete(clean);
    return true;
  }

  #forget(clean: string): void {
    this.#diskBase.delete(clean);
    this.#closing.delete(clean);
    this.#selfWrites.delete(clean);
    this.#pendingExternal.delete(clean);
    this.#torn.delete(clean);
    this.#rest.forget(clean);
  }
}

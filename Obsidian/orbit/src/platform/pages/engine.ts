import type { Guard } from "../../contracts/guard.ts";
import type { Protection } from "../host/protection.ts";
import type { Clock } from "../../kernel/index.ts";
import { assertVaultPath } from "../host/names.ts";
import { normalizeVaultPath } from "../../shared/path.ts";
import { clashKeys, clashRecord, type ClashStore } from "./clash.ts";
import { isRenameTurn, type Origin, type PageChange, type PageNow, type Pages, type PageWork, type Pane } from "./contract.ts";
import { bytesEqual, decodeBytes, decodeUtf8, encodeBytes, encodeUtf8, isTruncatedBytes, isTruncatedText, sameStamp, type FileStamp, type RecoveryReport, type WriteJournal } from "./journal.ts";
import { joinPages, type Clash, type JoinFn } from "./join.ts";
import { PageRestEmitter } from "./rest.ts";
import { originalBytes } from "../../shared/markdown/text.ts";
import { bare, editorChanges, patchRaw, plain, styleOf, takeBack, type TextChange, type TextSpan } from "./text.ts";
import { Written, type Edited } from "./withdraw.ts";

export interface ManagedPane {
  readonly pane: Pane;
  readonly view?: unknown;
  text(): string;
  base?(): string | undefined;
  holds(path: string): boolean;
  isComposing(): boolean;
  apply(nextText: string, options: { readonly addToHistory: boolean; readonly userEvent: string; readonly changes?: readonly TextChange[] }): boolean;
  /** As if it had never been written. false: not everything was seen, and nothing has changed. */
  withdraw(written: Written): boolean;
  markSaved?(raw: string, plainText: string): void;
  markDirty?(): void;
  waitComposeEnd?(signal: AbortSignal): Promise<void>;
}

export interface LooseWords {
  readonly base: string;
  readonly text: string;
  saved?(whole: string): void;
}

export interface NoteLanding {
  readonly guard: Pick<Guard, "beforeWrite">;
  install(ready: () => boolean): Promise<void>;
}

export interface PagesHostAdapter {
  readonly clock: Clock;
  readonly signal: AbortSignal;
  readonly clashes: ClashStore;
  readonly journal?: WriteJournal;
  readonly protection?: Pick<Protection, "excluded" | "check" | "keep" | "verify">;
  readonly requiresLanding?: boolean;
  readonly join?: JoinFn;
  readonly restMs?: number;
  readonly composePollMs?: number;
  emit(change: PageChange): void;
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array | null>;
  writeBytes(path: string, bytes: Uint8Array | null, install?: () => Promise<void>): Promise<void>;
  stamp?(path: string): Promise<FileStamp | undefined>;
  restoreText?(path: string, was: string, wanted: string, stamp?: FileStamp, seen?: string): Promise<boolean>;
  restoreBytes?(path: string, was: Uint8Array, wanted: Uint8Array, stamp?: FileStamp, seen?: Uint8Array): Promise<boolean>;
  process(path: string, origin: Origin, work: (found: string) => string | null, ownBase?: string): Promise<void>;
  panesOf(path: string): readonly ManagedPane[];
  looseOf(path: string): readonly LooseWords[];
  departing(path: string): readonly (LooseWords & { readonly pane: Pane | undefined })[];
  carries(path: string): boolean;
  keptAside(path: string, others: readonly string[]): void;
  outlived(path: string): void;
}

interface TornWrite {
  readonly bom: boolean;
  readonly was: string;
  readonly wanted: string;
}

interface Leaving {
  base: string;
  readonly turn: object | undefined;
  text: string;
}

interface Page {
  path: string;
  gone: boolean;
  turn: { readonly own: object; previous(text: string): string } | undefined;
  /** What was changed in each editor since the turn that is writing began. */
  written: ReadonlyMap<Pane, Written> | undefined;
  readonly leaving: Set<Leaving>;
  composed: { readonly pane: Pane; readonly typed: EditSource } | undefined;
  base: string | undefined;
  joined?: boolean;
  superseded?: boolean;
  closing: LooseWords[];
  torn: TornWrite | undefined;
  waiting: Origin | undefined;
  turning: boolean;
  told: boolean;
  readonly kept: Map<string, { readonly id: string; readonly other: string; readonly draft?: boolean }>;
  readonly settled: Set<string>;
  readonly outlived: Set<string>;
  users: number;
  tail: Promise<void>;
  readonly wakes: Set<() => void>;
}

interface Write {
  is: "written" | "changed" | "ended";
}

interface Plan {
  readonly text: string;
  readonly clashes: readonly Clash[];
  readonly loose: readonly LooseWords[];
}

const MAX_ROUNDS = 24;
const OTHER: Origin = { is: "other" };
const TYPED: Origin = { is: "typed" };
export type EditSource = boolean | "pasted" | "history";

function editOrigin(source: EditSource): Origin {
  if (source === "pasted") return { is: "typed", pasted: true };
  if (source === "history") return { is: "typed", history: true };
  return source ? TYPED : OTHER;
}
const CARRIER: Origin = { is: "carrier" };

function isValidPagePath(path: string): string | null {
  try { return assertVaultPath(path); }
  catch { return null; }
}

function isTorn(found: string, cut: TornWrite): boolean {
  return isTruncatedText(found, cut.was, cut.wanted);
}

function inMark(text: string, bom: boolean): string {
  return bom ? "\uFEFF" + text : text;
}

function wholeClashes(words: readonly LooseWords[]): Map<string, Clash> {
  return clashKeys(words.map(({ base, text }) => ({ kind: "text", base, ours: text, theirs: "", from: 0, to: text.length })));
}

function saveRaw(panes: readonly ManagedPane[], disk: string, text: string): string {
  for (const { pane } of panes) {
    const restored = originalBytes(pane.state.doc, disk, text);
    if (restored !== null) return restored;
  }
  return patchRaw(disk, text);
}

function recover(page: Page, found: string): string {
  return page.torn && isTorn(found, page.torn) ? page.torn.was : found;
}

export class PagesEngine {
  readonly #adapter: PagesHostAdapter;
  readonly #join: JoinFn;
  readonly #rest: PageRestEmitter;
  readonly #pages = new Map<string, Page>();
  readonly #ending = new Set<Promise<unknown>>();
  readonly #paneKnown = new WeakMap<Pane, string>();
  readonly #paneHistory = new WeakMap<Pane, string[]>();
  readonly #paneTick = new WeakMap<Pane, number>();
  readonly #typed = new WeakMap<Pane, TextSpan[]>();
  readonly #paneChange = new WeakMap<Pane, Edited>();
  #tick = 0;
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
      isOpen: path => adapter.panesOf(path).length > 0,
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
    return clean ? this.#adapter.panesOf(clean).map(item => item.pane) : [];
  }

  diskBase(path: string): string | undefined {
    return this.#known(path)?.base;
  }

  heldSnapshots(path: string): readonly string[] {
    return (this.#known(path)?.closing ?? []).map(item => item.text);
  }

  isInTurn(path: string): boolean {
    return this.#known(path)?.turning ?? false;
  }

  isMirroredText(path: string, pane: Pane, text: string): boolean {
    const clean = isValidPagePath(path);
    if (!clean) return false;
    return this.#adapter.panesOf(clean).some(item =>
      item.pane !== pane && (item.text() === text || this.#paneKnown.get(item.pane) === text));
  }

  onPaneOpened(path: string, managed: ManagedPane, diskRaw: string): void {
    const clean = isValidPagePath(path);
    if (!clean) return;
    const page = this.#page(clean, true);
    const alone = !this.#adapter.panesOf(clean).some(item => item.pane !== managed.pane);
    if (page.base === undefined || (alone && !page.closing.length)) page.base = recover(page, bare(diskRaw));
    const text = managed.text();
    this.#typed.delete(managed.pane);
    this.#paneChange.delete(managed.pane);
    this.#seen(managed.pane, text, 0);
    if (!alone) return;
    const told = this.#rest.latest(clean);
    if (told === undefined && !this.#rest.missed(clean, text)) this.#rest.seedKnown(clean, text);
    else if (told !== text) this.#rest.schedule(clean, text, this.#outside(clean), true);
  }

  onPaneClosed(path: string): void {
    const page = this.#known(path);
    if (page) this.#release(page);
  }

  onPaneMirrored(pane: Pane, text: string): void {
    this.#paneKnown.set(pane, text);
    this.#paneTick.set(pane, this.#tick);
    this.#pushHistory(pane, text);
  }

  /** Every change of an editor, also Orbit's own. */
  onPaneChanged(path: string, pane: Pane, edited: Edited): void {
    const page = this.#known(path);
    page?.written?.get(pane)?.add(edited, page.turning);
    const last = this.#paneChange.get(pane);
    this.#paneChange.set(pane, edited);
    const spans = last?.state.doc === edited.startState.doc ? this.#typed.get(pane) : undefined;
    const mapped = (spans ?? []).flatMap(span => {
      const from = edited.changes.mapPos(span.from, -1), to = edited.changes.mapPos(span.to, -1);
      return to > from ? [{ from, to }] : [];
    });
    if (mapped.length) this.#typed.set(pane, mapped); else this.#typed.delete(pane);
  }

  onPaneEdited(path: string, pane: Pane, text: string, typed: EditSource, isComposing: boolean, before?: () => string): void {
    const clean = isValidPagePath(path);
    if (!clean || this.isInTurn(clean)) return;
    const page = this.#page(clean);
    const source = page.composed?.typed === false || !typed ? false : page.composed?.typed === "pasted" ? "pasted" : typed;
    const was = this.#paneKnown.get(pane) ?? before?.();
    if (typed) this.#rememberTyped(pane);
    if (was !== undefined && !page.composed) {
      this.#pushHistory(pane, was);
      const told = this.#rest.latest(clean);
      if (told === undefined) this.#rest.seedKnown(clean, was);
      else if (told !== was) this.#rest.schedule(clean, was, OTHER, false);
    }
    this.#paneKnown.set(pane, text);
    this.#paneTick.set(pane, ++this.#tick);
    this.#pushHistory(pane, text);
    page.composed = isComposing ? { pane, typed: source } : undefined;
    if (!isComposing) {
      this.#rest.schedule(clean, text, editOrigin(source), false);
      this.#clearDrafts(page);
    }
  }

  onCompositionEnd(path: string): void {
    const page = this.#known(path);
    if (!page) return;
    const { composed } = page;
    page.composed = undefined;
    if (composed) this.#rest.schedule(page.path, this.#paneKnown.get(composed.pane)!, editOrigin(composed.typed), false);
    this.#clearDrafts(page);
    for (const wake of [...page.wakes]) wake();
    const origin = page.waiting;
    page.waiting = undefined;
    if (origin) void this.#changed(page.path, origin).catch(() => { page.waiting = origin; });
  }

  async onPaneClosing(path: string, text: string, baseRaw: string, pane?: Pane): Promise<boolean> {
    const clean = isValidPagePath(path);
    if (!clean || this.#known(clean)?.gone) return false;
    const { leaving, turn, written } = this.#page(clean);
    const words: Leaving = { base: plain(baseRaw), text, turn: pane && written?.has(pane) ? turn?.own : undefined };
    leaving.add(words);
    return await this.#on(clean, async page => {
      leaving.delete(words);
      if (page.gone) return false;
      if (words.base !== words.text) page.closing.push(words);
      try {
        return await this.#save(page);
      } catch (error) {
        await this.#keep(page, wholeClashes(page.closing));
        throw error;
      }
    });
  }

  async saveOpen(path: string): Promise<boolean> {
    const clean = isValidPagePath(path);
    return clean ? await this.#on(clean, page => this.#save(page)) : false;
  }

  async onExternalDiskChange(path: string): Promise<void> {
    const clean = isValidPagePath(path);
    if (clean && !this.#adapter.signal.aborted) await this.#changed(clean, this.#outside(clean));
  }

  async onFileDeleted(path: string): Promise<void> {
    const clean = isValidPagePath(path);
    if (!clean || this.#known(clean)?.gone) return;
    this.#rest.forget(clean);
    const page = this.#page(clean);
    const words = this.#unsaved(page);
    page.gone = true;
    Object.assign(page, { closing: [], torn: undefined, waiting: undefined, composed: undefined });
    page.leaving.clear();
    for (const wake of [...page.wakes]) wake();
    const kept = this.#outlive(page, words);
    const dropped = this.#adapter.journal?.removePath(clean).catch(() => {});
    const ending = Promise.allSettled([kept, dropped, page.tail]);
    this.#ending.add(ending);
    void ending.then(() => {
      this.#ending.delete(ending);
      this.#release(page);
    });
    await kept;
  }

  async onFileRenamed(from: string, to: string): Promise<void> {
    const cleanFrom = isValidPagePath(from);
    const cleanTo = isValidPagePath(to);
    if (!cleanFrom || !cleanTo || cleanFrom === cleanTo) return;
    const page = this.#pages.get(cleanFrom);
    if (page) {
      this.#pages.delete(cleanFrom);
      const replaced = this.#pages.get(cleanTo);
      if (replaced && replaced !== page) replaced.superseded = true;
      page.path = cleanTo;
      this.#pages.set(cleanTo, page);
    }
    this.#rest.rename(cleanFrom, cleanTo);
    const moved = Promise.allSettled([
      this.#adapter.clashes.move(cleanFrom, cleanTo),
      this.#adapter.journal?.move(cleanFrom, cleanTo),
    ]);
    this.#ending.add(moved);
    void moved.then(() => this.#ending.delete(moved));
    await moved;
  }

  async recover(): Promise<RecoveryReport> {
    const journal = this.#adapter.journal;
    if (!journal || this.#adapter.signal.aborted) return { recovered: [], kept: [], cleared: 0, skipped: [] };
    const entries = await journal.all();
    const recovered: string[] = [];
    const kept: RecoveryReport["kept"][number][] = [];
    const offers = new Map<string, { bytes: Uint8Array; records: string[] }>();
    const skipped: string[] = [];
    let cleared = 0;
    for (const entry of entries) {
      if (this.#adapter.signal.aborted) break;
      const clean = isValidPagePath(entry.path);
      if (!clean) {
        await journal.clear(entry.id);
        cleared++;
        continue;
      }
      try {
        await this.#on(clean, async page => {
          const { path } = page;
          if (page.gone || this.#adapter.signal.aborted) return;
          const stamp = await this.#adapter.stamp?.(path);
          const disk = await this.#adapter.readBytes(path);
          const decode = entry.kind === "bytes" ? decodeBytes : encodeUtf8;
          const was = decode(entry.was), wanted = entry.confirmed ? was : decode(entry.wanted);
          if (disk ? bytesEqual(disk, was) || bytesEqual(disk, wanted) : !was.byteLength) {
            await journal.clear(entry.id);
            cleared++;
            return;
          }
          if (page.gone || page.path !== path || this.#adapter.signal.aborted) return;
          this.#adapter.protection?.check(path);
          const keep = async (notify = true) => {
            const previous = offers.get(path);
            if (previous && bytesEqual(previous.bytes, was)) {
              previous.records.push(entry.id);
              return;
            }
            const id = await this.#adapter.protection?.keep(path, was, "restore");
            if (!notify && this.#adapter.protection) {
              await journal.clear(entry.id);
              cleared++;
              return;
            }
            if (!id) {
              skipped.push(path);
              return;
            }
            const records = [entry.id];
            offers.set(path, { bytes: was, records });
            kept.push({ path, id, async told() {
              for (const record of records) await journal.clear(record);
            } });
          };
          const empty = disk !== null && disk.every(byte => byte === 0);
          const cut = !disk || empty || isTruncatedBytes(disk, was, wanted);
          if (!cut) {
            if (!entry.confirmed && was.length) return keep(false);
            await journal.clear(entry.id);
            cleared++;
            return;
          }
          if (entry.confirmed && entry.file && !sameStamp(entry.file, stamp)) return keep(empty);
          if (entry.file && (!disk || !stamp || stamp.ctime !== entry.file.ctime
            || !entry.confirmed && disk.length > 0 && stamp.mtime > Math.max(entry.at, entry.file.mtime))) return keep();
          if (empty && disk.length > 0) return keep();
          let restored: boolean;
          if (entry.kind === "text" && this.#adapter.restoreText) {
            restored = await this.#adapter.restoreText(path, entry.was, entry.wanted, stamp, disk ? decodeUtf8(disk) : undefined);
          } else if (this.#adapter.restoreBytes) {
            restored = await this.#adapter.restoreBytes(path, was, wanted, stamp, disk ?? undefined);
          } else {
            await this.#adapter.writeBytes(path, was);
            restored = true;
          }
          const after = await this.#adapter.stamp?.(path);
          const verify = await this.#adapter.readBytes(path);
          if (!restored && verify && isTruncatedBytes(verify, was, wanted)) return keep();
          if (!verify || restored && !bytesEqual(verify, was)) {
            skipped.push(path);
            return;
          }
          page.torn = undefined;
          if (restored) {
            await journal.complete(entry.id, after, true);
            recovered.push(path);
            if (entry.kind === "text" && this.#adapter.panesOf(path).length) this.#take(page, bare(entry.was), OTHER);
          } else await journal.clear(entry.id);
          cleared++;
        });
      } catch {
        skipped.push(clean);
      }
    }
    return { recovered, kept, cleared, skipped };
  }

  flushChanges(path?: string): void {
    this.#rest.flush(path);
  }

  async settled(): Promise<void> {
    for (;;) {
      const busy = [...this.#pages.values()].filter(page => page.users);
      if (!busy.length && !this.#ending.size) return;
      await Promise.all([...busy.map(page => page.tail), ...this.#ending]);
    }
  }

  dispose(): void {
    this.#rest.clear();
    for (const page of this.#pages.values()) for (const wake of [...page.wakes]) wake();
    this.#pages.clear();
  }

  async turn<T>(
    path: string,
    origin: Origin,
    work: (now: PageNow) => PageWork<T>,
    signal: AbortSignal,
  ): Promise<T | null> {
    const clean = isValidPagePath(path);
    if (!clean || signal.aborted || this.#adapter.signal.aborted) return null;
    return await this.#on(clean, async page => {
      const ended = () => page.gone || signal.aborted || this.#adapter.signal.aborted;
      await this.#adapter.protection?.verify?.(page.path);
      for (let round = 0; round < MAX_ROUNDS && !ended(); round++) {
        if (!this.#adapter.panesOf(page.path).length) {
          if (this.#wordsOf(page).length && !await this.#save(page)) return null;
        } else if (!await this.#waitNotComposing(page, signal)) return null;
        const found = await this.#read(page);
        if (found === undefined || ended()) return null;
        const disk = recover(page, found);
        const panes = this.#adapter.panesOf(page.path);
        if (panes.some(item => item.isComposing())) continue;
        if (this.#adapter.protection?.excluded(page.path, origin) && !isRenameTurn(page.path, origin)) {
          const raw = panes.length ? patchRaw(disk, panes[0]!.text()) : disk;
          const step = work({ path: page.path, raw, panes: [] });
          if (step.write !== null) this.#adapter.protection.check(page.path, origin);
          return step.then(false);
        }
        const done = panes.length
          ? await this.#turnOpen(page, disk, panes, origin, work, ended)
          : this.#wordsOf(page).length ? undefined : await this.#turnClosed(page, disk, origin, work, ended);
        if (done) return done.answer();
      }
      return null;
    });
  }

  async #turnClosed<T>(
    page: Page, disk: string, origin: Origin, work: (now: PageNow) => PageWork<T>, ended: () => boolean,
  ): Promise<{ answer(): T | null } | undefined> {
    page.base = undefined;
    const before = plain(disk);
    this.#rest.seedKnown(page.path, before);
    const step = work({ path: page.path, raw: disk, panes: [] });
    if (ended()) return { answer: () => null };
    const write = step.write === null ? null : bare(step.write);
    if (write === null) return { answer: () => step.then(true) };
    let expected: { readonly was: string; readonly wanted: string } | undefined;
    if (this.#adapter.journal && write !== disk) {
      const beforeBytes = await this.#adapter.readBytes(page.path);
      if (beforeBytes === null || ended()) return { answer: () => null };
      const beforeRaw = decodeUtf8(beforeBytes);
      const found = bare(beforeRaw);
      if (this.#adapter.panesOf(page.path).length || recover(page, found) !== disk) return undefined;
      const bom = styleOf(beforeRaw).bom || (page.torn !== undefined && isTorn(found, page.torn) && page.torn.bom);
      expected = { was: inMark(disk, bom), wanted: inMark(write, bom) };
    }
    const outcome: Write = { is: "ended" };
    const isThere = await this.#process(page, origin, found => {
      if (ended()) return null;
      if (this.#adapter.panesOf(page.path).length || recover(page, found) !== disk) {
        outcome.is = "changed";
        return null;
      }
      step.check?.();
      outcome.is = "written";
      return write;
    }, expected, () => { outcome.is = "changed"; });
    if (!isThere || outcome.is === "ended") return { answer: () => null };
    if (outcome.is === "changed") return undefined;
    this.#rest.tell(page.path, before, plain(write), origin, true);
    return { answer: () => step.then(true) };
  }

  async #turnOpen<T>(
    page: Page, disk: string, panes: readonly ManagedPane[], origin: Origin, work: (now: PageNow) => PageWork<T>, ended: () => boolean,
  ): Promise<{ answer(): T | null } | undefined> {
    const plan = this.#plan(page, disk, panes);
    if (plan.clashes.length) return { answer: () => null };
    if (origin.is !== "typed") this.#rest.flush(page.path);
    if (!this.#settle(page, disk, panes, plan, this.#outside(page.path))) return { answer: () => null };
    if (origin.is !== "typed") this.#rest.flush(page.path);
    const before = plan.text;
    const own = new Map<ManagedPane, string>();
    const outcome: Write = { is: "ended" };
    const written = page.written = new Map(panes.map(({ pane }) => [pane, new Written(pane.state)]));
    let step: PageWork<T>;
    let target: string;
    try {
      page.turning = true;
      try {
        step = work({ path: page.path, raw: patchRaw(disk, before), panes: panes.map(item => item.pane) });
      } finally {
        page.turning = false;
        for (const item of panes) own.set(item, item.text());
      }
      const write = step.write === null ? null : bare(step.write);
      target = write === null ? panes[0]!.text() : plain(write);
      if (write !== null) step.check?.();
      if (ended() || !this.#show(page, panes, target, origin.is === "orbit" ? "orbit.write" : "orbit.sync")) {
        await this.#undo(page, before, own, written, origin);
        return { answer: () => null };
      }
      for (const item of panes) own.set(item, target);
      page.turn = { own, previous: text => takeBack(before, target, text) };
      if (target !== before) this.#rest.schedule(page.path, target, origin, false, before);
      if (write === null) return { answer: () => step.then(true) };
      let expected: { readonly was: string; readonly wanted: string } | undefined;
      if (this.#adapter.journal && write !== disk) {
        const beforeBytes = await this.#adapter.readBytes(page.path);
        if (beforeBytes !== null && !ended()) {
          const beforeRaw = decodeUtf8(beforeBytes);
          const found = bare(beforeRaw);
          if (recover(page, found) !== disk) {
            outcome.is = "changed";
          } else {
            const bom = styleOf(beforeRaw).bom || (page.torn !== undefined && isTorn(found, page.torn) && page.torn.bom);
            expected = { was: inMark(disk, bom), wanted: inMark(write, bom) };
          }
        }
      }
      if (outcome.is !== "changed") {
        const there = await this.#process(page, origin, found => {
          if (ended()) return null;
          if (recover(page, found) !== disk) {
            outcome.is = "changed";
            return null;
          }
          step.check?.();
          outcome.is = "written";
          return write;
        }, expected, () => { outcome.is = "changed"; });
        if (!there || page.gone) {
          if (!page.gone) await this.#outlive(page, this.#unsaved(page));
          outcome.is = "ended";
        }
      }
      if (outcome.is === "written") {
        const open = this.#adapter.panesOf(page.path);
        page.base = open.length ? write : undefined;
        page.joined = false;
        for (const words of page.leaving) if (words.turn === own) words.base = target;
        for (const item of open) if (written.has(item.pane)) item.markSaved?.(write, target);
        this.#rest.markSaved(page.path, target);
      }
      if (outcome.is === "ended") {
        await this.#undo(page, before, own, written, origin);
        return { answer: () => null };
      }
    } catch (error) {
      await this.#undo(page, before, own, written, origin);
      throw error;
    } finally {
      page.turn = page.written = undefined;
    }
    if (outcome.is === "changed") for (const item of panes) item.markDirty?.();
    if (this.#rest.latest(page.path) === target) this.#rest.flush(page.path);
    return { answer: () => step.then(outcome.is === "written") };
  }

  /** Takes out what this turn has written, as soon as no character is being composed there. */
  async #undo(page: Page, before: string, own: ReadonlyMap<ManagedPane, string>, written: ReadonlyMap<Pane, Written>, origin: Origin): Promise<void> {
    await this.#waitNotComposing(page, this.#adapter.signal);
    if (page.gone && this.#known(page.path) !== page) return;
    page.written = undefined;
    let left: string | undefined;
    for (const [item, mine] of own) {
      if (!item.holds(page.path)) continue;
      page.turning = true;
      const isOut = item.withdraw(written.get(item.pane)!);
      page.turning = false;
      if (isOut) this.#seen(item.pane, item.text());
      else {
        const now = item.text();
        const next = takeBack(before, mine, now);
        if (next !== now) this.#show(page, [item], next, "orbit.abort");
      }
      left ??= item.text();
    }
    for (const words of page.leaving) {
      if (words.turn !== own) continue;
      words.text = takeBack(before, [...own.values()][0]!, words.text);
      left ??= words.text;
    }
    if (!page.gone && left !== undefined && left !== this.#rest.latest(page.path)) this.#rest.schedule(page.path, left, origin, false);
  }

  async #changed(path: string, origin: Origin): Promise<void> {
    await this.#on(path, async page => {
      const found = await this.#read(page);
      if (found !== undefined && !page.gone && !this.#adapter.signal.aborted) this.#take(page, recover(page, found), origin);
    });
  }

  #take(page: Page, disk: string, origin: Origin): void {
    const panes = this.#adapter.panesOf(page.path);
    if (!panes.length) {
      page.base = undefined;
      if (!page.closing.length) this.#rest.schedule(page.path, plain(disk), origin, true);
      return;
    }
    if (panes.some(item => item.isComposing())) {
      page.waiting = origin;
      return;
    }
    const plan = this.#plan(page, disk, panes);
    if (plan.clashes.length) for (const item of panes) item.markDirty?.();
    else this.#settle(page, disk, panes, plan, origin);
  }

  async moving(paths: readonly string[], move: (ready: () => boolean) => Promise<void>): Promise<void> {
    const names = [...new Set(paths)].sort();
    const checks: (() => boolean)[] = [];
    const reserve = async (at: number): Promise<void> => {
      if (at === names.length) return move(() => checks.every(check => check()));
      const path = names[at]!;
      if (isValidPagePath(path) !== path) return;
      await this.#on(path, async page => {
        if (page.gone || page.path !== path || this.#adapter.signal.aborted || this.#adapter.panesOf(path).some(item => item.isComposing())) return;
        const drafts = this.#unsaved(page);
        checks.push(() => page.superseded ? !drafts.length && !this.#adapter.signal.aborted : this.#ready(page, drafts));
        await this.#keepDrafts(page, drafts);
        await reserve(at + 1);
      });
    };
    await reserve(0);
  }

  #ready(page: Page, drafts: readonly LooseWords[]): boolean {
    if (page.gone || this.#adapter.signal.aborted || this.#adapter.panesOf(page.path).some(item => item.isComposing())) return false;
    const latest = this.#unsaved(page);
    return latest.length === drafts.length && latest.every(({ text, base }, i) => text === drafts[i]!.text && base === drafts[i]!.base);
  }

  async #keepDrafts(page: Page, drafts: readonly LooseWords[]): Promise<void> {
    for (const draft of drafts) await this.#keep(page, wholeClashes([draft]), draft.text, true);
  }

  #clearDrafts(page: Page): void {
    if (this.#unsaved(page).length) return;
    for (const [key, entry] of [...page.kept]) {
      if (!entry.draft) continue;
      page.kept.delete(key);
      void this.#adapter.clashes.remove(entry.id).catch(() => {});
    }
  }

  async matches(path: string, isSeen: (bytes: Uint8Array | null) => boolean) {
    const clean = isValidPagePath(path);
    return !!clean && clean === path && !this.#adapter.signal.aborted && isSeen(await this.#adapter.readBytes(clean));
  }

  async note(path: string, isSeen: (now: Uint8Array | null) => boolean, bytes: Uint8Array | null, landing?: NoteLanding): Promise<boolean> {
    const clean = isValidPagePath(path);
    const { signal, protection } = this.#adapter;
    if (!clean || signal.aborted || this.#adapter.requiresLanding && !landing) return false;
    return await this.#on(clean, async page => {
      const panes = this.#adapter.panesOf(clean);
      if (panes.some(item => item.isComposing())) return false;
      if (!panes.length && this.#wordsOf(page).length && !await this.#save(page)) return false;
      const found = await this.#adapter.readBytes(clean);
      if (!isSeen(found)) return false;
      const now = found && new TextDecoder().decode(found);
      const next = bytes && new TextDecoder().decode(bytes);
      const current = this.#adapter.panesOf(clean);
      if (page.gone || page.path !== clean || signal.aborted || current.some(item => item.isComposing())) return false;
      const plan = this.#plan(page, next ?? now ?? "", current);
      const drafts = this.#unsaved(page);
      if (plan.clashes.length || next === null && (page.leaving.size || drafts.length || plan.text !== plain(now ?? ""))) return false;
      const ready = () => page.path === clean && this.#ready(page, drafts);
      if (found && landing) await landing.guard.beforeWrite(clean, found, "carrier");
      else if (found && protection) await protection.keep(clean, found, "carrier");
      if (landing && drafts.length) {
        if (!ready()) return false;
        await this.#keepDrafts(page, drafts);
      }
      if (found && (landing || protection) || landing && drafts.length) {
        if (!await this.matches(clean, isSeen) || !ready()) return false;
      }
      if (now !== null) this.#rest.seedKnown(clean, plain(now));
      if (found && bytes && next !== null && bytesEqual(found, bytes)) {
        this.#take(page, next, CARRIER);
        return true;
      }
      const journal = this.#adapter.journal;
      let entryId: string | undefined;
      if (journal && bytes && found?.byteLength) {
        entryId = await journal.begin({
          path: clean,
          kind: "bytes",
          file: await this.#adapter.stamp?.(clean),
          was: encodeBytes(found),
          wanted: encodeBytes(bytes),
          at: this.#adapter.clock.now(),
        });
        let unchanged = false;
        try {
          const seen = await this.#adapter.readBytes(clean);
          unchanged = ready() && seen !== null && bytesEqual(found, seen) && isSeen(seen);
          if (!unchanged) return false;
        } finally {
          if (!unchanged) await journal.clear(entryId);
        }
      }
      try {
        await this.#adapter.writeBytes(clean, bytes, landing && (() => landing.install(ready)));
        if (entryId && journal && bytes) await this.#verify(page, journal, entryId, bytes);
      } catch (error) {
        if (entryId) {
          if (page.gone) {
            await journal!.clear(entryId).catch(() => {});
          } else if (!signal.aborted) {
            const after = await this.#adapter.readBytes(page.path).catch(() => null);
            if (after !== null && !isTruncatedBytes(after, found!, bytes!)) {
              await journal!.clear(entryId).catch(() => {});
            } else if (!landing && await this.#mendBytes(page.path, found!, bytes!)) {
              await journal!.clear(entryId).catch(() => {});
            }
          }
        }
        throw error;
      }
      if (next !== null && !page.gone && page.path === clean) this.#take(page, next, CARRIER);
      return true;
    });
  }

  async #save(page: Page): Promise<boolean> {
    if (page.gone) return true;
    if (!this.#adapter.panesOf(page.path).length && !this.#wordsOf(page).length) return true;
    const { kept } = page;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      let expected: { readonly was: string; readonly wanted: string } | undefined;
      if (this.#adapter.journal) {
        const beforeBytes = await this.#adapter.readBytes(page.path);
        if (beforeBytes === null) return await this.#outlive(page, page.closing);
        const beforeRaw = decodeUtf8(beforeBytes);
        const found = bare(beforeRaw);
        const bom = styleOf(beforeRaw).bom || (page.torn !== undefined && isTorn(found, page.torn) && page.torn.bom);
        const disk = recover(page, found);
        const panes = this.#adapter.panesOf(page.path);
        const plan = this.#plan(page, disk, panes);
        const preOpen = [...clashKeys(plan.clashes)].filter(([key]) => !kept.has(key));
        if (!preOpen.length) {
          const wanted = bare(saveRaw(panes, disk, plan.text));
          if (wanted !== found) expected = { was: inMark(disk, bom), wanted: inMark(wanted, bom) };
        }
      }
      const settled: { plan?: Plan; raw?: string } = {};
      let open: [string, Clash][] = [];
      let text = "";
      let retry = false;
      const isThere = await this.#process(page, TYPED, found => {
        const disk = recover(page, found);
        const panes = this.#adapter.panesOf(page.path);
        const plan = this.#plan(page, disk, panes);
        text = plan.text;
        open = [...clashKeys(plan.clashes)].filter(([key]) => !kept.has(key));
        if (open.length || !this.#settle(page, disk, panes, plan, this.#outside(page.path))) return null;
        return Object.assign(settled, { plan, raw: saveRaw(panes, disk, plan.text) }).raw;
      }, expected, () => {
        retry = true;
        delete settled.plan;
        delete settled.raw;
      });
      if (page.gone) return true;
      if (!isThere) return await this.#outlive(page, page.closing);
      if (retry) continue;
      if (settled.plan && settled.raw !== undefined) {
        await this.#saved(page, settled.plan, settled.raw);
        return true;
      }
      if (!open.length) return false;
      await this.#keep(page, open, text);
    }
    return false;
  }

  async #keep(page: Page, open: Iterable<[string, Clash]>, whole?: string, draft = false): Promise<void> {
    for (const [key, clash] of open) {
      if (whole === undefined) await this.#adapter.protection?.keep(page.path, new TextEncoder().encode(clash.ours), "merge");
      const id = page.kept.get(key)?.id ?? crypto.randomUUID();
      await this.#adapter.clashes.write(id, clashRecord(id, page.path, clash, whole ?? clash.ours, this.#adapter.clock.now()));
      page.kept.set(key, { id, other: clash.theirs, ...(draft ? { draft: true } : {}) });
    }
  }

  #unsaved(page: Page): LooseWords[] {
    const turn = page.turn, writing = page.written;
    const panes = this.#adapter.panesOf(page.path);
    const words: LooseWords[] = [];
    for (const item of page.leaving) words.push(turn && writing && item.turn === turn.own
      ? { base: item.base, text: turn.previous(item.text) } : item);
    for (const item of this.#adapter.departing(page.path)) words.push(turn && item.pane && writing?.has(item.pane)
      ? { base: item.base, text: turn.previous(item.text) } : item);
    const base = page.base ?? panes[0]?.base?.() ?? this.#wordsOf(page)[0]?.base;
    if (base !== undefined) {
      const { text, clashes } = this.#plan(page, base, panes);
      words.unshift({ base: plain(base), text }, ...clashes.map(clash => ({ base: clash.base, text: clash.theirs })));
    }
    return words.filter((item, i) => item.text !== item.base && words.findIndex(other => other.text === item.text) === i);
  }

  async #outlive(page: Page, words: readonly LooseWords[]): Promise<boolean> {
    if (!words.length) return false;
    const fresh = words.filter(words => !page.outlived.has(words.text));
    for (const item of fresh) page.outlived.add(item.text);
    try { await this.#keep(page, wholeClashes(fresh)); }
    catch (error) {
      for (const item of fresh) page.outlived.delete(item.text);
      throw error;
    }
    page.closing = [];
    page.kept.clear();
    if (fresh.length) this.#adapter.outlived(page.path);
    return true;
  }

  async #saved(page: Page, plan: Plan, raw: string): Promise<void> {
    const panes = this.#adapter.panesOf(page.path);
    page.base = panes.length ? raw : undefined;
    page.joined = false;
    page.closing = [];
    for (const words of plan.loose) words.saved?.(plan.text);
    for (const item of panes) item.markSaved?.(raw, plan.text);
    this.#rest.markSaved(page.path, plan.text);
    const lasting = new Set([...clashKeys(plan.clashes).keys(), ...page.settled]);
    const kept = [...page.kept].filter(([key]) => lasting.has(key));
    const over = [...page.kept].filter(([key]) => !lasting.has(key));
    page.kept.clear();
    page.settled.clear();
    if (kept.length && !page.told) {
      page.told = true;
      this.#adapter.keptAside(page.path, kept.map(([, { other }]) => other));
    }
    for (const [, { id }] of over) await this.#adapter.clashes.remove(id);
  }

  #wordsOf(page: Page): readonly LooseWords[] {
    return [...page.closing, ...this.#adapter.looseOf(page.path)].filter(words => words.text !== words.base);
  }

  #plan(page: Page, disk: string, panes: readonly ManagedPane[]): Plan {
    const { path } = page;
    const loose = this.#wordsOf(page);
    const clashes: Clash[] = [];
    let text = plain(disk);
    if (panes.length) {
      const base = plain(page.base ?? panes.map(item => item.base?.()).find(raw => raw !== undefined) ?? disk);
      const mine = this.#unify(page, base, panes);
      const joined = this.#join(path, base, mine.text, text);
      clashes.push(...mine.clashes, ...joined.clashes);
      text = joined.text;
    }
    for (const words of loose) {
      if (panes.some(item => this.#wentOnFrom(item.pane, words))) continue;
      const joined = panes.length ? this.#join(path, words.base, text, words.text) : this.#join(path, words.base, words.text, text);
      clashes.push(...joined.clashes);
      text = joined.text;
    }
    return { text, clashes, loose };
  }

  #wentOnFrom(pane: Pane, words: LooseWords): boolean {
    const history = this.#paneHistory.get(pane) ?? [];
    return history.lastIndexOf(words.text) > history.lastIndexOf(words.base);
  }

  #settle(page: Page, disk: string, panes: readonly ManagedPane[], plan: Plan, origin: Origin): boolean {
    const told = this.#rest.latest(page.path) ?? panes[0]?.text() ?? plan.loose[0]?.base ?? null;
    if (panes.length) {
      if (!this.#show(page, panes, plan.text, "orbit.sync")) return false;
      if (page.base !== disk && plan.text !== plain(disk)) page.joined = true;
      page.base = disk;
      page.closing = [];
      for (const key of clashKeys(plan.clashes).keys()) page.settled.add(key);
      for (const words of plan.loose) words.saved?.(plan.text);
      for (const item of panes) item.markSaved?.(disk, plain(disk));
    }
    if (plan.text !== told && !panes.some(item => item.isComposing())) this.#rest.schedule(page.path, plan.text, origin, plan.text === plain(disk), told);
    return true;
  }

  #unify(page: Page, base: string, panes: readonly ManagedPane[]): { readonly text: string; readonly clashes: readonly Clash[] } {
    const { path, turn, written } = page;
    const states = panes.map(item => {
      const known = this.#paneHistory.get(item.pane);
      const own = known ? base : plain(item.base?.() ?? base);
      const previous = written?.has(item.pane) && turn?.previous;
      const history = known && previous ? known.map(previous) : known ?? [own];
      return { base: own, history, text: previous ? previous(item.text()) : item.text(), tick: this.#paneTick.get(item.pane) ?? 0 };
    });
    const texts = new Set(states.map(state => state.text));
    if (texts.size === 1) return { text: states[0]!.text, clashes: [] };

    const latest = new Map<string, number>();
    for (const state of states) latest.set(state.text, Math.max(latest.get(state.text) ?? -1, state.tick));
    const passed = new Set<string>();
    const ordered = states.map(state => {
      const from = state.history.findLast(past => past !== state.text && texts.has(past) && state.tick > latest.get(past)!);
      if (from !== undefined) passed.add(from);
      return { base: state.base, text: state.text, changed: state.text !== (from ?? state.base), wentOn: from !== undefined };
    });
    const active = ordered.filter(state => !passed.has(state.text));
    const pool = active.length ? active : ordered;
    const lead = pool.find(state => state.wentOn && state.changed) ?? pool.find(state => state.changed) ?? pool[0]!;
    const clashes: Clash[] = [];
    let { text } = lead;
    for (const state of pool) {
      if (state === lead || state.text === text || !state.changed) continue;
      const joined = this.#join(path, state.base, text, state.text);
      clashes.push(...joined.clashes);
      text = joined.text;
    }
    return { text, clashes };
  }

  #show(page: Page, panes: readonly ManagedPane[], target: string, userEvent: string): boolean {
    if (panes.some(item => item.text() !== target && item.isComposing())) return false;
    const changed: { readonly item: ManagedPane; readonly was: string }[] = [];
    page.turning = true;
    try {
      for (const item of panes) {
        const was = item.text();
        if (was !== target) {
          const spans = this.#typed.get(item.pane);
          const changes = spans?.length ? editorChanges(item.pane.state.doc.toString(), target, spans) : undefined;
          if (!item.apply(target, { addToHistory: false, userEvent, ...(changes ? { changes } : {}) }) || item.text() !== target) {
            for (const done of changed.reverse()) {
              done.item.apply(done.was, { addToHistory: false, userEvent: "orbit.rollback" });
              this.#seen(done.item.pane, done.item.text());
            }
            return false;
          }
          changed.push({ item, was });
        }
        this.#seen(item.pane, target);
      }
      return true;
    } finally {
      page.turning = false;
    }
  }

  async #read(page: Page): Promise<string | undefined> {
    const { path } = page;
    try {
      return bare(await this.#adapter.read(path));
    } catch (error) {
      if (await this.#adapter.exists(path)) throw error;
      return undefined;
    }
  }

  async #verify(page: Page, journal: WriteJournal, id: string, wanted: Uint8Array, was?: string): Promise<void> {
    const path = page.path;
    const stamp = await this.#adapter.stamp?.(path);
    const after = await this.#adapter.readBytes(path);
    if (!page.gone && page.path === path && after) {
      if (bytesEqual(after, wanted)) return journal.complete(id, stamp);
      if (was !== undefined && after.length && !isTruncatedBytes(after, encodeUtf8(was), wanted)) {
        const now = decodeUtf8(after);
        if (now !== was && bytesEqual(encodeUtf8(now), after)) {
          const joined = this.#join(path, was, decodeUtf8(wanted), now);
          if (joined.clean && joined.text === plain(now)) return journal.removePath(path);
        }
      }
    }
    throw new Error("Write verification failed: note on disk differs from the requested bytes");
  }

  async #process(
    page: Page,
    origin: Origin,
    work: (found: string) => string | null,
    expected?: { readonly was: string; readonly wanted: string },
    onMismatch?: () => void,
  ): Promise<boolean> {
    if (page.gone) return false;
    const journal = this.#adapter.journal;
    let entryId: string | undefined;
    let journalWas: string | undefined;
    let journalWanted: string | undefined;
    let wrote = false;
    try {
      if (journal && expected && expected.was !== expected.wanted) {
        this.#adapter.protection?.check(page.path, origin);
        journalWas = expected.was;
        journalWanted = expected.wanted;
        entryId = await journal.begin({
          path: page.path,
          kind: "text",
          file: await this.#adapter.stamp?.(page.path),
          was: journalWas,
          wanted: journalWanted,
          at: this.#adapter.clock.now(),
        });
        if (page.gone) {
          await journal.clear(entryId).catch(() => {});
          entryId = undefined;
          return false;
        }
      }
      await this.#adapter.process(page.path, origin, raw => {
        if (page.gone) return null;
        const found = bare(raw);
        const bom = styleOf(raw).bom || (page.torn !== undefined && isTorn(found, page.torn) && page.torn.bom);
        const written = work(found);
        const wanted = written === null ? null : bare(written);
        if (wanted === null || wanted === found) return null;
        const trueWas = recover(page, found);
        const rawWas = inMark(trueWas, bom);
        const rawWanted = inMark(wanted, bom);
        if (journal && (!entryId || rawWas !== journalWas || rawWanted !== journalWanted)) {
          onMismatch?.();
          return null;
        }
        wrote = true;
        page.torn = { bom, was: trueWas, wanted };
        return rawWanted;
      }, origin === TYPED && !page.joined ? page.base ?? this.#wordsOf(page)[0]?.base : undefined);
      if (entryId) {
        if (!wrote || page.gone) {
          await journal!.clear(entryId);
          entryId = undefined;
          if (!wrote) page.torn = undefined;
        } else {
          await this.#verify(page, journal!, entryId, encodeUtf8(journalWanted!), journalWas);
          page.torn = undefined;
          entryId = undefined;
        }
      } else {
        page.torn = undefined;
      }
      return true;
    } catch (error) {
      if (!wrote && entryId) {
        await journal!.clear(entryId);
        entryId = undefined;
      }
      if (this.#adapter.signal.aborted) throw error;
      if (page.gone || !await this.#adapter.exists(page.path)) {
        if (entryId && page.gone) await journal!.clear(entryId).catch(() => {});
        return false;
      }
      if (wrote && page.torn) {
        const wasRaw = journalWas ?? inMark(page.torn.was, page.torn.bom);
        const wantedRaw = journalWanted ?? inMark(page.torn.wanted, page.torn.bom);
        const mended = await this.#mend(page, wasRaw, wantedRaw);
        if (entryId && mended) await journal!.clear(entryId).catch(() => {});
      } else if (entryId) {
        const after = await this.#adapter.readBytes(page.path).catch(() => null);
        if (after !== null && !isTruncatedBytes(after, encodeUtf8(journalWas!), encodeUtf8(journalWanted!))) {
          await journal!.clear(entryId).catch(() => {});
        }
      }
      throw error;
    }
  }

  async #mend(page: Page, wasRaw: string, wantedRaw: string): Promise<boolean> {
    try {
      if (this.#adapter.restoreText) {
        await this.#adapter.restoreText(page.path, wasRaw, wantedRaw);
      } else {
        await this.#adapter.process(page.path, OTHER, raw => isTruncatedText(raw, wasRaw, wantedRaw) ? wasRaw : null);
      }
      const after = await this.#adapter.readBytes(page.path);
      if (after !== null && !isTruncatedBytes(after, encodeUtf8(wasRaw), encodeUtf8(wantedRaw))) {
        page.torn = undefined;
        return true;
      }
    } catch {
      for (const item of this.#adapter.panesOf(page.path)) item.markDirty?.();
    }
    return false;
  }

  async #mendBytes(path: string, was: Uint8Array, wanted: Uint8Array): Promise<boolean> {
    try {
      if (this.#adapter.restoreBytes) {
        await this.#adapter.restoreBytes(path, was, wanted);
      } else {
        await this.#adapter.writeBytes(path, was);
      }
      const after = await this.#adapter.readBytes(path);
      return after !== null && !isTruncatedBytes(after, was, wanted);
    } catch {
      return false;
    }
  }

  async #waitNotComposing(page: Page, signal: AbortSignal): Promise<boolean> {
    for (;;) {
      if (page.gone || signal.aborted || this.#adapter.signal.aborted) return false;
      const composing = this.#adapter.panesOf(page.path).filter(item => item.isComposing());
      if (!composing.length) return true;
      const stop = new AbortController();
      const scope = AbortSignal.any([this.#adapter.signal, signal, stop.signal]);
      const woken = Promise.withResolvers<void>();
      page.wakes.add(woken.resolve);
      scope.addEventListener("abort", () => woken.resolve(), { once: true });
      const ends = composing.flatMap(item => item.waitComposeEnd?.(scope) ?? []);
      const poll = this.#adapter.clock.wait(this.#composePollMs, scope).catch(() => {});
      await Promise.race([woken.promise, poll, ...ends]);
      page.wakes.delete(woken.resolve);
      stop.abort();
    }
  }

  #outside(path: string): Origin {
    return this.#adapter.carries(path) ? CARRIER : OTHER;
  }

  #seen(pane: Pane, text: string, tick = ++this.#tick): void {
    this.#paneKnown.set(pane, text);
    this.#paneTick.set(pane, tick);
    this.#paneHistory.set(pane, [text]);
  }

  #rememberTyped(pane: Pane): void {
    const last = this.#paneChange.get(pane);
    if (!last || last.state.doc !== pane.state.doc) return;
    const spans = [...(this.#typed.get(pane) ?? [])];
    last.changes.iterChanges((_fromA, _toA, fromB, toB, inserted) => {
      if (toB <= fromB) return;
      const item = { from: fromB, to: fromB + inserted.length };
      const hit = spans.findIndex(span => item.from <= span.to && item.to >= span.from);
      if (hit < 0) spans.push(item);
      else spans[hit] = { from: Math.min(spans[hit]!.from, item.from), to: Math.max(spans[hit]!.to, item.to) };
    });
    spans.sort((a, b) => a.from - b.from);
    if (spans.length) this.#typed.set(pane, spans.slice(-32));
  }

  #pushHistory(pane: Pane, text: string): void {
    const list = this.#paneHistory.get(pane);
    if (!list) this.#paneHistory.set(pane, [text]);
    else if (list.at(-1) !== text) {
      list.push(text);
      if (list.length > 256) list.shift();
    }
  }

  #known(path: string): Page | undefined {
    return this.#pages.get(normalizeVaultPath(path));
  }

  #page(path: string, opening = false): Page {
    let page = this.#pages.get(path);
    if (!page || opening && page.gone) {
      const tail = page?.tail ?? Promise.resolve();
      page = { path, gone: false, turn: undefined, written: undefined, leaving: new Set(), composed: undefined, base: undefined, closing: [], torn: undefined, waiting: undefined, turning: false, told: false, kept: new Map(), settled: new Set(), outlived: new Set(), users: 0, tail, wakes: new Set() };
      this.#pages.set(path, page);
    }
    return page;
  }

  async #on<T>(path: string, run: (page: Page) => Promise<T>): Promise<T> {
    const page = this.#page(path, true);
    const before = page.tail;
    const over = Promise.withResolvers<void>();
    page.tail = over.promise;
    page.users++;
    await before;
    try {
      return await run(page);
    } finally {
      page.users--;
      this.#release(page);
      over.resolve();
    }
  }

  #release(page: Page): void {
    if (this.#adapter.panesOf(page.path).length || page.gone && this.#adapter.departing(page.path).length) return;
    if (!page.gone && !page.closing.length) this.#clearDrafts(page);
    page.base = undefined;
    if (!page.users && !page.closing.length && !page.torn && this.#pages.get(page.path) === page) {
      this.#pages.delete(page.path);
      this.#rest.release(page.path);
    }
  }
}

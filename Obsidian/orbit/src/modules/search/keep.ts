import { settingsTab } from "../../contracts/config.ts";
import { noteScope, type NoteScope } from "../../contracts/document.ts";
import { policyChanged, transferGuard, type Guard } from "../../contracts/guard.ts";
import { closedFolders, limits, searchMoved, type Answer, type FindInput, type LeftOut } from "../../contracts/search.ts";
import { workers, type OcrPauseGate, type Workers } from "../../contracts/services.ts";
import { files, filesChanged, Refusal, type Context, type FileChange, type Files, type Point, type Stop } from "../../kernel/index.ts";
import { closedBy, folderNames } from "../../shared/search/closed.ts";
import { atOnce, isNote, type FromIndex, type NamedFile, type ToIndex, type WordPart } from "../../shared/search/types.ts";
import { onStop, SearchLine } from "./line.ts";
import { IndexStatus, unavailable } from "./status.ts";

export type WordsRead = { readonly text: string; readonly parts: readonly WordPart[]; readonly deferred?: true } | { readonly text: null; readonly why: LeftOut; readonly deferred?: true };

interface Home {
  readonly vault: Pick<Files, "all" | "get" | "read">;
  readonly workers: Workers | undefined;
  readonly mobile: boolean;
  readonly readWords?: (file: NamedFile, signal: AbortSignal, background?: boolean) => Promise<WordsRead>;
  readonly forgetWords?: (change?: FileChange) => Promise<void>;
  readonly ocrGate?: OcrPauseGate | undefined;
  readonly signal: AbortSignal;
  readonly work: {
    once(key: string, lane: "idle" | "soon", run: () => Promise<void>): void;
    after(ms: number, key: string, run: () => void): void;
    forget(key: string): void;
    breathe(): Promise<void>;
  };
  now(): number;
  moved(notes: { read: number; all: number }): void;
}

type Pages = AsyncGenerator<Answer, Answer>;
type WithItems = (run: (set: string | null, sense?: Int8Array) => Pages) => Pages;
type Meant = Extract<ToIndex, { do: "meaning" }>;
interface Senses {
  hear(message: Extract<FromIndex, { is: "passages" | "unkept" }>): void;
  /** The worker has begun, with nothing asked of it yet. */
  awake(): void;
}
const release = "search:release", ahead = "search:ahead";
const same = (old: NamedFile, next: NamedFile) =>
  old.changed === next.changed && old.bytes === next.bytes && old.created === next.created;

export class SearchKeep {
  readonly #home: Home;
  readonly #line: SearchLine | undefined;
  #privacy: Pick<Guard, "privacy"> | undefined;
  #folders = new Set<string>();
  #failed = false;
  #onReset: (() => void) | undefined;
  #senses: Senses | undefined;
  #meant: Meant | undefined;
  readonly #status: IndexStatus;
  readonly #files = new Map<string, NamedFile>();
  readonly #wanted = new Set<string>();
  readonly #aheadWanted = new Set<string>();
  readonly #deferred = new Set<string>();
  #scope: NoteScope | undefined;
  #unwatch: Stop | undefined;
  #hidden = closedBy([]);
  #version = 0;
  #revision = 0;
  #awake = false;
  #listed = false;
  #reading: { file: NamedFile; stop: AbortController; background: boolean } | undefined;
  #ahead = false;
  #forgets: Meant | undefined;
  #views = 0;
  #requests = 0;
  #listing: Promise<void> | undefined;

  constructor(home: Home) {
    this.#home = home;
    this.#status = new IndexStatus(home.mobile);
    this.#line = home.workers && new SearchLine(home.workers, home, {
      ended: () => {
        if (this.#awake) { this.#failed = true; this.#clear(); }
      },
      started: () => {
        this.#files.clear();
        this.#wanted.clear();
        this.#aheadWanted.clear();
        this.#status.clear();
        this.#awake = false;
        this.#listed = false;
      },
      receive: message => {
        if (!this.#awake) return;
        if (message.is === "passages" || message.is === "unkept") this.#senses?.hear(message);
        else if (message.is === "holds") {
          if (this.#status.update(message)) this.#home.moved(message.notes);
        } else {
          if (!this.#requests && !this.#ahead) { this.#drop(); return; }
          for (const path of message.paths) if (this.#files.has(path)) {
            this.#wanted.add(path);
            if (message.ahead) this.#aheadWanted.add(path);
          }
          this.#scheduleRead();
        }
      },
    });
    if (!home.mobile) home.work.after(30_000, ahead, () => {
      this.#ahead = true;
      this.#warm();
    });
    if (home.ocrGate) {
      const unwatch = home.ocrGate.onOpen(() => {
        if (home.signal.aborted || !this.#deferred.size || !this.#awake) return;
        for (const path of this.#deferred) if (this.#files.has(path) && !this.closed(path)) {
          this.#wanted.add(path);
          this.#aheadWanted.add(path);
        }
        this.#deferred.clear();
        this.#scheduleRead();
      });
      onStop(home.signal, unwatch);
    }
    onStop(home.signal, () => {
      this.#unwatch?.();
      this.#unwatch = undefined;
      home.work.forget(ahead);
      home.work.forget(release);
      this.#drop();
    });
  }

  onReset(run: () => void) { this.#onReset = run; }
  onSenses(senses: Senses) { this.#senses = senses; }

  /** Whether notes are found by meaning too, and with which vectors. It holds for every worker from now on. */
  meaning(message: Meant) {
    this.#meant = message.by ? message : undefined;
    if (this.#awake) this.#line!.send(message);
    else if (message.forget && this.#available && this.#line) this.#forgets = message;
  }
  tell(message: Exclude<ToIndex, { do: "ask" | "stop" }>) { if (this.#awake) this.#line!.send(message); }
  get meant() { return this.#status.meant; }

  /** The index has read this note as it stands now, and it may still be found. */
  isCurrent(path: string) {
    const sent = this.#files.get(path), live = this.#file(path);
    return !!sent && !!live && same(sent, live);
  }
  holds(path: string, revision: number | undefined) {
    return revision !== undefined && this.#files.get(path)?.revision === revision && this.isCurrent(path);
  }
  isFresh({ found }: Answer) { return found.every(({ file }) => !file || this.isCurrent(file)); }

  guard(value: Pick<Guard, "privacy"> | undefined) {
    if (this.#home.signal.aborted || this.#privacy === value) return;
    this.#privacy = value;
    this.policyChanged();
  }

  scope(value: NoteScope | undefined) {
    if (this.#home.signal.aborted || value === this.#scope) return;
    this.#unwatch?.();
    this.#scope = value;
    this.#unwatch = value?.watch(() => this.policyChanged());
    this.policyChanged();
  }

  folders(value: readonly string[]) {
    const folders = folderNames(value);
    if (folders.size === this.#folders.size && [...folders].every(folder => this.#folders.has(folder))) return;
    this.#folders = folders;
    this.#hidden = closedBy(value);
    this.policyChanged();
  }

  closed(path: string) {
    return this.#home.signal.aborted || this.#hidden(path) || this.#scope?.why(path) !== null || this.#privacy?.privacy(path) !== "shared";
  }

  get #available() { return !!this.#scope && !!this.#privacy && !!this.#line && !this.#home.signal.aborted; }

  status() {
    return this.#status.show(this.#available && !this.#failed, this.#awake, !!this.#listing || !!this.#wanted.size || !!this.#reading);
  }

  #drop() {
    this.#clear();
    this.#line?.rest();
  }

  #clear() {
    this.#version++;
    this.#awake = false;
    this.#listed = false;
    this.#listing = undefined;
    this.#reading?.stop.abort();
    this.#reading = undefined;
    this.#onReset?.();
    this.#files.clear();
    this.#wanted.clear();
    this.#aheadWanted.clear();
    this.#deferred.clear();
    this.#status.clear();
  }

  policyChanged() {
    void this.#home.forgetWords?.();
    const active = this.#awake;
    this.#drop();
    if (active) this.#home.moved({ read: 0, all: 0 });
    this.#warm();
  }

  #warm() {
    if (!this.#available || (!this.#ahead && !this.#views)) return;
    this.#home.work.once("search:list", this.#views ? "soon" : "idle", () => this.#refresh());
  }

  #release() {
    if (this.#home.mobile && !this.#home.signal.aborted && !this.#views && !this.#requests) {
      this.#home.work.after(120_000, release, () => this.#drop());
    }
  }

  async open(signal: AbortSignal) {
    if (signal.aborted || this.#home.signal.aborted) return;
    this.#views++;
    this.#home.work.forget(release);
    onStop(AbortSignal.any([signal, this.#home.signal]), () => { this.#views--; this.#release(); });
    await this.#refresh();
  }

  async rebuild() {
    this.#drop();
    await this.#home.forgetWords?.();
    try { await this.#refresh(); }
    finally { this.#release(); }
  }

  #file(path: string): NamedFile | undefined {
    if (path.length > limits.path || this.closed(path)) return;
    const file = this.#home.vault.get(path);
    if (file && !file.folder && file.path === path) {
      return { path, bytes: file.bytes, changed: file.changed, created: file.created ?? null };
    }
  }

  #send(paths: Iterable<string>, force = false) {
    let files: NamedFile[] = [], gone: string[] = [];
    const flush = () => {
      if (!files.length && !gone.length) return;
      this.#line!.send({ do: "files", files, gone });
      files = [];
      gone = [];
    };
    for (const path of paths) {
      const file = this.#file(path), old = this.#files.get(path);
      if (!force && file && old && same(old, file)) continue;
      if (files.length + gone.length + (old && file && force ? 2 : 1) > atOnce) flush();
      if (old) {
        this.#wanted.delete(path);
        this.#aheadWanted.delete(path);
        this.#status.unread.delete(path);
        this.#files.delete(path);
        if (!file || force) gone.push(path);
      }
      if (file) {
        const next = { ...file, revision: ++this.#revision };
        files.push(next);
        this.#files.set(path, next);
      }
    }
    flush();
  }

  async #list(version: number) {
    this.#line!.send({ do: "hold", room: this.#status.room, ahead: this.#ahead, inside: !this.#home.mobile });
    this.#failed = false;
    this.#awake = true;
    const meant = this.#meant ?? this.#forgets;
    this.#forgets = undefined;
    if (meant) this.#line!.send(meant);
    this.#senses?.awake();
    const seen = new Set<string>();
    let batch: string[] = [], checked = 0;
    for (const { path, folder } of this.#home.vault.all()) {
      if (!folder) { seen.add(path); batch.push(path); }
      if (++checked % atOnce === 0) {
        this.#send(batch);
        batch = [];
        await this.#home.work.breathe();
        if (version !== this.#version) return;
      }
    }
    this.#send(batch);
    batch = [];
    for (const path of this.#files.keys()) {
      if (!seen.has(path)) batch.push(path);
      if (++checked % atOnce === 0) {
        this.#send(batch);
        batch = [];
        await this.#home.work.breathe();
        if (version !== this.#version) return;
      }
    }
    this.#send(batch);
    if (!this.#listed) { this.#listed = true; this.#line!.send({ do: "files", files: [], gone: [], whole: true }); }
  }

  #refresh() {
    if (this.#listing) return this.#listing;
    if (!this.#available) return Promise.resolve();
    const version = this.#version;
    const listing = this.#list(version).finally(() => { if (this.#listing === listing) this.#listing = undefined; });
    return this.#listing = listing;
  }

  async changed(change: FileChange) {
    const forgotten = this.#home.forgetWords?.(change);
    if (!this.#awake) return forgotten;
    const folder = change.moved.some(move => move.folder);
    if (this.#listing && (folder || change.files.length + change.moved.length * 2 > atOnce)) {
      this.#drop();
      await this.#refresh();
    } else if (folder) {
      await this.#refresh();
    } else {
      const version = this.#version;
      for (let i = 0; i < change.files.length; i += atOnce) {
        this.#send(change.files.slice(i, i + atOnce).map(file => file.path), true);
        if (i + atOnce < change.files.length) await this.#home.work.breathe();
        if (version !== this.#version) return;
      }
      for (let i = 0; i < change.moved.length; i += atOnce / 2) {
        this.#send(change.moved.slice(i, i + atOnce / 2).flatMap(move => [move.from, move.to]), true);
        if (i + atOnce / 2 < change.moved.length) await this.#home.work.breathe();
        if (version !== this.#version) return;
      }
    }
    if (!this.#home.signal.aborted) this.#home.moved(this.status().notes);
    await forgotten;
  }

  #scheduleRead() {
    if (!this.#wanted.size || !this.#awake) return;
    this.#home.work.once("search:read", this.#requests ? "soon" : "idle", async () => {
      const path = this.#wanted.values().next().value;
      if (!path || !this.#awake) return;
      const file = this.#files.get(path);
      this.#wanted.delete(path);
      const background = this.#aheadWanted.delete(path);
      if (file) {
        const reading = this.#reading = { file, stop: new AbortController(), background };
        this.#line!.hostReading(true);
        try { await this.#readSharedFile(file, reading.stop.signal, background); }
        finally {
          if (this.#reading === reading) {
            this.#reading = undefined;
            this.#line!.hostReading(false);
          }
        }
      }
      this.#scheduleRead();
    });
  }

  async #readSharedNote({ path, changed, bytes }: NamedFile, current: () => boolean) {
    if (!current()) return;
    let text: string | null;
    try { text = await this.#home.vault.read(path); }
    catch { text = null; }
    if (!current()) return;
    if (text === null) this.#status.unread.add(path);
    else this.#status.unread.delete(path);
    this.#line!.send({ do: "text", path, changed, bytes, text });
  }

  async #readSharedFile(file: NamedFile, signal: AbortSignal, background = false) {
    const { path, changed, bytes } = file;
    const current = () => {
      if (signal.aborted || !this.#awake || this.#files.get(path) !== file) return false;
      const actual = this.#file(path);
      if (actual && same(file, actual)) return true;
      this.#send([path]);
      return false;
    };
    if (isNote(path)) return this.#readSharedNote(file, current);
    if (!current()) return;
    let text: string | null = null, parts: readonly WordPart[] | undefined, why: LeftOut | undefined, deferred = false;
    if (this.#home.readWords) {
      try {
        const read = await this.#home.readWords(file, signal, background);
        if (!current()) return;
        deferred = !!read.deferred;
        if (deferred && !(this.#home.ocrGate && !this.#home.ocrGate.paused)) this.#deferred.add(path);
        else this.#deferred.delete(path);
        text = read.text;
        if (read.text === null) why = read.why;
        else parts = read.parts;
      } catch { text = null; why = "unread"; }
    } else why = "names-only";
    if (!current()) return;
    this.#line!.send({ do: "text", path, changed, bytes, text, ...(parts ? { parts } : {}), ...(why && !deferred ? { left: why } : {}), ...(deferred ? { deferred: true as const } : {}) });
    if (deferred && this.#home.ocrGate && !this.#home.ocrGate.paused) {
      this.#wanted.add(path);
      if (background) this.#aheadWanted.add(path);
      this.#scheduleRead();
    }
  }

  sendItems(message: Extract<ToIndex, { do: "items" }>) {
    if (this.#awake) this.#line!.send(message);
    else if (message.items) throw new Refusal("stopped", { zh: "请重新搜索。", en: "Run the search again." });
  }

  async *find(input: FindInput, signal: AbortSignal, withItems?: WithItems): Pages {
    this.#home.work.forget(release);
    this.#requests++;
    const cancel = () => {
      if (this.#requests > 1) return;
      const background = (path: string) => isNote(path) || this.#aheadWanted.has(path);
      if (this.#ahead && (!this.#reading || isNote(this.#reading.file.path) || this.#reading.background) && [...this.#wanted].every(background)) return;
      if (this.#wanted.size || this.#reading) this.#drop();
    };
    const unwatch = onStop(signal, cancel);
    try {
      while (!this.#home.signal.aborted && !signal.aborted) {
        const version = this.#version;
        if (!this.#available) return unavailable();
        if (!this.#views || !this.#awake || this.#listing) await this.#refresh();
        if (version !== this.#version) continue;
        const run = (set: string | null, sense?: Int8Array) => this.#line!.find(input, signal, set, sense);
        const pages = withItems ? withItems(run) : run(null);
        try {
          for (;;) {
            const step = await pages.next();
            if (version !== this.#version) break;
            if (!this.isFresh(step.value)) { this.policyChanged(); break; }
            if (step.done) return step.value;
            yield step.value;
          }
        } catch (error) {
          if (version === this.#version || !(error instanceof Refusal && error.code === "stopped")) throw error;
        } finally { await pages.return(unavailable()); }
      }
      throw new Refusal("stopped", { zh: "搜索已停止。", en: "Search stopped." });
    } finally {
      unwatch();
      this.#requests--;
      if (!this.#requests) cancel();
      this.#release();
    }
  }
}

export const isMobile = (context: Context) => !context.has(settingsTab) || context.use(settingsTab).device.form !== "computer";

export async function keepSearch(context: Context, options: Pick<Home, "readWords" | "forgetWords" | "ocrGate"> = {}) {
  const keep = new SearchKeep({
    vault: context.use(files), workers: context.has(workers) ? context.use(workers) : undefined,
    mobile: isMobile(context),
    signal: context.signal, now: context.now, work: context.work, ...options,
    moved: notes => context.emit(searchMoved, notes),
  });
  keep.folders(context.setting(closedFolders));
  context.hear(filesChanged, change => keep.changed(change));
  context.defer(context.settings([closedFolders], () => keep.folders(context.setting(closedFolders))));
  context.hear(policyChanged, () => keep.policyChanged());
  const bind = <D, C>(point: Point<D, C>, set: (code: C | undefined) => void) => {
    const first = Promise.withResolvers<void>();
    let ticket = 0;
    const stop = () => { ticket++; first.resolve(); };
    onStop(context.signal, stop);
    context.defer(context.items(point, items => {
      const current = ++ticket;
      const one = items.length === 1 ? items[0] : undefined;
      set(one?.code);
      if (!one || one.code) { first.resolve(); return; }
      void one.load().then(code => {
        if (ticket === current) { set(code); first.resolve(); }
      }, error => {
        if (ticket === current) { set(undefined); first.reject(error); }
      });
    }));
    return first.promise;
  };
  await Promise.all([bind(noteScope, code => keep.scope(code)), bind(transferGuard, code => keep.guard(code))]);
  return keep;
}

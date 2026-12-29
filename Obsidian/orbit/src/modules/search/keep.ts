import { settingsTab } from "../../contracts/config.ts";
import { noteScope, type NoteScope } from "../../contracts/document.ts";
import { closedFolders, limits, searchMoved, type Answer, type FindInput } from "../../contracts/search.ts";
import { workers, type Workers } from "../../contracts/services.ts";
import { files, filesChanged, Refusal, type Context, type FileChange, type Files, type Stop } from "../../kernel/index.ts";
import { closedBy } from "../../shared/search/closed.ts";
import { atOnce, type NamedFile, type ToIndex } from "../../shared/search/types.ts";
import { SearchLine } from "./line.ts";
import { IndexStatus, unavailable } from "./status.ts";

interface Home {
  readonly vault: Pick<Files, "all" | "get" | "read">;
  readonly workers: Workers;
  readonly mobile: boolean;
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

const release = "search:release", ahead = "search:ahead";
const same = (old: NamedFile, next: NamedFile) =>
  old.changed === next.changed && old.bytes === next.bytes && old.created === next.created;

export class SearchKeep {
  readonly #home: Home;
  readonly #line: SearchLine;
  readonly #status: IndexStatus;
  readonly #files = new Map<string, NamedFile>();
  readonly #wanted = new Set<string>();
  #scope: NoteScope | undefined;
  #unwatch: Stop | undefined;
  #hidden = closedBy([]);
  #version = 0;
  #awake = false;
  #reading: NamedFile | undefined;
  #ahead = false;
  #views = 0;
  #requests = 0;
  #listing: Promise<void> | undefined;

  constructor(home: Home) {
    this.#home = home;
    this.#status = new IndexStatus(home.mobile);
    this.#line = new SearchLine(home.workers, home, {
      started: () => {
        this.#files.clear();
        this.#wanted.clear();
        this.#status.clear();
        this.#awake = false;
      },
      receive: message => {
        if (!this.#awake) return;
        if (message.is === "holds") {
          if (this.#status.update(message)) this.#home.moved(message.notes);
        } else {
          for (const path of message.paths) if (this.#files.has(path)) this.#wanted.add(path);
          this.#scheduleRead();
        }
      },
    });
    if (!home.mobile) home.work.after(30_000, ahead, () => {
      this.#ahead = true;
      this.#warm();
    });
    home.signal.addEventListener("abort", () => {
      this.#unwatch?.();
      home.work.forget(ahead);
      home.work.forget(release);
      this.#drop();
    }, { once: true });
  }

  scope(value: NoteScope | undefined) {
    if (value === this.#scope) return;
    this.#unwatch?.();
    this.#scope = value;
    this.#unwatch = value?.watch(() => this.#changedPolicy());
    this.#changedPolicy();
  }

  folders(value: readonly string[]) {
    this.#hidden = closedBy(value);
    this.#changedPolicy();
  }

  closed(path: string) {
    return this.#home.signal.aborted || this.#hidden(path) || this.#scope?.why(path) !== null;
  }

  status() {
    return this.#status.show(!!this.#scope, this.#awake, !!this.#listing || !!this.#wanted.size || !!this.#reading);
  }

  #drop() {
    this.#version++;
    this.#awake = false;
    this.#listing = undefined;
    this.#reading = undefined;
    this.#line.rest();
    this.#files.clear();
    this.#wanted.clear();
    this.#status.clear();
  }

  #changedPolicy() {
    const active = this.#awake;
    this.#drop();
    if (active) this.#home.moved({ read: 0, all: 0 });
    this.#warm();
  }

  #warm() {
    if (!this.#scope || this.#home.signal.aborted || (!this.#ahead && !this.#views)) return;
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
    signal.addEventListener("abort", () => { this.#views--; this.#release(); }, { once: true });
    await this.#refresh();
  }

  async rebuild() {
    this.#drop();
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
      this.#line.send({ do: "files", files, gone });
      files = [];
      gone = [];
    };
    for (const path of paths) {
      const file = this.#file(path), old = this.#files.get(path);
      if (!force && file && old && same(old, file)) continue;
      if (files.length + gone.length + (old && file && force ? 2 : 1) > atOnce) flush();
      if (old) {
        this.#wanted.delete(path);
        this.#status.unread.delete(path);
        this.#files.delete(path);
        if (!file || force) gone.push(path);
      }
      if (file) {
        files.push(file);
        this.#files.set(path, file);
      }
    }
    flush();
  }

  async #list(version: number) {
    this.#line.send({ do: "hold", room: this.#status.room, ahead: this.#ahead });
    this.#awake = true;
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
  }

  #refresh() {
    if (this.#listing) return this.#listing;
    if (!this.#scope || this.#home.signal.aborted) return Promise.resolve();
    const version = this.#version;
    const listing = this.#list(version).finally(() => { if (this.#listing === listing) this.#listing = undefined; });
    return this.#listing = listing;
  }

  async changed(change: FileChange) {
    if (!this.#awake) return;
    if (change.moved.some(move => move.folder) || change.files.length + change.moved.length * 2 > atOnce) {
      await this.#refresh();
    } else {
      const paths = new Set(change.files.map(file => file.path));
      for (const { from, to } of change.moved) { paths.add(from); paths.add(to); }
      this.#send(paths, true);
    }
    if (!this.#home.signal.aborted) this.#home.moved(this.status().notes);
  }

  #scheduleRead() {
    if (!this.#wanted.size || !this.#awake) return;
    this.#home.work.once("search:read", this.#requests ? "soon" : "idle", async () => {
      const path = this.#wanted.values().next().value;
      if (!path || !this.#awake) return;
      const file = this.#files.get(path);
      this.#wanted.delete(path);
      if (file) {
        this.#reading = file;
        try { await this.#read(file); }
        finally { if (this.#reading === file) this.#reading = undefined; }
      }
      this.#scheduleRead();
    });
  }

  async #read(file: NamedFile) {
    const { path, changed, bytes } = file;
    const current = () => {
      if (!this.#awake || this.#files.get(path) !== file) return false;
      const actual = this.#file(path);
      if (actual && same(file, actual)) return true;
      this.#send([path]);
      return false;
    };
    if (!current()) return;
    let text: string | null;
    try { text = await this.#home.vault.read(path); }
    catch { text = null; }
    if (!current()) return;
    if (text === null) this.#status.unread.add(path);
    else this.#status.unread.delete(path);
    this.#line.send({ do: "text", path, changed, bytes, text });
  }

  sendItems(message: Extract<ToIndex, { do: "items" }>) {
    if (this.#awake) this.#line.send(message);
  }

  async *find(input: FindInput, signal: AbortSignal, set: string | null = null): AsyncGenerator<Answer, Answer> {
    this.#home.work.forget(release);
    this.#requests++;
    try {
      while (!this.#home.signal.aborted && !signal.aborted) {
        const version = this.#version;
        if (!this.#scope) return unavailable();
        if (!this.#views || !this.#awake || this.#listing) await this.#refresh();
        if (version !== this.#version) continue;
        const pages = this.#line.find(input, signal, set);
        try {
          for (;;) {
            const step = await pages.next();
            if (version !== this.#version) break;
            if (step.value.found.some(hit => hit.file && this.closed(hit.file))) { this.#changedPolicy(); break; }
            if (step.done) return step.value;
            yield step.value;
          }
        } catch (error) {
          if (version === this.#version || !(error instanceof Refusal && error.code === "stopped")) throw error;
        } finally { await pages.return(unavailable()); }
      }
      throw new Refusal("stopped", { zh: "搜索已停止。", en: "Search stopped." });
    } finally {
      this.#requests--;
      this.#release();
    }
  }
}

export async function keepSearch(context: Context) {
  const keep = new SearchKeep({
    vault: context.use(files), workers: context.use(workers),
    mobile: !context.has(settingsTab) || context.use(settingsTab).device.form !== "computer",
    signal: context.signal, now: context.now, work: context.work,
    moved: notes => context.emit(searchMoved, notes),
  });
  keep.folders(context.setting(closedFolders));
  context.hear(filesChanged, change => keep.changed(change));
  context.defer(context.settings([closedFolders], () => keep.folders(context.setting(closedFolders))));
  const first = Promise.withResolvers<void>();
  const ready = () => first.resolve();
  context.signal.addEventListener("abort", ready, { once: true });
  context.defer(context.items(noteScope, items => {
    keep.scope(items.length === 1 ? items[0]?.code : undefined);
    ready();
  }));
  await first.promise;
  context.signal.removeEventListener("abort", ready);
  return keep;
}

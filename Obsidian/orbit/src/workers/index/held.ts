import type { LeftOut } from "../../contracts/search.ts";
import type { FromIndex, NamedFile, ReadWords, Sheet, ToIndex, Wanted } from "../../shared/search/types.ts";
import { atOnce } from "../../shared/search/types.ts";
import { foldPath as fold } from "../../shared/search/closed.ts";
import { Cursors, isNote, Results, type Ask, type Engine, type Item } from "./answer.ts";
import { walk } from "./hops.ts";
import { itemId, Meaning } from "./meaning.ts";
import type { VectorStore } from "./vector-store.ts";
import { wordsSheet } from "./word.ts";

export type { Engine };

interface Worker extends Engine {
  readonly store: VectorStore;
  send(message: FromIndex): void;
  now(): number;
  later(ms: number, run: () => void): void;
}

interface File {
  readonly meta: NamedFile;
  sheet: Sheet | undefined;
  loading: boolean;
  tried: boolean;
  deferred: boolean;
  left: LeftOut | null;
  rank: number;
}

class Shelf {
  readonly #files = new Map<string, File>();
  readonly #names = new Map<string, File>();
  #sorted: File[] | undefined;
  #last = -1;
  #ahead = 0;
  #notes = 0;
  #untried = 0;
  #untriedFiles = 0;
  #withFiles = false;
  #read = 0;
  #characters = 0;
  #room = 0;
  #eager = false;
  #inside = true;
  #listed = false;

  get #left() { return this.#untried + (this.#withFiles ? this.#untriedFiles : 0); }

  /** Everything for which there is room has been read. */
  get isRead() { return this.#eager && (this.#left === 0 || this.#characters >= this.#room); }
  get isWhole() { return this.isRead || (this.#listed && (this.#left === 0 || this.#characters >= this.#room)); }
  get notes() { return this.#notes; }

  status(meant?: number): FromIndex {
    const readingAhead = this.#eager && !this.isRead;
    return { is: "holds", readingAhead, ...(meant !== undefined && { meant }), notes: { read: this.#read, all: this.#notes }, characters: this.#characters };
  }

  get inside() { return this.#inside; }

  get ordered() {
    if (!this.#sorted) {
      const sorted = [...this.#files.values()].sort((a, b) => b.meta.changed - a.meta.changed || (a.meta.path < b.meta.path ? -1 : 1));
      this.#last = -1;
      this.#names.clear();
      for (const [i, file] of sorted.entries()) {
        file.rank = i;
        if (file.sheet) this.#last = i;
        const path = fold(file.meta.path);
        this.#names.set(path, file);
        const name = path.slice(path.lastIndexOf("/") + 1);
        if (!this.#names.has(name)) this.#names.set(name, file);
      }
      this.#sorted = sorted;
    }
    return this.#sorted;
  }

  resolve = (link: string, from = "") => {
    const name = fold(link.split("#", 1)[0]!);
    const folder = fold(from.slice(0, from.lastIndexOf("/") + 1));
    for (const candidate of [folder + name, name]) {
      const file = this.#names.get(candidate) ?? this.#names.get(candidate + ".md");
      if (file) return file.meta.path;
    }
    return null;
  };

  get(path: string) { return this.#files.get(path); }

  #drop(file: File) {
    if (!file.sheet) return;
    this.#characters -= file.sheet.text.length;
    if (isNote(file.meta.path)) this.#read--;
    file.sheet = undefined;
  }

  #trim() {
    while (this.#characters > this.#room && this.#last >= 0) this.#drop(this.ordered[this.#last--]!);
  }

  hold(room: number, ahead: boolean, inside = true) {
    this.#room = room;
    this.#eager = ahead;
    this.#inside = inside;
    this.#trim();
    this.#ahead = 0;
  }

  rewind(alsoFiles: boolean) {
    this.#withFiles = alsoFiles;
    this.#ahead = 0;
  }

  *held() { for (const [path, { sheet }] of this.#files) if (sheet) yield path; }

  /** `forget` hears of every note whose text no longer counts. */
  change({ files, gone, whole }: Extract<ToIndex, { do: "files" }>, forget: (path: string) => void) {
    let changed = false;
    if (whole) this.#listed = true;
    for (const path of gone) {
      const file = this.#files.get(path);
      if (!file) continue;
      forget(path);
      this.#drop(file);
      if (isNote(path)) {
        this.#notes--;
        if (!file.tried) this.#untried--;
      } else if (!file.tried) this.#untriedFiles--;
      this.#files.delete(path);
      changed = true;
    }
    for (const meta of files) {
      const old = this.#files.get(meta.path);
      if (old && old.meta.changed === meta.changed && old.meta.bytes === meta.bytes && old.meta.created === meta.created) continue;
      if (old) { forget(meta.path); this.#drop(old); }
      if (isNote(meta.path)) {
        if (!old) this.#notes++;
        if (!old || old.tried) this.#untried++;
      } else if (!old || old.tried) this.#untriedFiles++;
      this.#files.set(meta.path, { meta, sheet: undefined, loading: false, tried: false, deferred: false, left: null, rank: 0 });
      changed = true;
    }
    if (changed) { this.#sorted = undefined; this.#ahead = 0; }
    return changed;
  }

  read(message: Extract<ToIndex, { do: "text" }>, engine: Engine) {
    const { path, changed, bytes, text, parts, left, deferred } = message;
    const file = this.get(path);
    if (!file || file.meta.changed !== changed || file.meta.bytes !== bytes) return;
    this.ordered;
    file.loading = false;
    file.deferred = !!deferred;
    if (deferred && text === null) return { file, deferred: true as const };
    if (!isNote(path)) {
      this.#drop(file);
      if (!file.tried) this.#untriedFiles--;
      file.tried = true;
      if (text === null) {
        file.left = left ?? "unread";
        return { file, sheet: wordsSheet(path, "", []), left: file.left };
      }
      const sheet = wordsSheet(path, text, parts ?? []);
      file.left = null;
      if (text.length <= this.#room) {
        file.sheet = sheet;
        this.#characters += text.length;
        this.#last = Math.max(this.#last, file.rank);
        this.#trim();
      }
      return { file, sheet, left: null as LeftOut | null };
    }
    if (!file.tried) this.#untried--;
    file.tried = true;
    const sheet = engine.sheetOf(path, text ?? "", this.resolve);
    this.#drop(file);
    if (text !== null && text.length <= this.#room) {
      file.sheet = sheet;
      this.#read++;
      this.#characters += text.length;
      this.#last = Math.max(this.#last, file.rank);
      this.#trim();
    }
    return { file, sheet, left: (text === null ? "unread" : null) as LeftOut | null };
  }

  next(alsoFiles = false) {
    if (!this.#eager || this.#characters >= this.#room) return;
    const ordered = this.ordered;
    while (this.#ahead < ordered.length) {
      const file = ordered[this.#ahead++]!;
      if (!file.tried && !file.loading && !file.deferred && (alsoFiles || isNote(file.meta.path))) return file;
    }
  }
}

interface Search {
  readonly ask: Ask;
  readonly words: ReadWords;
  readonly waiting: Set<File>;
  readonly awaited: Set<File>;
  readonly sources: Map<File, readonly string[]>;
  readonly results: Results;
  readonly scan: Generator<void>;
  readonly links: (path: string) => readonly string[];
  /** Goes on from the best finds once the question has been answered; absent when nobody asked for it. */
  readonly walk: Generator<void, void> | undefined;
  last: number;
  of: number;
  scanned: boolean;
  timer: boolean;
  /** It goes on when the disk has said which vectors are there. */
  paused: boolean;
  /** Every file has been looked at and only the texts that were asked for are missing; nothing is to be done until one arrives. */
  halted: boolean;
}

const none = new Uint32Array(0);

export function createIndex(worker: Worker) {
  const shelf = new Shelf(), cursors = new Cursors();
  const items = new Map<string, Map<string, Item>>();
  const active = new Map<number, Search>();
  const ready = new Set<Search>();
  const queued = new Set<File>();
  const sets = new Map<string, string>();
  let scheduled = false, moved = false, whole: ReadonlySet<string> | undefined;
  const meaning = new Meaning({
    store: worker.store, now: worker.now, send: worker.send,
    read(id) {
      const sheet = shelf.get(id)?.sheet;
      if (sheet) return { title: sheet.title, sheet };
      const item = items.get(sets.get(id) ?? "")?.get(id.slice(1));
      return item && { title: item.title, sheet: { text: (item.texts ?? []).map(({ text }) => text).join("\n"), blocks: { from: none, to: none, kind: new Uint8Array(0), level: new Uint8Array(0) } } };
    },
    whose: (id): Wanted["of"] => sets.has(id) ? { item: id.slice(1), set: sets.get(id)! } : { path: id, revision: shelf.get(id)?.meta.revision },
    wake() {
      for (const search of active.values()) if (search.paused) { search.paused = false; ready.add(search); }
      schedule();
    },
  });

  function schedule(search?: Search) {
    if (search) ready.add(search);
    if (scheduled) return;
    scheduled = true;
    worker.later(0, run);
  }

  function waitFor(waiting: Set<File>, file: File) {
    waiting.add(file);
    if (!file.loading) queued.add(file);
  }

  function* scan(search: Search) {
    const { results, waiting, sources, ask } = search;
    const ordered = shelf.ordered;
    for (const source of search.words.linkedFrom ?? []) {
      const file = shelf.get(shelf.resolve(source) ?? "");
      if (file && isNote(file.meta.path)) {
        if (file.sheet) sources.set(file, file.sheet.links);
        else { search.awaited.add(file); waitFor(waiting, file); }
      }
    }
    while (waiting.size) yield;
    if (ask.sense && meaning.isOn) {
      const until = worker.now() + 1_000, set = items.get(ask.set ?? "");
      while (worker.now() < until && (meaning.step(worker.now() + 4) || meaning.isLookingUp)) {
        search.paused = meaning.isLookingUp;
        yield;
      }
      results.near = yield* meaning.near(ask.sense, id => {
        const file = shelf.get(id), item = file ? undefined : set?.get(id.slice(1));
        if (file) return results.includes(file.meta) && (!file.sheet || search.words.binds(file.sheet, search.links));
        return !!item && results.takes(item);
      });
    }
    if (ask.set !== null) for (const item of items.get(ask.set)?.values() ?? []) {
      results.item(item);
      yield;
    }
    for (const file of ordered) {
      if (results.includes(file.meta)) {
        if (!isNote(file.meta.path)) {
          if (!shelf.inside) results.file(file.meta, wordsSheet(file.meta.path, "", []), "inside-on-computer");
          else if (file.sheet) results.file(file.meta, file.sheet, null);
          else if (file.tried && file.left) results.file(file.meta, wordsSheet(file.meta.path, "", []), file.left);
          else waitFor(waiting, file);
        } else {
          search.of++;
          if (file.sheet) results.file(file.meta, file.sheet, null);
          else waitFor(waiting, file);
        }
      }
      yield;
    }
    search.halted = waiting.size > 0;
    while (waiting.size) yield;
    search.halted = false;
    if (search.walk) yield* search.walk;
  }

  function start(ask: Ask, words: ReadWords, last = -Infinity) {
    const previous = active.get(ask.ask);
    if (previous) ready.delete(previous);
    const sources = new Map<File, readonly string[]>();
    const links = (path: string) => {
      const file = shelf.get(shelf.resolve(path) ?? "");
      return file ? sources.get(file) ?? file.sheet?.links ?? [] : [];
    };
    const results = new Results(ask, worker, words, links, cursors);
    const search: Search = { ask, words, results, sources, links, awaited: new Set(), scan: scanLater(), waiting: new Set(), of: 0, scanned: false, timer: false, paused: false, halted: false, last,
      walk: ask.input.hops ? walk({ limits: ask.limits, placesOf: worker.placesOf, shelf, answers: results, now: worker.now, near: (id, fits) => meaning.nearTo(id, fits) }, ask.input.hops) : undefined };
    function* scanLater() { yield* scan(search); }
    active.set(ask.ask, search);
    schedule(search);
  }

  function publish(search: Search) {
    const { ask, results } = search;
    if (active.get(ask.ask) !== search) return;
    const now = worker.now();
    const last = search.scanned && !search.waiting.size;
    const remaining = search.last + 50 - now;
    if (remaining > 0) {
      if (last && !search.timer) {
        search.timer = true;
        worker.later(Math.ceil(remaining), () => {
          search.timer = false;
          publish(search);
        });
      }
      return;
    }
    search.last = now;
    worker.send({ is: "found", ask: ask.ask, last, answer: results.snapshot(last, search.of, ask.sense && last ? shelf.notes - meaning.ready : 0) });
    if (last) active.delete(ask.ask);
  }

  function request() {
    const paths: string[] = [];
    const searches = [...active.values()];
    for (const file of queued) {
      queued.delete(file);
      if (file.loading || !searches.some(search => search.waiting.has(file))) continue;
      file.loading = true;
      paths.push(file.meta.path);
      if (paths.length === atOnce) break;
    }
    let ahead = false;
    if (!active.size) {
      const next = shelf.next(meaning.isOn && shelf.inside);
      if (next) { next.loading = true; paths.push(next.meta.path); ahead = true; }
    }
    if (paths.length) worker.send({ is: "wants", paths, ...(ahead && { ahead: true }) });
  }

  function run() {
    scheduled = false;
    const end = worker.now() + 8;
    const touched = new Set<Search>();
    while (ready.size) {
      const search = ready.values().next().value!;
      ready.delete(search);
      touched.add(search);
      if (!search.scanned) search.scanned = !!search.scan.next().done;
      if (!search.scanned && !search.paused && !search.halted && !(search.waiting.size && search.of === 0)) ready.add(search);
      if (worker.now() >= end) break;
    }
    for (const search of touched) publish(search);
    const more = !ready.size && meaning.step(end);
    if (moved) { moved = false; worker.send(shelf.status(meaning.isOn ? meaning.ready : undefined)); }
    request();
    if (whole && meaning.sweep("items", whole)) whole = undefined;
    if (!active.size && shelf.isWhole) meaning.sweep("notes");
    if (ready.size || more) schedule();
  }

  return (message: ToIndex) => {
    switch (message.do) {
      case "hold":
        shelf.hold(message.room, message.ahead, message.inside ?? true);
        moved = true;
        schedule();
        break;
      case "files":
        if (shelf.change(message, path => meaning.drop(path))) {
          moved = true;
          for (const search of [...active.values()]) start(search.ask, search.words, search.last);
        }
        schedule();
        break;
      case "text": {
        const read = shelf.read(message, worker);
        if (!read) break;
        if ("deferred" in read) {
          for (const search of active.values()) if (search.waiting.has(read.file)) queued.add(read.file);
          schedule();
          break;
        }
        const { file, sheet, left } = read;
        if (file.sheet) meaning.offer(file.meta.path, "notes", true, isNote(file.meta.path));
        else meaning.drop(file.meta.path);
        for (const search of active.values()) {
          if (!search.waiting.delete(file)) continue;
          if (search.awaited.delete(file)) search.sources.set(file, sheet.links);
          else search.results.file(file.meta, sheet, left);
          schedule(search);
        }
        moved = true;
        schedule();
        break;
      }
      case "items": {
        const { set, begins, shared = false } = message, before = items.get(set), rows = !begins && before || new Map<string, Item>();
        if (before && rows !== before || message.items === null) for (const key of before?.keys() ?? []) if (sets.get(itemId(key)) === set) { sets.delete(itemId(key)); meaning.drop(itemId(key)); }
        if (message.items === null) items.delete(set);
        else {
          items.set(set, rows);
          for (const item of message.items) {
            rows.set(item.item, item);
            if (meaning.isOn && (shared || !sets.has(itemId(item.item)))) { sets.set(itemId(item.item), set); meaning.offer(itemId(item.item), "items", shared); }
          }
          if (message.whole && shared) whole = new Set([...rows.keys()].map(itemId));
        }
        schedule();
        for (const search of [...active.values()]) if (search.ask.set === message.set) start(search.ask, search.words, search.last);
        break;
      }
      case "meaning":
        sets.clear();
        whole = undefined;
        meaning.switch(message, shelf.held(), isNote);
        shelf.rewind(meaning.isOn);
        moved = true;
        schedule();
        break;
      case "lacking":
        meaning.ask(message);
        schedule();
        break;
      case "vectors":
        meaning.made(message);
        moved = true;
        schedule();
        break;
      case "ask": {
        const words = worker.readQuestion(message.input.words, message.input.matchCase ?? false);
        if (words.wrong) worker.send({ is: "refused", code: "bad-words", wrong: words.wrong, ask: message.ask });
        else start(message, words);
        break;
      }
      case "stop": {
        const search = active.get(message.ask);
        if (search) { ready.delete(search); active.delete(message.ask); }
        schedule();
        break;
      }
    }
  };
}

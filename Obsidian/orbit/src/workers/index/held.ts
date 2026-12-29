import type { LeftOut } from "../../contracts/search.ts";
import type { FromIndex, NamedFile, ReadWords, Sheet, ToIndex } from "../../shared/search/types.ts";
import { atOnce } from "../../shared/search/types.ts";
import { foldPath as fold } from "../../shared/search/closed.ts";
import { Cursors, isNote, Results, type Ask, type Engine, type Item } from "./answer.ts";
import { wordsSheet } from "./word.ts";

export type { Engine };

interface Worker extends Engine {
  send(message: FromIndex): void;
  now(): number;
  later(ms: number, run: () => void): void;
}

interface File {
  readonly meta: NamedFile;
  sheet: Sheet | undefined;
  loading: boolean;
  tried: boolean;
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
  #read = 0;
  #characters = 0;
  #room = 0;
  #eager = false;
  #inside = true;

  status(): FromIndex {
    const readingAhead = this.#eager && this.#untried > 0 && this.#characters < this.#room;
    return { is: "holds", readingAhead, notes: { read: this.#read, all: this.#notes }, characters: this.#characters };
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

  change({ files, gone }: Extract<ToIndex, { do: "files" }>) {
    let changed = false;
    for (const path of gone) {
      const file = this.#files.get(path);
      if (!file) continue;
      this.#drop(file);
      if (isNote(path)) {
        this.#notes--;
        if (!file.tried) this.#untried--;
      }
      this.#files.delete(path);
      changed = true;
    }
    for (const meta of files) {
      const old = this.#files.get(meta.path);
      if (old && old.meta.changed === meta.changed && old.meta.bytes === meta.bytes && old.meta.created === meta.created) continue;
      if (old) this.#drop(old);
      if (isNote(meta.path)) {
        if (!old) this.#notes++;
        if (!old || old.tried) this.#untried++;
      }
      this.#files.set(meta.path, { meta, sheet: undefined, loading: false, tried: false, left: null, rank: 0 });
      changed = true;
    }
    if (changed) { this.#sorted = undefined; this.#ahead = 0; }
    return changed;
  }

  read(message: Extract<ToIndex, { do: "text" }>, engine: Engine) {
    const { path, changed, bytes, text, parts, left } = message;
    const file = this.get(path);
    if (!file || file.meta.changed !== changed || file.meta.bytes !== bytes) return;
    this.ordered;
    file.loading = false;
    if (!isNote(path)) {
      this.#drop(file);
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

  next() {
    if (!this.#eager || this.#characters >= this.#room) return;
    const ordered = this.ordered;
    while (this.#ahead < ordered.length) {
      const file = ordered[this.#ahead++]!;
      if (!file.tried && !file.loading && isNote(file.meta.path)) return file;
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
  last: number;
  of: number;
  scanned: boolean;
  timer: boolean;
}

export function createIndex(worker: Worker) {
  const shelf = new Shelf(), cursors = new Cursors();
  const items = new Map<string, Map<string, Item>>();
  const active = new Map<number, Search>();
  const ready = new Set<Search>();
  const queued = new Set<File>();
  let scheduled = false, moved = false;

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
    const search: Search = { ask, words, results, sources, awaited: new Set(), scan: scanLater(), waiting: new Set(), of: 0, scanned: false, timer: false, last };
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
    worker.send({ is: "found", ask: ask.ask, last, answer: results.snapshot(last, search.of) });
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
    if (!active.size) {
      const next = shelf.next();
      if (next) { next.loading = true; paths.push(next.meta.path); }
    }
    if (paths.length) worker.send({ is: "wants", paths });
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
      if (!search.scanned && !(search.waiting.size && search.of === 0)) ready.add(search);
      if (worker.now() >= end) break;
    }
    for (const search of touched) publish(search);
    if (moved) { moved = false; worker.send(shelf.status()); }
    request();
    if (ready.size) schedule();
  }

  return (message: ToIndex) => {
    switch (message.do) {
      case "hold":
        shelf.hold(message.room, message.ahead, message.inside ?? true);
        moved = true;
        schedule();
        break;
      case "files":
        if (!shelf.change(message)) break;
        moved = true;
        for (const search of [...active.values()]) start(search.ask, search.words, search.last);
        schedule();
        break;
      case "text": {
        const read = shelf.read(message, worker);
        if (!read) break;
        const { file, sheet, left } = read;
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
        const rows = !message.begins && items.get(message.set) || new Map<string, Item>();
        if (message.items === null) items.delete(message.set);
        else {
          for (const item of message.items) rows.set(item.item, item);
          items.set(message.set, rows);
        }
        for (const search of [...active.values()]) if (search.ask.set === message.set) start(search.ask, search.words, search.last);
        break;
      }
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

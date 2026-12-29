import { countKey, days, limits, noteKey, recounted, shareWriting, updateDays, type Daily, type History, type Observation } from "../../contracts/metrics.ts";
import { vaultHistory } from "../../contracts/services.ts";
import { files, filesChanged, leaving, type Context, type Day, type FileChange, type FileInfo, type Files, type Origin, type Speaker } from "../../kernel/index.ts";
import { addDays, localDay } from "../../shared/day.ts";
import type { Here, HereDays } from "./here.ts";
import { writingConsent } from "./population.ts";
import { Scope, titleOf, type WritingPolicy } from "./scope.ts";
import { emptyCount, keepLargest } from "./update.ts";
import { Counter } from "./worker.ts";

const writer = (origin: Origin): Observation["by"] => origin.is === "orbit" && origin.by.agent ? "agent" : origin.is;
const stamp = (at: number) => ({ day: localDay(at) as Day, hour: new Date(at).getHours() });

export async function saveDays(caller: Speaker, rows: readonly Daily[], sharing: () => boolean) {
  let shared = true;
  for (const apart of [false, true]) {
    const batch: Omit<Daily, "apart">[] = [];
    let size = 0;
    const send = async () => {
      if (!batch.length) return;
      if (apart || sharing()) await caller.call(updateDays, { days: batch.slice(), private: apart, complete: true });
      else shared = false;
      batch.length = 0;
      size = 0;
    };
    for (const { apart: privacy, ...row } of rows) {
      if (privacy !== apart || (row.since && emptyCount(row))) continue;
      if (Object.keys(row.notes).length > limits.notes) {
        const notes = { ...row.notes }, rest = keepLargest(notes, row.rest)!;
        row.notes = notes;
        row.rest = rest;
      }
      const bytes = JSON.stringify(row).length + 1;
      if (size + bytes > 490_000 || batch.length === limits.atOnce) await send();
      batch.push(row);
      size += bytes;
    }
    await send();
  }
  return shared;
}

export class Counting implements Here {
  readonly #context: Context;
  readonly #files: Files;
  readonly counter: Counter;
  readonly scope: Scope;
  #scheduled = false;
  #started = false;
  #incomplete = false;
  #sharing: boolean | undefined;
  #cutoff: number | undefined;
  vault: Here["vault"] = null;
  history: History;
  reading: HereDays["reading"] = null;

  constructor(context: Context, policy: WritingPolicy) {
    this.#context = context;
    this.#files = context.use(files);
    this.counter = new Counter(context);
    this.history = context.has(vaultHistory) ? "unread" : "none";
    const scan = () => context.work.once("baseline", "idle", () => this.#serial(() => this.#scan()));
    this.scope = new Scope(context, policy, scan);
    context.hear(filesChanged, change => this.#serial(() => this.#changed(change)));
    context.hear(leaving, (_, caller) => this.#serial(async () => {
      if (this.#scheduled) await this.#flush(caller);
    }));
    context.defer(context.settings([shareWriting], () => { void this.#serial(() => this.#syncSharing()); }));
    scan();
  }

  #serial(work: () => Promise<void>) {
    return this.#context.work.run({ keys: ["writing"], lane: "now" }, work);
  }

  async #syncSharing() {
    const shared = this.scope.sharing, cutoff = writingConsent(this.#context).after(this.#context.me);
    if (this.#sharing === shared && this.#cutoff === cutoff) return;
    this.#sharing = shared;
    this.#cutoff = cutoff;
    if (await this.counter.ask("sharing", { shared, at: this.#context.now(), cutoff })) this.#notify(null);
  }

  async #flush(caller: Speaker) {
    await this.#syncSharing();
    const { mark, rows } = await this.counter.ask("pending", {});
    if (rows.length) {
      const shared = await saveDays(caller, rows, () => this.scope.sharing);
      await this.counter.ask("kept", { mark, shared });
    }
    this.#scheduled = false;
    this.#context.work.forget("log");
  }

  #notify(day: Day | null) {
    const context = this.#context;
    context.emit(recounted, { from: day });
    if (this.#scheduled) return;
    this.#scheduled = true;
    context.work.after(3_600_000, "log", caller => this.#serial(async () => {
      this.#scheduled = false;
      await this.#flush(caller);
    }));
  }

  async #read(path: string, info: FileInfo | undefined, by: Observation["by"], at: number): Promise<Observation | undefined> {
    const apart = this.scope.apart(path);
    let text: string | null = null;
    if (info) {
      try { text = await this.#files.read(path); }
      catch {
        this.#incomplete = true;
        return;
      }
    }
    return { note: noteKey(path), title: titleOf(path), text, bytes: info?.bytes ?? 0, changed: info?.changed ?? 0,
      by, apart: apart || this.scope.apart(path), ...stamp(at) };
  }

  async #synced(wants: string[], all: Map<string, FileInfo>, now: number) {
    const context = this.#context, matched = new Set<string>();
    const dates = new Map(wants.map(key => {
      const day = localDay(all.get(key)!.changed || now);
      return [key, { day, since: addDays(day, -7) }];
    }));
    let scanned = 0;
    for (const row of context.all(days)) {
      if (++scanned % 128 === 0) await context.work.breathe();
      if (!row.day || row.from === "old" || row.count === countKey(row.day, "counted", context.me, context.device, row.$.private)) continue;
      for (const [key, note] of Object.entries(row.notes)) {
        const date = dates.get(key);
        if (!date || date.day < row.day || date.since > row.day) continue;
        if (note.own !== undefined || note.ownCut !== undefined || note.agent !== undefined || note.agentCut !== undefined) matched.add(key);
      }
    }
    return matched;
  }

  async #scan() {
    await this.scope.ready;
    await this.#syncSharing();
    const context = this.#context, all = new Map<string, FileInfo>();
    this.#incomplete = false;
    let i = 0;
    for (const info of this.#files.all()) {
      if (++i % 128 === 0) await context.work.breathe();
      if (!info.folder && this.scope.kind(info.path, info.bytes) === "note") all.set(noteKey(info.path), info);
    }
    const notes: [string, number, number][] = [];
    for (const [id, file] of all) notes.push([id, file.bytes, file.changed]);
    const { wants, gone } = await this.counter.ask("compare", { notes });
    const first = this.counter.fresh, now = context.now(), day = localDay(now) as Day;
    const restarting = !this.#started && !first;
    if (restarting) await this.#flush(context.own);
    const synced = restarting && wants.length ? await this.#synced(wants, all, now) : new Set<string>();
    const cutoff = restarting && context.workspace.kind === "team" ? writingConsent(context).after(context.me) : -Infinity;
    let dirty = false;
    for (let offset = 0; offset < wants.length; offset += 16) {
      const batch = await Promise.all(wants.slice(offset, offset + 16).map(id => {
        const info = all.get(id)!;
        return this.#read(info.path, info, "other", info.changed || now);
      }));
      const seen = batch.filter((one): one is Observation => !!one);
      const baseline = seen.filter(item => !restarting || synced.has(item.note));
      if (baseline.length) await this.counter.ask("observe", { seen: baseline, baseline: true });
      if (baseline.length !== seen.length) {
        const changes = seen.filter(item => !synced.has(item.note)).map(item => item.changed <= cutoff ? { ...item, apart: true } : item);
        dirty = await this.counter.ask("observe", { seen: changes }) || dirty;
      }
      await context.work.breathe();
    }
    if (gone.length) {
      const seen: Observation[] = gone.map(note => ({ note, title: "", bytes: 0, changed: 0, text: null, by: "other", apart: true, ...stamp(now) }));
      await this.counter.ask("observe", { seen, baseline: true });
    }
    if (first) {
      await this.counter.ask("begin", { day, at: new Date(now).toISOString(), apart: !this.scope.sharing });
      this.counter.fresh = false;
    }
    this.#started = true;
    if (dirty) this.#notify(null);
    else context.emit(recounted, { from: null });
  }

  async #changed({ moved, files: changes }: FileChange) {
    await this.scope.ready;
    await this.#syncSharing();
    const context = this.#context, now = context.now(), day = localDay(now) as Day, movedTo = new Set<string>();
    let dirty = false;
    for (const { from, to, folder } of moved) {
      if (folder) {
        context.work.once("baseline", "idle", () => this.#serial(() => this.#scan()));
        continue;
      }
      movedTo.add(to);
      if (this.scope.kind(from) !== "note" || this.scope.kind(to) !== "note") continue;
      dirty = await this.counter.ask("move", { from: noteKey(from), to: noteKey(to), title: titleOf(to), day, apart: this.scope.apart(to) }) || dirty;
    }
    let shared = 0, apart = 0;
    const seen: Observation[] = [];
    const send = async () => {
      if (seen.length) dirty = await this.counter.ask("observe", { seen: seen.splice(0) }) || dirty;
    };
    for (const { path, is, origin } of changes) {
      const info = is === "deleted" ? undefined : this.#files.get(path);
      if (info?.folder || !info && is !== "deleted") continue;
      const kind = this.scope.kind(path, info?.bytes);
      if (!kind) continue;
      if (kind === "attachment") {
        if (is === "created" && !movedTo.has(path)) this.scope.apart(path) ? apart++ : shared++;
        continue;
      }
      const item = await this.#read(path, info, writer(origin), now);
      if (item) seen.push(item);
      if (seen.length >= 16) { await send(); await context.work.breathe(); }
    }
    await send();
    if (shared) dirty = await this.counter.ask("attach", { day, apart: false, count: shared }) || dirty;
    if (apart) dirty = await this.counter.ask("attach", { day, apart: true, count: apart }) || dirty;
    if (dirty) this.#notify(day);
  }

  async read(from: Day, to: Day, signal: AbortSignal): Promise<HereDays> {
    signal.throwIfAborted();
    const data = await this.counter.ask("read", { from, to });
    signal.throwIfAborted();
    this.vault = data.vault;
    const days = [...data.days];
    return {
      past: data.past, history: this.history, reading: this.reading, memory: this.counter.memory, incomplete: this.#incomplete,
      open: new Map(), pending: data.open, hours: new Map(days.map(([day, detail]) => [day, detail.hours])),
      terms: new Map(days.map(([day, detail]) => [day, detail.terms])),
      sharedTerms: new Map(days.map(([day, detail]) => [day, detail.sharedTerms])),
    };
  }
}

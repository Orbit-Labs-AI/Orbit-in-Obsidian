import type { Daily, DeviceReading, GitChange, GitCommit } from "../../contracts/metrics.ts";
import type { Day } from "../../kernel/index.ts";
import { changeOf, linesOf } from "../../shared/writing/change.ts";
import { termsIn } from "../../shared/writing/terms.ts";
import { summarize, type Measured, type Recorded, type Totals } from "./history.ts";
import { Store, type Batch } from "./store.ts";
import { agentNote, writer } from "./words.ts";

interface Parsed { lines: readonly string[]; agent: boolean }
interface Cursor { head: string; rules: string; size: number; days: { day: Day; apart: boolean }[] }
const archiveIndex = (n: number) => String(n).padStart(12, "0");
const idsOf = (file: GitChange) => file.attachment ? [] : [file.before, file.after].filter((id): id is string => !!id);

export class Past {
  readonly #store: Store;
  readonly #bulk: number;
  readonly #needed = new Map<string, number>();
  readonly #parsed = new Map<string, Parsed | null>();
  #rules = "";
  #head = "";
  #me = "";
  #before: Cursor | undefined;
  #archive: Recorded[] = [];
  #waiting: GitCommit[] = [];
  #done: Recorded[] = [];
  #cached = new Map<string, Recorded>();
  #totals: Totals | undefined;
  #staged: Batch | undefined;

  constructor(store: Store, bulk: number) {
    this.#store = store;
    this.#bulk = bulk;
  }

  async cursor(rules: string, again: boolean) {
    this.#rules = rules;
    this.#before = await this.#store.get<Cursor>("cursor");
    this.#cached.clear();
    this.#waiting = [];
    this.#done = [];
    this.#staged = undefined;
    this.#totals = undefined;
    if (!again && this.#before?.rules === rules) return this.#before.head;
    return null;
  }

  async plan(commits: readonly GitCommit[], reset: boolean, head: string, me: string) {
    this.#head = head;
    this.#me = me;
    this.#parsed.clear();
    this.#needed.clear();
    this.#archive = [];
    const size = reset ? 0 : this.#before?.size ?? 0;
    for (let start = 0; start < size; start += 128) {
      const page = await this.#store.range<Recorded>("archive/", archiveIndex(start), archiveIndex(start + 127));
      this.#archive.push(...page.values());
    }
    this.#archive.reverse();
    const ids = new Set(this.#archive.map(commit => commit.id));
    const draft = await this.#store.get<{ head: string; rules: string }>("progress");
    if (draft?.head === head && draft.rules === this.#rules) {
      this.#cached = await this.#store.range<Recorded>("draft/");
    } else {
      const clear: Batch = new Map([["progress", { head, rules: this.#rules }]]);
      for (const key of (await this.#store.range("draft/")).keys()) clear.set(key, undefined);
      await this.#store.write(clear);
    }
    for (const commit of commits) {
      if (ids.has(commit.id)) continue;
      ids.add(commit.id);
      this.#waiting.push(commit);
      if (this.#cached.has("draft/" + commit.id)) continue;
      for (const change of commit.changes) for (const id of idsOf(change)) this.#needed.set(id, (this.#needed.get(id) ?? 0) + 1);
    }
    await this.receive([]);
    return { ids: [...this.#needed.keys()], count: this.#waiting.length };
  }

  #measure(file: GitChange, assisted: boolean): Measured {
    if (file.attachment) return file;
    const before = file.before ? this.#parsed.get(file.before) : undefined;
    const after = file.after ? this.#parsed.get(file.after) : undefined;
    for (const id of idsOf(file)) {
      const left = this.#needed.get(id)! - 1;
      if (left) this.#needed.set(id, left);
      else { this.#needed.delete(id); this.#parsed.delete(id); }
    }
    if (before === null || after === null) return file;
    const diff = changeOf(before?.lines ?? [], after?.lines ?? []);
    if (!diff.touched && !diff.plus && !diff.minus && before && after) return file;
    const kind = writer(assisted ? "agent" : file.typed ? "typed" : "git", (after ?? before)?.agent ?? false, diff, this.#bulk);
    return { ...file, kind, plus: diff.plus, minus: diff.minus, ...kind === "own" && { terms: termsIn(diff.text) } };
  }

  async receive(contents: readonly (readonly [string, ArrayBuffer | null])[]) {
    const decoder = new TextDecoder();
    for (const [id, buffer] of contents) {
      if (!buffer || buffer.byteLength > 1_048_576) this.#parsed.set(id, null);
      else {
        const text = decoder.decode(buffer);
        this.#parsed.set(id, { lines: linesOf(text), agent: agentNote(text) });
      }
    }
    const batch: Batch = new Map();
    while (this.#done.length < this.#waiting.length) {
      const commit = this.#waiting[this.#done.length]!, key = "draft/" + commit.id;
      let measured = this.#cached.get(key);
      if (!measured) {
        if (commit.changes.some(file => idsOf(file).some(id => !this.#parsed.has(id)))) break;
        measured = { ...commit, changes: commit.changes.map(change => this.#measure(change, commit.assisted)) };
        batch.set(key, measured);
      }
      this.#done.push(measured);
      this.#totals = undefined;
    }
    if (batch.size) await this.#store.write(batch);
    return this.#done.length;
  }

  #numbers() {
    return this.#totals ??= summarize([...this.#done, ...this.#archive], this.#me);
  }

  preview(reading: DeviceReading, from: Day, to: Day): DeviceReading {
    if (!this.#done.length) return reading;
    const { rows, others } = this.#numbers();
    const inside = (row: { day: Day }) => row.day >= from && row.day <= to;
    return { ...reading, past: others.filter(inside), open: [...reading.open, ...rows.filter(inside)] };
  }

  async finish() {
    if (this.#done.length !== this.#waiting.length) throw new Error("Incomplete Git page");
    const { rows, others, rhythm } = this.#numbers();
    const days = rows.map(({ day, apart }) => ({ day, apart }));
    const batch: Batch = new Map();
    for (const prefix of ["past/", "rhythm/", "draft/"]) {
      for (const key of (await this.#store.range(prefix)).keys()) batch.set(key, undefined);
    }
    for (const [day, clock] of rhythm) batch.set("rhythm/" + day, clock);
    for (const [i, other] of others.entries()) batch.set("past/" + other.day + "/" + i, other);
    let size = this.#archive.length;
    for (let i = this.#done.length - 1; i >= 0; i--) batch.set("archive/" + archiveIndex(size++), this.#done[i]);
    for (let i = size; i < (this.#before?.size ?? 0); i++) batch.set("archive/" + archiveIndex(i), undefined);
    if (this.#before && this.#before.size === undefined) batch.set("archive", undefined);
    batch.set("cursor", { head: this.#head, rules: this.#rules, days, size });
    batch.set("progress", undefined);
    this.#staged = batch;
    const output: Daily[] = rows.slice();
    const present = new Set(days.map(item => item.day + item.apart));
    for (const { day, apart } of this.#before?.days ?? []) {
      if (!present.has(day + apart)) output.push({ day, apart, from: "git", notes: {}, commits: 0 });
    }
    const from = [...rows, ...others].map(item => item.day).sort()[0] ?? null;
    return { rows: output, done: this.#done.length, from };
  }

  async publish(head: string) {
    if (head !== this.#head || !this.#staged) throw new Error("Git history changed");
    await this.#store.write(this.#staged);
    this.#waiting = [];
    this.#done = [];
    this.#cached.clear();
    this.#archive = [];
    this.#totals = undefined;
    this.#staged = undefined;
  }
}

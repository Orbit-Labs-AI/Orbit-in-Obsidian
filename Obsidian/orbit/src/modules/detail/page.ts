import { act, type Act, type Choice, type ItemCode, type ItemData, type ItemNow, type PartCode, type PartData, type Row, type Seen, type Step, type Text } from "../../contracts/detail.ts";
import { Refusal, resolveConflict, undo, type Collection, type Gesture, type Key, type Name, type Open, type Revision, type Stamp, type Stay, type Type } from "../../kernel/index.ts";
import { moveInOrder, rankAfter } from "../../shared/rank.ts";
import { state, type State } from "../../ui/index.ts";
import { controlOf } from "./rules.ts";

export interface Note { readonly key: string; readonly title: string; readonly says: Name; readonly tone?: "warn"; readonly lasting?: true; readonly item?: Key; readonly undo?: (event: unknown) => Promise<unknown> }
export interface Ports {
  readonly stay: Stay;
  during(signal: AbortSignal): Stay;
  pressed(event: unknown): Gesture | undefined;
  tell(note: Note): void;
  report(error: unknown): void;
  wait(ms: number, run: () => void): () => void;
}
export interface Part { readonly name: string; readonly data: PartData; readonly code: PartCode | undefined }
export interface Trouble { readonly says: Name; readonly wanted?: { readonly value: unknown } }
type Undoing = (event: unknown) => Promise<unknown>;
export interface Writing { readonly field?: unknown; settle(): Promise<unknown> }
export interface Home { readonly of: Collection<any>; readonly labels: Readonly<Record<string, Name>> }
export interface Version { readonly value: unknown; readonly text?: string; readonly wrote: Stamp | null }
export interface Rival { readonly path: string; readonly field: string; readonly name: Name; readonly long: boolean; readonly here: Version; readonly other: Version & { readonly wrote: Stamp }; readonly revision: Revision }
export interface Difference { readonly title: string; readonly is: "changed" | "came" | "went" }
export interface Question { readonly step: Step; readonly fields: readonly string[]; readonly differs: readonly Difference[]; readonly again: boolean; readonly gone: boolean }
export type Saved = { readonly done: true; readonly base?: Text } | { readonly failed: Name } | { readonly changed: Text };

type Shown = Extract<ItemNow, { readonly item: Seen }>;
const words = {
  failed: { zh: "没有完成，请再试一次。", en: "It did not work. Try again." },
  changed: { zh: "它刚刚在别处改过，这里显示的是新的内容。请看过再决定。", en: "It has just been changed elsewhere, and what stands here now is new. Look at it before you decide." },
  notUndone: { zh: "之后又有改动，所以没有撤销。", en: "It has been changed since, so nothing was undone." },
  conflict: { zh: "它有两个版本，请先选定一个。", en: "It has two versions. Choose one of them first." },
  onlyHere: { zh: "这台设备存不下刚写的内容。请在关闭 Obsidian 之前再打开它，保存或复制。", en: "This device has no room for what you just wrote. Open it again and save or copy it before Obsidian closes." },
} satisfies Record<string, Name>;
export const { onlyHere } = words;
export const reasonOf = (error: unknown): Name => !(error instanceof Refusal) ? words.failed : error.code === "changed" ? words.changed : error.code === "conflict" ? words.conflict : error.says;
export const shownOf = (now: ItemNow | null): Shown | null => now && "item" in now ? now : null;
const SHOWN_AFTER_MS = 2_000, DRAWN_AFTER_MS = 300;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function namesOfChanges(was: Shown, now: Shown): string[] {
  const names = new Set([...Object.keys(was.values), ...Object.keys(now.values), ...Object.keys(was.texts)]);
  const found = [...names].filter(name => !same(was.values[name], now.values[name]) || was.texts[name] && now.texts[name] && was.texts[name].text !== now.texts[name].text);
  return same(was.state.words, now.state.words) ? found : [...found, "state"];
}

function disputesThatChanged(was: Shown, now: Shown): string[] {
  const disputes = (one: Shown) => new Map(("open" in one ? one.open : []).flatMap(each => each.is === "other-value" ? [[`${each.field} ${each.wrote.act}`, each.field]] : [])), before = disputes(was), after = disputes(now);
  return [...before, ...after].filter(([id]) => before.has(id) !== after.has(id)).map(([, field]) => field.split("/", 1)[0]!);
}

export class Page {
  readonly key: Key;
  readonly data: ItemData;
  readonly code: ItemCode;
  readonly parts: readonly Part[];
  readonly stay: Stay;
  readonly now = state<ItemNow | null>(null);
  readonly rows: Readonly<Record<string, State<readonly Row[] | null>>>;
  readonly troubles = state<ReadonlyMap<string, Trouble>>(new Map());
  readonly question = state<Question | null>(null);
  readonly rivals = state<readonly Rival[]>([]);
  readonly news = state<readonly string[]>([]);
  readonly #ports: Ports;
  readonly #home: Home | undefined;
  readonly #end = new AbortController();
  readonly #newer = new Map<Revision, Revision>();
  readonly #waiting = new Set<() => void>();
  readonly #texts = new Set<Writing>();
  mayLeave = false;
  #writing: string[] = [];
  #queue: Promise<unknown> = Promise.resolve();
  #last: Undoing | null = null;
  #settled: Shown | null = null;
  #confirming = false;
  #left = false;

  constructor(ports: Ports, key: Key, data: ItemData, code: ItemCode, others: readonly Part[], home?: Home) {
    this.#ports = ports;
    this.#home = home;
    this.key = key;
    this.data = data;
    this.code = code;
    this.parts = [...Object.entries(data.parts).map(([name, part]) => ({ name, data: part, code: code.parts[name] })), ...others];
    this.stay = ports.during(this.#end.signal);
    this.rows = Object.fromEntries(this.parts.filter(part => part.data.as === "rows").map(part => [part.name, state<readonly Row[] | null>(null)]));
    code.watch(key, this.stay, now => { this.#show(now); });
    for (const { name, data, code } of this.parts) if (data.as === "rows") code?.rows?.(key, this.stay, rows => { this.rows[name]!.value = rows; this.#compare(); this.#wake(); });
  }

  async ready(): Promise<void> {
    let late = false;
    const stop = this.#ports.wait(DRAWN_AFTER_MS, () => { late = true; this.#wake(); });
    while (!late && !this.#left && !(this.now.peek() && this.#isSettled() && Object.values(this.rows).every(rows => rows.peek()))) await this.#next();
    stop();
  }
  get item(): Seen | null { return shownOf(this.now.peek())?.item ?? null; }
  get title(): string { return this.item?.title ?? ""; }
  get writable(): boolean { return this.now.value?.fate === "here"; }
  text(name: string): Text | null {
    const now = shownOf(this.now.peek());
    return !now ? null : this.data.fields[name]?.in === "title" ? { text: now.item.title, revision: now.item.revision } : now.texts[name] ?? null;
  }

  typeOf(field: string): Type<any> | undefined { return this.#home?.of.fields[field]; }

  may(name: string): boolean {
    const now = this.now.peek(), item = this.item;
    if (now?.fate !== "here" || !item || now.mayNot.includes(name)) return false;
    const part = this.parts.find(one => one.name === name)?.data, write = this.data.fields[name]?.write as ((item: Seen, change: unknown) => Act) | undefined;
    const add = part?.add as { typed?(item: Seen, words: string, rank: string): Act; chosen?(item: Seen, one: Seen, rank: string): Act } | undefined;
    const asked = write ? write(item, this.data.fields[name]!.type.merges === "each" ? {} : now.values[name] ?? null) : add?.typed?.(item, "x", "a") ?? add?.chosen?.(item, item, "a");
    return asked !== undefined && this.stay.may(asked.by).yes;
  }
  choices(name: string): readonly Choice[] { return this.code.choices(name, this.key, this.stay); }

  change(name: string, value: unknown, event?: unknown, seen: Seen | null = this.item): Promise<boolean> {
    const write = this.data.fields[name]!.write as unknown as (item: Seen, change: unknown) => Act;
    return seen ? this.#try(name, write(seen, value), [name], event, { value }) : Promise.resolve(false);
  }

  mayMake(name: string): boolean { const { make } = this.data.fields[name]!; return make !== undefined && this.stay.may(make.act("x").by).yes; }
  async make(name: string, words: string, event?: unknown, seen: Seen | null = this.item): Promise<boolean> {
    const { act, made } = this.data.fields[name]!.make!, { by, input } = act(words), press = by.agent === "never" ? this.#ports.pressed(event) : undefined;
    this.#clear(name);
    try { return await this.change(name, (made as (out: unknown) => unknown)((await this.#ports.stay.call(by, input, press && { press })).out), event, seen); } catch (error) { this.#fail(name, error); return false; }
  }

  async save(name: string, text: string, base: Text): Promise<Saved> {
    const write = this.data.fields[name]!.write as unknown as (item: Seen, change: unknown) => Act;
    try {
      await this.#do(write({ key: this.key, title: this.title, revision: base.revision }, text), [name]);
      const now = this.text(name);
      return { done: true, ...(now?.text === text && { base: now }) };
    } catch (error) {
      if (error instanceof Refusal && error.code === "changed") {
        const expected = this.#newest(base.revision);
        let late = false;
        const stop = this.#ports.wait(SHOWN_AFTER_MS, () => { late = true; this.#wake(); });
        while (!late && !this.#left && this.writable && (!this.text(name) || this.text(name)!.revision === base.revision || this.text(name)!.revision === expected)) await this.#next();
        stop();
        const now = this.text(name);
        if (this.writable && now && now.revision !== base.revision && now.revision !== expected) return { changed: now };
      }
      if (!(error instanceof Refusal)) this.#ports.report(error);
      return { failed: reasonOf(error) };
    }
  }

  take(step: Step, event: unknown): Promise<boolean> {
    const now = this.now.peek();
    if (!this.writable && !(now?.fate === "deleted" && now.steps.some(one => one.id === step.id && step.item.key === this.key))) return Promise.resolve(false);
    const own = step.item.key === this.key, plain = step.along || step.words || step.says ? null : step.act({ words: "", along: [] });
    if (plain && !(plain.by.agent === "never" && own && this.news.peek().length)) return this.#step(step, plain, event);
    this.#clear(step.id);
    this.question.value = { step, fields: own ? this.news.peek() : [], differs: [], again: false, gone: false };
    return Promise.resolve(false);
  }
  look(): void {
    const question = this.question.peek();
    if (!question || question.gone) return;
    this.question.value = { ...question, again: false };
  }
  drop(): void { this.question.value = null; }
  async confirm(words: string, chosen: ReadonlySet<string>, event: unknown): Promise<boolean> {
    const question = this.question.peek();
    if (!question || question.again || question.gone) return false;
    const { step } = question, { along } = step;
    this.#confirming = true;
    const done = await this.#step(step, step.act({ words, along: along ? along.whole ? along.items : along.items.filter(one => chosen.has(one.key)) : [] }), event);
    this.#confirming = false;
    if (done) this.question.value = null; else this.#compare();
    return done;
  }

  async add(part: string, given: { readonly words: string } | { readonly one: Seen }, event?: unknown): Promise<boolean> {
    const add = this.parts.find(one => one.name === part)!.data.add as unknown as { typed(item: Seen, words: string, rank: string): Act; chosen(item: Seen, one: Seen, rank: string): Act }, item = this.item;
    if (!item) return false;
    const rows = (this.rows[part]?.peek() ?? []).map(row => ({ key: row.key, rank: row.rank ?? "" })), rank = rankAfter(rows, `${item.revision.length}${item.key}${rows.length}`);
    return this.#try(part, "one" in given ? add.chosen(item, given.one, rank) : add.typed(item, given.words, rank), this.#own(part), event);
  }
  remove(part: string, row: Row, event?: unknown): Promise<boolean> { return this.#try(part, row.remove!.act, this.#own(part), event); }
  #own(part: string): readonly string[] { return this.data.fields[part] ? [part] : []; }
  shift(part: string, row: string, by: 1 | -1, event?: unknown): Promise<boolean> {
    const at = this.rows[part]?.peek()?.findIndex(one => one.key === row) ?? -1;
    return at >= 0 && this.parts.find(one => one.name === part)!.data.move && this.may(part) ? this.move(part, at, at + by, event) : Promise.resolve(false);
  }
  async move(part: string, from: number, to: number, event?: unknown): Promise<boolean> {
    const rows = this.rows[part]?.peek() ?? [], move = this.parts.find(one => one.name === part)!.data.move as unknown as (item: Seen, moved: Seen, to: { rank: string; order: readonly string[] }) => Act, item = this.item;
    const order = rows.map(row => row.key);
    order.splice(to, 0, ...order.splice(from, 1));
    if (!item || from === to || !rows[from] || !rows[to]) return false;
    if (rows.some(row => row.rank === undefined)) return this.#try(part, move(item, rows[from].item ?? { key: rows[from].key as Key, title: rows[from].title, revision: item.revision }, { rank: "", order }), [part], event);
    for (const { row, rank } of moveInOrder(rows as readonly (Row & { readonly rank: string })[], from, to)) if (!await this.#try(part, move(item, row.item!, { rank, order }), [], event)) return false;
    return true;
  }

  async undo(event?: unknown): Promise<boolean> {
    const last = this.#last;
    this.#last = null;
    if (!last) return false;
    try { await last(event); return true; } catch (error) { this.#fail("undo", error); return false; }
  }

  settle({ path, field, other, revision }: Rival, take: "this" | "other", event?: unknown): Promise<boolean> {
    const member = path.slice(field.length + 1);
    return this.#try(field, act(resolveConflict, { of: this.#home!.of.id, key: this.key, field, ...(member && { member }), take: take === "this" ? "shown" : other.wrote.act }, [revision]), [field], event);
  }
  async #findRivals(now: ItemNow): Promise<void> {
    const home = this.#home, open = now.fate === "here" ? now.open.filter((one): one is Extract<Open, { readonly is: "other-value" }> => one.is === "other-value") : [], row = home && open.length ? this.stay.get(home.of, this.key) : undefined;
    if (!open.length) { if (this.rivals.peek().length) this.rivals.value = []; return; }
    if (!home || !row) return;
    const { revision } = row.$, long = (field: string) => home.of.fields[field]?.apart === true, texts = new Map<string, Awaited<ReturnType<Stay["text"]>>>();
    const found = (): readonly Rival[] => open.map(({ field: path, value, wrote }) => {
      const field = path.split("/", 1)[0]!, whole = path === field, read = texts.get(field), theirs = read?.clashes.find(one => one.wrote.act === wrote.act)?.theirs;
      return {
        path, field, name: home.labels[field] ?? this.data.fields[field]?.name ?? { zh: field, en: field }, long: long(field), revision,
        here: { value: whole ? (row as Readonly<Record<string, unknown>>)[field] : undefined, ...(read && { text: read.text }), wrote: this.stay.wrote(home.of, this.key, field, whole ? undefined : path.slice(field.length + 1)) }, other: { value, ...(theirs !== undefined && { text: theirs }), wrote },
      };
    });
    this.rivals.value = found();
    for (const field of new Set(open.map(one => one.field))) if (long(field)) texts.set(field, await this.stay.text(home.of, this.key, field));
    if (texts.size && this.item?.revision === revision) this.rivals.value = found();
  }

  writes(text: Writing): () => void { this.#texts.add(text); return () => { this.#texts.delete(text); }; }
  get writing(): boolean { return [...this.#texts].some(({ field }) => field); }
  async keeps(): Promise<boolean> { return (await Promise.allSettled([...this.#texts].map(text => text.settle()))).every(one => one.status === "fulfilled" && one.value !== "only here"); }
  async leave(): Promise<void> {
    if (this.#left) return;
    this.#left = true;
    this.#wake();
    if (!await this.keeps() && !this.mayLeave) this.#ports.tell({ key: `${this.key}:only-here`, title: this.title, says: onlyHere, tone: "warn", lasting: true, item: this.key });
    await this.#queue;
    this.#end.abort();
  }

  async #step(step: Step, act: Act, event: unknown): Promise<boolean> {
    this.#clear(step.id);
    try {
      const undoing = await this.#do(act, step.item.key === this.key ? ["state"] : [], event);
      if (step.item.key === this.key) this.news.value = [];
      if (undoing) this.#ports.tell({ key: `${step.item.key}:done`, title: step.item.title, says: step.after, undo: event => this.#undoTold(step, undoing, event) });
      return true;
    } catch (error) { this.#fail(step.id, error); return false; }
  }
  async #undoTold(step: Step, undoing: Undoing, event: unknown): Promise<void> {
    if (this.#last === undoing) this.#last = null;
    try { await undoing(event); } catch (error) {
      if (!(error instanceof Refusal)) this.#ports.report(error);
      this.#ports.tell({ key: `${step.item.key}:undo`, title: step.item.title, says: reasonOf(error), tone: "warn", item: step.item.key });
    }
  }
  async #try(spot: string, act: Act, writes: readonly string[], event?: unknown, wanted?: { readonly value: unknown }): Promise<boolean> {
    if (!this.writable) return false;
    this.#clear(spot);
    try { await this.#do(act, writes, event); return true; } catch (error) { this.#fail(spot, error, wanted); return false; }
  }

  #do(act: Act, writes: readonly string[], event?: unknown): Promise<Undoing | null> {
    const press = act.by.agent === "never" ? this.#ports.pressed(event) : undefined, { stay } = this.#ports;
    return this.#inTurn(writes, async () => {
      const { act: id } = await stay.call(act.by, act.input, { expect: act.expect.map(revision => this.#newest(revision)), ...(press && { press }) });
      return !id ? null : this.#last = event => {
        const press = this.#ports.pressed(event);
        return this.#inTurn(writes, async () => {
          if (!(await stay.call(undo, { act: id }, press && { press })).out.undone) throw new Refusal("changed-since", words.notUndone);
          return true;
        });
      };
    });
  }
  #inTurn<T>(writes: readonly string[], write: () => Promise<T>): Promise<T> {
    const work = this.#queue.then(async () => {
      const before = this.#settled?.item.revision;
      this.#writing = [...writes];
      try {
        const done = await write();
        if (!done || !writes.length) return done;
        let late = false;
        const stop = this.#ports.wait(SHOWN_AFTER_MS, () => { late = true; this.#wake(); });
        while (!late && !this.#left && (this.#settled?.item.revision === before || !this.#isSettled())) await this.#next();
        stop();
        return done;
      } finally { this.#writing = []; }
    });
    this.#queue = work.catch(() => {});
    return work;
  }

  #newest(revision: Revision): Revision {
    let at = revision;
    for (let next = this.#newer.get(at); next; next = this.#newer.get(at)) at = next;
    return at;
  }
  #next(): Promise<void> { return new Promise(resolve => { this.#waiting.add(resolve); }); }
  #wake(): void { for (const go of [...this.#waiting]) { this.#waiting.delete(go); go(); } }

  #isSettled(): boolean {
    const now = shownOf(this.now.peek());
    return !now || Object.entries(this.data.fields).every(([name, field]) => field.in !== "text" || now.texts[name]?.revision === now.item.revision);
  }
  #show(now: ItemNow): void {
    this.now.value = now;
    const was = this.#settled, next = this.#isSettled() ? shownOf(now) : null;
    if (next) this.#settled = next;
    if (was && next) {
      const own = new Set(this.#writing), foreign = namesOfChanges(was, next).filter(name => !own.has(name));
      if (was.item.revision !== next.item.revision && !foreign.length && disputesThatChanged(was, next).every(field => own.has(field))) this.#newer.set(was.item.revision, next.item.revision);
      if (foreign.length) this.news.value = [...new Set([...this.news.peek(), ...foreign])];
    }
    this.#findRivals(now).catch(error => { this.#ports.report(error); });
    this.#compare();
    this.#wake();
  }

  #compare(): void {
    const question = this.question.peek(), now = this.now.peek();
    if (!question || !now || this.#confirming) return;
    const { step } = question, steps = now.fate === "here" ? now.steps : [];
    const fresh = step.item.key === this.key ? steps.find(one => one.id === step.id)
      : Object.values(this.rows).flatMap(rows => rows.peek() ?? []).find(row => row.item?.key === step.item.key && row.tick?.step?.id === step.id)?.tick?.step;
    if (!fresh) { this.question.value = { ...question, gone: true }; return; }
    const before = new Map([step.item, ...step.along?.items ?? []].map(one => [one.key, one])), after = new Map([fresh.item, ...fresh.along?.items ?? []].map(one => [one.key, one]));
    const differs: Difference[] = [];
    for (const [key, one] of after) { const old = before.get(key); if (!old) differs.push({ title: one.title, is: "came" }); else if (this.#newest(old.revision) !== one.revision) differs.push({ title: one.title, is: "changed" }); }
    for (const [key, one] of before) if (!after.has(key)) differs.push({ title: one.title, is: "went" });
    this.question.value = differs.length ? { step: fresh, fields: this.news.peek(), differs: [...question.again ? question.differs : [], ...differs], again: true, gone: false } : { ...question, step: fresh, gone: false };
  }

  forget(spot: string): void { this.#clear(spot); }
  #clear(spot: string): void {
    if (!this.troubles.peek().has(spot)) return;
    const troubles = new Map(this.troubles.peek());
    troubles.delete(spot);
    this.troubles.value = troubles;
  }
  #fail(spot: string, error: unknown, wanted?: { readonly value: unknown }): void {
    if (!(error instanceof Refusal)) this.#ports.report(error);
    const says = reasonOf(error);
    if (this.#left) this.#ports.tell({ key: `${this.key}:refused`, title: this.title, says, tone: "warn", item: this.key });
    else this.troubles.value = new Map(this.troubles.peek()).set(spot, { says, ...(wanted && error instanceof Refusal && error.code === "changed" && { wanted }) });
  }
}

export const listOf = (data: ItemData, name: string): boolean => ["many", "words"].includes(controlOf(data.fields[name]!.type));

import { act, cameOf, items, noRoom, sends, severalWords, sift, type Act, type Choice, type ItemCode, type ItemData, type ItemNow, type Line, type PartCode, type PartData, type Row, type Seen, type Send, type SplitPart, type Step, type Text, type Whole } from "../../contracts/detail.ts";
import type { RecordProof } from "../../contracts/identity.ts";
import { choiceOf, meantKey, TRIGGER, type Address, type Picked } from "../../contracts/mention.ts";
import { digest, Refusal, resolveConflict, stopWaiting, undo, type ActId, type AnyCollection, type Context, type Gesture, type Item, type Key, type ModuleState, type Name, type Open, type Revision, type Stamp, type Stay, type Stop, type Type } from "../../kernel/index.ts";
import { rankAfter, rankIn } from "../../shared/rank.ts";
import { state, type State } from "../../ui/index.ts";
import { draftActKey } from "./drafts.ts";
import { isCredited, proofOf, recordProofOf, recordStamps, type CreditContext, type ProofSource } from "../../shared/record-credit.ts";

export interface Note { readonly key: string; readonly title: string; readonly says: Name; readonly tone?: "warn"; readonly lasting?: true; readonly item?: Key; readonly undo?: (event: unknown) => Promise<unknown> }
export interface Ports {
  readonly stay: Stay;
  during(signal: AbortSignal): Stay;
  pressed(event: unknown): Gesture | undefined;
  tell(note: Note): void;
  report(error: unknown): void;
  wait(ms: number, run: () => void): () => void;
  random?(): string;
}
export interface Part { readonly name: string; readonly module?: string; readonly data: PartData; readonly code: PartCode | undefined; readonly load?: () => Promise<PartCode> }
export interface Trouble { readonly says: Name; readonly wanted?: { readonly value: unknown } }
type Undoing = (event: unknown) => Promise<unknown>;
export interface Writing { readonly field?: unknown; settle(): Promise<unknown>; text?: () => string }
export interface Home { readonly of: AnyCollection; readonly labels: Readonly<Record<string, Name>> }
function homesOf(all: readonly ModuleState[]) {
  return new Map<string, Home>(all.flatMap(({ of: { collections = [], labels = {} } }) => collections.flatMap(of => {
    const kind = Object.values(of.key)[0]?.prefix;
    return kind && of.place !== "device" ? [[kind, { of, labels }] as const] : [];
  })));
}
export type Kind = Item<ItemData, ItemCode>;
export class ItemCatalog {
  readonly kinds = state<readonly Kind[]>([]);
  homes: ReadonlyMap<string, Home> = new Map();
  readonly homesReady: Promise<void>;
  readonly ready: Promise<unknown>;

  constructor(from: Context | Stay) {
    const own = (stop: Stop) => "defer" in from ? from.defer(stop) : from.leaving(stop);
    this.homesReady = new Promise<void>(done => own(from.modules(all => { this.homes = homesOf(all); done(); })));
    this.ready = Promise.all([this.homesReady, new Promise<void>(done => own(from.items(items, all => { this.kinds.value = all; done(); })))]);
  }
  kind(prefix: string) { return this.kinds.peek().find(one => one.data.kind === prefix); }
  creator(by: string) { return this.kinds.peek().find(one => one.data.creates?.by.id === by); }
}

export interface Version { readonly value: unknown; readonly text?: string; readonly wrote: Stamp | null }
export interface Rival { readonly path: string; readonly field: string; readonly name: Name; readonly long: boolean; readonly here: Version; readonly other: Version & { readonly wrote: Stamp }; readonly revision: Revision }
/** Words that are the act itself, such as what is missing when work goes back. Once the item has changed so that it can't be done any more, it is gone. */
export interface Question { readonly step: Step; readonly gone: boolean }
export type Saved = { readonly done: true; readonly base?: Text } | { readonly failed: Name } | { readonly changed: Text };

type Shown = Extract<ItemNow, { readonly item: Seen }>;
const words = {
  failed: { zh: "操作未完成，请重试。", en: "Action could not be completed. Try again." },
  changed: { zh: "它刚刚在别处被修改，这里显示的是最新内容，请核对后再决定。", en: "It was just changed elsewhere; the latest version is shown here. Check it before deciding." },
  notUndone: { zh: "之后又有修改，所以未撤销。", en: "It has been changed since, so nothing was undone." },
  partly: { zh: "只撤销了一部分；其余内容之后又有修改，保持原样。", en: "Partially undone. The remaining changes were edited since and left as is." },
  conflict: { zh: "它有两个版本，请先选定一个。", en: "It has two versions. Choose one of them first." },
  onlyHere: { zh: "这台设备存不下刚写的内容。请在关闭 Obsidian 之前再打开它，保存或复制。", en: "This device has no room for what you just wrote. Open it again and save or copy it before Obsidian closes." },
} satisfies Record<string, Name>;
export const { onlyHere } = words;
const UNSAID = new Refusal("failed", "").says.zh;
function invalidWords(wants: string): Name {
  const num = /^a (whole )?number from (-?\d+(?:\.\d+)?) to (-?\d+(?:\.\d+)?)$/.exec(wants);
  if (num) return { zh: `请输入 ${num[2]} 到 ${num[3]} 之间的${num[1] ? "整数" : "数字"}。`, en: `Enter a ${num[1] ? "whole " : ""}number from ${num[2]} to ${num[3]}.` };
  const chars = /^text of at most (\d+) characters$/.exec(wants);
  if (chars) return { zh: `最多输入 ${chars[1]} 个字符。`, en: `At most ${chars[1]} characters.` };
  if (wants.startsWith("a day")) return { zh: "请输入有效日期，例如 2026-12-11。", en: "Enter a valid date, such as 2026-12-11." };
  return { zh: "输入内容不符合要求，请检查后再试。", en: `${wants[0]!.toUpperCase()}${wants.slice(1)}.` };
}
export const reasonOf = (error: unknown): Name => {
  if (!(error instanceof Refusal)) return words.failed;
  if (error.code === "changed") return words.changed;
  if (error.code === "conflict") return words.conflict;
  if (error.says.zh !== UNSAID) return error.says;
  const wants = (error.detail as { readonly wants?: unknown } | null)?.wants;
  if (typeof wants === "string" && wants) return invalidWords(wants);
  if (error.code === "invalid") return { zh: "输入内容无效，请检查后再试。", en: error.message || words.failed.en };
  if (error.code === "too-many") return { zh: "数量超过上限，请先移除一部分。", en: error.message || words.failed.en };
  if (error.code === "too-large") return { zh: "内容过长，请缩短后再试。", en: error.message || words.failed.en };
  if (error.code === "forbidden" || error.code === "not-allowed") return { zh: "你没有权限执行这项修改。", en: error.message || words.failed.en };
  return { zh: words.failed.zh, en: error.message || words.failed.en };
};
export const shownOf = (now: ItemNow | null): Shown | null => now && "item" in now ? now : null;
const SHOWN_AFTER_MS = 2_000, DRAWN_AFTER_MS = 300;
function revisionTipMatches(revision: Revision, id: ActId): boolean {
  try {
    const parsed = JSON.parse(revision) as unknown;
    return Array.isArray(parsed) && parsed.length === 4 && parsed[3] === digest(id);
  } catch { return false; }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function namesOfChanges(data: ItemData, was: Shown, now: Shown): string[] {
  const names = new Set([...Object.keys(was.values), ...Object.keys(now.values), ...Object.keys(was.texts)]);
  const found = [...names].filter(name => {
    const field = data.fields[name];
    if (!field || (field.in === "sentence" && !field.write)) return false;
    return !same(was.values[name], now.values[name]) || Boolean(was.texts[name] && now.texts[name] && was.texts[name].text !== now.texts[name].text);
  });
  return same(was.state.words, now.state.words) ? found : [...found, "state"];
}

function disputesThatChanged(was: Shown, now: Shown): string[] {
  const disputes = (one: Shown) => new Map(("open" in one ? one.open : []).flatMap(each => each.is === "other-value" ? [[`${each.field} ${each.wrote.act}`, each.field]] : [])), before = disputes(was), after = disputes(now);
  return [...before, ...after].filter(([id]) => before.has(id) !== after.has(id)).map(([, field]) => field.split("/", 1)[0]!);
}

export async function undoWrite(send: Send, id: ActId, event: unknown, ports: Ports, key: Key, title: string) {
  const { undone, kept } = (await send({ by: undo, input: { act: id } }, event)).out;
  if (!undone) throw new Refusal("changed-since", words.notUndone);
  if (kept.length) ports.tell({ key: `${key}:undo`, title, says: words.partly, tone: "warn", item: key });
  return true;
}

export async function makeFromDraft(ports: Ports, send: Send, item: string, name: string, words: string, { by, input }: Act, event: unknown, key?: string) {
  const actKey = key ?? await draftActKey(ports.stay, item, `add:${name}`, words, ports.random);
  const prior = actKey && await ports.stay.became(by, actKey);
  const { out } = prior && prior.is === "done" ? prior : await send({ by, input }, event, actKey ? { key: actKey } : undefined);
  return { actKey, out };
}

export class Page {
  readonly key: Key;
  readonly data: ItemData;
  readonly code: ItemCode;
  readonly parts: readonly Part[];
  readonly stay: Stay;
  readonly now = state<ItemNow | null>(null);
  readonly rows: Readonly<Record<string, State<readonly Row[] | null>>>;
  /** From those rows to all of them, elsewhere. */
  readonly wholes: Readonly<Record<string, State<Whole | null>>>;
  /** What parts say about themselves; null while they have nothing to say. */
  readonly says: Readonly<Record<string, State<Name | null>>>;
  readonly counts: Readonly<Record<string, State<string | number | null>>>;
  readonly troubles = state<ReadonlyMap<string, Trouble>>(new Map());
  readonly question = state<Question | null>(null);
  readonly report = state<Line | null>(null);
  #reading = 0;
  readonly rivals = state<readonly Rival[]>([]);
  readonly #ports: Ports;
  readonly #send: Send;
  readonly #doing = new Set<string>();
  readonly #homes: ReadonlyMap<string, Home>;
  readonly #home: Home | undefined;
  readonly #end = new AbortController();
  readonly #newer = new Map<Revision, Revision>();
  readonly #ownTexts = new Map<string, string>();
  readonly #waiting = new Set<() => void>();
  readonly #texts = new Set<Writing>();
  mayLeave = false;
  #queue: Promise<unknown> = Promise.resolve();
  #last: Undoing | null = null;
  #settled: Shown | null = null;
  #confirming = false;
  #left = false;

  constructor(ports: Ports, key: Key, data: ItemData, code: ItemCode, others: readonly Part[], homes: ReadonlyMap<string, Home> = new Map()) {
    this.#ports = ports;
    this.#send = sends(ports.stay, event => ports.pressed(event));
    this.#homes = homes;
    this.#home = homes.get(data.kind);
    this.key = key;
    this.data = data;
    this.code = code;
    this.parts = [...Object.entries(data.parts).map(([name, part]) => ({ name, data: part, code: code.parts[name] })), ...others];
    this.stay = ports.during(this.#end.signal);
    this.rows = Object.fromEntries(this.parts.filter(part => part.data.as === "rows" || part.code?.rows).map(part => [part.name, state<readonly Row[] | null>(null)]));
    this.wholes = Object.fromEntries(Object.keys(this.rows).map(name => [name, state<Whole | null>(null)]));
    this.says = Object.fromEntries(this.parts.filter(part => part.code?.says).map(part => [part.name, state<Name | null>(null)]));
    this.counts = Object.fromEntries(this.parts.filter(part => part.code?.says).map(part => [part.name, state<string | number | null>(null)]));
    for (const { name, code } of this.parts) if (code?.says) this.stay.leaving(code.says(key, this.stay, (words, count) => {
      this.says[name]!.value = words;
      this.counts[name]!.value = words === null ? null : (count ?? null);
    }));
    this.stay.leaving(code.watch(key, this.stay, now => { this.#show(now); }));
    if (code.report) this.stay.leaving(this.stay.rights(() => this.#report()));
    for (const { name, code } of this.parts) if (code?.rows) this.stay.leaving(code.rows(key, this.stay, (rows, whole) => {
      this.rows[name]!.value = rows;
      this.wholes[name]!.value = whole ?? null;
      this.#follow();
      this.#wake();
    }));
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
  proof(identity?: ProofSource | null): RecordProof | null { return this.proofOfItem(this.key, identity); }
  proofOfItem(key: Key, identity?: ProofSource | null): RecordProof | null {
    const prefix = key.split(":", 1)[0]!, home = this.#homes.get(prefix);
    if (!home) return null;
    return recordProofOf(this.stay, home.of, key, { workspace: this.stay.workspace.kind, identity });
  }
  #creditedBy(identity: ProofSource | null | undefined): CreditContext {
    return { workspace: this.stay.workspace.kind, identity, private: shownOf(this.now.peek())?.private };
  }
  proofOfStamp(stamp: Stamp | null | undefined, identity?: ProofSource | null): RecordProof { return proofOf(stamp, this.#creditedBy(identity)); }
  credits(stamp: Stamp | null | undefined, identity?: ProofSource | null): boolean { return isCredited(stamp, this.#creditedBy(identity)); }
  stampForAct(act: string): Stamp | null {
    const home = this.#home;
    if (!home) return null;
    for (const stamp of recordStamps(this.stay, home.of, this.key)) if (stamp.act === act) return stamp;
    return null;
  }
  text(name: string): Text | null {
    const now = shownOf(this.now.peek());
    return !now ? null : this.data.fields[name]?.in === "title" ? { text: now.item.title, revision: now.item.revision } : now.texts[name] ?? null;
  }

  typeOf(field: string): Type<unknown> | undefined { return this.#home?.of.fields[field]; }

  #asked(name: string, now: Extract<ItemNow, { readonly fate: "here" }>, item: Seen): Act | undefined {
    const part = this.parts.find(one => one.name === name)?.data, write = this.data.fields[name]?.write as ((item: Seen, change: unknown) => Act) | undefined;
    const add = part?.add as { typed?(item: Seen, words: string, rank: string): Act; chosen?(item: Seen, all: readonly Seen[], rank: string): Act; notes?(item: Seen, paths: readonly string[]): Act } | undefined;
    return write ? write(item, this.data.fields[name]!.type.merges === "each" ? {} : now.values[name] ?? null) : add?.typed?.(item, "x", "a") ?? add?.chosen?.(item, [item], "a") ?? add?.notes?.(item, ["x.md"]);
  }

  may(name: string): boolean {
    const now = this.now.peek(), item = this.item;
    if (now?.fate !== "here" || !item || now.mayNot === "every" || now.mayNot.includes(name)) return false;
    if (this.parts.find(one => one.name === name)?.data.edit) return true;
    const asked = this.#asked(name, now, item);
    return asked !== undefined && this.stay.may(asked.by).yes;
  }

  whyNot(name: string): Name | undefined {
    const now = this.now.peek(), item = this.item;
    if (now?.fate !== "here" || !item) return undefined;
    if (now.whyNot?.[name]) return now.whyNot[name];
    if (now.mayNot === "every" || now.mayNot.includes(name)) return undefined;
    const asked = this.#asked(name, now, item);
    if (!asked) return undefined;
    const allowed = this.stay.may(asked.by);
    return !allowed.yes ? allowed.says : undefined;
  }
  choices(name: string): readonly Choice[] { return this.code.choices(name, this.key, this.stay); }

  change(name: string, value: unknown, event?: unknown, seen: Seen | null = this.item, actKey?: string): Promise<boolean> {
    if (!seen) return Promise.resolve(false);
    const field = this.data.fields[name]!, write = field.write as unknown as (item: Seen, change: unknown) => Act;
    const base = field.in === "text" ? this.text(name) : null;
    const item = base?.revision === seen.revision ? { ...seen, was: base.text } : seen;
    return this.#try(name, write(item, value), [name], event, { value }, actKey);
  }

  mayMake(name: string): boolean { const { make } = this.data.fields[name]!; return make !== undefined && this.stay.may(make.act("x").by).yes; }
  async make(name: string, words: string, event?: unknown, seen: Seen | null = this.item, key?: string): Promise<boolean> {
    const { act, made } = this.data.fields[name]!.make!, action = act(words);
    this.#clear(name);
    try {
      const { actKey, out } = await makeFromDraft(this.#ports, this.#send, this.key, name, words, action, event, key);
      return await this.change(name, (made as (out: unknown) => unknown)(out), event, seen, actKey ? `${actKey}:set` : undefined);
    } catch (error) { this.#fail(name, error); return false; }
  }

  async save(name: string, text: string, base: Text, picks: readonly Picked[] = []): Promise<Saved> {
    const names: Record<string, Address> = {};
    if (this.key.startsWith("task:")) for (const pick of picks) {
      const target = pick.trigger === TRIGGER && choiceOf(pick.value)?.target;
      if (!target || target.to !== "agent" && target.to !== "person" && target.to !== "group") continue;
      const words = pick.text.trimEnd();
      if (!words.startsWith("@") || !text.startsWith(words, pick.from)) continue;
      const key = meantKey(words, target);
      if (key.length <= 200) names[key] = target;
    }
    const write = this.data.fields[name]!.write as unknown as (item: Seen, change: unknown) => Act;
    try {
      await this.#do(() => {
        const revision = this.#newest(base.revision);
        const was = revision === base.revision ? base.text : (this.#ownTexts.get(`${name}:${revision}`) ?? base.text);
        return write({ key: this.key, title: this.title, revision, was, ...Object.keys(names).length && { names } }, text);
      }, [name], undefined, { writtenTexts: { [name]: text } });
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

  /** Does it at once and says in one line what came of it, with Undo. Only words that are the act itself are asked for, or those that a person wants to give along. */
  take(step: Step, event: unknown, words = step.words?.needed === true): Promise<boolean> {
    const now = this.now.peek();
    if (!this.writable && !(now?.fate === "deleted" && now.steps.some(one => one.id === step.id && step.item.key === this.key))) return Promise.resolve(false);
    if (!words) return this.#step(step, step.act({ words: "", along: step.along?.items ?? [] }), event);
    this.#clear(step.id);
    this.question.value = { step, gone: false };
    return Promise.resolve(false);
  }
  drop(): void { this.question.value = null; }
  async confirm(words: string, event: unknown, actKey?: string): Promise<boolean> {
    const question = this.question.peek();
    if (!question || question.gone || this.#confirming) return false;
    const { step } = question;
    this.#confirming = true;
    const done = await this.#step(step, step.act({ words, along: step.along?.items ?? [] }), event, actKey);
    this.#confirming = false;
    if (done) this.question.value = null; else this.#follow();
    return done;
  }

  async add(part: string, given: { readonly words: string; readonly key?: string } | { readonly all: readonly Seen[] } | { readonly paths: readonly string[] }, event?: unknown): Promise<boolean> {
    const add = this.parts.find(one => one.name === part)!.data.add as unknown as { typed(item: Seen, words: string, rank: string): Act; chosen(item: Seen, all: readonly Seen[], rank: string): Act; notes(item: Seen, paths: readonly string[]): Act }, item = this.item;
    if (!item) return false;
    if ("paths" in given) {
      if (!given.paths.length) return true;
      return this.#try(part, add.notes(item, given.paths), this.#own(part), event);
    }
    const rows = (this.rows[part]?.peek() ?? []).map(row => ({ key: row.key, rank: row.rank ?? "" })), rank = rankAfter(rows, `${item.revision.length}${item.key}${rows.length}`);
    if ("all" in given) {
      if (!given.all.length) return true;
      if (given.all.length === 1) return this.#try(part, add.chosen(item, given.all, rank), this.#own(part), event);
      const { goes, left } = await sift(this.#ports.stay, given.all, one => add.chosen(item, [one], rank));
      const detail = (sep: string, lang: "zh" | "en") => left.map(({ one, why }) => lang === "zh" ? `${one.title}（${why.zh}）` : `${one.title} (${why.en})`).join(sep);
      if (!goes.length) {
        const says: Name = {
          zh: `${severalWords.none.zh.replace("{left}", String(left.length))}：${detail("；", "zh")}`,
          en: `${severalWords.none.en.replace("{left}", String(left.length))}: ${detail("; ", "en")}`,
        };
        this.#fail(part, new Refusal("refused", says));
        return false;
      }
      const ok = await this.#try(part, add.chosen(item, goes, rank), this.#own(part), event);
      if (ok && left.length) {
        const says: Name = {
          zh: `${severalWords.some.zh.replace("{done}", String(goes.length)).replace("{left}", String(left.length))}：${detail("；", "zh")}`,
          en: `${severalWords.some.en.replace("{done}", String(goes.length)).replace("{left}", String(left.length))}: ${detail("; ", "en")}`,
        };
        this.troubles.value = new Map(this.troubles.peek()).set(part, { says });
      }
      return ok;
    }
    let actKey = given.key;
    if (!actKey) actKey = await draftActKey(this.#ports.stay, this.key, `add:${part}`, given.words, this.#ports.random);
    return this.#try(part, add.typed(item, given.words, rank), this.#own(part), event, undefined, actKey);
  }
  split(part: string, split: SplitPart, seen: Seen, into: Parameters<SplitPart["act"]>[1], event: Event, key?: string): Promise<boolean> {
    if (seen.revision !== this.item?.revision) {
      this.#fail(part, new Refusal("changed", words.changed));
      return Promise.resolve(false);
    }
    return this.#try(part, split.act(seen, into), into.some(one => one.step) ? [split.field] : [], event, undefined, key);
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
    const rank = rankIn(rows as readonly (Row & { readonly rank: string })[], from, to);
    if (rank === null) { this.#fail(part, new Refusal("no-gap", noRoom)); return false; }
    return this.#try(part, move(item, rows[from].item!, { rank, order }), [], event);
  }

  async undo(event?: unknown): Promise<boolean> {
    const last = this.#last;
    this.#last = null;
    if (!last) return false;
    try { await last(event); return true; } catch (error) { this.#fail("undo", error); return false; }
  }

  get waitingForChanges(): Revision | null {
    const now = this.now.value, home = this.#home;
    if (!home || this.#left || !now || now.fate !== "here" && now.fate !== "damaged") return null;
    const open = now.fate === "here" ? now.open : this.stay.get(home.of, this.key)?.$.open;
    if (!open?.some(one => one.is === "incomplete" && one.waiting > 0) || this.stay.by.agent) return null;
    return this.stay.may(stopWaiting, { of: home.of.id, key: this.key }).yes ? now.item.revision : null;
  }
  async stopWaiting(revision: Revision, event: unknown): Promise<void> {
    const home = this.#home;
    if (!home || this.waitingForChanges !== revision || this.stay.get(home.of, this.key)?.$.revision !== revision) return;
    await this.#send(act(stopWaiting, { of: home.of.id, key: this.key }, [revision]), event);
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
  unsavedText(): string {
    const parts: string[] = [];
    for (const one of this.#texts) {
      if (!one.field) continue;
      const value = one.text?.() ?? (typeof one.field === "object" && "text" in one.field && typeof (one.field as { text?: unknown }).text === "string" ? (one.field as { text: string }).text : "");
      if (value.trim()) parts.push(value.trim());
    }
    return parts.join("\n\n");
  }
  async keeps(): Promise<boolean> { return (await Promise.allSettled([...this.#texts].map(text => text.settle()))).every(one => one.status === "fulfilled" && one.value !== "only here"); }
  async leave(): Promise<void> {
    if (this.#left) return;
    this.#left = true;
    this.#wake();
    if (!await this.keeps() && !this.mayLeave) this.#ports.tell({ key: `${this.key}:only-here`, title: this.title, says: onlyHere, tone: "warn", lasting: true, item: this.key });
    await this.#queue;
    this.#end.abort();
  }

  async #step(step: Step, act: Act, event: unknown, actKey?: string): Promise<boolean> {
    const doing = `${step.item.key} ${step.id}`;
    if (this.#doing.has(doing)) return false;
    this.#doing.add(doing);
    this.#clear(step.id);
    const own = step.item.key === this.key, left = step.destroys && own ? this.parts.flatMap(({ code }) => code?.stays?.(this.key, this.stay) ?? []) : [];
    try {
      if (actKey && (await this.#ports.stay.became(act.by, actKey)).is === "done") return true;
      const undoing = await this.#do(act, own ? ["state"] : [], event, { actKey });
      if (undoing) this.#ports.tell({ key: `${step.item.key}:done`, title: step.item.title, says: cameOf({ ...step, says: [...step.says ?? [], ...left] }), undo: event => this.#undoTold(step, step.back ? event => this.#do(step.back!(), ["state"], event) : undoing, event) });
      return true;
    } catch (error) { this.#fail(step.id, error); return false; } finally { this.#doing.delete(doing); }
  }
  async #undoTold(step: Step, undoing: Undoing, event: unknown): Promise<void> {
    if (this.#last === undoing) this.#last = null;
    try { await undoing(event); } catch (error) {
      if (!(error instanceof Refusal)) this.#ports.report(error);
      this.#ports.tell({ key: `${step.item.key}:undo`, title: step.item.title, says: reasonOf(error), tone: "warn", item: step.item.key });
    }
  }
  async #try(spot: string, act: Act, writes: readonly string[], event?: unknown, wanted?: { readonly value: unknown }, actKey?: string): Promise<boolean> {
    if (!this.writable) return false;
    this.#clear(spot);
    const writtenTexts = typeof wanted?.value === "string" && this.data.fields[spot]?.in === "text" ? { [spot]: wanted.value } : undefined;
    try {
      if (actKey && (await this.#ports.stay.became(act.by, actKey)).is === "done") return true;
      await this.#do(act, writes, event, { actKey, writtenTexts });
      return true;
    } catch (error) { this.#fail(spot, error, wanted); return false; }
  }

  #do(make: Act | (() => Act), writes: readonly string[], event?: unknown, { actKey, writtenTexts }: { actKey?: string | undefined; writtenTexts?: Readonly<Record<string, string>> | undefined } = {}): Promise<Undoing | null> {
    let committed: ActId | undefined;
    return this.#inTurn(writes, async () => {
      const act = typeof make === "function" ? make() : make;
      const { act: id } = await this.#send({ ...act, expect: act.expect.map(revision => this.#newest(revision)) }, event, actKey ? { key: actKey } : undefined);
      committed = id;
      return !id ? null : this.#last = event => this.#inTurn(writes, () => undoWrite(this.#send, id, event, this.#ports, this.key, this.title));
    }, (before, after) => {
      if (committed) this.#confirmLocal(before, after, committed, writes, writtenTexts);
    });
  }
  #inTurn<T>(writes: readonly string[], write: () => Promise<T>, afterSettle?: (before: Shown | null, after: Shown | null) => void): Promise<T> {
    const work = this.#queue.then(async () => {
      const before = this.#settled;
      const done = await write();
      if (!done || !writes.length) return done;
      let late = false;
      const stop = this.#ports.wait(SHOWN_AFTER_MS, () => { late = true; this.#wake(); });
      while (!late && !this.#left && (this.#settled?.item.revision === before?.item.revision || !this.#isSettled())) await this.#next();
      stop();
      if (!late && !this.#left) afterSettle?.(before, this.#settled);
      return done;
    });
    this.#queue = work.catch(() => {});
    return work;
  }
  #confirmLocal(was: Shown | null, next: Shown | null, id: ActId, writes: readonly string[], writtenTexts?: Readonly<Record<string, string>>): void {
    if (!was || !next || was.item.revision === next.item.revision) return;
    if (!revisionTipMatches(next.item.revision, id)) return;
    const row = this.#home && this.stay.get(this.#home.of, this.key);
    if (row && (row.$.revision !== next.item.revision || row.$.last.act !== id)) return;
    const own = new Set(writes), foreign = namesOfChanges(this.data, was, next).filter(name => !own.has(name));
    if (foreign.length || !disputesThatChanged(was, next).every(field => own.has(field))) return;
    if (writtenTexts) {
      for (const [name, expected] of Object.entries(writtenTexts)) {
        const isTitle = this.data.fields[name]?.in === "title";
        const actual = isTitle ? next.item.title : next.texts[name]?.text;
        if (actual !== (isTitle ? expected.trim() : expected)) return;
      }
    }
    this.#newer.set(was.item.revision, next.item.revision);
    for (const [name, field] of Object.entries(this.data.fields)) {
      if (field.in !== "text") continue;
      const text = writtenTexts && Object.hasOwn(writtenTexts, name)
        ? writtenTexts[name]
        : this.#ownTexts.get(`${name}:${was.item.revision}`) ?? was.texts[name]?.text;
      if (text !== undefined) this.#ownTexts.set(`${name}:${next.item.revision}`, text);
    }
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
  #report(): void {
    const next = ++this.#reading;
    this.report.value = null;
    if (this.now.peek()?.fate !== "here" || !this.code.report) return;
    void this.code.report(this.key, this.stay).then(line => {
      if (!this.#left && next === this.#reading) this.report.value = line;
    }).catch(error => { if (!this.#left) this.#ports.report(error); });
  }

  #show(now: ItemNow): void {
    this.now.value = now;
    this.#report();
    const next = this.#isSettled() ? shownOf(now) : null;
    if (next) this.#settled = next;
    this.#findRivals(now).catch(error => { this.#ports.report(error); });
    this.#follow();
    this.#wake();
  }

  /** While one writes, the step goes with what it is about now. */
  #follow(): void {
    const question = this.question.peek(), now = this.now.peek();
    if (!question || !now || this.#confirming) return;
    const { step } = question, steps = now.fate === "here" || now.fate === "deleted" ? now.steps : [];
    const fresh = step.item.key === this.key ? steps.find(one => one.id === step.id)
      : Object.values(this.rows).flatMap(rows => rows.peek() ?? []).find(row => row.item?.key === step.item.key && row.tick?.step?.id === step.id)?.tick?.step;
    this.question.value = { step: fresh ?? step, gone: !fresh };
  }

  async copyPrivate(event?: unknown): Promise<Key | null> {
    const copy = shownOf(this.now.peek())?.privateCopy;
    if (!copy) return null;
    this.#clear("privateCopy");
    try {
      const { out } = await this.#send(copy.act(), event);
      return copy.made(out);
    } catch (error) {
      this.#fail("privateCopy", error);
      return null;
    }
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

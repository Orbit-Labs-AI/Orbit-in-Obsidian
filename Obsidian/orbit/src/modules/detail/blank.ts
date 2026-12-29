import { blanks, dropBlank, keepBlank, sends, type Act, type BlankKey, type ItemCode, type ItemData, type Send, type Values } from "../../contracts/detail.ts";
import { Refusal, type ActId, type Key, type Name, type Stay } from "../../kernel/index.ts";
import { samePerson } from "../../shared/author.ts";
import { state } from "../../ui/index.ts";
import { clearItemDrafts, draftActKey, type FieldDrafts } from "./drafts.ts";
import { reasonOf, type Home, type Ports } from "./page.ts";
import { changed, hasValue, sameDraft, takenByNew, takesNull } from "./rules.ts";

type Wait = (ms: number, run: () => void) => () => void;

const hasContent = (values: Values): boolean => Object.values(values).some(value => hasValue(value) || value === false);
const given = (data: ItemData, values: Values): Values => Object.fromEntries(Object.entries(values).filter(([name, value]) => hasValue(value) || value === false || (value === null && takesNull(data, name))));
const written = (data: ItemData, values: Values): string => JSON.stringify(Object.entries(given(data, values)).sort(([a], [b]) => a < b ? -1 : 1));

export class Blank {
  readonly key: BlankKey;
  madeBy: ActId | undefined;
  readonly data: ItemData;
  readonly code: ItemCode;
  readonly stay: Stay;
  readonly values = state<Values>({});
  readonly trouble = state<Name | null>(null);
  /** The words with which this person creates it all the same, after a refusal that he may overrule. */
  readonly overrules = state<Name | null>(null);
  readonly busy = state(false);
  readonly #ports: Ports;
  readonly #send: Send;
  readonly #end = new AbortController();
  readonly #takes: ReadonlySet<string>;
  readonly #first: string;
  readonly #home: Home | undefined;
  #saving: Promise<unknown> = Promise.resolve();
  #kept: boolean;
  #dirty = false;
  #pending = 0;
  #pumping = false;
  #dropped = false;
  #making: Promise<Name | null> = Promise.resolve(null);
  #creating: Promise<Key | null> | null = null;
  #full = false;
  fields?: FieldDrafts;
  mayLeave = false;

  constructor(ports: Ports, data: ItemData, code: ItemCode, key: BlankKey, values: Values, _wait: Wait, kept = false, home?: Home) {
    this.#ports = ports;
    this.#send = sends(ports.stay, event => ports.pressed(event));
    this.key = key;
    this.data = data;
    this.code = code;
    this.stay = ports.during(this.#end.signal);
    this.values.value = values;
    this.#takes = takenByNew(data, this.stay.workspace.kind);
    this.#first = kept ? "" : written(data, values);
    this.#kept = kept;
    this.#home = home;
  }

  get touched(): boolean { const values = this.values.peek(); return !!this.fields?.entries.peek().size || hasContent(values) && written(this.data, values) !== this.#first; }
  get title(): string { const name = Object.entries(this.data.fields).find(([, field]) => field.in === "title")![0]; return String(this.values.peek()[name] ?? ""); }
  get missing(): boolean { return this.data.creates!.needs.some(name => !hasValue(typeof this.values.value[name] === "string" ? (this.values.value[name] as string).trim() : this.values.value[name])); }
  get privateLocked(): boolean {
    const parent = this.values.value["parent"];
    return this.stay.workspace.kind === "team" && typeof parent === "string" && this.code.isPrivate?.(parent as Key, this.stay) === true;
  }
  may(name: string): boolean { return this.#takes.has(name); }

  #isPrivateKey(value: unknown): boolean {
    return typeof value === "string" && value.includes(":") && this.code.isPrivate?.(value as Key, this.stay) === true;
  }

  change(name: string, value: unknown): boolean {
    if (this.busy.peek()) return false;
    if (name === "private" && value === false && this.privateLocked) return false;
    this.#set(name, value);
    return true;
  }
  #set(name: string, value: unknown): void {
    const list = this.data.fields[name]?.type.merges === "each";
    const next: Record<string, unknown> = { ...this.values.peek(), [name]: list ? changed((this.values.peek()[name] as readonly unknown[] | undefined) ?? [], value as object) : value };
    if (this.stay.workspace.kind === "team" && this.data.creates?.private) {
      if (name === "parent" && this.#isPrivateKey(value)) next["private"] = true;
      if (name === "private" && value === false) {
        for (const [field, current] of Object.entries(next)) {
          if (field === "private") continue;
          if (this.#isPrivateKey(current)) delete next[field];
          else if (Array.isArray(current)) {
            const kept = current.filter(one => !this.#isPrivateKey(one));
            if (kept.length !== current.length) next[field] = kept;
          }
        }
      }
    }
    this.values.value = next;
    this.trouble.value = null;
    this.overrules.value = null;
    this.#dirty = true;
    this.#pending += 1;
    this.#pump();
  }

  mayMake(name: string): boolean { const { make } = this.data.fields[name]!; return make !== undefined && this.stay.may(make.act("x").by).yes; }
  make(name: string, words: string, event?: unknown, key?: string): Promise<boolean> {
    if (this.busy.peek()) return Promise.resolve(false);
    const { act, made } = this.data.fields[name]!.make!, { by, input } = act(words);
    const making = (async (): Promise<Name | null> => {
      try {
        const actKey = key ?? await draftActKey(this.#ports.stay, this.key, `add:${name}`, words, this.#ports.random);
        let out: unknown;
        if (actKey) {
          const outcome = await this.#ports.stay.became(by, actKey);
          if (outcome.is === "done") out = outcome.out;
          else ({ out } = await this.#send({ by, input }, event, { key: actKey }));
        } else {
          ({ out } = await this.#send({ by, input }, event));
        }
        const value = (made as (out: unknown) => unknown)(out);
        const list = this.data.fields[name]?.type.merges === "each";
        if (list || this.values.peek()[name] !== value) this.#set(name, value);
        await this.#keep(false);
        return null;
      } catch (error) {
        return this.trouble.value = reasonOf(error);
      }
    })();
    const chain = Promise.all([this.#making, making]).then(([before, now]) => {
      if (this.#making === chain) this.#making = Promise.resolve(null);
      return now ?? before;
    });
    this.#making = chain;
    return making.then(failed => failed === null);
  }

  create(event: unknown, anyway = false): Promise<Key | null> {
    if (this.busy.peek()) return Promise.resolve(null);
    const { missing } = this.data.creates!;
    if (this.missing) { this.trouble.value = missing; return Promise.resolve(null); }
    this.busy.value = true;
    this.trouble.value = null;
    this.overrules.value = null;
    return this.#creating = this.#create(event, anyway);
  }
  async #create(event: unknown, all: boolean): Promise<Key | null> {
    const { by, act, made, anyway } = this.data.creates!;
    try {
      const failed = await this.#making;
      if (failed) { this.trouble.value = failed; return null; }
      await this.#keep(true);
      const raw = { ...given(this.data, this.values.peek()), ...all && anyway?.with };
      const values = this.privateLocked ? { ...raw, private: true } : raw;
      const { out, act: id } = await this.#send({ by, input: (act as unknown as (values: Values) => Act)(values).input }, event, { key: this.key });
      await this.drop();
      this.madeBy = id;
      return (made as (out: unknown) => Key)(out);
    } catch (error) {
      this.trouble.value = reasonOf(error);
      if (error instanceof Refusal && error.code === anyway?.code) this.overrules.value = anyway.name;
      await this.#keep(false);
      return null;
    } finally { this.busy.value = false; this.#creating = null; }
  }

  async became(): Promise<Key | null> {
    const { by, made } = this.data.creates!, outcome = await this.#ports.stay.became(by, this.key);
    if (outcome.is === "done") {
      await this.drop();
      return (made as (out: unknown) => Key)(outcome.out);
    }
    if (outcome.is === "uncertain") {
      const existing = this.#findExisting();
      if (existing) {
        await this.drop();
        return existing;
      }
      await this.#keep(false);
    }
    return null;
  }

  #findExisting(): Key | null {
    const home = this.#home, titleField = Object.entries(this.data.fields).find(([, field]) => field.in === "title")?.[0], title = this.title.trim();
    if (!home || !titleField || !title) return null;
    const blankRow = this.#ports.stay.get(blanks, this.key), since = blankRow?.$.made.at;
    let best: { readonly key: Key; readonly at: string } | null = null;
    for (const row of this.#ports.stay.all(home.of)) {
      if (!samePerson(row.$.made, this.stay.me)) continue;
      if (since && row.$.made.at && row.$.made.at < since) continue;
      if (String((row as Readonly<Record<string, unknown>>)[titleField] ?? "").trim() !== title) continue;
      const at = row.$.made.at ?? "";
      if (!best || at >= best.at) best = { key: row.key, at };
    }
    return best?.key ?? null;
  }

  get writing(): boolean { return !this.busy.peek() && (!!this.fields?.writing || this.touched && (this.#pending > 0 || this.#full)); }
  unsavedText(): string {
    const values = [...Object.values(this.values.peek()), ...Array.from(this.fields?.entries.peek().values() ?? [], draft => draft.text)];
    return [...new Set(values.filter((value): value is string => typeof value === "string" && !!value.trim()))].join("\n\n");
  }
  async keeps(): Promise<boolean> {
    const fields = await this.fields?.settle();
    await this.#keep(false);
    return !this.#full && fields !== "only here";
  }
  keep(): Promise<unknown> { return this.#keep(false); }
  async drop(onlySeen = false): Promise<void> {
    this.#dropped = true;
    this.#dirty = false;
    const expected = onlySeen && this.fields ? this.fields.revisions() : undefined;
    await this.#remove();
    await clearItemDrafts(this.#ports.stay, this.key, expected);
  }

  async leave(): Promise<"kept" | "only here" | "empty" | "made"> {
    if (await this.#creating) { this.#end.abort(); return "made"; }
    const fields = await this.fields?.settle();
    const pending = this.#dirty || this.#full;
    this.#dirty = false;
    if (pending && this.touched) await this.#keep(false);
    await this.#saving;
    if (!this.touched && this.#kept) await this.drop(true);
    this.#end.abort();
    return !this.touched ? "empty" : this.#full || fields === "only here" ? "only here" : this.#kept ? "kept" : "empty";
  }

  #pump(): void {
    if (this.#pumping || this.#dropped || this.#creating) return;
    this.#pumping = true;
    void (async () => {
      try {
        while (this.#dirty && !this.#dropped && !this.#creating) {
          this.#dirty = false;
          if (this.touched) await this.#keep(false);
          else if (this.#kept) await this.#remove();
        }
      } finally {
        this.#pumping = false;
        if (this.#dirty && !this.#dropped && !this.#creating) this.#pump();
      }
    })();
  }
  #remove(): Promise<unknown> {
    const seen = this.#pending;
    return this.#saving = this.#saving.then(async () => {
      this.#full = false;
      const row = this.#ports.stay.get(blanks, this.key), { me, workspace } = this.stay;
      this.#kept = false;
      if (row && sameDraft(row, me, workspace.name)) await this.#ports.stay.call(dropBlank, { blank: this.key }, { expect: row.$.revision });
      if (this.#pending === seen) this.#pending = 0;
    });
  }
  #keep(sent: boolean): Promise<unknown> {
    this.#dirty = false;
    const seen = this.#pending;
    const input = { blank: this.key, by: this.data.creates!.by.id, values: JSON.parse(JSON.stringify(this.values.peek())), sent };
    return this.#saving = this.#saving.then(async () => {
      await this.#ports.stay.call(keepBlank, input);
      this.#kept = true;
      this.#full = false;
      if (this.#pending === seen) this.#pending = 0;
    }).catch(error => { this.#full = true; this.#ports.report(error); });
  }
}

import { blockDrafts, dropDraft, keepDraft, type Attempt, type BlockDraft, type Bound, type DraftKey, type FormDraft } from "../../contracts/component.ts";
import { digest, files, same, type Caller, type Context, type FileChange, type Rec, type Stop } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find, spanOf, type Place } from "../../shared/markdown/place.ts";
import type { Block, MarkdownTree } from "../../shared/markdown/tree.ts";

type Typed = Readonly<Record<string, string>>;
type Spot = FormDraft["spot"];
type Row = Rec<typeof blockDrafts>;
/** One form in its note as it stands now, with its place and that of the table which it fills. */
export interface FormPlace { readonly note: string; readonly tree: MarkdownTree; readonly block: Block; readonly at: string; readonly table: string | null; readonly bound: Bound }

const KEPT_DAYS = 30, DAY = 86_400_000, WRITES = "drafts";

/** The blocks of this kind that a place can mean now; more than one where nobody can tell them apart. A `strict` one still says the very same. */
function meant(tree: MarkdownTree, place: string, kind: "code" | "table", strict = false): readonly Block[] {
  const found = find(tree, `file:here${place}` as Place), spots = "at" in found ? (strict && found.state !== "same" ? [] : [found.at]) : found.state === "unsure" ? found.candidates : [], spans = spots.map(spot => spanOf(tree, spot));
  return spans.length ? [...tree.blocks()].filter(block => {
    const own = block.kind === kind ? tree.locate(block) : null;
    return own && spans.some(at => at.from >= own.from && at.to <= own.to);
  }) : [];
}

/**
 * Half-filled forms on this device. A draft belongs to one form, one table and one set of questions, and is found again where the lines still say the same.
 * Words that have lost their form are offered to one like it, never put in. All writes go one after the other, by the module's own voice.
 */
export class Drafts {
  readonly #context: Context;
  /** Typed and not on the device yet, by the drawing into which it was typed. */
  readonly #typed = new Map<DraftKey, { readonly spot: Spot; readonly values: Typed }>();
  readonly #first = new WeakMap<object, DraftKey>();
  /** Drafts that are gone, with their last words: a drawing that still names one is an old one. */
  readonly #over = new Map<DraftKey, Typed>();
  readonly #after = new Map<DraftKey, DraftKey>();
  /** Drafts of which a press is under way, with the words that it took. */
  readonly #held = new Map<DraftKey, Typed>();
  readonly #hearers = new Set<() => void>();
  constructor(context: Context) { this.#context = context; }

  get all(): readonly Row[] { return [...this.#context.own.all(blockDrafts)]; }
  get(id: DraftKey): Row | undefined { return this.#context.own.get(blockDrafts, id); }
  /** Something else than typing has changed a draft. */
  heard(tell: () => void): Stop { this.#hearers.add(tell); return () => { this.#hearers.delete(tell); }; }

  /** The draft of a form as it is drawn. `owner` is what lives as long as this drawing of the block. */
  at(owner: object, { note, tree, block, at, table, bound }: FormPlace): FormDraft {
    const asks = digest(JSON.stringify([bound.act.does, bound.asked.map(({ name, as }) => [name, as])])), spot: Spot = { note, asks, block: at, table };
    const { mine, lost } = this.#found(spot, tree, block), id = mine?.key ?? this.#fresh(owner);
    const draft: BlockDraft = {
      id, values: this.#typed.get(id)?.values ?? mine?.values ?? {}, state: mine?.sent?.asked ? "uncertain" : mine?.sent || this.#held.has(id) ? "sending" : "typing",
      ...(lost && { lost: { id: lost.key, values: lost.values } }),
    };
    return { id, spot, draft, keep: values => this.#keep(id, spot, values), drop: one => { void this.drop(one as DraftKey); } };
  }
  #found({ note, asks, table }: Spot, tree: MarkdownTree, here: Block): { readonly mine?: Row; readonly lost?: Row } {
    const vault = this.#context.has(files) ? this.#context.use(files) : null, rows = this.all.filter(row => row.note === note || vault && !vault.get(row.note)).sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
    if (!rows.length) return {};
    const target = table === null ? undefined : meant(tree, table, "table")[0], near: Row[] = [], own: Row[] = [];
    for (const row of rows) {
      const forms = row.block ? meant(tree, row.block, "code", true) : [], tables = row.table ? meant(tree, row.table, "table") : [], isHere = forms.includes(here);
      const fills = !tables.length || !!target && tables.includes(target);
      if (isHere && row.note === note && row.asks === asks && fills && (forms.length === 1 || tables.length === 1)) own.push(row);
      else if ((isHere || forms.length !== 1) && (isHere || row.asks === asks || !!target && tables.includes(target))) near.push(row);
    }
    const mine = own.find(row => row.sent || this.#held.has(row.key)) ?? near.find(row => row.sent) ?? own[0], lost = mine ? undefined : near[0];
    return { ...(mine && { mine }), ...(lost && { lost }) };
  }

  #new(): DraftKey { return `form:${crypto.randomUUID()}` as DraftKey; }
  #fresh(owner: object): DraftKey {
    let id = this.#first.get(owner);
    if (!id || this.#over.has(id)) this.#first.set(owner, id = this.#new());
    return id;
  }
  /** Where the words go that are typed into a drawing whose own draft is on its way or done. */
  #following(id: DraftKey): DraftKey {
    const next = this.#after.get(id) ?? this.#new();
    this.#after.set(id, next);
    return next;
  }
  #open(id: DraftKey): DraftKey {
    while (this.#over.has(id) || this.get(id)?.sent) id = this.#following(id);
    return id;
  }

  /** The next write goes when the last has answered, with the latest words. */
  #keep(id: DraftKey, spot: Spot, values: Typed): void {
    const held = this.#held.get(id);
    if (held && same(held, values)) return;
    this.#typed.set(held ? this.#following(id) : id, { spot, values });
    this.#context.work.once(WRITES, "now", own => this.#flush(own), this.#context.own);
  }
  /** From the press on, what is typed is no longer what was sent. The words that the press took are kept whatever comes of it. */
  hold({ id, spot }: FormDraft, values: Typed): Stop {
    this.#keep(id, spot, values);
    this.#held.set(id, values);
    this.#told();
    return () => { this.#held.delete(id); };
  }
  /** One write after the other; what was typed before it is on the device first. */
  #write<T>(work: (own: Caller) => Promise<T>): Promise<T> {
    return this.#context.work.run({ keys: [WRITES], lane: "now", from: this.#context.own }, async own => { await this.#flush(own); return work(own); });
  }
  async #flush(own: Caller): Promise<void> {
    for (const [id, typed] of this.#typed) {
      const { sent, values } = this.get(id) ?? {}, before = sent ? values : this.#over.get(id);
      if (sent?.asked) this.#after.delete(id);
      if (!before || sent?.asked || !same(before, typed.values)) await this.#put(own, this.#open(id), typed.spot, typed.values, null);
      if (sent?.asked) { await this.#remove(own, id); this.#told(); }
      if (this.#typed.get(id) === typed) this.#typed.delete(id);
    }
  }
  async #put(own: Caller, draft: DraftKey, spot: Pick<Row, "note" | "asks"> & { readonly block?: string | null; readonly table?: string | null }, values: Typed, sent: Attempt | null): Promise<void> {
    await own.call(keepDraft, { draft, note: spot.note, asks: spot.asks, block: spot.block ?? null, table: spot.table ?? null, values, sent });
  }
  async #remove(own: Caller, id: DraftKey): Promise<void> {
    const row = this.get(id);
    if (row) await own.call(dropDraft, { draft: id }, { expect: row.$.revision });
    this.#over.set(id, row?.values ?? this.#over.get(id) ?? {});
  }
  #told(): void { for (const tell of [...this.#hearers]) tell(); }

  /** Marks the attempt before anything is sent. False: another attempt of this form is under way, and there is only one at a time. */
  send({ id, spot }: FormDraft, values: Typed, sent: Attempt): Promise<boolean> {
    return this.#write(async own => {
      const under = this.get(id)?.sent;
      if (this.#over.has(id) || under) return !under || under.key === sent.key;
      await this.#put(own, id, spot, values, sent);
      this.#told();
      return true;
    });
  }
  /** What became of the attempt: `done` clears the draft, `free` leaves the words, unless later ones stand in the form by now, and `ask` waits for the person. */
  settled(id: DraftKey, as: "done" | "free" | "ask"): Promise<void> {
    return this.#write(async own => {
      const row = this.get(id), next = this.#after.get(id);
      if (row && (as === "done" || as === "free" && next && this.get(next))) await this.#remove(own, id);
      else if (row?.sent) await this.#put(own, id, row, row.values, as === "free" ? null : { ...row.sent, asked: true });
      this.#told();
    });
  }
  /** An attempt that had begun is given up: its words move into a draft of their own, or the next press would be the old act again. */
  anew(id: DraftKey): Promise<void> {
    return this.#write(async own => {
      const row = this.get(id);
      if (row) { await this.#put(own, this.#new(), row, row.values, null); await this.#remove(own, id); }
      this.#told();
    });
  }
  drop(id: DraftKey): Promise<void> {
    this.#typed.delete(id);
    return this.#write(async own => { await this.#remove(own, id); this.#told(); });
  }
  /** After an undo the words stand in the form again, unless something new was typed there. */
  restore(spot: Spot, values: Typed): Promise<void> {
    return this.#write(async own => {
      if (!this.all.some(row => row.note === spot.note && row.asks === spot.asks && row.block === spot.block)) await this.#put(own, this.#new(), spot, values, null);
      this.#told();
    });
  }
  /** Drafts go along with their note. */
  moved(moves: FileChange["moved"]): Promise<void> {
    const to = (note: string) => {
      const move = moves.find(({ from, folder }) => note === from || folder && note.startsWith(from + "/"));
      return move ? move.to + note.slice(move.from.length) : note;
    };
    if (!this.all.some(row => to(row.note) !== row.note)) return Promise.resolve();
    return this.#write(async own => {
      for (const row of this.all) if (to(row.note) !== row.note) await this.#put(own, row.key, { ...row, note: to(row.note) }, row.values, row.sent ?? null);
      this.#told();
    });
  }
  /** A draft whose form is gone stays for 30 days after that was seen. `read` gives null for a note that isn't there. */
  async sweep(read: (note: string) => Promise<string | null>): Promise<void> {
    for (const row of this.all) {
      if (this.#context.now() - Date.parse(row.at ?? "") < KEPT_DAYS * DAY) continue;
      const text = row.block ? await read(row.note) : null;
      if (row.block && text !== null && meant(parse(text), row.block, "code", true).length) continue;
      await this.#write(async own => {
        if (this.get(row.key)?.at !== row.at) return;
        if (row.block) await this.#put(own, row.key, { ...row, block: null }, row.values, row.sent ?? null);
        else await this.#remove(own, row.key);
      });
    }
  }
}

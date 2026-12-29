import { blockDrafts, dropDraft, keepDraft, type Attempt, type BlockDraft, type Bound, type DraftKey, type FormDraft } from "../../contracts/component.ts";
import { digest, files, same, type Caller, type Context, type FileChange, type Rec, type Stop } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find, follow, placeOf, read, spanOf, spotOf, type FileKey, type Found, type Place } from "../../shared/markdown/place.ts";
import type { Block, MarkdownTree } from "../../shared/markdown/tree.ts";
import { tableAt } from "./world.ts";

type Typed = Readonly<Record<string, string>>;
type Spot = FormDraft["spot"];
type Row = Rec<typeof blockDrafts>;
/** One form in its note as it stands now. `table` is the place of the table that it fills, in this very text. */
export interface FormPlace { readonly note: string; readonly tree: MarkdownTree; readonly block: Block; readonly table: string | null; readonly bound: Bound }

/** Places are kept without their note; the finder wants one in front. */
const NOTE = "file:here" as FileKey;
const KEPT_DAYS = 30, DAY = 86_400_000, WRITES = "drafts";

type Kind = "code" | "table";
/** What a block of an earlier text is now: the one that it surely is, or those that it could be. `same`: its lines still say the same. */
interface Meant { readonly all: readonly Block[]; readonly sure: boolean; readonly same: boolean }
/** The form and the table of a draft in one text of its note. */
interface Standing { readonly tree: MarkdownTree; readonly code: Meant; readonly table: Meant }
const GONE: Meant = { all: [], sure: false, same: false }, exactly = (block: Block | undefined): Meant => block ? { all: [block], sure: true, same: true } : GONE;

const says = (tree: MarkdownTree, block: Block, kind: Kind) => tree.source(kind === "table" ? block.children[0]! : block);
const alike = (tree: MarkdownTree, kind: Kind, text: string) => [...tree.blocks()].filter(block => block.kind === kind && says(tree, block, kind) === text);
/**
 * Notes made from a template hold several forms that say the same, below tables with the same heads. Among them a draft belongs to the one of its rank, as long as they are as many as before.
 * Words that are only typed may follow so far; nothing that is written may.
 */
const ranked = (all: readonly Block[], rank: number, of: number): Meant => all.length === of ? exactly(all[rank]) : { all, sure: false, same: false };

function meant(tree: MarkdownTree, found: Found, kind: Kind): Meant {
  const spans = ("at" in found ? [found.at] : found.state === "unsure" ? found.candidates : []).map(spot => spanOf(tree, spot));
  const all = !spans.length ? [] : [...tree.blocks()].filter(block => {
    const own = block.kind === kind ? tree.locate(block) : null;
    return own && spans.some(at => at.from >= own.from && at.to <= own.to);
  });
  return { all, sure: "at" in found && all.length === 1, same: found.state === "same" };
}
/** What a block has become in the next text, also where its own lines were changed. */
function followed(before: MarkdownTree, after: MarkdownTree, block: Block, kind: Kind): Meant {
  const now = meant(after, follow(before, after, spotOf([block]), null), kind), text = says(before, block, kind), was = now.sure ? [] : alike(before, kind, text);
  return now.sure || was.length < 2 ? now : ranked(alike(after, kind, text), was.indexOf(block), was.length);
}
/** A place that outlives this text, with the rank behind it where several blocks say the same. */
function keptPlace(tree: MarkdownTree, block: Block, kind: Kind): string {
  const all = alike(tree, kind, says(tree, block, kind)), place = placeOf(tree, NOTE, spotOf([block])).slice(NOTE.length);
  return all.length > 1 ? `${place} ${all.indexOf(block)}/${all.length}` : place;
}
/** Whether two drafts were typed into one form: the same lines at the same rank, whatever was changed around them. */
interface Whose { readonly note: string; readonly asks: string; readonly block?: string | null }
function isSame(one: Whose, two: Whose): boolean {
  const lines = (kept: string | null | undefined) => { const [place, rank] = kept?.split(" ") ?? []; return place && [read(`${NOTE}${place}` as Place)?.first?.key, rank].join(" "); };
  return one.note === two.note && one.asks === two.asks && lines(one.block) !== undefined && lines(one.block) === lines(two.block);
}
/** What a kept place means now. A form that says something else by now is another form; for the table it is enough that it can be the one, since nothing is written here. */
function placed(tree: MarkdownTree, kept: string | null | undefined, kind: Kind): Meant {
  const [place, rank] = kept?.split(" ") ?? [], found = place ? find(tree, `${NOTE}${place}` as Place) : null;
  if (!found || kind === "code" && found.state === "changed") return GONE;
  const now = meant(tree, found, kind), [at, of] = rank?.split("/").map(Number) ?? [];
  return !now.sure && of ? ranked(now.all, at!, of) : now;
}

/**
 * Half-filled forms on this device. A draft belongs to one form, one table and one set of questions. It follows them through what was seen to change, and is found again where the lines still say the same.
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
  /** Where the drafts stood in the text of their note that was seen last. */
  readonly #seen = new Map<DraftKey, Standing>();
  readonly #drawn = new WeakMap<Spot, Standing>();
  readonly #hearers = new Set<() => void>();
  constructor(context: Context) { this.#context = context; }

  get all(): readonly Row[] { return [...this.#context.own.all(blockDrafts)]; }
  get(id: DraftKey): Row | undefined { return this.#context.own.get(blockDrafts, id); }
  /** Something else than typing has changed a draft. */
  heard(tell: () => void): Stop { this.#hearers.add(tell); return () => { this.#hearers.delete(tell); }; }

  /** The draft of a form as it is drawn. `owner` is what lives as long as this drawing of the block. */
  at(owner: object, { note, tree, block, table, bound }: FormPlace): FormDraft {
    const asks = digest(JSON.stringify([bound.act.does, bound.asked.map(({ name, as }) => [name, as])]));
    const target = table ? tableAt(tree, table) ?? undefined : undefined;
    const spot: Spot = { note, asks, block: keptPlace(tree, block, "code"), table: target ? keptPlace(tree, target, "table") : null };
    const { mine, lost } = this.#found(note, asks, tree, block, target), id = mine?.key ?? [...this.#typed].find(([, typed]) => isSame(typed.spot, spot))?.[0] ?? this.#fresh(owner);
    if (mine && mine.asks === asks && (mine.block !== spot.block || (mine.table ?? null) !== spot.table)) this.#context.work.once(`place:${id}`, "soon", () => this.#replace(id, spot));
    const draft: BlockDraft = {
      id, values: this.#typed.get(id)?.values ?? mine?.values ?? {}, state: mine?.sent?.asked ? "uncertain" : mine?.sent || this.#held.has(id) ? "sending" : "typing",
      ...(lost && { lost: { id: lost.key, values: lost.values } }),
    };
    this.#drawn.set(spot, { tree, code: exactly(block), table: exactly(target) });
    return { id, spot, draft, keep: values => this.#keep(id, spot, values), drop: one => this.drop(one as DraftKey) };
  }
  /** Once it was seen in one text, a draft is followed into the next, also where its lines were changed; before that its place is looked up. */
  #standing(row: Row, tree: MarkdownTree): Standing {
    const was = this.#seen.get(row.key);
    if (was?.tree === tree) return was;
    const go = (kind: Kind, place: string | null | undefined) => was?.[kind].sure ? followed(was.tree, tree, was[kind].all[0]!, kind) : placed(tree, place, kind);
    const now = { tree, code: go("code", row.block), table: go("table", row.table) };
    this.#seen.set(row.key, now);
    return now;
  }
  #found(note: string, asks: string, tree: MarkdownTree, here: Block, target: Block | undefined): { readonly mine?: Row; readonly lost?: Row } {
    const vault = this.#context.has(files) ? this.#context.use(files) : null, rows = this.all.filter(row => row.note === note || vault && !vault.get(row.note)).sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
    const near: Row[] = [], own: Row[] = [];
    for (const row of rows) {
      const { code, table } = this.#standing(row, tree), isHere = code.all.includes(here), couldFill = !!target && table.all.includes(target);
      if (isHere && row.note === note && row.asks === asks && (couldFill || !table.all.length) && (code.sure || table.sure)) own.push(row);
      else if (isHere || !(code.sure && code.same) && (row.asks === asks || couldFill)) near.push(row);
    }
    const mine = own.find(row => row.sent || this.#held.has(row.key)) ?? near.find(row => row.sent) ?? own[0], lost = mine ? undefined : near[0];
    return { ...(mine && { mine }), ...(lost && { lost }) };
  }

  #new(): DraftKey { return `form:${crypto.randomUUID()}` as DraftKey; }
  #fresh(owner: object): DraftKey {
    let id = this.#first.get(owner);
    if (id && this.#held.has(id)) return id;
    if (!id || this.#over.has(id) || this.#typed.has(id) || this.get(id)) this.#first.set(owner, id = this.#new());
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
  hold({ id, spot }: FormDraft, values: Typed): Stop | null {
    const latest = this.#typed.get(id)?.values ?? this.get(id)?.values;
    if (latest && !same(latest, values)) { this.#told(); return null; }
    if (!latest) this.#keep(id, spot, values);
    this.#held.set(id, values);
    this.#told();
    return () => { this.#held.delete(id); this.#told(); };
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
  async #put(own: Caller, draft: DraftKey, spot: Pick<Row, "note" | "asks"> & { readonly block?: string | null; readonly table?: string | null }, values: Typed, sent: Attempt | null, standing = this.#drawn.get(spot as Spot)): Promise<void> {
    if (standing && !this.#seen.has(draft)) this.#seen.set(draft, standing);
    await own.call(keepDraft, { draft, note: spot.note, asks: spot.asks, block: spot.block ?? null, table: spot.table ?? null, values, sent });
  }
  /** The place of a draft as it is drawn now, so that it is found again after the app was closed. */
  #replace(id: DraftKey, spot: Spot): Promise<void> {
    return this.#write(async own => {
      const row = this.get(id);
      if (row && (row.block !== spot.block || (row.table ?? null) !== spot.table)) await this.#put(own, id, spot, row.values, row.sent ?? null);
    });
  }
  async #remove(own: Caller, id: DraftKey): Promise<void> {
    this.#seen.delete(id);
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
      if (row) { await this.#put(own, this.#new(), row, row.values, null, this.#seen.get(id)); await this.#remove(own, id); }
      this.#told();
    });
  }
  /** Gives the way back, or null where the same words stand in another draft of this note. */
  drop(id: DraftKey): Promise<(() => Promise<void>) | null> {
    this.#typed.delete(id);
    return this.#write(async own => {
      const row = this.get(id), standing = this.#seen.get(id), words = Object.values(row?.values ?? {}).filter(value => value.trim());
      await this.#remove(own, id);
      this.#told();
      if (!row || !words.length || this.all.some(other => other.note === row.note && words.every(word => Object.values(other.values).includes(word)))) return null;
      return () => this.#write(async own => { await this.#put(own, this.#new(), row, row.values, row.sent ?? null, standing); this.#told(); });
    });
  }
  /** After an undo the words stand in the form again, unless something new was typed there. */
  restore(spot: Spot, values: Typed): Promise<void> {
    return this.#write(async own => {
      if (!this.all.some(row => isSame(row, spot))) await this.#put(own, this.#new(), spot, values, null);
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
      if (!/\.md$/i.test(row.note) && this.#context.has(files) && this.#context.use(files).get(row.note)) continue;
      const text = row.block ? await read(row.note) : null;
      if (text !== null && placed(parse(text), row.block, "code").all.length) continue;
      await this.#write(async own => {
        if (this.get(row.key)?.at !== row.at) return;
        if (row.block) await this.#put(own, row.key, { ...row, block: null }, row.values, row.sent ?? null);
        else await this.#remove(own, row.key);
      });
    }
  }
}

import { limits, noteChanges, type Happened } from "../../contracts/activity.ts";
import { places } from "../../contracts/access.ts";
import { comments, openThread, threads, type CommentKey, type ThreadKey } from "../../contracts/comment.ts";
import { act, items, openItem, type Act, type ItemData } from "../../contracts/detail.ts";
import { canRegisterPath, excludedFolders, fileRegister, pagePrivacy, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import type { About, AnyCollection, Context, Event, Eye, Key, Look, Stamp, Stay } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { creditedPerson } from "../../shared/record-credit.ts";
import { shortLine } from "../../shared/whole-text.ts";

export type Row = Readonly<Record<string, unknown>> & { readonly $: About };
type Seen = Pick<Look, "nameOf"> & { get(of: AnyCollection, key: string): Row | undefined };
/** What a line is about, whoever tells of it. */
type Thing = Pick<Happened, "item" | "part" | "path" | "title" | "under" | "place" | "private">;

const PARENTS = 40;
/** Whoever has written a commit and is nobody whom Orbit knows stands as this and the name that he gave Git. */
export const GIT = "git:";
const kindOf = (key: string) => key.slice(0, key.indexOf(":"));
const prefixOf = (of: AnyCollection): string => Object.values(of.key ?? {})[0]?.prefix ?? "";
const short = (words: string) => shortLine(words, limits.title);
const noteTitle = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
const folder = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const isNote = (path: string): boolean => /\.md$/i.test(path);
/** The line of a note, whoever tells of it. */
export const noteLine = (path: string, is: keyof typeof noteChanges, more: Pick<Happened, "line" | "at" | "by" | "from" | "concerns" | "fresh" | "private"> & Partial<Happened>): Happened => ({
  event: `document.${is}`, says: noteChanges[is], item: null, part: null, path, title: short(noteTitle(path)), under: short(folder(path)) || null, place: folder(path), times: 1, first: null, ...more,
});
const holds = (value: unknown, id: string): boolean => value === id || typeof value === "object" && value !== null && Object.entries(value).some(([key, one]) => key === id || holds(one, id));

/** The items that modules have declared, with the comments on them: what is called what, where it belongs and whom it concerns. */
export class Things {
  readonly #context: Context;
  #kinds: ReadonlyMap<string, ItemData> = new Map();
  #identity: { readonly code: IdentityReads | undefined; load(): Promise<IdentityReads> } | undefined;
  #register: { readonly code: FileRegister | undefined; load(): Promise<FileRegister> } | undefined;
  #mine: ReadonlySet<string>;
  events: ReadonlyMap<string, Event> = new Map();

  constructor(context: Context) {
    this.#context = context;
    this.#mine = new Set([context.me]);
    context.items(items, all => { this.#kinds = new Map(all.map(one => [one.data.kind, one.data])); });
    context.items(identityReads, all => { this.#identity = all[0]; });
    context.items(fileRegister, all => { this.#register = all[0]; });
    context.modules(all => { this.events = new Map(all.flatMap(({ of }) => (of.events ?? []).map(one => [one.id, one]))); });
  }

  /** Whose IDs are the person's own and which notes are private is known before the first line is made. */
  async ready(): Promise<this> {
    const [identity] = await Promise.all([this.#identity && (this.#identity.code ?? this.#identity.load()), this.#register && (this.#register.code ?? this.#register.load())]);
    this.#mine = new Set([this.#context.me, ...identity?.mine() ?? []]);
    return this;
  }

  /** What has a name of its own is told of, and the comments on it. The rest are records behind the scenes, such as the tabs of another device. */
  tells({ of }: Event): boolean { return of === comments || of === threads || of.shownAs !== undefined; }
  isMine(person: string): boolean { return this.#mine.has(person); }
  knows(person: string): boolean { return this.isMine(person) || (this.#identity?.code?.byline({ by: { person }, device: null }).person ?? null) !== null; }
  /** Files that Orbit keeps for itself and folders that somebody has left out are told of nowhere. */
  tellsOf(path: string): boolean { return this.tellsOfEach()(path); }
  /** The rule of `tellsOf` for many paths in a row, such as a sync that brings thousands of files: the folders left out are read once. */
  tellsOfEach(): (path: string) => boolean {
    const left = this.#context.setting(excludedFolders);
    return path => canRegisterPath(path) && !left.some(name => path.startsWith(`${name}/`));
  }
  get register() { return this.#register?.code; }
  /** How far a note may be told of: as the register says, or by its folder alone while there is none. */
  scope(path: string, look: Look): ReturnType<typeof pagePrivacy> { return this.#register?.code?.privacy(path, look) ?? pagePrivacy(this.#context.workspace, path); }
  /** Where the file lies, or lay last, that somebody asks for by its key. */
  pathOf(key: string, look: Look): string | null {
    const file = kindOf(key) === "file" ? this.#register?.code?.about(key as FileKey, look) : undefined;
    return file && file.is !== "unknown" ? file.path : null;
  }
  /** Alone there is nobody else: what another ID has done here was done on another device of the same person. In a team what nobody has proven is nobody’s. */
  by(stamp: Stamp): Happened["by"] {
    const { me, workspace: { kind: workspace } } = this.#context, author = authorOf(stamp);
    const person = creditedPerson(stamp, { workspace, private: this.#context.isPrivateAct(stamp.act), identity: this.#identity?.code });
    return author && person ? { person: workspace === "solo" || this.isMine(person) ? me : person, agent: author.agent?.id ?? null } : null;
  }
  #isOwn(by: Happened["by"]): boolean { return by !== null && !by.agent && this.isMine(by.person); }

  /** Under which project an item stands, by way of everything that it is a part of. */
  #project(look: Seen, row: Row): string | null {
    const kind = kindOf(String(Object.values(row)[0])), fields = this.#kinds.get(kind)?.fields ?? {}, way = Object.keys(fields).filter(name => fields[name]!.in === "path");
    for (let at: Row | undefined = row, left = PARENTS; at && left; left--) {
      const keys = way.map(name => at![name]).filter((key): key is string => typeof key === "string"), above = keys.find(key => kindOf(key) !== kind);
      if (above) return above;
      at = this.#row(look, keys[0]);
    }
    return null;
  }
  #named(look: Seen, key: string | null): string | null { const name = key && look.nameOf(key); return name && name !== key ? name : null; }

  /** Where something stands: the note itself, or the item with its project. */
  #home(look: Seen, on: string): Pick<Thing, "path" | "under" | "place"> {
    const name = this.#named(look, on);
    if (kindOf(on) === "file") return { path: name, under: name && short(noteTitle(name)), place: name && folder(name) };
    const row = this.#row(look, on);
    return { path: null, under: name && short(name), place: row ? this.#project(look, row) : null };
  }

  /** `row` is what the record holds, or held before it was deleted; `gone` says so. */
  thing(look: Seen, of: AnyCollection, key: string, row: Row | undefined, gone: boolean): Thing {
    if (of === comments || of === threads) {
      const id = (of === threads ? key : row?.["thread"] ?? null) as ThreadKey | null, thread = of === threads ? row : id ? look.get(threads, id) : undefined, on = thread?.["on"];
      const said = of === comments && !gone ? (row?.["said"] as { readonly text?: string } | undefined)?.text : undefined, home = typeof on === "string" ? this.#home(look, on) : { path: null, under: null, place: null };
      return { ...home, item: id, part: of === comments && !gone ? key as Key : null, title: short(said ?? "") || home.under || "", under: said ? home.under : null, private: Boolean(row?.$.private || thread?.$.private) };
    }
    if (of === places && row) {
      const path = this.#named(look, row["note"] as string | null) ?? row["path"] as string;
      return { item: null, part: null, path, title: short(path), under: short(folder(path)) || null, place: path, private: row.$.private };
    }
    const name = row?.[String(of.shownAs)], file = typeof name === "string" && kindOf(name) === "file" ? this.#named(look, name) : null;
    const base = { item: key as Key, part: null, private: Boolean(row?.$.private) };
    if (file) return { ...base, path: file, title: short(noteTitle(file)), under: short(folder(file)) || null, place: folder(file) };
    const project = row ? this.#project(look, row) : null, under = this.#named(look, project);
    return { ...base, path: null, title: typeof name === "string" && kindOf(name) !== "file" ? short(name) : "", under: under && short(under), place: project };
  }

  #row(look: Seen, key: unknown): Row | undefined {
    const of = typeof key === "string" ? [...this.events.values()].find(event => prefixOf(event.of) === kindOf(key))?.of : undefined;
    return of && look.get(of, key as string);
  }
  /** Somebody else or an agent did it to something that he made or that names him; a comment also concerns whoever has the thread or the item under it. */
  concerns(look: Seen, of: AnyCollection, row: Row | undefined, by: Happened["by"]): boolean {
    if (!row || !by || this.#isOwn(by)) return false;
    const thread = of === comments ? this.#row(look, row["thread"]) : of === threads ? row : undefined;
    return [row, thread, thread && this.#row(look, thread["on"])].some(one => one && (this.#isOwn(this.by(one.$.made)) || [...this.#mine].some(id => holds({ ...one, $: null }, id))));
  }
}
/** A comment opens where it stands in its thread, everything else as the item that it is. */
export const opens = ({ item, part }: Pick<Happened, "item" | "part">): Act | null => !item ? null
  : kindOf(item) === "thread" ? act(openThread, { thread: item as ThreadKey, ...part && { comment: part as CommentKey } }, []) : act(openItem, { item }, []);
const isRow = (one: unknown): one is Row => typeof one === "object" && one !== null && "$" in one;
export const rowOf = (one: unknown): Row | undefined => isRow(one) ? one : undefined;
export const seeing = (look: Eye | Stay): Seen => ({ nameOf: key => look.nameOf(key), get: (of, key) => rowOf(look.get(of, key)) });

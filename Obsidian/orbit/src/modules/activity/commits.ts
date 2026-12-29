import type { Ask, Found, Happened, HappenedSource, noteChanges } from "../../contracts/activity.ts";
import { personOfLogin } from "../../contracts/identity.ts";
import { vaultHistory, type VaultCommit, type VaultHistory } from "../../contracts/services.ts";
import { digest, Refusal, type Context, type Eye, type Name } from "../../kernel/index.ts";
import { inOrder, type Spot } from "./merge.ts";
import { elsewhere, inDays, ofNotes, span } from "./notes.ts";
import { GIT, isNote, noteLine, type Things } from "./things.ts";

type Author = VaultCommit["author"];
/** One note in one commit. `path` is where it lies today, `lay` where it lay then. */
interface Line extends Spot { readonly is: keyof typeof noteChanges; readonly path: string; readonly lay: string; readonly moved: boolean; readonly who: Who; readonly texts: readonly [before: string, after: string] | null }
interface Who { readonly person: string; readonly own: boolean }

/** So many commits at a time, and so often before the other sources get their turn. */
const CHUNK = 100, CHUNKS = 5;
/** Nobody has read on for so long: the program that gives the commits ends. */
const REST = 30_000, ALARM = "activity.commits";
/** Work that comes in may have been written up to so long before. */
const WAY = 7 * 86_400_000;
/** The first place of a moment: every line of that moment stands behind it. */
const above = (at: string): Spot => ({ at, line: "\uffff" });
/** What the engine calls what went wrong; its class lives in the platform, which a module doesn't import. */
const kindOf = (error: unknown): string | null => {
  if (!(error instanceof Error) || error.name !== "GitError") return null;
  const { kind } = error as Error & { readonly kind?: unknown };
  return typeof kind === "string" ? kind : null;
};
/** Where Git isn't set up at all. */
const NOT_SET_UP = new Set(["not-repository", "subfolder", "no-git", "too-old"]);
/** What a person is told instead of what the engine says. */
const unread: Readonly<Record<string, Name>> = {
  "not-repository": { zh: "这个仓库文件夹不是 Git 仓库", en: "The folder of this vault isn't a Git repository" },
  subfolder: { zh: "这个仓库位于更大的 Git 仓库内", en: "This vault is inside a larger Git repository" },
  "no-git": { zh: "找不到可用的 Git 程序", en: "No usable Git program was found" },
  "too-old": { zh: "Git 版本太旧", en: "Git is too old" },
  damaged: { zh: "这个 Git 仓库有损坏或缺少的对象", en: "This Git repository has damaged or missing objects" },
  ownership: { zh: "这个文件夹属于另一个系统账号，Git 不信任它", en: "The folder belongs to another account, so Git doesn't trust it" },
  locked: { zh: "另一个程序正在使用这个仓库", en: "Another program is using this repository" },
  "no-space": { zh: "磁盘空间不足", en: "The disk is full" },
};
const UNREAD: Name = { zh: "读取 Git 历史时出了问题", en: "Something went wrong while reading the history of Git" };
const decoder = new TextDecoder();
const body = (bytes: Uint8Array | null): string => bytes ? decoder.decode(bytes).replace(/\r\n?/g, "\n").replace(/^\uFEFF?---\n[\s\S]*?\n---[ \t]*(?:\n|$)/, "").trim() : "";

/** The commits below one head, read as far down as somebody has asked. */
class Reading {
  readonly head: string;
  readonly lines: Line[] = [];
  /** Down to this moment everything is known. A commit may carry a later one than those that build upon it; it then stands here, so that none is lost between two pages. */
  low: string | null = null;
  done = false;
  failed: { readonly error: unknown } | null = null;
  readonly #git: VaultHistory;
  readonly #tells: (path: string) => boolean;
  readonly #whose: (author: Author, writer: Author | null) => Who;
  readonly #stop = new AbortController();
  /** Where the notes of older commits lie today. */
  readonly #names = new Map<string, string>();
  #commits: AsyncIterator<VaultCommit> | undefined;
  /** As whom Git writes on this computer. */
  #writer: Author | null = null;
  #turn: Promise<unknown> = Promise.resolve();

  constructor(head: string, git: VaultHistory, tells: (path: string) => boolean, whose: (author: Author, writer: Author | null) => Who) { this.head = head; this.#git = git; this.#tells = tells; this.#whose = whose; }

  /** One after the other: two questions at once would take the commits away from each other. */
  until(enough: () => boolean): Promise<void> {
    const turn = this.#turn.then(async () => {
      if (this.failed) throw this.failed.error;
      try {
        while (!this.done && !enough()) {
          if (!this.#commits) { this.#writer = await this.#git.self(this.#stop.signal); this.#commits = this.#git.commits(this.head, null, this.#stop.signal)[Symbol.asyncIterator](); }
          for (let n = 0; n < CHUNK && !this.done; n++) {
            const next = await this.#commits.next();
            if (next.done) this.done = true; else this.#add(next.value);
          }
        }
      } catch (error) { this.failed = { error }; throw error; }
    });
    this.#turn = turn.catch(() => undefined);
    return turn;
  }
  #add({ id, at: when, author, changes }: VaultCommit): void {
    const wrote = new Date(when).toISOString(), at = this.low !== null && wrote > this.low ? this.low : wrote, who = this.#whose(author, this.#writer);
    this.low = at;
    const today = changes.map(({ path }) => this.#names.get(path) ?? path);
    for (const [n, { path, was, before, after }] of changes.entries()) {
      const now = today[n]!;
      if (before === after && was === null) continue;
      if (isNote(path) && this.#tells(now)) this.lines.push({
        at, line: `git/${id}/${digest(path)}`, path: now, lay: path, who, moved: was !== null, texts: before && after && before !== after ? [before, after] : null,
        is: after === null ? "deleted" : before === null ? "created" : before === after ? "moved" : "changed",
      });
    }
    // What lay here before this commit was another note, unless it only changed.
    for (const { path, was, before } of changes) if (was !== null || before === null) this.#names.delete(path);
    for (const [n, { was }] of changes.entries()) if (was !== null) this.#names.set(was, today[n]!);
  }
  end(): void { this.done = true; this.#stop.abort(); void this.#commits?.return?.(); }
}

/**
 * What Git knows of the notes: in a team what the others did, and for everybody what is older than the record of this device. It is read while somebody looks, only as far as he reads, and never by what runs by itself.
 * In a team it also tells of what came in from elsewhere and no commit explains, such as an edit that a phone has sent by Obsidian Sync.
 */
export class Commits implements HappenedSource {
  readonly #context: Context;
  readonly #things: Things;
  #reading: Reading | null = null;

  constructor(context: Context, things: Things) {
    this.#context = context;
    this.#things = things;
    context.defer(() => { context.work.forget(ALARM); this.#end(); });
  }

  #end(): void { this.#reading?.end(); this.#reading = null; }
  /** His own by the address under which Git writes here or by the one that GitHub gave him; the others by the login in that address where Orbit knows it, or else by the name as it is written. */
  readonly #whose = ({ name, email }: Author, writer: Author | null): Who => {
    const login = /^(?:\d+\+)?([^@+]+)@users\.noreply\.github\.com$/i.exec(email.trim())?.[1], person = login && personOfLogin(login);
    if (writer && email.toLowerCase() === writer.email.toLowerCase() || person && this.#things.isMine(person)) return { person: this.#context.me, own: true };
    return { person: person && this.#things.knows(person) ? person : GIT + [...(name.trim() || email.trim() || "?")].slice(0, 80 - GIT.length).join(""), own: false };
  };

  async read(look: Eye, ask: Ask): Promise<Found> {
    const { before, until } = ask, none: Found = { lines: [], end: true, since: null }, context = this.#context, things = this.#things;
    const team = context.workspace.kind === "team", { began } = span(look), only = ask.record && things.pathOf(ask.record, look);
    if (!ask.git || !context.has(vaultHistory) || ask.record && !only) return none;
    // Alone everything since then stands in the record of this device, so Git is asked by nobody but who reads further back.
    if (!team && began && (!before || before.at > began)) return { ...none, end: until !== null && until >= began, reached: above(began) };
    try { return await this.#from(look, ask); }
    catch (error) {
      this.#end();
      if (look.signal.aborted || error instanceof Refusal) throw error;
      const kind = kindOf(error);
      // Alone nobody has to keep Git: where it isn't set up there is nothing older to tell, as where the service isn't there at all.
      if (!team && kind !== null && NOT_SET_UP.has(kind)) return none;
      throw new Refusal("unread", (kind === null ? undefined : unread[kind]) ?? UNREAD);
    }
  }

  async #from(look: Eye, ask: Ask): Promise<Found> {
    const { before, until, visit, most } = ask, none: Found = { lines: [], end: true, since: null }, context = this.#context, things = this.#things;
    const team = context.workspace.kind === "team", { began } = span(look), only = ask.record && things.pathOf(ask.record, look);
    const git = context.use(vaultHistory), head = await git.head(look.signal), days = team ? inDays(things, look, ask, elsewhere, only) : none;
    if (head === null) { this.#end(); return { ...days, since: began }; }
    if (this.#reading?.head !== head || this.#reading.failed) { this.#end(); this.#reading = new Reading(head, git, path => things.tellsOf(path), this.#whose); }
    const reading = this.#reading!;
    context.work.after(REST, ALARM, async () => { this.#end(); });

    // What the person himself has done since the record of this device began stands in it already.
    const tells = (one: Line) => team && !one.who.own || !began || one.at < began;
    const wanted = (one: Line) => (!before || inOrder(before, one) < 0) && (!until || one.at >= until) && (reading.done || one.at > reading.low!) && (!only || one.path === only) && tells(one)
      && (!look.by.agent || things.scope(one.path, look) === "shared" && things.scope(one.lay, look) === "shared");
    const passed = (at: string) => reading.low !== null && reading.low < at;
    let chunks = CHUNKS;
    await reading.until(() => until !== null && passed(until) || reading.lines.filter(wanted).length >= most || (!before || passed(before.at)) && chunks-- <= 0);
    const found = reading.lines.filter(wanted), ends = [...reading.done || until !== null && passed(until) ? [] : [above(reading.low!)], ...days.reached ? [days.reached] : []].sort(inOrder);
    let edge = ends[0] ?? null;
    const known = (one: Spot) => !edge || inOrder(one, edge) < 0 || one.at === edge.at && one.line === edge.line, came = days.lines.filter(known);
    if (came.length) { const deepest = new Date(Math.min(...came.map(one => Date.parse(one.first ?? one.at))) - WAY).toISOString(); await reading.until(() => passed(deepest)); }
    const commits = Map.groupBy(reading.lines, one => one.path), notes = ofNotes(look);
    const within = (at: string, first: string, last: string) => at <= last && Date.parse(at) >= Date.parse(first) - WAY;
    // What came in is told by its commit. Where that is one of his own that isn’t told, it came from another device of his.
    const left = came.flatMap((one): Happened[] => {
      const by = commits.get(one.path!)?.filter(({ at }) => within(at, one.first ?? one.at, one.at)) ?? [];
      return by.some(tells) ? [] : by.length ? [{ ...one, by: { person: context.me, agent: null }, from: "mine" }] : [one];
    });
    const all = [...found.filter(known), ...left].sort(inOrder), some = all.slice(0, most);
    if (some.length < all.length) edge = some.at(-1)!;

    const same = await this.#unchanged(git, look, some.filter((one): one is Line => "who" in one));
    const lines = some.flatMap((one): Happened[] => {
      if (!("who" in one)) return [one];
      if (same.has(one) && !one.moved) return [];
      const { at, line, path, who } = one, arrival = notes.came.get(path)?.find(({ first, last }) => within(at, first ?? last, last)), others = team && !who.own;
      if (!team && arrival) return [];
      return [noteLine(path, same.has(one) ? "moved" : one.is, {
        at, line, by: team || who.own ? { person: who.person, agent: null } : null, from: others ? "others" : arrival ? "mine" : "outside", private: things.scope(path, look) === "private",
        concerns: others && notes.made.has(path), fresh: Boolean(visit && (arrival ? arrival.arrived > visit.at : others && at > visit.at)),
      })];
    });
    return { lines, end: !edge, since: null, ...edge && { reached: { at: edge.at, line: edge.line } } };
  }

  /** Those in which only the properties differ. All texts of a page are asked for at once. */
  async #unchanged(git: VaultHistory, look: Eye, lines: readonly Line[]): Promise<ReadonlySet<Line>> {
    const changed = lines.filter(one => one.texts), ids = changed.flatMap(one => one.texts!), texts: string[] = [];
    if (ids.length) for await (const one of git.contents(ids, look.signal)) texts.push(body(one));
    return new Set(changed.filter((_, n) => texts[2 * n] === texts[2 * n + 1]));
  }
}

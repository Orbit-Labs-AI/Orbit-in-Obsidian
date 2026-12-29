import { noteChanges, noteDays, type Found, type Happened, type HappenedSource } from "../../contracts/activity.ts";
import { canRegisterPath, excludedFolders, fileRegister, pagePrivacy, type FileRegister } from "../../contracts/document.ts";
import { vaultHistory, type VaultCommit } from "../../contracts/services.ts";
import type { Context } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { inOrder } from "./merge.ts";
import { folder, noteTitle, short } from "./things.ts";

type Line = Pick<Happened, "at" | "line"> & { readonly is: keyof typeof noteChanges; readonly path: string; readonly author: string; readonly texts: readonly [before: string, after: string] | null };

/** Nobody has read on for so long: the program that gives the commits ends. */
const REST = 30_000, ALARM = "activity.commits";
const text = new TextDecoder();
const body = (bytes: Uint8Array | null): string => bytes ? text.decode(bytes).replace(/\r\n?/g, "\n").replace(/^\uFEFF?---\n[\s\S]*?\n---[ \t]*(?:\n|$)/, "").trim() : "";

/** The commits of one head, read as far as somebody has asked. */
class Reading {
  readonly head: string;
  readonly #commits: AsyncIterator<VaultCommit>;
  readonly #stop = new AbortController();
  readonly #tells: (path: string) => boolean;
  readonly lines: Line[] = [];
  /** Down to this moment everything is known. A commit may carry a later one than those that follow upon it; it then stands here, so that none is lost between two pages. */
  low: string | null = null;
  done = false;
  #turn: Promise<unknown> = Promise.resolve();

  constructor(head: string, commits: (signal: AbortSignal) => AsyncIterable<VaultCommit>, tells: (path: string) => boolean) { this.head = head; this.#commits = commits(this.#stop.signal)[Symbol.asyncIterator](); this.#tells = tells; }

  /** One after the other: two readers of one page would take the commits away from each other. */
  async until(enough: () => boolean): Promise<void> {
    const mine = this.#turn.then(async () => {
      while (!this.done && !enough()) {
        const { value, done } = await this.#commits.next();
        if (done) { this.done = true; break; }
        this.#add(value);
      }
    });
    this.#turn = mine.catch(() => { this.done = true; });
    await mine;
  }
  #add({ id, at: when, author, changes }: VaultCommit): void {
    const wrote = new Date(when).toISOString(), at = this.low !== null && wrote > this.low ? this.low : wrote;
    this.low = at;
    for (const { path, was, before, after } of changes) if (this.#tells(path)) this.lines.push({
      at, line: `git/${id}/${path}`.slice(0, 300), path, author: author.name,
      is: after === null ? "deleted" : before === null ? "created" : before === after ? "moved" : "changed", texts: before && after && before !== after ? [before, after] : null,
    });
  }
  end(): void { this.done = true; this.#stop.abort(); void this.#commits.return?.(); }
}

/** What Git knows of the notes: in a team what others did, and for everybody what is older than the record of this device. No program starts before somebody looks. */
export const commitsSource = (context: Context): HappenedSource => {
  let register: { readonly code: FileRegister | undefined; load(): Promise<FileRegister> } | undefined, reading: Reading | null = null;
  const end = () => { reading?.end(); reading = null; };
  context.items(fileRegister, all => { register = all[0]; });
  context.defer(() => { context.work.forget(ALARM); end(); });
  const tells = (path: string) => /\.md$/i.test(path) && canRegisterPath(path) && !context.setting(excludedFolders).some(name => path.startsWith(`${name}/`));
  const nothing: Found = { lines: [], end: true, since: null };
  return {
    async read(look, { before, until, record, visit, most }): Promise<Found> {
      if (record || !context.has(vaultHistory)) return nothing;
      const git = context.use(vaultHistory), head = await git.head(look.signal);
      if (head === null) return nothing;
      if (reading?.head !== head) { end(); reading = new Reading(head, signal => git.commits(head, null, signal), tells); }
      const mine = reading, team = context.workspace.kind === "team", known = register && (register.code ?? await register.load());
      const days = [...look.all(noteDays)], began = days.map(one => one.date ?? "").filter(Boolean).sort()[0], own = new Set(days.flatMap(({ date, notes }) => Object.keys(notes).filter(key => key.startsWith("here")).map(key => `${date} ${key.slice(key.indexOf(" ") + 1)}`)));
      const wanted = (one: Line) => (!before || inOrder(before, one) < 0) && (!until || one.at >= until) && (!began || localDay(one.at) < began || team && !own.has(`${localDay(one.at)} ${one.path}`))
        && (!look.by.agent || (known ? known.privacy(one.path, look) : pagePrivacy(context.workspace, one.path)) === "shared");
      const ready = () => mine.lines.filter(one => wanted(one) && (mine.done || one.at > mine.low!));
      context.work.after(REST, ALARM, async () => { end(); });
      await mine.until(() => mine.low !== null && (until !== null && mine.low < until || ready().length >= most));
      const found = ready().sort(inOrder), some = found.slice(0, most), whole = mine.done || until !== null && mine.low !== null && mine.low < until;
      const pairs = some.flatMap(one => one.texts ?? []), texts: string[] = [];
      if (pairs.length) for await (const one of git.contents(pairs, look.signal)) texts.push(body(one));
      const same = new Set<Line>();
      for (const one of some) if (one.texts) { const [was, now] = texts.splice(0, 2); if (was === now) same.add(one); }
      const last = some.at(-1), reached = some.length < found.length || !mine.low ? last : { at: mine.low, line: "\uffff" };
      return {
        lines: some.filter(one => !same.has(one)).map(({ at, line, is, path, author }) => ({
          line, at, by: team ? { person: author.slice(0, 80), agent: null } : null, from: team ? "others" : "away", event: `document.${is}`, says: noteChanges[is], item: null, part: null,
          path, title: short(noteTitle(path)), under: short(folder(path)) || null, place: folder(path), times: 1, first: null, concerns: false, fresh: team && Boolean(visit && at > visit.at), private: (known ? known.privacy(path, look) : pagePrivacy(context.workspace, path)) === "private",
        })),
        end: whole && some.length === found.length, since: null, ...reached && !(whole && some.length === found.length) && { reached: { at: reached.at, line: reached.line } },
      };
    },
  };
};

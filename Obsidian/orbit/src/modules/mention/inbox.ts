import { act, openNote } from "../../contracts/detail.ts";
import { ensureFile, fileKey, type FileKey } from "../../contracts/document.ts";
import { limits, type Found, type Listed, type WaitingSource } from "../../contracts/inbox.ts";
import { mentionModule, noteCalls, openConvert, rememberCall, type Address } from "../../contracts/mention.ts";
import { digest, filesChanged, Refusal, type Context, type Of, type Origin, type Speaker, type Write } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { Live } from "../../ui/index.ts";
import { matchedPassages, propertiesOf } from "./called.ts";
import type { Names } from "./names.ts";
import { linkedTask } from "./places/index.ts";
import { noteOf } from "./notes.ts";
import { scan } from "./places/scan.ts";
import { audience, type Team } from "./team.ts";

type Update = Of<typeof rememberCall.input>;
type Parts = Of<typeof noteCalls.fields.parts>;
type Pending = { readonly parts: Parts; readonly version: string; current(): boolean };
const short = (text: string, max: number) => text.slice(0, max).toWellFormed();
const plain = (words: string) => words.replace(/\s+/g, " ").trim();

export class NoteInbox implements WaitingSource {
  readonly #team: Team | undefined;
  readonly #context: Context;
  readonly #names: Live<Names>;
  readonly #pending = new Map<FileKey, Pending>();

  constructor(context: Context, team: Team | undefined, names: Live<Names>) {
    this.#context = context;
    this.#team = team;
    this.#names = names;
    if (!team) return;
    context.hear(filesChanged, ({ files, at = context.now() }) => {
      for (const { path, is, origin } of files) {
        if (!path.toLowerCase().endsWith(".md")) continue;
        const id = "mentions:" + path;
        if (is === "deleted") context.work.forget(id);
        else context.work.once(id, "idle", from => this.#see(path, origin, at, from));
      }
    });
  }

  #mine(target: Address): boolean {
    const directory = this.#team?.members.peek();
    return !!directory && audience([target], directory).some(one => one.me || one.key === this.#context.me);
  }

  async #see(path: string, origin: Origin, observed: number, from: Speaker): Promise<void> {
    const team = this.#team, notes = team?.notes.peek(), register = team?.register.peek(), here = this.#context;
    if (!team || !notes || !team.members.peek() || !register || register.privacy(path, here) !== "shared") return;
    const stamp = notes.of(path), names = this.#names.peek();
    const current = () => team.notes.peek() === notes && notes.of(path) === stamp && this.#names.peek() === names
      && team.register.peek() === register && register.privacy(path, here) === "shared";
    const page = await notes.read({ file: path }, from);
    if (!current() || page.path !== path) return;
    const tree = parse(page.text);
    const now = scan(tree, path, names).flatMap(({ id: source, words, names: direct }) => {
      const targets = direct.flatMap(({ target }) =>
        (target.to === "person" || target.to === "group" || target.to === "everyone") && this.#mine(target) ? [target] : []);
      return targets.length ? [{ source, words, targets }] : [];
    });
    const known = register.keyOf(path, here);
    if (!known && !now.length) return;
    const file = known ?? (await from.call(ensureFile, { path })).out.file;
    if (!current()) return;
    const was = here.get(noteCalls, file);
    const previous = was?.person === here.me ? was.parts : [];
    if (!now.length && !previous.length || was?.person === here.me && was.version === page.version) return;
    const own = origin.is === "typed" || origin.is === "orbit" && origin.by.person === here.me;
    const matches = matchedPassages(previous.map(one => plain(one.words)), now.map(one => plain(one.words)), !own && propertiesOf(tree)?.orbit_notify_rewrites !== false);
    const since = new Date(observed).toISOString();
    const parts = now.map((one, index) => {
      const at = matches[index], earlier = at === undefined ? undefined : previous[at];
      const renew = !own && (!earlier || one.targets.length > earlier.targets.length);
      const round = digest(JSON.stringify([here.me, file, page.version, one.source]));
      return {
        ...one, entry: earlier?.entry ?? "mention/" + round,
        round: renew ? round : earlier?.round ?? "",
        since: renew ? since : earlier?.since ?? null,
      };
    });
    const update = { parts, version: page.version, current };
    this.#pending.set(file, update);
    try {
      await from.call(rememberCall, { file, version: page.version });
    } finally {
      if (this.#pending.get(file) === update) this.#pending.delete(file);
    }
  }

  readonly remember: Write<Update, void, never> = (tx, { file, version }) => {
    const change = this.#pending.get(file);
    if (!change || tx.by.agent || tx.by.person !== this.#context.me || change.version !== version) throw new Refusal("not-allowed", rememberCall.name);
    if (!change.current()) return;
    const value = { person: tx.by.person, parts: change.parts, version };
    if (tx.get(noteCalls, file)) tx.change(noteCalls, file, value);
    else tx.create(noteCalls, value, { key: file });
  };

  read: WaitingSource["read"] = look => {
    const register = this.#team?.register.peek(), entries: Found[] = [];
    if (!register || look.by.person !== this.#context.me) return { entries };
    const paths = new Map<string, Set<string>>();
    for (const { file, person, parts } of look.all(noteCalls)) {
      if (person !== look.by.person) continue;
      const info = register.about(file, look);
      if (info.is !== "here" || register.privacy(info.path, look) !== "shared") continue;
      for (const { source, targets, words, since, entry, round } of parts) {
        if (!since || !targets.some(target => this.#mine(target)) || linkedTask(look, source, look.by.person)) continue;
        const note = noteOf(info.path), title = note.name.toLowerCase();
        const same = paths.get(title) ?? new Set<string>();
        paths.set(title, same.add(note.path));
        entries.push({
          entry, round, kind: "mention", item: file, where: note.path,
          broadcast: targets.every(target => target.to === "everyone"), passage: words,
          title: short(plain(words), limits.title), line: null, since, due: null, from: null, private: false, revision: null,
        });
      }
    }
    return { entries: entries.map(one => {
      const note = noteOf(one.where!);
      const where = paths.get(note.name.toLowerCase())!.size > 1 ? note.path.slice(0, -3) : note.name;
      return { ...one, where: short(where, limits.title) };
    }) };
  };

  place(one: Listed) {
    const checked = fileKey.check(one.item);
    if (!checked.ok) return null;
    const file = checked.value, row = this.#context.get(noteCalls, file);
    const part = row?.person === this.#context.me && row.parts.find(part => part.entry === one.entry && part.round === one.round);
    return part ? { source: part.source, file, words: part.words } : null;
  }

  readonly opens: NonNullable<WaitingSource["opens"]> = (one, beside) => {
    const place = this.place(one);
    if (place && "openConvert" in mentionModule.operations) return act(openConvert, {
      ...place, words: short(place.words, 2_000), reminder: { entry: one.entry, round: one.round },
    }, []);
    return act(openNote, { file: one.item as FileKey, ...beside && { beside: true } }, []);
  };
}

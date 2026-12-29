import { act, openNote } from "../../contracts/detail.ts";
import { ensureFile, type FileKey } from "../../contracts/document.ts";
import { limits, type Found, type WaitingSource } from "../../contracts/inbox.ts";
import { addressKey, noteCalls, rememberCall, type Address } from "../../contracts/mention.ts";
import { digest, filesChanged, Refusal, type Context, type Of, type Origin, type Speaker, type Write } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { Live } from "../../ui/index.ts";
import { changed, mentions, propertiesOf } from "./called.ts";
import type { Names } from "./names.ts";
import { audience, type Team } from "./team.ts";

type Update = Of<typeof rememberCall.input>;
type Parts = Of<typeof noteCalls.fields.parts>;
type Pending = { readonly parts: Parts; readonly version: string; readonly renew: boolean; current(): boolean };
const short = (text: string, max: number) => text.slice(0, max).toWellFormed();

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
    context.hear(filesChanged, ({ files }) => {
      for (const { path, is, origin } of files) {
        if (!path.toLowerCase().endsWith(".md")) continue;
        const id = "mentions:" + path;
        if (is === "deleted") context.work.forget(id);
        else context.work.once(id, "idle", from => this.#see(path, origin, from));
      }
    });
  }

  #mine(target: Address): boolean {
    const directory = this.#team?.members.peek();
    return !!directory && audience([target], directory).some(one => one.me || one.key === this.#context.me);
  }

  async #see(path: string, origin: Origin, from: Speaker): Promise<void> {
    const team = this.#team, notes = team?.notes.peek(), register = team?.register.peek(), here = this.#context;
    if (!team || !notes || !team.members.peek() || !register || register.privacy(path, here) !== "shared") return;
    const stamp = notes.of(path), names = this.#names.peek();
    const current = () => team.notes.peek() === notes && notes.of(path) === stamp && this.#names.peek() === names
      && team.register.peek() === register && register.privacy(path, here) === "shared";
    const page = await notes.read({ file: path }, from);
    if (!current() || page.path !== path) return;
    const tree = parse(page.text), now = mentions(tree, names, null);
    for (const [key, { target }] of now) if (!this.#mine(target)) now.delete(key);
    const known = register.keyOf(path, here);
    if (!known && !now.size) return;
    const file = known ?? (await from.call(ensureFile, { path })).out.file;
    if (!current()) return;
    const was = here.get(noteCalls, file);
    const previous = was?.person === here.me ? was.parts : [];
    if (!now.size && !previous.length || was?.person === here.me && was.version === page.version) return;
    const parts = [...now.values()].map(({ target, passages }) => ({
      target, count: passages.length,
      passages: passages.length <= 500 ? passages.map(text => short(text, 20_000)) : [],
    }));
    const own = origin.is === "typed" || origin.is === "orbit" && origin.by.person === here.me;
    const renew = !own && changed(new Map(previous.map(one => [addressKey(one.target), one])), now, propertiesOf(tree)?.orbit_notify_rewrites !== false).length > 0;
    const update = { parts, version: page.version, renew, current };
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
    const old = tx.get(noteCalls, file), person = tx.by.person;
    const since = !change.parts.length ? null : change.renew ? tx.now : old?.person === person ? old.since : null;
    const round = change.renew ? digest(JSON.stringify([person, file, version, old?.round])) : old?.round ?? "";
    const value = { person, parts: change.parts, since, round, version };
    if (old) tx.change(noteCalls, file, value);
    else tx.create(noteCalls, value, { key: file });
  };

  read: WaitingSource["read"] = look => {
    const register = this.#team?.register.value, entries: Found[] = [];
    if (!register || look.by.person !== this.#context.me) return { entries };
    for (const { file, person, parts, since, round } of look.all(noteCalls)) {
      if (person !== look.by.person || !since) continue;
      const info = register.about(file, look);
      if (info.is !== "here" || register.privacy(info.path, look) !== "shared") continue;
      const named = parts.find(one => this.#mine(one.target));
      if (!named) continue;
      const where = short(info.path, limits.title);
      entries.push({
        entry: "mention/" + file, round, kind: "mention", item: file, where,
        title: short(named.passages[0] || where, limits.title), line: null,
        since, due: null, from: null, private: false, revision: null,
      });
    }
    return { entries };
  };

  readonly opens: NonNullable<WaitingSource["opens"]> = one => act(openNote, { file: one.item as FileKey }, []);
}

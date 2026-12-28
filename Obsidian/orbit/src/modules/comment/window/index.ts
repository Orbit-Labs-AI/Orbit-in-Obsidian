import { comments, openNew, reopenThread, resolveThread, threads, type CommentKey, type ThreadKey } from "../../../contracts/comment.ts";
import { Refusal, type Draw, type Key, type Rec, type Stay } from "../../../kernel/index.ts";
import {
  AlertBar, Button, Disclosure, EmptyState, ItemLink, Native, Thread, asWritten, derived, fill, h, mount, state,
  type Child, type Host, type Life, type Surface, type ThreadEntry, type Words,
} from "../../../ui/index.ts";
import type { Composer, ComposerOptions, ShowOptions } from "../../../ui/rich-field/index.ts";
import { standingOf } from "../rules.ts";
import { replyIn, startOn, type Writes } from "./sending.ts";
import { reasonOf, words } from "./words.ts";

export type WindowInput =
  | { readonly on: Key; readonly selected?: boolean }
  | { readonly thread: ThreadKey; readonly comment?: CommentKey | null };

export interface Fields {
  composer(parent: HTMLElement, options: ComposerOptions): Composer;
  show(parent: HTMLElement, options: ShowOptions): unknown;
}

export interface Around {
  readonly host: Host;
  fields(life: Life): Fields;
  about(on: Key): { readonly name: string; readonly path: string } | null;
  same(one: Key, other: Key): boolean;
}

type ThreadRow = Rec<typeof threads>;
type CommentRow = Rec<typeof comments>;

const NARROW_PX = 600;
const firstWords = (text: string) => text.split("\n").find(line => line.trim())?.trim() ?? "";

function windowOf({ host, fields, about, same }: Around, { stay, life, title, live }: Surface<any, Stay>, input: WindowInput): () => Child {
  const wanted = "thread" in input ? input.thread : null, say = (text: Words) => text[host.language.value === "zh" ? 0 : 1];
  const on = state<Key | null>("on" in input ? input.on : stay.get(threads, input.thread)?.on ?? null);
  const shown = state<ThreadKey | null>(wanted), selected = state("selected" in input && input.selected === true), problem = state<Words | null>(null);
  const all = live<ThreadRow>(threads, () => { const note = on.value; return { where: (row: ThreadRow) => row.thread === wanted || note !== null && same(row.on, note) }; });
  const ids = derived(() => all.value.map(row => row.thread).join(" "));
  const said = live<CommentRow>(comments, () => { const mine = new Set(ids.value.split(" ")); return { where: (row: CommentRow) => row.thread !== null && mine.has(row.thread) }; });
  life.effect(() => { on.value ??= all.value.find(row => row.thread === wanted)?.on ?? null; });

  const note = derived(() => on.value && about(on.value));
  const name = derived(() => note.value?.name ?? "");
  title(derived(() => name.value ? fill(shown.value ? words.thread : words.about, { name: name.value }) : words.bare));

  const show = (thread: ThreadKey | null) => { problem.value = null; shown.value = thread; };
  const press = (operation: typeof resolveThread | typeof reopenThread, row: ThreadRow) => async () => {
    problem.value = null;
    try { await stay.call(operation, { thread: row.thread }, { expect: row.$.revision }); } catch (error) {
      const { zh, en } = reasonOf(error);
      problem.value = fill(words.failed, { reason: [zh, en] });
    }
  };

  const path = () => note.peek()?.path ?? "";
  const writer = (key: string, writes: Writes, label: Words, hint: Words, send: Words): Child => h(Native, {
    key: `write:${key}`,
    mount: (element, own) => {
      const composer = fields(own).composer(element, { ...writes, shape: "short", label: say(label), hint: say(hint), sendLabel: say(send), note: path });
      own.frame((): void => { if (on.peek() === key || element.ownerDocument.defaultView!.innerWidth >= NARROW_PX) composer.field.focus("end"); });
    },
  });
  const reading = ({ comment, said: { text }, $: { revision } }: CommentRow): Child => h(Native, {
    key: `${comment} ${revision}`,
    mount: (element, own) => { fields(own).show(element, { text, shape: "short", note: path }); },
  });
  const entry = (row: CommentRow): ThreadEntry => {
    const { made } = row.$, { person, agent } = made.by, me = person === stay.me && !("old" in made && made.old), known = stay.nameOf(person), name = me && known === person ? say(words.me) : known;
    return {
      id: row.comment, at: made.at, body: "", block: reading(row),
      author: agent ? { kind: "agent", name: agent.id, ...me ? {} : { behalf: name } } : { kind: me ? "me" : "person", name },
    };
  };

  const trouble = () => problem.value && h(AlertBar, { key: "problem", tone: "crit", text: problem.value });
  const links = (rows: readonly ThreadRow[]) => rows.flatMap(({ thread }) => {
    const first = said.value.find(row => row.thread === thread);
    return first ? h(ItemLink, { key: thread, title: firstWords(first.said.text), to: "message", hang: true, onOpen: () => show(thread) }) : [];
  });
  const list = (key: string, label: Words, rows: readonly ThreadRow[], open: boolean) => rows.length > 0
    && h(Disclosure, { key, title: label, summary: asWritten(String(rows.length)), place: `comment.${key}`, ...open ? { open: opened } : {} }, ...links(rows));
  const opened = state(true);

  const notePage = (about: Key): Child => {
    const rows = all.value.filter(row => said.value.some(one => one.thread === row.thread)), resolved = rows.filter(row => standingOf(row).is === "resolved");
    return [
      selected.value
        ? h(AlertBar, { key: "selected", tone: "warn", text: words.selected, exits: [{ label: words.whole, onPress: () => { selected.value = false; } }] })
        : writer(about, startOn(stay, about, show), words.placeholder, words.placeholder, words.send),
      list("open", words.open, rows.filter(row => !resolved.includes(row)), true),
      list("resolved", words.resolved, resolved, false),
    ];
  };
  const threadPage = (thread: ThreadKey): Child => {
    const row = all.value.find(one => one.thread === thread), rows = said.value.filter(one => one.thread === thread);
    if (!row || !rows.length) return h(EmptyState, { key: "absent", reason: stay.fate(threads, thread) === "deleted" ? words.deleted : words.absent });
    const standing = standingOf(row).is;
    return [
      on.value && h(Button, { key: "back", icon: "arrow-left", label: words.back, onPress: () => show(null) }),
      standing === "resolved" && h(AlertBar, { key: "resolved", text: words.isResolved, exits: [{ label: words.reopen, onPress: press(reopenThread, row) }] }),
      standing === "resolved-unseen" && h(AlertBar, { key: "unseen", tone: "warn", text: words.unseen, exits: [{ label: words.resolveAnyway, onPress: press(resolveThread, row) }] }),
      trouble(),
      h(Thread, {
        key: thread, label: name.value ? fill(words.thread, { name: name.value }) : words.bare, entries: rows.map(entry), place: thread,
        ...standing === "resolved" ? {} : { onResolve: press(resolveThread, row) },
        footer: writer(thread, replyIn(stay, thread), words.answer, words.answer, words.reply),
      }),
    ];
  };
  return () => shown.value ? threadPage(shown.value) : on.value && notePage(on.value);
}

export const drawWindow = (around: Around): Draw => (screen, stay) => {
  mount(around.host, screen, stay, surface => windowOf(around, surface, screen.input as WindowInput));
};

export interface Shell {
  here(): Promise<{ readonly on: Key; readonly selected: boolean } | null>;
  open(input: WindowInput): Promise<unknown>;
}

export const commentWindow = ({ here, open }: Shell) => ({
  async openNew({ on }: { readonly on?: Key | null }) {
    const about = on ? { on } : await here();
    if (!about) throw new Refusal("no-note", openNew.refuses["no-note"]);
    await open(about);
    return { shown: "here" } as const;
  },
  async openThread(input: { readonly thread: ThreadKey; readonly comment?: CommentKey | null }) {
    await open(input);
    return { shown: "here" } as const;
  },
});

import { below, type BelowComment, comments, openNew, reopenThread, resolveThread, threads, type CommentKey, type ThreadKey } from "../../../contracts/comment.ts";
import type { FieldsService } from "../../../contracts/editor.ts";
import type { Asker } from "../../../contracts/mention.ts";
import { tasks, type Task, type TaskKey } from "../../../contracts/task.ts";
import { Refusal, type Draw, type Gesture, type Item, type Key, type Rec, type Stay } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, Disclosure, EmptyState, ItemLink, Native, Thread, asWritten, derived, fill, h, inlay, mount, state,
  type Child, type Host, type Life, type Live, type Surface, type ThreadEntry, type Words,
} from "../../../ui/index.ts";
import { authorOf, samePerson, writtenAt } from "../../../shared/author.ts";
import { standingOf, taskBarrier } from "../rules.ts";
import { firstWords } from "./preview.ts";
import { draftedOn, replyIn, startOn, type Asks, type Writes } from "./sending.ts";
import { unaskedIn } from "./unasked.ts";
import { reasonOf, words } from "./words.ts";

export interface WindowInput {
  readonly embedded?: true;
  readonly on?: Key | null;
  readonly selected?: boolean | null;
  readonly thread?: ThreadKey | null;
  readonly comment?: CommentKey | null;
}

export interface Around {
  readonly host: Host;
  readonly fields: FieldsService;
  readonly asker: Live<Asker | null>;
  fileOf(path: string): Promise<Key<"file">>;
  about(on: Key): { readonly name: string; readonly path: string } | null;
  same(one: Key, other: Key): boolean;
}

type ThreadRow = Rec<typeof threads>;
type CommentRow = Rec<typeof comments>;

const NARROW_PX = 600;
const agentsIn = ({ said }: CommentRow, me: boolean, say: (text: Words) => string) => said.names.flatMap(({ from, to, target }) => {
  const agent = target as { readonly to?: string; readonly person?: string } | null;
  return agent?.to === "agent" ? [{ from, to, title: say(me ? words.myAgent : words.agent) }] : [];
});

function windowOf({ host, fields, about, same, asker, fileOf }: Around, { screen, stay, life, title, live, watch }: Surface<any, Stay>, input: WindowInput): () => Child {
  const wanted = input.thread ?? null, say = (text: Words) => text[host.language.value === "zh" ? 0 : 1];
  const on = state<Key | null>(input.on ?? (wanted && stay.get(threads, wanted)?.on) ?? null);
  const shown = state<ThreadKey | null>(wanted), selected = state(input.selected === true), problem = state<Words | null>(null);
  const all = live<ThreadRow>(threads, () => { const note = on.value; return { where: (row: ThreadRow) => row.thread === wanted || note !== null && same(row.on, note) }; });
  const ids = derived(() => all.value.map(row => row.thread).join(" "));
  const said = live<CommentRow>(comments, () => { const mine = new Set(ids.value.split(" ")); return { where: (row: CommentRow) => row.thread !== null && mine.has(row.thread) }; });
  life.effect(() => { on.value ??= all.value.find(row => row.thread === wanted)?.on ?? null; });

  const task = on.peek()?.startsWith("task:") ? on.peek() as TaskKey : null;
  const current = task && live<Task>(tasks, { where: (row: Task) => row.key === task });
  const barrier = derived(() => task && current && taskBarrier(stay.workspace, task, current.value[0]));
  const readOnly = () => barrier.value && stay.workspace.kind === "solo";
  const note = derived(() => on.value && about(on.value));
  const name = derived(() => note.value?.name ?? "");
  title(derived(() => name.value ? fill(shown.value ? words.thread : words.about, { name: name.value }) : words.bare));

  let pressed = false;
  const show = (thread: ThreadKey | null) => { problem.value = null; pressed = false; shown.value = thread; };
  const press = (operation: typeof resolveThread | typeof reopenThread, row: ThreadRow) => async () => {
    problem.value = null;
    pressed = true;
    try { await stay.call(operation, { thread: row.thread }, { expect: row.$.revision }); } catch (error) {
      const { zh, en } = reasonOf(error);
      pressed = false;
      problem.value = fill(words.failed, { reason: [zh, en] });
    }
  };

  const path = () => note.peek()?.path ?? "";
  const byPerson = (event: unknown) => screen.pressed(event) as Gesture | undefined, unasked = unaskedIn(stay, life, asker, byPerson);
  const writer = (writesOf: (asks: Asks) => Writes, hint: Words, send: Words, focusedFrom: number) => (element: HTMLElement, own: Life) => {
    let last: Event | null = null;
    own.on(element, "click", event => { last = event; }, { capture: true });
    own.on(element, "keydown", event => { if (event.key === "Enter") last = event; }, { capture: true });
    const writes = writesOf({ get asker() { return asker.peek(); }, fileOf, now: () => host.clock.now(), press: () => { const event = last; last = null; return byPerson(event); } });
    const { field } = fields(own).composer(element, { ...writes, send: async (text, sending) => { try { return await writes.send(text, sending); } finally { unasked.look(); } }, shape: "short", label: say(hint), hint: say(hint), sendLabel: say(send), note: path }), focus = () => field.focus("end");
    if (!input.embedded && !pressed && element.ownerDocument.defaultView!.innerWidth >= focusedFrom) own.frame(focus);
    pressed = false;
    return focus;
  };
  const others = watch<readonly Item<unknown, { readonly draw: Draw }>[]>(show => stay.items(below, show), []);
  const beneath = (on: CommentKey): Child => [
    unasked.under(on),
    ...others.value.flatMap(({ id, code }) => code ? h(Native, { key: id, mount: (element: HTMLElement, own: Life) => inlay(code.draw, element, own, stay, { host, input: { on } satisfies BelowComment, pressed: byPerson }) }) : []),
  ];
  const entry = (row: CommentRow): ThreadEntry => {
    const { made } = row.$, { person, agent } = authorOf(made) ?? {}, me = samePerson(made, stay.me) && !made.old, known = person === undefined ? say(words.somebody) : stay.nameOf(person), name = me && known === person ? say(words.me) : known;
    return {
      id: row.comment, at: writtenAt(made) ?? "",
      body: { key: row.$.revision, draw: (element, own) => { fields(own).show(element, { text: row.said.text, shape: "short", note: path, names: agentsIn(row, me, say) }); } },
      block: beneath(row.comment),
      author: agent ? { kind: "agent", name: agent.id, ...me ? {} : { behalf: name } } : { kind: me ? "me" : "person", name },
    };
  };

  const opened = state(true), byThread = derived(() => Map.groupBy(said.value, row => row.thread));
  const links = (rows: readonly ThreadRow[]) => rows.flatMap(({ thread }) => {
    const own = byThread.value.get(thread) ?? [], first = own.find(row => row.after === null) ?? own[0];
    return first ? h(ItemLink, { key: thread, title: firstWords(first.said.text, { picture: say(words.picture), formula: say(words.formula) }), to: "message", hang: true, onOpen: () => show(thread) }) : [];
  });
  const list = (key: string, label: Words, rows: readonly ThreadRow[], open: boolean) => rows.length > 0
    && h(Disclosure, { key, title: label, summary: asWritten(String(rows.length)), place: `comment.${key}`, ...open ? { open: opened } : {} }, ...links(rows));

  const notePage = (about: Key): Child => {
    const rows = all.value.filter(row => byThread.value.has(row.thread)), resolved = new Set(rows.filter(row => standingOf(row).is === "resolved"));
    return [
      readOnly() ? null : selected.value
        ? h(AlertBar, { key: "selected", tone: "warn", text: words.selected, exits: [{ label: words.whole, onPress: () => { selected.value = false; } }] })
        : h(Native, { key: `${about} ${host.language.value}`, mount: (element, own) => writer(asks => startOn(stay, draftedOn(stay, about, same), show, asks), words.placeholder, words.send, 0)(element, own) }),
      list("open", words.open, rows.filter(row => !resolved.has(row)), true),
      list("resolved", words.resolved, [...resolved], false),
    ];
  };
  const threadPage = (thread: ThreadKey): Child => {
    const row = all.value.find(one => one.thread === thread), rows = byThread.value.get(thread) ?? [];
    const at = thread === wanted ? input.comment : null, back = on.value && h(Button, { key: "back", icon: "arrow-left", label: input.embedded ? words.taskBack : words.back, onPress: () => show(null) });
    if (!row || !rows.length) {
      const fate = stay.fate(threads, thread);
      if (fate === "here" && [...stay.all(comments)].some(one => one.thread === thread)) return false;
      return [back, h(EmptyState, { key: "absent", reason: fate === "deleted" ? words.deleted : fate === "here" ? words.wordless : words.absent })];
    }
    const standing = standingOf(row).is, resolved = standing === "resolved";
    return [
      h(ActionRow, {
        key: "about", label: words.doable,
        ...barrier.value || standing === "resolved-unseen" ? {} : { end: h(Button, { icon: resolved ? "rotate-ccw" : "check", label: resolved ? words.reopen : words.resolve, onPress: press(resolved ? reopenThread : resolveThread, row) }) },
      }, back),
      !barrier.value && resolved && h(AlertBar, { key: "resolved", text: words.isResolved }),
      !barrier.value && standing === "resolved-unseen" && h(AlertBar, { key: "unseen", tone: "warn", text: words.unseen, exits: [{ label: words.resolveAnyway, onPress: press(resolveThread, row) }] }),
      problem.value && h(AlertBar, { key: "problem", tone: "crit", text: problem.value }),
      h(Thread, {
        key: thread, label: name.value ? fill(words.thread, { name: name.value }) : words.bare, entries: rows.map(entry), place: thread, ...at ? { at } : {},
        ...readOnly() ? {} : { composer: { key: `${thread} ${resolved} ${host.language.value}`, mount: writer(asks => replyIn(stay, thread, asks), words.answer, resolved ? words.replyReopen : words.reply, at ? Infinity : NARROW_PX) } },
      }),
    ];
  };
  return () => [
    barrier.value && h(AlertBar, { key: "read-only", tone: "warn", text: [barrier.value.zh, barrier.value.en] }),
    shown.value ? threadPage(shown.value) : on.value && notePage(on.value),
  ];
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

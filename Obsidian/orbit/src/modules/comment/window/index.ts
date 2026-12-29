import {
  below, commentRefusals, comments, deleteComment, deleteThread, openNew, reopenThread, resolveThread,
  restoreComment, restoreThread, threads, type BelowCode, type BelowComment, type CommentAct, type CommentKey, type ThreadKey,
} from "../../../contracts/comment.ts";
import type { FieldsService } from "../../../contracts/editor.ts";
import type { Asker } from "../../../contracts/mention.ts";
import { tasks, type Task, type TaskKey } from "../../../contracts/task.ts";
import { Refusal, undo, type ActId, type By, type Draw, type Gesture, type Item, type Key, type Name, type Rec, type Stay } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, Disclosure, EmptyState, ItemLink, Native, Thread, asWritten, confirm, derived, fill,
  h, inlay, mount, state, toast,
  type Child, type From, type Host, type Life, type Live, type Surface, type ThreadEntry, type ThreadEntryAction, type Words,
} from "../../../ui/index.ts";
import { authorOf, samePerson, writtenAt } from "../../../shared/author.ts";
import { checkDeleteRight, checkDeleteThreadRight, hasDeletedUnseen, linesOf, myIdsFor, standingOf, taskBarrier } from "../rules.ts";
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

export interface TrashReads {
  comments(): readonly Rec<typeof comments>[];
  threads(): readonly Rec<typeof threads>[];
}

export interface Around {
  readonly host: Host;
  readonly fields: FieldsService;
  readonly asker: Live<Asker | null>;
  fileOf(path: string): Promise<Key<"file">>;
  about(on: Key): { readonly name: string; readonly path: string } | null;
  same(one: Key, other: Key): boolean;
  readonly trash?: TrashReads;
  readonly myIds?: (by: By) => Iterable<string>;
  readonly agentName?: (wrote: Rec<typeof comments>["$"]["made"]) => string | null;
}

type ThreadRow = Rec<typeof threads>;
type CommentRow = Rec<typeof comments>;

const NARROW_PX = 600;
const agentsIn = ({ said }: CommentRow, me: boolean, say: (text: Words) => string) => said.names.flatMap(({ from, to, target }) => {
  const agent = target as { readonly to?: string; readonly person?: string } | null;
  return agent?.to === "agent" ? [{ from, to, title: say(me ? words.myAgent : words.agent) }] : [];
});

const both = ({ zh, en }: Name): Words => [zh, en];

const orderMade = (a: CommentRow, b: CommentRow): number => {
  const atA = a.$.made.at ?? "", atB = b.$.made.at ?? "";
  if (atA !== atB) return atA < atB ? -1 : 1;
  return (a.$.made.n - b.$.made.n) || (a.comment < b.comment ? -1 : 1);
};

function windowOf(
  { host, fields, about, same, trash, myIds: extraIds, agentName, asker, fileOf }: Around,
  { stay, life, title, live, watch, ground, screen }: Surface<any, Stay>,
  input: WindowInput,
): () => Child {
  const wanted = input.thread ?? null, say = (text: Words) => text[host.language.value === "zh" ? 0 : 1];
  const on = state<Key | null>(input.on ?? (wanted && stay.get(threads, wanted)?.on) ?? null);
  const shown = state<ThreadKey | null>(wanted), selected = state(input.selected === true), problem = state<Words | null>(null);
  const trashTick = state(0);
  const all = live<ThreadRow>(threads, () => { const note = on.value; return { where: (row: ThreadRow) => row.thread === wanted || note !== null && same(row.on, note) }; });
  const ids = derived(() => all.value.map(row => row.thread).join(" "));
  const said = live<CommentRow>(comments, () => { const mine = new Set(ids.value.split(" ")); return { where: (row: CommentRow) => row.thread !== null && mine.has(row.thread) }; });
  life.effect(() => { on.value ??= all.value.find(row => row.thread === wanted)?.on ?? null; });

  const task = on.peek()?.startsWith("task:") ? on.peek() as TaskKey : null;
  const current = task && live<Task>(tasks, { where: (row: Task) => row.key === task });
  const barrier = derived(() => task && current && taskBarrier(stay.workspace, task, current.value[0]));
  const readOnly = () => barrier.value && stay.workspace.kind === "solo";
  const myIds = derived(() => myIdsFor(stay.by, extraIds?.(stay.by)));
  const note = derived(() => on.value && about(on.value));
  const name = derived(() => note.value?.name ?? "");
  title(derived(() => name.value ? fill(shown.value ? words.thread : words.about, { name: name.value }) : words.bare));

  let pressed = false;
  const show = (thread: ThreadKey | null) => { problem.value = null; pressed = false; shown.value = thread; };
  const fail = (error: unknown) => {
    pressed = false;
    if (error instanceof Refusal && error.code === "changed") {
      problem.value = words.changedMeanwhile;
      return;
    }
    const { zh, en } = reasonOf(error);
    problem.value = fill(words.failed, { reason: [zh, en] });
  };
  const press = (operation: typeof resolveThread | typeof reopenThread, row: ThreadRow) => async () => {
    problem.value = null;
    pressed = true;
    try { await stay.call(operation, { thread: row.thread }, { expect: row.$.revision }); } catch (error) { fail(error); }
  };

  const deletedCommentsNow = (): readonly CommentRow[] => {
    void all.value; void said.value; void trashTick.value;
    return trash?.comments() ?? [];
  };
  const deletedThreadsNow = (): readonly ThreadRow[] => {
    void all.value; void said.value; void trashTick.value;
    return trash?.threads() ?? [];
  };

  const doRestoreComment = async (row: CommentRow) => {
    problem.value = null;
    pressed = true;
    try {
      await stay.call(restoreComment, { comment: row.comment }, { expect: row.$.revision });
      trashTick.value += 1;
      toast(ground, { key: "comment-restore:" + row.comment, text: words.restoredComment });
    } catch (error) { fail(error); }
  };

  const undoOrRestoreComment = async (id: CommentKey, act: ActId | undefined, from: From) => {
    const gone = deletedCommentsNow().find(one => one.comment === id);
    if (!gone) return;
    const gesture = screen.pressed(from.event) as Gesture | undefined;
    if (act && gesture) {
      const liveThread = gone.thread ? stay.get(threads, gone.thread) : undefined;
      const expect = liveThread ? [gone.$.revision, liveThread.$.revision] : gone.$.revision;
      const undone = await stay.call(undo, { act }, { press: gesture, expect });
      if (undone.out.undone > 0) {
        trashTick.value += 1;
        return;
      }
    }
    await stay.call(restoreComment, { comment: id }, { expect: gone.$.revision });
    trashTick.value += 1;
  };

  const doDeleteComment = async (row: CommentRow, threadRow: ThreadRow) => {
    problem.value = null;
    pressed = true;
    try {
      const done = await stay.call(deleteComment, { comment: row.comment }, { expect: [row.$.revision, threadRow.$.revision] });
      trashTick.value += 1;
      toast(ground, {
        key: "comment-delete:" + row.comment,
        text: words.deletedCommentToast,
        action: { label: words.undo, onPress: from => undoOrRestoreComment(row.comment, done.act, from) },
      });
    } catch (error) { fail(error); }
  };

  const doRestoreThread = async (row: ThreadRow) => {
    problem.value = null;
    pressed = true;
    try {
      await stay.call(restoreThread, { thread: row.thread }, { expect: row.$.revision });
      trashTick.value += 1;
      toast(ground, { key: "comment-restore:" + row.thread, text: words.restoredThread });
    } catch (error) { fail(error); }
  };

  const undoOrRestoreThread = async (id: ThreadKey, act: ActId | undefined, from: From) => {
    const gone = deletedThreadsNow().find(one => one.thread === id);
    if (!gone) return;
    const gesture = screen.pressed(from.event) as Gesture | undefined;
    if (act && gesture) {
      const undone = await stay.call(undo, { act }, { press: gesture, expect: gone.$.revision });
      if (undone.out.undone > 0) {
        trashTick.value += 1;
        return;
      }
    }
    await stay.call(restoreThread, { thread: id }, { expect: gone.$.revision });
    trashTick.value += 1;
  };

  const doDeleteThread = async (row: ThreadRow) => {
    problem.value = null;
    pressed = true;
    try {
      const done = await stay.call(deleteThread, { thread: row.thread }, { expect: row.$.revision });
      trashTick.value += 1;
      if (shown.peek() === row.thread) show(null);
      toast(ground, {
        key: "comment-delete:" + row.thread,
        text: words.deletedThreadToast,
        action: { label: words.undo, onPress: from => undoOrRestoreThread(row.thread, done.act, from) },
      });
    } catch (error) { fail(error); }
  };

  const path = () => note.peek()?.path ?? "";
  const previewOf = (text: string) => firstWords(text, { picture: say(words.picture), formula: say(words.formula) });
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
  const others = watch<readonly Item<unknown, BelowCode>[]>(show => stay.items(below, show), []), acts = state<ReadonlyMap<string, ReadonlyMap<Key, readonly CommentAct[]>>>(new Map());
  life.effect(() => {
    const stops = others.value.flatMap(({ id, code }) => code?.acts ? [code.acts(stay, found => { acts.value = new Map(acts.peek()).set(id, found); })] : []);
    return () => { for (const stop of stops) stop(); };
  });
  const actsOn = (on: CommentKey): ThreadEntryAction[] => [...acts.value.values()].flatMap(found => found.get(on) ?? []).map(({ id, icon, name, run }) => ({
    id, icon, label: both(name), onPress: async ({ event }) => { problem.value = null; try { await run(byPerson(event)); } catch (error) { fail(error); } },
  }));
  const beneath = (on: CommentKey): Child => [
    unasked.under(on),
    ...others.value.flatMap(({ id, code }) => code ? h(Native, { key: id, mount: (element: HTMLElement, own: Life) => inlay(code.draw, element, own, stay, { host, input: { on } satisfies BelowComment, pressed: byPerson }) }) : []),
  ];
  const entry = (row: CommentRow, threadRow: ThreadRow): ThreadEntry => {
    const { made } = row.$, { person, agent } = authorOf(made) ?? {}, me = samePerson(made, stay.me) && !made.old;
    const known = person === undefined ? say(words.somebody) : stay.nameOf(person), name = me && known === person ? say(words.me) : known;
    const agentLabel = agent ? (agentName?.(made) ?? say(words.agent)) : undefined;
    const actions: ThreadEntryAction[] = [...actsOn(row.comment), {
      id: "copy",
      icon: "copy",
      label: words.copy,
      onPress: () => {
        void host.home.win.peek().navigator.clipboard?.writeText(row.said.text).catch(() => {});
        toast(ground, { key: "comment-copy:" + row.comment, text: words.copied });
      },
    }];
    const deleteProblem = checkDeleteRight(row, stay.by, myIds.value);
    if (!barrier.value && deleteProblem === null) {
      actions.push({
        id: "delete",
        icon: "trash-2",
        label: words.deleteComment,
        danger: true,
        section: "danger",
        onPress: () => doDeleteComment(row, threadRow),
      });
    } else if (deleteProblem === "old-record" || deleteProblem === "unknown-author") {
      actions.push({
        id: "delete",
        icon: "trash-2",
        label: words.deleteComment,
        danger: true,
        section: "danger",
        blocked: both(commentRefusals[deleteProblem]),
        onPress: () => {},
      });
    }
    return {
      id: row.comment,
      at: writtenAt(made) ?? "",
      body: { key: row.$.revision, draw: (element, own) => { fields(own).show(element, { text: row.said.text, shape: "short", note: path, names: agentsIn(row, me, say) }); } },
      author: agent ? { kind: "agent", name: agentLabel!, ...me ? {} : { behalf: name } } : { kind: me ? "me" : "person", name },
      actions,
      block: [
        beneath(row.comment),
        hasDeletedUnseen(row) && h(AlertBar, {
          tone: "warn",
          text: words.commentDeletedUnseen,
          exits: [
            { label: words.keep, onPress: () => doRestoreComment(row) },
            { label: words.deleteAnyway, onPress: () => doDeleteComment(row, threadRow) },
          ],
        }),
      ],
    };
  };

  const goneEntry = (id: CommentKey, kind: "deleted" | "on-its-way", goneRow?: CommentRow): ThreadEntry => {
    const canRestore = !barrier.value && Boolean(goneRow && checkDeleteRight(goneRow, stay.by, myIds.value) === null);
    return {
      id,
      at: goneRow?.$.made.at ?? "",
      author: { kind: "person", name: say(kind === "deleted" ? words.gone : words.onItsWay) },
      body: { key: kind + ":" + id, draw: () => {} },
      ...canRestore && goneRow ? {
        actions: [{
          id: "restore",
          icon: "rotate-ccw",
          label: words.restore,
          onPress: () => doRestoreComment(goneRow),
        }],
      } : {},
    };
  };

  const entriesOf = (threadRow: ThreadRow, rows: readonly CommentRow[], gone: readonly CommentRow[]): readonly ThreadEntry[] => {
    const goneById = new Map(gone.map(one => [one.comment, one]));
    const placed = new Set<CommentKey>();
    const out: ThreadEntry[] = [];
    const lines = linesOf(rows, key => stay.fate(comments, key)) ?? [];
    for (const line of lines) {
      if (line.is !== "here" && !goneById.has(line.comment) && !placed.has(line.comment)) {
        placed.add(line.comment);
        out.push(goneEntry(line.comment, line.is));
      }
    }
    const merged = [...rows, ...gone].sort(orderMade);
    for (const item of merged) {
      if (placed.has(item.comment)) continue;
      placed.add(item.comment);
      out.push(goneById.has(item.comment) ? goneEntry(item.comment, "deleted", item) : entry(item, threadRow));
    }
    return out;
  };

  const opened = state(true), byThread = derived(() => Map.groupBy(said.value, row => row.thread));
  const links = (rows: readonly ThreadRow[]) => rows.flatMap(({ thread }) => {
    const own = byThread.value.get(thread) ?? [], first = own.find(row => row.after === null) ?? own[0];
    if (first) return h(ItemLink, { key: thread, title: previewOf(first.said.text), to: "message", hang: true, onOpen: () => show(thread) });
    const gone = deletedCommentsNow().filter(row => row.thread === thread);
    return gone.length > 0 ? h(ItemLink, { key: thread, title: say(words.gone), to: "message", hang: true, onOpen: () => show(thread) }) : [];
  });
  const list = (key: string, label: Words, rows: readonly ThreadRow[], open: boolean) => rows.length > 0
    && h(Disclosure, { key, title: label, summary: asWritten(String(rows.length)), place: "comment." + key, ...open ? { open: opened } : {} }, ...links(rows));

  const trashSection = (aboutKey: Key): Child => {
    const goneThreads = deletedThreadsNow().filter(row => same(row.on, aboutKey));
    const liveThreadIds = new Set(all.value.map(row => row.thread));
    const goneComments = deletedCommentsNow().filter(row => row.thread !== null && liveThreadIds.has(row.thread));
    const total = goneThreads.length + goneComments.length;
    if (total === 0) return null;
    const allLive = [...stay.all(comments)];
    const items: Child[] = [
      ...goneThreads.map(row => {
        const own = allLive.filter(one => one.thread === row.thread);
        const first = own.find(one => one.after === null) ?? own[0];
        const canRestore = !barrier.value && checkDeleteThreadRight(row, own, stay.by, myIds.value) === null;
        return h(ActionRow, {
          key: "del-thread:" + row.thread,
          label: words.deletedSection,
          ...canRestore ? { end: h(Button, { icon: "rotate-ccw", label: words.restore, onPress: () => doRestoreThread(row) }) } : {},
        }, h(ItemLink, { title: first ? previewOf(first.said.text) : say(words.deleted), to: "message", hang: true, onOpen: () => show(row.thread) }));
      }),
      ...goneComments.map(row => {
        const canRestore = !barrier.value && checkDeleteRight(row, stay.by, myIds.value) === null;
        return h(ActionRow, {
          key: "del-comment:" + row.comment,
          label: words.deletedSection,
          ...canRestore ? { end: h(Button, { icon: "rotate-ccw", label: words.restore, onPress: () => doRestoreComment(row) }) } : {},
        }, h(ItemLink, { title: previewOf(row.said.text), to: "message", hang: true, onOpen: () => row.thread && show(row.thread) }));
      }),
    ];
    return h(Disclosure, { key: "deleted", title: words.deletedSection, summary: asWritten(String(total)), place: "comment.deleted" }, ...items);
  };

  const notePage = (aboutKey: Key): Child => {
    const gone = new Set(deletedCommentsNow().map(row => row.thread));
    const rows = all.value.filter(row => byThread.value.has(row.thread) || gone.has(row.thread));
    const resolved = new Set(rows.filter(row => standingOf(row).is === "resolved"));
    return [
      problem.value && h(AlertBar, { key: "problem", tone: "crit", text: problem.value }),
      readOnly() ? null : selected.value
        ? h(AlertBar, { key: "selected", tone: "warn", text: words.selected, exits: [{ label: words.whole, onPress: () => { selected.value = false; } }] })
        : h(Native, { key: `${aboutKey} ${host.language.value}`, mount: (element, own) => writer(asks => startOn(stay, draftedOn(stay, aboutKey, same), show, asks), words.placeholder, words.send, 0)(element, own) }),
      list("open", words.open, rows.filter(row => !resolved.has(row)), true),
      list("resolved", words.resolved, [...resolved], false),
      trashSection(aboutKey),
    ];
  };

  const threadPage = (thread: ThreadKey): Child => {
    const row = all.value.find(one => one.thread === thread), rows = byThread.value.get(thread) ?? [];
    const goneComments = deletedCommentsNow().filter(one => one.thread === thread);
    const at = thread === wanted ? input.comment : null, back = on.value && h(Button, { key: "back", icon: "arrow-left", label: input.embedded ? words.taskBack : words.back, onPress: () => show(null) });
    if (!row || (!rows.length && !goneComments.length)) {
      const fate = stay.fate(threads, thread);
      if (fate === "here" && [...stay.all(comments)].some(one => one.thread === thread)) return false;
      const goneThread = fate === "deleted" ? deletedThreadsNow().find(one => one.thread === thread) : undefined;
      const ownLive = goneThread ? [...stay.all(comments)].filter(one => one.thread === thread) : [];
      const canRestore = Boolean(goneThread && checkDeleteThreadRight(goneThread, ownLive, stay.by, myIds.value) === null);
      return [
        back,
        problem.value && h(AlertBar, { key: "problem", tone: "crit", text: problem.value }),
        h(EmptyState, {
          key: "absent",
          reason: fate === "deleted" ? words.deleted : fate === "here" ? words.wordless : words.absent,
          ...canRestore && goneThread ? { exits: [{ label: words.restoreThread, onPress: () => doRestoreThread(goneThread) }] } : {},
        }),
      ];
    }
    const standing = standingOf(row).is, resolved = standing === "resolved";
    const canDeleteThread = checkDeleteThreadRight(row, rows, stay.by, myIds.value) === null;
    const confirmTitle = rows.length === 0 ? words.confirmDeleteEmptyThread : rows.length === 1 ? words.confirmDeleteOneThread : fill(words.confirmDeleteThread, { n: rows.length });
    const endActions: Child[] = [];
    if (standing !== "resolved-unseen") {
      endActions.push(h(Button, { key: "resolve", icon: resolved ? "rotate-ccw" : "check", label: resolved ? words.reopen : words.resolve, onPress: press(resolved ? reopenThread : resolveThread, row) }));
    }
    if (canDeleteThread) {
      endActions.push(h(Button, {
        key: "delete-thread",
        icon: "trash-2",
        label: words.deleteThread,
        tone: "danger",
        onPress: confirm({
          title: confirmTitle,
          says: words.deleteSays,
          act: { label: words.deleteThread, onPress: () => doDeleteThread(row) },
          tone: "danger",
        }),
      }));
    }
    return [
      h(ActionRow, {
        key: "about",
        label: words.doable,
        ...!barrier.value && endActions.length > 0 ? { end: endActions } : {},
      }, back),
      !barrier.value && hasDeletedUnseen(row) && h(AlertBar, {
        key: "deleted-unseen",
        tone: "warn",
        text: words.threadDeletedUnseen,
        exits: [
          { label: words.keep, onPress: () => doRestoreThread(row) },
          { label: words.deleteAnyway, onPress: () => doDeleteThread(row) },
        ],
      }),
      !barrier.value && resolved && h(AlertBar, { key: "resolved", text: words.isResolved }),
      !barrier.value && standing === "resolved-unseen" && h(AlertBar, { key: "unseen", tone: "warn", text: words.unseen, exits: [{ label: words.resolveAnyway, onPress: press(resolveThread, row) }] }),
      problem.value && h(AlertBar, { key: "problem", tone: "crit", text: problem.value }),
      h(Thread, {
        key: thread,
        label: name.value ? fill(words.thread, { name: name.value }) : words.bare,
        entries: entriesOf(row, rows, goneComments),
        place: thread,
        ...at ? { at } : {},
        ...readOnly() ? {} : { composer: { key: thread + " " + resolved + " " + host.language.value, mount: writer(asks => replyIn(stay, thread, asks), words.answer, resolved ? words.replyReopen : words.reply, at ? Infinity : NARROW_PX) } },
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

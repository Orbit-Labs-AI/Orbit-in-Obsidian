import {
  commentRefusals, comments, deleteComment, deleteThread, openNew, reopenThread, resolveThread,
  restoreComment, restoreThread, threads, type CommentKey, type ThreadKey,
} from "../../../contracts/comment.ts";
import type { FieldsService } from "../../../contracts/editor.ts";
import { Refusal, undo, type ActId, type By, type Draw, type Gesture, type Key, type Name, type Rec, type Stamp, type Stay } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, confirm, derived, Disclosure, EmptyState, fill, h, ItemLink, menu, mount, Native, state, Thread, toast, UnfoldingAction,
  type Child, type From, type Host, type Life, type Surface, type ThreadAuthor, type ThreadEntry, type ThreadEntryAction, type Words,
} from "../../../ui/index.ts";
import type { TargetPrivacy } from "../index.ts";
import {
  authorPerson, checkDeleteRight, checkDeleteThreadRight, creditFor, linesOf, myIdsFor, orderByMade, readThread, standingOf,
  type CommentIdentity, type CommentRead, type VisibleComment,
} from "../rules.ts";
import { firstWords } from "./preview.ts";
import { draftedOn, replyIn, startOn, type Writes } from "./sending.ts";
import { reasonOf, words } from "./words.ts";

export interface WindowInput { readonly on?: Key | null; readonly selected?: boolean | null; readonly thread?: ThreadKey | null; readonly comment?: CommentKey | null }
export interface TrashReads { comments(): readonly Rec<typeof comments>[]; threads(): readonly Rec<typeof threads>[] }

export interface Around {
  readonly host: Host;
  readonly fields: FieldsService;
  about(on: Key): { readonly name: string; readonly path: string } | null;
  same(one: Key, other: Key): boolean;
  readonly device?: string | null;
  readonly privacy?: (target: Key) => TargetPrivacy | Promise<TargetPrivacy>;
  readonly trash?: TrashReads;
  readonly myIds?: (by: By) => Iterable<string>;
  readonly identity?: CommentIdentity;
  readonly agentName?: (wrote: Stamp) => string | null;
}

type ThreadRow = Rec<typeof threads>;
type CommentRow = Rec<typeof comments>;

const NARROW_PX = 600;
const both = ({ zh, en }: Name): Words => [zh, en];

function windowOf(
  { host, fields, about, same, device, privacy, trash, myIds: extraIds, identity, agentName }: Around,
  { stay, life, title, live, ground, screen }: Surface<any, Stay>,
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

  const credit = derived(() => creditFor(stay.by, device, identity, extraIds));
  const note = derived(() => on.value && about(on.value)), name = derived(() => note.value?.name ?? "");
  title(derived(() => name.value ? fill(shown.value ? words.thread : words.about, { name: name.value }) : words.bare));

  let pressed = false;
  const show = (thread: ThreadKey | null) => { problem.value = null; pressed = false; shown.value = thread; };
  const fail = (error: unknown) => {
    pressed = false;
    if (error instanceof Refusal && error.code === "changed") { problem.value = words.changedMeanwhile; return; }
    const { zh, en } = reasonOf(error);
    problem.value = fill(words.failed, { reason: [zh, en] });
  };
  const press = (operation: typeof resolveThread | typeof reopenThread, row: ThreadRow) => async () => {
    problem.value = null; pressed = true;
    try { await stay.call(operation, { thread: row.thread }, { expect: row.$.revision }); } catch (error) { fail(error); }
  };

  const deletedNow = () => { void all.value; void said.value; void trashTick.value; return { comments: trash?.comments() ?? [], threads: trash?.threads() ?? [] }; };
  const lookNow = (): CommentRead => {
    const gone = deletedNow();
    return {
      get: (of, key) => stay.get(of, key),
      deleted: (of, key) => (of === comments ? gone.comments.find(one => one.comment === key) : of === threads ? gone.threads.find(one => one.thread === key) : stay.deleted(of, key)) as any,
      all: of => stay.all(of),
      deletedOf: of => (of === comments ? gone.comments : of === threads ? gone.threads : stay.deletedOf(of)) as any,
      wrote: (of, key, field, member) => stay.wrote(of, key, field, member),
      fate: (of, key) => stay.fate(of, key),
    };
  };

  const whoOf = (made: Stamp): { readonly author: ThreadAuthor; readonly label: string } => {
    if (identity?.byline) {
      const b = identity.byline(made);
      return {
        author: b.agent
          ? { kind: "agent", name: b.agent.name, ...(b.agent.model ? { model: b.agent.model } : {}), ...(b.you ? {} : { behalf: b.name }) }
          : { kind: b.you ? "me" : "person", name: b.name },
        label: b.agent ? b.agent.name : b.name,
      };
    }
    const cur = credit.value, resolved = authorPerson(made, cur), agent = made.by?.agent;
    const me = resolved !== null && myIdsFor(stay.by, cur.mine).has(resolved);
    const known = resolved === null ? say(words.somebody) : stay.nameOf(resolved);
    const personLabel = me && known === resolved ? say(words.me) : known;
    const agentLabel = agent ? (agentName?.(made) ?? say(words.agent)) : undefined;
    return {
      author: agent ? { kind: "agent", name: agentLabel!, ...(me ? {} : { behalf: personLabel }) } : { kind: me ? "me" : "person", name: personLabel },
      label: agent ? agentLabel! : personLabel,
    };
  };

  const doRestore = async (kind: "comment" | "thread", row: CommentRow | ThreadRow) => {
    problem.value = null; pressed = true;
    try {
      const id = kind === "comment" ? (row as CommentRow).comment : (row as ThreadRow).thread;
      await (kind === "comment"
        ? stay.call(restoreComment, { comment: id as CommentKey }, { expect: row.$.revision })
        : stay.call(restoreThread, { thread: id as ThreadKey }, { expect: row.$.revision }));
      trashTick.value += 1;
      toast(ground, { key: `comment-restore:${kind}:${id}`, text: kind === "comment" ? words.restoredComment : words.restoredThread });
    } catch (error) { fail(error); }
  };

  const undoDelete = async (kind: "comment" | "thread", id: CommentKey | ThreadKey, act: ActId | undefined, target: Key, pathThen: string | null, from: From) => {
    try {
      const vis = privacy ? await privacy(target) : "shared";
      if (vis !== "shared" || (pathThen !== null && (about(target)?.path ?? null) !== pathThen)) {
        problem.value = words.undoUnavailable;
        toast(ground, { key: "comment-undo-refused:" + id, text: words.undoUnavailable });
        return;
      }
      const gone = kind === "comment" ? deletedNow().comments.find(one => one.comment === id) : deletedNow().threads.find(one => one.thread === id);
      if (!gone) return;
      const gesture = screen.pressed(from.event) as Gesture | undefined;
      if (act && gesture) {
        const liveThread = kind === "comment" && (gone as CommentRow).thread ? stay.get(threads, (gone as CommentRow).thread!) : undefined;
        const undone = await stay.call(undo, { act }, { press: gesture, expect: liveThread ? [gone.$.revision, liveThread.$.revision] : gone.$.revision });
        if (undone.out.undone > 0) { trashTick.value += 1; return; }
      }
      await (kind === "comment"
        ? stay.call(restoreComment, { comment: id as CommentKey }, { expect: gone.$.revision })
        : stay.call(restoreThread, { thread: id as ThreadKey }, { expect: gone.$.revision }));
      trashTick.value += 1;
    } catch (error) {
      fail(error);
      toast(ground, { key: "comment-undo-refused:" + id, text: both(reasonOf(error)) });
    }
  };

  const doDelete = async (kind: "comment" | "thread", threadRow: ThreadRow, commentRow?: CommentRow) => {
    problem.value = null; pressed = true;
    const target = threadRow.on, pathThen = about(target)?.path ?? null, id = kind === "comment" ? commentRow!.comment : threadRow.thread;
    try {
      const done = kind === "comment"
        ? await stay.call(deleteComment, { comment: commentRow!.comment }, { expect: [commentRow!.$.revision, threadRow.$.revision] })
        : await stay.call(deleteThread, { thread: threadRow.thread }, { expect: threadRow.$.revision });
      trashTick.value += 1;
      if (kind === "thread" && shown.peek() === threadRow.thread) show(null);
      toast(ground, {
        key: "comment-delete:" + id,
        text: kind === "comment" ? words.deletedCommentToast : words.deletedThreadToast,
        action: { label: words.undo, onPress: from => undoDelete(kind, id, done.act, target, pathThen, from) },
      });
    } catch (error) { fail(error); }
  };

  const path = () => note.peek()?.path ?? "";
  const previewOf = (text: string) => firstWords(text, { picture: say(words.picture), formula: say(words.formula) });
  const writer = (writes: Writes, hint: Words, send: Words, focusedFrom: number) => (element: HTMLElement, own: Life) => {
    const { field } = fields(own).composer(element, { ...writes, shape: "short", label: say(hint), hint: say(hint), sendLabel: say(send), note: path }), focus = () => field.focus("end");
    if (!pressed && element.ownerDocument.defaultView!.innerWidth >= focusedFrom) own.frame(focus);
    pressed = false;
    return focus;
  };

  const entry = ({ comment: row, deletedBeforeReply }: VisibleComment, threadRow: ThreadRow): ThreadEntry => {
    const actions: ThreadEntryAction[] = [{
      id: "copy", icon: "copy", label: words.copy,
      onPress: () => { void host.home.win.peek().navigator.clipboard?.writeText(row.said.text).catch(() => {}); toast(ground, { key: "comment-copy:" + row.comment, text: words.copied }); },
    }];
    const problemRight = checkDeleteRight(row, stay.by, credit.value);
    if (problemRight === null || problemRight === "old-record" || problemRight === "unknown-author") {
      actions.push({
        id: "delete", icon: "trash-2", label: words.deleteComment, danger: true, section: "danger",
        ...(problemRight ? { blocked: both(commentRefusals[problemRight]), onPress: () => {} } : { onPress: () => doDelete("comment", threadRow, row) }),
      });
    }
    return {
      id: row.comment, at: row.$.made.at ?? "",
      body: { key: row.$.revision, draw: (element, own) => { fields(own).show(element, { text: row.said.text, shape: "short", note: path }); } },
      author: whoOf(row.$.made).author,
      actions,
      ...deletedBeforeReply ? { block: h(AlertBar, { text: fill(words.deletedBeforeReply, { person: whoOf(deletedBeforeReply).label }) }) } : {},
    };
  };

  const goneEntry = (id: CommentKey, kind: "deleted" | "on-its-way", goneRow?: CommentRow): ThreadEntry => ({
    id, at: goneRow?.$.made.at ?? "",
    author: { kind: "person", name: say(kind === "deleted" ? words.gone : words.onItsWay) },
    body: { key: kind + ":" + id, draw: () => {} },
    ...goneRow && checkDeleteRight(goneRow, stay.by, credit.value) === null
      ? { actions: [{ id: "restore", icon: "rotate-ccw", label: words.restore, onPress: () => doRestore("comment", goneRow) }] } : {},
  });

  const entriesOf = (threadRow: ThreadRow, visible: readonly VisibleComment[], gone: readonly CommentRow[]): readonly ThreadEntry[] => {
    const visibleById = new Map(visible.map(one => [one.comment.comment, one])), goneById = new Map(gone.map(one => [one.comment, one]));
    const placed = new Set<CommentKey>(), out: ThreadEntry[] = [];
    for (const line of linesOf(visible.map(one => one.comment), key => stay.fate(comments, key)) ?? []) {
      if (line.is !== "here" && !goneById.has(line.comment) && !placed.has(line.comment)) { placed.add(line.comment); out.push(goneEntry(line.comment, line.is)); }
    }
    for (const item of [...visible.map(one => one.comment), ...gone].sort(orderByMade)) {
      if (placed.has(item.comment)) continue;
      placed.add(item.comment);
      const shownItem = visibleById.get(item.comment);
      out.push(shownItem ? entry(shownItem, threadRow) : goneEntry(item.comment, "deleted", item));
    }
    return out;
  };

  const opened = state(true);
  const list = (key: string, label: Words, rows: readonly { readonly row: ThreadRow; readonly first: CommentRow }[], open: boolean) => rows.length > 0
    && h(Disclosure, { key, title: label, summary: asWritten(String(rows.length)), place: "comment." + key, ...open ? { open: opened } : {} },
      ...rows.map(({ row, first }) => h(ItemLink, { key: row.thread, title: previewOf(first.said.text), to: "message", hang: true, onOpen: () => show(row.thread) })));

  const trashRow = (key: string, titleText: string, onOpen: () => void, onRestore?: () => void) =>
    h(ActionRow, { key, label: words.deletedSection, ...onRestore ? { end: h(Button, { icon: "rotate-ccw", label: words.restore, onPress: onRestore }) } : {} },
      h(ItemLink, { title: titleText, to: "message", hang: true, onOpen }));

  const trashSection = (aboutKey: Key, goneComments: readonly CommentRow[]): Child => {
    const goneThreads = deletedNow().threads.filter(row => same(row.on, aboutKey)), total = goneThreads.length + goneComments.length;
    if (total === 0) return null;
    const allLive = [...stay.all(comments)];
    return h(Disclosure, { key: "deleted", title: words.deletedSection, summary: asWritten(String(total)), place: "comment.deleted" },
      ...goneThreads.map(row => {
        const own = allLive.filter(one => one.thread === row.thread), first = own.find(one => one.after === null) ?? own[0];
        return trashRow("del-thread:" + row.thread, first ? previewOf(first.said.text) : say(words.deleted), () => show(row.thread),
          checkDeleteThreadRight(row, own, stay.by, credit.value) === null ? () => doRestore("thread", row) : undefined);
      }),
      ...goneComments.map(row => trashRow("del-comment:" + row.comment, previewOf(row.said.text), () => { if (row.thread) show(row.thread); },
        checkDeleteRight(row, stay.by, credit.value) === null ? () => doRestore("comment", row) : undefined)),
    );
  };

  const notePage = (aboutKey: Key): Child => {
    const look = lookNow(), visibleThreads: { readonly row: ThreadRow; readonly first: CommentRow }[] = [], goneComments: CommentRow[] = [];
    for (const row of all.value) {
      const view = readThread(look, row.thread);
      goneComments.push(...view.deleted);
      const first = view.visible.find(one => one.comment.after === null)?.comment ?? view.visible[0]?.comment;
      if (first) visibleThreads.push({ row, first });
    }
    const resolved = visibleThreads.filter(({ row }) => standingOf(row).is === "resolved");
    return [
      problem.value && h(AlertBar, { key: "problem", tone: "crit", text: problem.value }),
      selected.value
        ? h(AlertBar, { key: "selected", tone: "warn", text: words.selected, exits: [{ label: words.whole, onPress: () => { selected.value = false; } }] })
        : h(Native, { key: aboutKey + " " + host.language.value, mount: (element, own) => writer(startOn(stay, draftedOn(stay, aboutKey, same), show), words.placeholder, words.send, 0)(element, own) }),
      list("open", words.open, visibleThreads.filter(one => !resolved.includes(one)), true),
      list("resolved", words.resolved, resolved, false),
      trashSection(aboutKey, goneComments),
    ];
  };

  const threadPage = (thread: ThreadKey): Child => {
    const view = readThread(lookNow(), thread), row = view.thread;
    const at = thread === wanted ? input.comment : null, back = on.value && h(Button, { key: "back", icon: "arrow-left", label: words.back, onPress: () => show(null) });
    if (!row || (!view.visible.length && !view.deleted.length)) {
      const fate = stay.fate(threads, thread);
      if (fate === "here" && [...stay.all(comments)].some(one => one.thread === thread)) return false;
      const goneThread = fate === "deleted" ? view.deletedThread : undefined;
      const ownLive = goneThread ? [...stay.all(comments)].filter(one => one.thread === thread) : [];
      return [
        back,
        problem.value && h(AlertBar, { key: "problem", tone: "crit", text: problem.value }),
        h(EmptyState, {
          key: "absent",
          reason: fate === "deleted" ? words.deleted : fate === "here" ? words.wordless : words.absent,
          ...goneThread && checkDeleteThreadRight(goneThread, ownLive, stay.by, credit.value) === null
            ? { exits: [{ label: words.restoreThread, onPress: () => doRestore("thread", goneThread) }] } : {},
        }),
      ];
    }
    const standing = standingOf(row).is, resolved = standing === "resolved", visibleComments = view.visible.map(one => one.comment);
    const confirmTitle = visibleComments.length === 0 ? words.confirmDeleteEmptyThread : visibleComments.length === 1 ? words.confirmDeleteOneThread : fill(words.confirmDeleteThread, { n: visibleComments.length });
    const endActions: Child[] = [
      ...(standing !== "resolved-unseen" ? [h(Button, { key: "resolve", icon: resolved ? "rotate-ccw" : "check", label: resolved ? words.reopen : words.resolve, onPress: press(resolved ? reopenThread : resolveThread, row) })] : []),
      ...(checkDeleteThreadRight(row, visibleComments, stay.by, credit.value) === null ? [h(UnfoldingAction, {
        key: "thread-more", icon: "ellipsis", words: "icon", toward: "start", label: words.moreActions,
        onPress: menu([{
          id: "delete-thread", icon: "trash-2", label: words.deleteThread, section: "danger",
          onPress: confirm({ title: confirmTitle, says: words.deleteSays, act: { label: words.deleteThread, onPress: () => doDelete("thread", row) }, tone: "danger" }),
        }], { label: words.moreActions }),
      })] : []),
    ];
    return [
      h(ActionRow, { key: "about", label: words.doable, ...endActions.length > 0 ? { end: endActions } : {} }, back),
      view.deletedBeforeReply && h(AlertBar, { key: "deleted-before-reply", text: fill(words.deletedBeforeReply, { person: whoOf(view.deletedBeforeReply).label }) }),
      resolved && h(AlertBar, { key: "resolved", text: words.isResolved }),
      standing === "resolved-unseen" && h(AlertBar, { key: "unseen", tone: "warn", text: words.unseen, exits: [{ label: words.resolveAnyway, onPress: press(resolveThread, row) }] }),
      problem.value && h(AlertBar, { key: "problem", tone: "crit", text: problem.value }),
      h(Thread, {
        key: thread,
        label: name.value ? fill(words.thread, { name: name.value }) : words.bare,
        entries: entriesOf(row, view.visible, view.deleted),
        place: thread,
        ...at ? { at } : {},
        composer: { key: thread + " " + resolved + " " + host.language.value, mount: writer(replyIn(stay, thread), words.answer, resolved ? words.replyReopen : words.reply, at ? Infinity : NARROW_PX) },
      }),
    ];
  };
  return () => shown.value ? threadPage(shown.value) : on.value && notePage(on.value);
}

export const drawWindow = (around: Around): Draw => (screen, stay) => {
  mount(around.host, screen, stay, surface => windowOf(around, surface, screen.input as WindowInput));
};

export interface Shell { here(): Promise<{ readonly on: Key; readonly selected: boolean } | null>; open(input: WindowInput): Promise<unknown> }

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

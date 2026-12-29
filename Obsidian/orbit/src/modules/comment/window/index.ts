import { watchPoint } from "../../../shared/points.ts";
import { moveAnchor, passages, quoteOf, type AnchorKey, type Anchors, type Evidence, type PassageRow } from "../../../contracts/anchor.ts";
import {
  addPassage, below, commentRefusals, comments, deleteComment, deleteThread, mostPassages, openNew, orderByMade, projectThread, reopenThread, resolveThread, restoreComment, restoreThread, selections, setSelection, threads,
  type BelowCode, type BelowComment, type CommentAct, type CommentKey, type CommentPassages, type NotePassage, type SelectionKey, type SelectionRow, type ThreadKey,
} from "../../../contracts/comment.ts";
import { copyLink } from "../../../contracts/detail.ts";
import type { FileKey } from "../../../contracts/document.ts";
import { drafts, type FieldsService } from "../../../contracts/editor.ts";
import { localRights } from "../../../contracts/access.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../../contracts/identity.ts";
import type { Asker, TermsShown } from "../../../contracts/mention.ts";
import { tasks, type Task, type TaskKey } from "../../../contracts/task.ts";
import { Refusal, undo, type ActId, type Draw, type Gesture, type Item, type Key, type Look, type Name, type Rec, type Stamp, type Stay } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, derived, Disclosure, EmptyState, fill, h, inlay, ItemLink, KeptAfterDelete, menu, mount, Native, state, Thread, toast, UnfoldingAction,
  type Child, type From, type Host, type Life, type Live, type Surface, type ThreadAuthor, type ThreadEntry, type ThreadEntryAction, type Words,
} from "../../../ui/index.ts";
import type { Picked } from "../../../ui/host.ts";
import { authorLabel, nameAuthor, type AuthorIdentity } from "../../../shared/author.ts";
import { modelTitle } from "../../../shared/model/levels.ts";
import { matchesScope, type CurrentPrivacy, type DiscussionChange } from "../privacy.ts";
import {
  canRestoreComment, checkDeleteRight, checkDeleteThreadRight, creditFor, linesOf, resolveIdentity, standingOf, taskBarrier,
  type IdentitySource,
} from "../rules.ts";
import { firstWords } from "./preview.ts";
import { draftedOn, replyIn, startOn, startOnPassages, unsentOn, type Asks, type Writes } from "./sending.ts";
import { drawnQuote, foldCommentText, foldQuote, passageView } from "./standing.ts";
import { unaskedIn } from "./unasked.ts";
import { onDevice, reasonOf, words } from "./words.ts";

export interface WindowInput {
  readonly embedded?: true;
  readonly on?: Key | null;
  readonly selected?: boolean | null;
  readonly thread?: ThreadKey | null;
  readonly comment?: CommentKey | null;
  readonly missingComment?: true;
  /** What has just been selected: a comment of its own, or with a thread what may be added to it. */
  readonly selection?: SelectionKey | null;
  /** The passage of the thread for which another one was selected. */
  readonly anchor?: AnchorKey | null;
}
export interface TrashReads { comments(): readonly Rec<typeof comments>[] }

/** For what the next words that are selected in the note are meant. */
export type Meant = { readonly on: Key } & ({ readonly selection: SelectionKey } | { readonly thread: ThreadKey; readonly anchor?: AnchorKey });

export interface Around {
  readonly passages: CommentPassages;
  /** Goes to the note, so that the person can select there. */
  choose(meant: Meant): Promise<void>;
  show(on: Key, span: Evidence["span"], version?: string | null): Promise<void>;
  release(selection: SelectionKey): void;
  snapshot(file: FileKey): Promise<{ version: string; locate(read: Evidence): ReturnType<Anchors["locate"]> } | null>;
  versionOf(file: FileKey): Promise<string | null>;
  readonly host: Host;
  readonly fields: FieldsService;
  readonly asker: Live<Asker | null>;
  about(on: Key, eye?: Look): { readonly name: string; readonly path: string; readonly key: Key; readonly keys: readonly Key[]; readonly scope: ReturnType<CurrentPrivacy> } | null;
  fileOf(path: string): Promise<FileKey>;
  readonly privacy: CurrentPrivacy;
  same(one: Key, other: Key): boolean;
  readonly device?: string | null;
  readonly trash?: TrashReads;
  readonly identity?: IdentitySource;
}

type ThreadRow = Rec<typeof threads>;
type CommentRow = Rec<typeof comments>;

const NARROW_PX = 600;
const both = ({ zh, en }: Name): Words => [zh, en];
const writeKey = (about: Around["about"], on: Key, eye?: Look) => about(on, eye)?.key ?? on;

function windowOf(
  { host, fields, about, same, device, privacy, trash, identity, passages: marks, choose, show: goTo, release, snapshot, versionOf, asker, fileOf }: Around,
  { stay, life, title, live, watch, ground, screen }: Surface<any, Stay>,
  input: WindowInput,
): () => Child {
  const keeping = stay.workspace.kind === "team" ? onDevice : words;
  const wanted = input.thread ?? null, say = (text: Words) => text[host.language.value === "zh" ? 0 : 1];
  const on = state<Key | null>(input.on ?? (wanted && stay.get(threads, wanted)?.on) ?? null);
  const writing = state<SelectionKey | null>(wanted ? null : input.selection ?? null), offered = state<SelectionKey | null>(wanted ? input.selection ?? null : null);
  life.own(() => { if (offered.peek()) release(offered.peek()!); });
  const shown = state<ThreadKey | null>(wanted), selected = state(input.selected === true), problem = state<Words | null>(null);
  const trashTick = state(0);
  const all = live<ThreadRow>(threads, () => {
    const note = on.value, keys = note && about(note)?.keys;
    return { where: (row: ThreadRow) => row.thread === wanted || note !== null && (keys?.includes(row.on) || same(row.on, note)) };
  });
  const ids = derived(() => all.value.map(row => row.thread).join(" "));
  const said = live<CommentRow>(comments, () => { const mine = new Set(ids.value.split(" ")); return { where: (row: CommentRow) => row.thread !== null && mine.has(row.thread) }; });
  const saved = live<Rec<typeof drafts>>(drafts, { where: (row: Rec<typeof drafts>) => row.module === "comment" });
  const picked = live<SelectionRow>(selections, { where: (row: SelectionRow) => row.$.made.by?.person === stay.me }), pointed = live<PassageRow>(passages, () => { const mine = new Set(all.value.flatMap(row => row.anchors)); return { where: (row: PassageRow) => mine.has(row.key) }; });
  const places = state<ReadonlyMap<string, NotePassage>>(new Map());
  const writingAt = state<ReadonlyMap<Evidence, { version: string; span: Evidence["span"]; changed: boolean }>>(new Map());
  life.effect(() => { on.value ??= all.value.find(row => row.thread === wanted)?.on ?? null; });
  life.effect(() => {
    const note = on.value;
    if (!note?.startsWith("file:")) return;
    let turn = 0;
    const stop = marks.watch(note as FileKey, found => {
      const mine = ++turn;
      void versionOf(note as FileKey).then(version => {
        if (turn === mine) places.value = new Map(found.filter(one => !one.shown.span || one.shown.version === version).map(one => [one.anchor, one]));
      }, error => host.report(error));
    });
    return () => { turn++; stop(); };
  });
  life.effect(() => {
    const selection = writing.value, row = selection && picked.value.find(one => one.selection === selection);
    if (!row?.file) return;
    let ended = false;
    void snapshot(row.file).then(async seen => {
      if (!seen || ended) return;
      const locations = await Promise.all(row.reads.map(async read => {
        const now = await seen.locate(read);
        return now ? [[read, { version: seen.version, ...now }] as const] : [];
      }));
      if (!ended) writingAt.value = new Map(locations.flat());
    }).catch(error => host.report(error));
    return () => { ended = true; };
  });

  const taskKey = derived(() => on.value?.startsWith("task:") ? on.value as TaskKey : null);
  const taskRow = state<Task | undefined>(undefined);
  life.effect(() => {
    const key = taskKey.value;
    if (!key) { taskRow.value = undefined; return; }
    taskRow.value = stay.get(tasks, key);
    return stay.live(tasks, { where: (row: Task) => row.key === key }, rows => { taskRow.value = rows[0]; });
  });
  const barrier = derived(() => {
    const key = taskKey.value;
    return key ? taskBarrier(stay.workspace, key, taskRow.value) : null;
  });
  const readOnly = () => Boolean(barrier.value);
  const identityNow = state<IdentityReads | undefined>(undefined);
  const identityTick = state(0);
  life.own(watchPoint(stay, identityReads, code => { identityNow.value = code; }).dispose);
  stay.on(identityChanged, () => { identityTick.value += 1; });
  const credit = derived(() => {
    void identityTick.value;
    return creditFor(stay.by, device, resolveIdentity(identity) ?? identityNow.value, localRights(stay, stay.by).maintains);
  });
  const canWrite = (row: ThreadRow, change: DiscussionChange = "content") =>
    !barrier.value && matchesScope(privacy(writeKey(about, row.on), change), row, change) && matchesScope(privacy(row.on, change), row, change);
  const canRestore = (row: CommentRow) => {
    const parent = row.thread && stay.get(threads, row.thread);
    return parent && row.$.private === parent.$.private && canWrite(parent, "visibility") && canRestoreComment(row, stay.by, credit.value);
  };
  const note = derived(() => on.value && about(on.value));
  const name = derived(() => note.value?.name ?? taskRow.value?.title ?? "");
  title(derived(() => name.value ? fill(shown.value ? words.thread : writing.value ? words.passages : words.about, { name: name.value }) : words.bare));

  let pressed = false;
  const show = (thread: ThreadKey | null) => { problem.value = null; pressed = false; writing.value = null; shown.value = thread; };
  const fail = (error: unknown, deleting = false) => {
    pressed = false;
    if (error instanceof Refusal && error.code === "too-large") { problem.value = words.tooLarge; return; }
    if (error instanceof Refusal && error.code === "changed") { problem.value = deleting ? words.changedMeanwhile : words.changedLookFirst; return; }
    const { zh, en } = reasonOf(error);
    problem.value = fill(words.failed, { reason: [zh, en] });
  };
  const attempt = async (work: () => Promise<unknown>) => {
    problem.value = null;
    try { await work(); } catch (error) { fail(error); }
  };
  const away = (work: () => Promise<void>) => attempt(async () => { await work(); screen.close(); });
  const trouble = () => problem.value && h(AlertBar, { key: "problem", tone: "crit", text: problem.value });
  const press = (operation: typeof resolveThread | typeof reopenThread, row: ThreadRow) => async () => {
    problem.value = null; pressed = true;
    try { await stay.call(operation, { thread: row.thread }, { expect: row.$.revision }); } catch (error) { fail(error); }
  };

  const views = () => {
    void trashTick.value;
    const byId = new Map(all.value.map(row => [row.thread, row]));
    const live = Map.groupBy(said.value, row => row.thread);
    const gone = Map.groupBy(trash?.comments() ?? [], row => row.thread);
    return (id: ThreadKey) => projectThread(stay, byId.get(id), live.get(id) ?? [], gone.get(id) ?? []);
  };

  const whoOf = (made: Stamp): { readonly author: ThreadAuthor; readonly label: string; readonly words: Words; readonly you: boolean } => {
    void identityTick.value;
    const given = resolveIdentity(identity);
    const reads: AuthorIdentity | undefined = identityNow.value ?? (given?.byline ? {
      byline: wrote => {
        const found = given.byline!(wrote);
        const sure = "sure" in found && typeof found.sure === "string"
          ? found.sure as ReturnType<IdentityReads["byline"]>["sure"]
          : (found.you || found.person !== null ? "known" : "open");
        return { ...found, sure };
      },
      ...(given.mine ? { mine: () => given.mine!() } : {}),
    } : undefined);
    const named = nameAuthor(made, {
      me: stay.me,
      workspace: stay.workspace.kind,
      device,
      identity: reads,
      nameOf: id => stay.nameOf(id),
    });
    const name = say(named.name);
    const behalf = named.behalf ? say(named.behalf) : undefined;
    const author: ThreadAuthor = named.kind === "agent"
      ? { kind: "agent", name, ...(named.model ? { model: modelTitle(named.model) } : {}), ...(behalf ? { behalf } : {}) }
      : { kind: named.kind, name };
    const labelWords = authorLabel(named);
    return { author, label: say(labelWords), words: labelWords, you: named.you };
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

  const undoDelete = async (kind: "comment" | "thread", id: CommentKey | ThreadKey, act: ActId | undefined, parent: ThreadRow, from: From) => {
    try {
      if (!canWrite(parent, "visibility")) {
        problem.value = words.undoUnavailable;
        toast(ground, { key: "comment-undo-refused:" + id, text: words.undoUnavailable });
        return;
      }
      const view = kind === "thread" ? views()(id as ThreadKey) : null;
      const gone = kind === "comment"
        ? trash?.comments().find(one => one.comment === id)
        : view!.deletedThread ?? (view!.deletedBeforeReply ? view!.thread : undefined);
      if (!gone) {
        toast(ground, { key: "comment-undo-finished:" + id, text: words.nothingToUndo });
        return;
      }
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
      toast(ground, { key: "comment-undo-refused:" + id, text: problem.value ?? both(reasonOf(error)) });
    }
  };

  const doDelete = async (kind: "comment" | "thread", threadRow: ThreadRow, commentRow?: CommentRow) => {
    problem.value = null; pressed = true;
    const id = kind === "comment" ? commentRow!.comment : threadRow.thread;
    try {
      const done = kind === "comment"
        ? await stay.call(deleteComment, { comment: commentRow!.comment }, { expect: [commentRow!.$.revision, threadRow.$.revision] })
        : await stay.call(deleteThread, { thread: threadRow.thread }, { expect: threadRow.$.revision });
      trashTick.value += 1;
      if (kind === "thread" && shown.peek() === threadRow.thread) show(null);
      toast(ground, {
        key: "comment-delete:" + id,
        text: kind === "comment" ? words.deletedCommentToast : words.deletedThreadToast,
        action: { label: words.undo, onPress: from => undoDelete(kind, id, done.act, threadRow, from) },
      });
    } catch (error) { fail(error, true); }
  };

  const path = () => note.peek()?.path ?? "";
  const previewOf = (text: string) => firstWords(text, { picture: say(words.picture), formula: say(words.formula) });
  const byPerson = (event: unknown) => screen.pressed(event) as Gesture | undefined, unasked = unaskedIn(stay, life, asker, byPerson);
  const writer = (writesOf: (asks: Asks) => Writes, hint: Words, send: Words, focusedFrom: number) => (element: HTMLElement, own: Life) => {
    let last: { readonly event: Event; readonly terms: TermsShown } | null = null;
    const keep = (event: Event): void => { if (box.state !== "sending" && box.state !== "asking") last = { event, terms: asker.peek()?.terms() ?? new Map() }; };
    own.on(element, "click", keep, { capture: true });
    own.on(element, "keydown", event => { if (event.key === "Enter") keep(event); }, { capture: true });
    const writes = writesOf({ get asker() { return asker.peek(); }, fileOf, now: () => host.clock.now(), press: () => { const { event, terms } = last ?? { event: null, terms: new Map() }; last = null; return { press: byPerson(event), terms }; } });
    const box = fields(own).composer(element, { ...writes, asksAgents: true, send: async (text, sending) => { try { return await writes.send(text, sending); } finally { unasked.look(); } }, shape: "short", get label() { return say(hint); }, get hint() { return say(hint); }, get sendLabel() { return say(send); }, note: path }), focus = () => box.field.focus("end");
    const [, , kind, id] = writes.draft;
    if (kind === "new") own.own(() => { if (box.state === "empty") release(id as SelectionKey); });
    if (!input.embedded && !pressed && element.ownerDocument.defaultView!.innerWidth >= focusedFrom) own.frame(focus);
    pressed = false;
    return focus;
  };
  const others = watch<readonly Item<unknown, BelowCode>[]>(show => stay.items(below, show), []), acts = state<ReadonlyMap<string, ReadonlyMap<Key, readonly CommentAct[]>>>(new Map());
  const inSight = derived(() => said.value.flatMap(({ thread, comment }) => thread === shown.value ? [comment] : []).join(" "));
  life.effect(() => {
    const comments = inSight.value.split(" ").filter(Boolean) as CommentKey[], stops = others.value.flatMap(({ id, code }) => code?.acts ? [code.acts(stay, comments, found => { acts.value = new Map(acts.peek()).set(id, found); })] : []);
    return () => { for (const stop of stops) stop(); };
  });
  const actsOn = (on: CommentKey): ThreadEntryAction[] => [...acts.value.values()].flatMap(found => found.get(on) ?? []).map(({ id, icon, name, run }) => ({
    id, icon, label: both(name), onPress: async ({ event }) => { problem.value = null; try { await run(byPerson(event)); } catch (error) { fail(error); } },
  }));
  const beneath = (on: CommentKey): Child => [
    unasked.under(on),
    ...others.value.flatMap(({ id, code }) => code ? h(Native, { key: id, mount: (element: HTMLElement, own: Life) => inlay(code.draw, element, own, stay, { host, input: { on } satisfies BelowComment, pressed: byPerson }) }) : []),
  ];
  const quotes = derived(() => new Map<string, string>(pointed.value.flatMap(row => {
    const was = row.chosen ?? row.read ?? places.value.get(row.key)?.shown.was;
    return was ? [[row.key, quoteOf(was)] as const] : [];
  })));
  const jump = (anchor: AnchorKey) => () => away(() => {
    const now = places.peek().get(anchor)?.shown;
    return goTo(on.peek()!, now?.span, now?.version);
  });

  const entry = (row: CommentRow, threadRow: ThreadRow): ThreadEntry => {
    const linkInput = { item: threadRow.on, at: `comments/${row.comment}` };
    const canCopyLink = !threadRow.on.startsWith("file:") && typeof stay.may === "function" && stay.may(copyLink, linkInput).yes;
    const actions: ThreadEntryAction[] = [
      ...actsOn(row.comment),
      ...(canCopyLink ? [{ id: "copy-link", icon: "link", label: words.copyLink, onPress: ({ event }: From) => { void Promise.resolve(stay.call(copyLink, linkInput, { press: byPerson(event) })).catch(fail); } }] : []),
      {
        id: "copy", icon: "copy", label: words.copy,
        onPress: () => { void host.home.win.peek().navigator.clipboard?.writeText(row.said.text).catch(() => {}); toast(ground, { key: "comment-copy:" + row.comment, text: words.copied }); },
      },
    ];
    const problemRight = checkDeleteRight(row, stay.by, credit.value);
    if (canWrite(threadRow, "visibility") && problemRight !== "not-yours") {
      actions.push({
        id: "delete", icon: "trash-2", label: words.deleteComment, danger: true, section: "danger",
        ...(problemRight ? { blocked: both(commentRefusals[problemRight]), onPress: () => {} } : { onPress: () => doDelete("comment", threadRow, row) }),
      });
    }
    const foldedBody = foldCommentText(row.said.text);
    return {
      id: row.comment, at: row.$.made.at ?? "",
      body: { key: row.$.revision, draw: (element, own) => { fields(own).show(element, { text: row.said.text, shape: "short", note: path }); } },
      ...foldedBody !== null ? { fold: { key: row.$.revision + ":fold", draw: (element, own) => { fields(own).show(element, { text: foldedBody, shape: "short", note: path }); } } } : {},
      author: whoOf(row.$.made).author,
      actions,
      block: beneath(row.comment),
      ...row.about && quotes.value.has(row.about) ? { anchor: { passage: drawnQuote(quotes.value.get(row.about)!), onJump: jump(row.about) } } : {},
    };
  };

  const goneEntry = (id: CommentKey, kind: "deleted" | "on-its-way", goneRow?: CommentRow): ThreadEntry => ({
    id, at: "",
    body: { key: kind + ":" + host.language.value, draw: element => { element.textContent = say(kind === "deleted" ? words.gone : words.onItsWay); } },
    ...goneRow && canRestore(goneRow)
      ? { actions: [{ id: "restore", icon: "rotate-ccw", label: words.restore, onPress: () => doRestore("comment", goneRow) }] } : {},
  });

  const entriesOf = (threadRow: ThreadRow, visible: readonly CommentRow[], gone: readonly CommentRow[]): readonly ThreadEntry[] => {
    const goneIds = new Set(gone.map(one => one.comment));
    const placed = new Set<CommentKey>(), out: ThreadEntry[] = [];
    for (const line of linesOf(visible, key => stay.fate(comments, key)) ?? []) {
      if (line.is !== "here" && !goneIds.has(line.comment) && !placed.has(line.comment)) { placed.add(line.comment); out.push(goneEntry(line.comment, line.is)); }
    }
    for (const item of [...visible, ...gone].sort(orderByMade)) {
      if (placed.has(item.comment)) continue;
      placed.add(item.comment);
      out.push(goneIds.has(item.comment) ? goneEntry(item.comment, "deleted", item) : entry(item, threadRow));
    }
    return out;
  };

  const list = (key: string, label: Words, rows: readonly { readonly row: ThreadRow; readonly first: CommentRow }[], open: boolean) => rows.length > 0
    && h(Disclosure, { key, label, place: "comment." + key, folds: [{ id: key, waits: open, says: fill(words.counted, { name: label, n: rows.length }), draw: () => rows.map(({ row, first }) => h(ItemLink, { key: row.thread, title: previewOf(first.said.text), to: "message", hang: true, onOpen: () => show(row.thread) })) }] });

  const trashRow = (key: string, titleText: string, onOpen: () => void, onRestore?: () => void) =>
    h(ActionRow, { key, label: words.deletedSection, ...onRestore ? { end: h(Button, { icon: "rotate-ccw", label: words.restore, onPress: onRestore }) } : {} },
      h(ItemLink, { title: titleText, to: "message", hang: true, onOpen }));

  const trashSection = (goneThreads: readonly Child[], goneComments: readonly CommentRow[]): Child => {
    const total = goneThreads.length + goneComments.length;
    if (total === 0) return null;
    return h(Disclosure, { key: "deleted", label: words.deletedSection, place: "comment.deleted", folds: [{ id: "deleted", says: fill(words.counted, { name: words.deletedSection, n: total }), draw: () => [
      ...goneThreads,
      ...goneComments.map(row => trashRow("del-comment:" + row.comment, previewOf(row.said.text), () => { if (row.thread) show(row.thread); },
        canRestore(row) ? () => doRestore("comment", row) : undefined)),
    ] }] });
  };

  const draftPage = (selection: SelectionKey): Child => {
    const row = picked.value.find(one => one.selection === selection), about = on.value;
    if (!about) return false;
    const reads = row?.reads ?? [], scope = privacy(about), allowed = scope === "shared";
    return [
      trouble(),
      !allowed && h(AlertBar, { key: "private", tone: "warn", text: scope === "private" ? words.privatePassage : words.unknown }),
      h(Thread, {
        key: selection, label: fill(words.passages, { name: name.value }), entries: [],
        empty: {
          reason: reads.length ? words.pointed : words.dropped,
          starters: allowed && reads.length < mostPassages
            ? [{ label: reads.length ? words.another : words.choose, onPick: () => away(() => choose({ on: about, selection })) }]
            : [],
        },
        passages: reads.map((read, index) => {
          const now = writingAt.value.get(read);
          return {
            key: String(index), ...foldQuote(quoteOf(read)), ...now?.changed ? { says: words.whileWriting } : {},
            ...now?.span ? { onJump: () => away(() => goTo(about, now.span, now.version)) } : {},
            ...row && reads.length > 1 ? { onRemove: () => attempt(async () => stay.call(setSelection, { selection, file: row.file!, reads: row.reads.filter((_, at) => at !== index) })) } : {},
          };
        }),
        composer: { key: selection, mount: writer(asks => startOnPassages(stay, selection, show, asks), words.placeholder, words.send, 0) },
      }),
    ];
  };

  const unsentList = (about: Key) => {
    void saved.value;
    void picked.value;
    const unsent = unsentOn(stay, about, same);
    return unsent.length > 0 && h(Disclosure, { key: "unsent", label: words.unsent, place: "comment.unsent", folds: [{ id: "unsent", waits: true, says: fill(words.counted, { name: words.unsent, n: unsent.length }), draw: () =>
      unsent.map(({ selection, preview }) => h(ItemLink, { key: selection, title: firstWords(preview, { picture: say(words.picture), formula: say(words.formula) }), to: "message", hang: true, onOpen: () => { writing.value = selection; } })) }] });
  };

  const notePage = (requested: Key): Child => {
    const aboutKey = writeKey(about, requested);
    const viewOf = views(), goneThreads: Child[] = [], visibleThreads: { readonly row: ThreadRow; readonly first: CommentRow }[] = [], goneComments: CommentRow[] = [];
    const keys = about(aboutKey)?.keys;
    for (const row of all.value) {
      if (!keys?.includes(row.on) && !same(row.on, aboutKey)) continue;
      const view = viewOf(row.thread);
      const first = view.visible.find(one => one.after === null) ?? view.visible[0];
      if (view.deletedThread) {
        goneThreads.push(trashRow("del-thread:" + row.thread, first ? previewOf(first.said.text) : say(words.deleted),
          () => show(row.thread), canWrite(row, "visibility") ? () => doRestore("thread", row) : undefined));
      } else {
        goneComments.push(...view.deleted);
        if (first) visibleThreads.push({ row, first });
      }
    }
    const resolved = visibleThreads.filter(({ row }) => standingOf(row).is === "resolved");
    const scope = privacy(aboutKey);
    return [
      trouble(),
      scope === "private" && h(AlertBar, { key: "private", text: keeping.privateStart }),
      readOnly() ? null : scope === "unknown" && !barrier.value ? h(AlertBar, { key: "unknown", tone: "warn", text: words.unknown }) : selected.value
        ? h(AlertBar, { key: "selected", tone: "warn", text: scope === "private" ? words.privatePassage : words.selected, exits: [{ label: words.whole, onPress: () => { selected.value = false; } }] })
        : h(Native, { key: aboutKey, mount: (element, own) => writer(asks => startOn(stay, draftedOn(stay, aboutKey, (one, other) => same(one, other) && privacy(one) === scope), show, asks), words.placeholder, words.send, 0)(element, own) }),
      unsentList(aboutKey),
      list("open", words.open, visibleThreads.filter(row => !resolved.includes(row)), true),
      list("resolved", words.resolved, resolved, false),
      trashSection(goneThreads, goneComments),
    ];
  };

  /** Words that were selected for this thread: nothing is written before the person says for what. */
  const offer = (thread: ThreadKey) => {
    const selection = offered.value, row = picked.value.find(one => one.selection === selection), first = row?.reads[0], anchor = input.anchor;
    if (!selection || !row || !first) return false;
    const { version: since, span } = first;
    const take = () => attempt(async () => {
      if (!row.file || privacy(row.file) !== "shared") throw new Refusal("private", commentRefusals.private);
      if (anchor) await stay.call(moveAnchor, { anchor, to: { at: row.file, since, ...span ? { span } : {} } });
      else await stay.call(addPassage, { thread, on: { selection } });
      offered.value = null;
      release(selection);
    });
    return h(AlertBar, {
      key: "offered", icon: "file-text", text: fill(words.chosen, { words: drawnQuote(quoteOf(first)).slice(0, 80) }),
      exits: [{ label: anchor ? words.thisOne : words.addHere, onPress: take }, { label: words.separate, onPress: () => { offered.value = null; shown.value = null; writing.value = selection; } }],
    });
  };
  const threadPage = (thread: ThreadKey): Child => {
    const view = views()(thread), row = view.thread;
    const at = thread === wanted ? input.comment : null;
    const backLabel = input.embedded
      ? words.taskBack
      : taskKey.value
        ? (taskRow.value?.title ? fill(words.taskBackNamed, { name: taskRow.value.title }) : words.taskBackGeneric)
        : words.back;
    const back = on.value && h(Button, { key: "back", icon: "arrow-left", label: backLabel, onPress: () => show(null) });
    if (!row || (!view.visible.length && !view.deleted.length)) {
      const goneThread = view.deletedThread;
      return [
        back,
        trouble(),
        h(EmptyState, {
          key: "absent",
          reason: goneThread ? words.deleted : row ? words.wordless : words.absent,
          ...goneThread && canWrite(goneThread, "visibility")
            ? { exits: [{ label: words.restoreThread, onPress: () => doRestore("thread", goneThread) }] } : {},
        }),
      ];
    }
    const visibleComments = view.visible;
    const standing = standingOf(row).is, resolved = standing === "resolved";
    const page = about(row.on), target = page?.key ?? row.on, scope = page?.scope ?? privacy(target), writable = canWrite(row);
    const canPoint = writable && scope === "shared";
    const deletedStamp = view.deletedBeforeReply;
    const deleter = deletedStamp && whoOf(deletedStamp);
    const canDeleteThread = canWrite(row, "visibility") && checkDeleteThreadRight(row, visibleComments, stay.by, credit.value) === null;
    const endActions: Child[] = !canWrite(row, "visibility") ? [] : [
      ...(writable && standing !== "resolved-unseen" ? [h(Button, { key: "resolve", icon: resolved ? "rotate-ccw" : "check", label: resolved ? words.reopen : words.resolve, onPress: press(resolved ? reopenThread : resolveThread, row) })] : []),
      ...(canDeleteThread ? [h(UnfoldingAction, {
        key: "thread-more", icon: "ellipsis", words: "icon", toward: "start", label: words.moreActions,
        onPress: menu([{
          id: "delete-thread", icon: "trash-2", label: words.deleteThread, section: "danger",
          onPress: () => doDelete("thread", row),
        }], { label: words.moreActions }),
      })] : []),
    ];
    return [
      h(ActionRow, { key: "about", label: words.doable, ...endActions.length > 0 ? { end: endActions } : {} }, back, canPoint && row.on.startsWith("file:") && row.anchors.length < mostPassages && h(Button, { key: "add", icon: "plus", label: words.another, onPress: () => away(() => choose({ on: row.on, thread })) })),
      deleter && h(KeptAfterDelete, {
        key: "deleted-before-reply",
        who: deleter.words,
        ...(deletedStamp?.at ? { at: deletedStamp.at } : {}),
        ...(canDeleteThread ? { onDelete: () => doDelete("thread", row) } : {}),
      }),
      !barrier.value && !writable && (scope === "unknown"
        ? h(AlertBar, { key: "unknown", tone: "warn", text: words.unknown })
        : h(AlertBar, { key: "changed", text: row.$.private ? words.formerlyPrivate : scope === "private" ? keeping.formerlyShared : words.earlierLocation,
            exits: [{ label: scope === "private" ? words.startPrivate : words.startShared, onPress: () => attempt(async () => { on.value = page ? await fileOf(page.path) : target; show(null); }) }] })),
      writable && row.$.private && h(AlertBar, { key: "private", text: keeping.privateHere }),
      writable && resolved && h(AlertBar, { key: "resolved", text: words.isResolved }),
      writable && standing === "resolved-unseen" && h(AlertBar, { key: "unseen", tone: "warn", text: words.unseen, exits: [{ label: words.resolveAnyway, onPress: press(resolveThread, row) }] }),
      trouble(),
      canPoint && offer(thread),
      h(Thread, {
        passages: row.anchors.map(anchor => {
          const { shown: now } = places.value.get(anchor) ?? {}, file = on.value;
          const quote = quotes.value.get(anchor) ?? (now?.was ? quoteOf(now.was) : "…");
          return passageView(anchor, quote, now, { ...now?.span ? { onJump: jump(anchor) } : {}, ...file && canPoint ? { onChoose: () => away(() => choose({ on: file, thread, anchor })) } : {} });
        }),
        key: thread, label: name.value ? fill(words.thread, { name: name.value }) : words.bare, entries: entriesOf(row, view.visible, view.deleted), place: thread, ...at ? { at } : {},
        ...readOnly() || !writable ? {} : { composer: { key: `${thread} ${resolved}`, mount: writer(asks => replyIn(stay, thread, asks), words.answer, resolved ? words.replyReopen : words.reply, at ? Infinity : NARROW_PX) } },
      }),
    ];
  };
  return () => [
    barrier.value && h(AlertBar, { key: "read-only", tone: "warn", text: both(barrier.value) }),
    input.missingComment && !shown.value && h(AlertBar, { key: "missing-comment", text: words.missingComment }),
    shown.value ? threadPage(shown.value) : writing.value ? draftPage(writing.value) : on.value && notePage(on.value),
  ];
}

export const drawWindow = (around: Around): Draw => (screen, stay) => {
  mount(around.host, screen, stay, surface => windowOf(around, surface, screen.input as WindowInput));
};

type NoteSelection = { readonly path: string; readonly picked: Picked | null };

export interface Shell {
  readonly about: Around["about"];
  readonly signal?: AbortSignal;
  ready?(eye?: Look): Promise<unknown>;
  capture(eye: Look): NoteSelection | null;
  here(note: NoteSelection, eye: Look, still?: () => boolean): Promise<WindowInput | null>;
  open(input: WindowInput): Promise<unknown>;
}

export const commentWindow = ({ capture, here, open, about: locate, ready, signal }: Shell) => {
  let opening = 0;
  const still = (turn: number) => turn === opening && !signal?.aborted;
  return {
    async openNew({ on }: { readonly on?: Key | null }, eye: Look) {
      const turn = ++opening, note = on ? null : capture(eye);
      await ready?.(eye);
      if (!still(turn)) return { shown: "here" } as const;
      const about = on ? { on: writeKey(locate, on, eye) } : note && await here(note, eye, () => still(turn));
      if (!still(turn)) return { shown: "here" } as const;
      if (!about) throw new Refusal("no-note", openNew.refuses["no-note"]);
      await open(about);
      return { shown: "here" } as const;
    },
    async openThread(input: { readonly thread: ThreadKey; readonly comment?: CommentKey | null }, eye?: Look) {
      const turn = ++opening;
      await ready?.(eye);
      if (!still(turn)) return { shown: "here" } as const;
      await open(input);
      return { shown: "here" } as const;
    },
  };
};

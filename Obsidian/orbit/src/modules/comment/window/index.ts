import { moveAnchor, passages, type AnchorKey, type Anchors, type Evidence, type PassageRow } from "../../../contracts/anchor.ts";
import {
  addPassage, commentRefusals, comments, mostPassages, openNew, reopenThread, resolveThread, selections, setSelection, threads,
  type CommentKey, type CommentPassages, type NotePassage, type SelectionKey, type SelectionRow, type ThreadKey,
} from "../../../contracts/comment.ts";
import type { FileKey } from "../../../contracts/document.ts";
import { drafts, type FieldsService } from "../../../contracts/editor.ts";
import { Refusal, type Draw, type Key, type Rec, type Stay } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, Disclosure, EmptyState, ItemLink, Native, Thread, asWritten, derived, fill, h, mount, state,
  type Child, type Host, type Life, type Surface, type ThreadEntry, type Words,
} from "../../../ui/index.ts";
import type { TargetPrivacy } from "../../../shared/privacy.ts";
import { matchesScope } from "../privacy.ts";
import { standingOf } from "../rules.ts";
import { firstWords } from "./preview.ts";
import { draftedOn, replyIn, startOn, startOnPassages, unsentOn, type Writes } from "./sending.ts";
import { drawnQuote, passageView, quoteOf } from "./standing.ts";
import { onDevice, reasonOf, words } from "./words.ts";

export interface WindowInput {
  readonly on?: Key | null;
  readonly selected?: boolean | null;
  readonly thread?: ThreadKey | null;
  readonly comment?: CommentKey | null;
  /** What has just been selected: a comment of its own, or with a thread what may be added to it. */
  readonly selection?: SelectionKey | null;
  /** The passage of the thread for which another one was selected. */
  readonly anchor?: AnchorKey | null;
}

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
  about(on: Key): { readonly name: string; readonly path: string; readonly key: Key; readonly keys: readonly Key[] } | null;
  privacy(on: Key): TargetPrivacy;
  same(one: Key, other: Key): boolean;
}

type ThreadRow = Rec<typeof threads>;
type CommentRow = Rec<typeof comments>;

const NARROW_PX = 600;

function windowOf({ host, fields, about, same, passages: marks, choose, show: goTo, privacy, release, snapshot, versionOf }: Around, { stay, life, title, live, screen }: Surface<any, Stay>, input: WindowInput): () => Child {
  const keeping = stay.workspace.kind === "team" ? onDevice : words;
  const wanted = input.thread ?? null, say = (text: Words) => text[host.language.value === "zh" ? 0 : 1];
  const on = state<Key | null>(input.on ?? (wanted && stay.get(threads, wanted)?.on) ?? null);
  const writing = state<SelectionKey | null>(wanted ? null : input.selection ?? null), offered = state<SelectionKey | null>(wanted ? input.selection ?? null : null);
  life.own(() => { if (offered.peek()) release(offered.peek()!); });
  const shown = state<ThreadKey | null>(wanted), selected = state(input.selected === true), problem = state<Words | null>(null);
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

  const note = derived(() => on.value && about(on.value));
  const name = derived(() => note.value?.name ?? "");
  title(derived(() => name.value ? fill(shown.value ? words.thread : writing.value ? words.passages : words.about, { name: name.value }) : words.bare));

  let pressed = false;
  const show = (thread: ThreadKey | null) => { problem.value = null; pressed = false; writing.value = null; shown.value = thread; };
  const attempt = async (work: () => Promise<unknown>) => {
    problem.value = null;
    try { await work(); } catch (error) {
      const { zh, en } = reasonOf(error);
      problem.value = fill(words.failed, { reason: [zh, en] });
    }
  };
  const away = (work: () => Promise<void>) => attempt(async () => { await work(); screen.close(); });
  const trouble = () => problem.value && h(AlertBar, { key: "problem", tone: "crit", text: problem.value });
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
  const writer = (writes: Writes, hint: Words, send: Words, focusedFrom: number) => (element: HTMLElement, own: Life) => {
    const composer = fields(own).composer(element, { ...writes, shape: "short", label: say(hint), hint: say(hint), sendLabel: say(send), note: path }), focus = () => composer.field.focus("end");
    const [, , kind, id] = writes.draft;
    if (kind === "new") own.own(() => { if (composer.state === "empty") release(id as SelectionKey); });
    if (!pressed && element.ownerDocument.defaultView!.innerWidth >= focusedFrom) own.frame(focus);
    pressed = false;
    return focus;
  };
  const quotes = derived(() => new Map<string, string>(pointed.value.flatMap(row => {
    const was = row.chosen ?? row.read ?? places.value.get(row.key)?.shown.was;
    return was ? [[row.key, quoteOf(was)] as const] : [];
  })));
  const jump = (anchor: AnchorKey) => () => away(() => {
    const now = places.peek().get(anchor)?.shown;
    return goTo(on.peek()!, now?.span, now?.version);
  });
  const entry = (row: CommentRow): ThreadEntry => {
    const { made } = row.$, { person, agent } = made.by ?? {}, me = person === stay.me && !("old" in made && made.old), known = person === undefined ? say(words.somebody) : stay.nameOf(person), name = me && known === person ? say(words.me) : known;
    return {
      id: row.comment, at: made.at ?? "",
      body: { key: row.$.revision, draw: (element, own) => { fields(own).show(element, { text: row.said.text, shape: "short", note: path }); } },
      author: agent ? { kind: "agent", name: agent.id, ...me ? {} : { behalf: name } } : { kind: me ? "me" : "person", name },
      ...row.about && quotes.value.has(row.about) ? { anchor: { passage: drawnQuote(quotes.value.get(row.about)!), onJump: jump(row.about) } } : {},
    };
  };

  const opened = state(true);
  const links = (rows: readonly ThreadRow[]) => rows.flatMap(({ thread }) => {
    const own = said.value.filter(row => row.thread === thread), first = own.find(row => row.after === null) ?? own[0];
    return first ? h(ItemLink, { key: thread, title: firstWords(first.said.text, { picture: say(words.picture), formula: say(words.formula) }), to: "message", hang: true, onOpen: () => show(thread) }) : [];
  });
  const list = (key: string, label: Words, rows: readonly ThreadRow[], open: boolean) => rows.length > 0
    && h(Disclosure, { key, title: label, summary: asWritten(String(rows.length)), place: `comment.${key}`, ...open ? { open: opened } : {} }, ...links(rows));

  const draftPage = (selection: SelectionKey): Child => {
    const row = picked.value.find(one => one.selection === selection), about = on.value;
    if (!about) return false;
    const reads = row?.reads ?? [], scope = privacy(about), allowed = scope === "shared";
    return [
      trouble(),
      !allowed && h(AlertBar, { key: "private", tone: "warn", text: scope === "private" ? words.privatePassage : words.unknown }),
      h(Thread, {
        key: selection, label: fill(words.passages, { name: name.value }), entries: [],
        empty: reads.length ? { reason: words.pointed } : {
          reason: words.dropped,
          starters: allowed ? [{ label: words.choose, onPick: () => away(() => choose({ on: about, selection })) }] : [],
        },
        passages: reads.map((read, index) => {
          const now = writingAt.value.get(read);
          return {
            key: String(index), text: drawnQuote(quoteOf(read)), ...now?.changed ? { says: words.whileWriting } : {},
            ...now?.span ? { onJump: () => away(() => goTo(about, now.span, now.version)) } : {},
            ...row && reads.length > 1 ? { onRemove: () => attempt(async () => stay.call(setSelection, { selection, file: row.file!, reads: row.reads.filter((_, at) => at !== index) })) } : {},
          };
        }),
        composer: { key: `${selection} ${host.language.value}`, mount: writer(startOnPassages(stay, selection, show), words.placeholder, words.send, 0) },
      }),
      allowed && reads.length > 0 && reads.length < mostPassages && h(ActionRow, { key: "more", label: words.doable }, h(Button, { icon: "plus", label: words.another, onPress: () => away(() => choose({ on: about, selection })) })),
    ];
  };

  const unsentList = (about: Key) => {
    void saved.value;
    void picked.value;
    const unsent = unsentOn(stay, about, same);
    return unsent.length > 0 && h(Disclosure, { key: "unsent", title: words.unsent, summary: asWritten(String(unsent.length)), place: "comment.unsent", open: opened },
      ...unsent.map(({ selection, preview }) => h(ItemLink, { key: selection, title: firstWords(preview, { picture: say(words.picture), formula: say(words.formula) }), to: "message", hang: true, onOpen: () => { writing.value = selection; } })));
  };

  const notePage = (about: Key): Child => {
    const rows = all.value.filter(row => said.value.some(one => one.thread === row.thread)), resolved = rows.filter(row => standingOf(row).is === "resolved");
    const scope = privacy(about);
    return [
      scope === "private" && h(AlertBar, { key: "private", text: keeping.privateStart }),
      scope === "unknown" ? h(AlertBar, { key: "unknown", tone: "warn", text: words.unknown }) : selected.value
        ? h(AlertBar, { key: "selected", tone: "warn", text: scope === "private" ? words.privatePassage : words.selected, exits: [{ label: words.whole, onPress: () => { selected.value = false; } }] })
        : h(Native, { key: `${about} ${host.language.value}`, mount: (element, own) => writer(startOn(stay, draftedOn(stay, about, (one, other) => same(one, other) && privacy(one) === scope), show), words.placeholder, words.send, 0)(element, own) }),
      unsentList(about),
      list("open", words.open, rows.filter(row => !resolved.includes(row)), true),
      list("resolved", words.resolved, resolved, false),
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
    const row = all.value.find(one => one.thread === thread), rows = said.value.filter(one => one.thread === thread);
    const at = thread === wanted ? input.comment : null, back = on.value && h(Button, { key: "back", icon: "arrow-left", label: words.back, onPress: () => show(null) });
    if (!row || !rows.length) {
      const fate = stay.fate(threads, thread);
      if (fate === "here" && [...stay.all(comments)].some(one => one.thread === thread)) return false;
      return [back, h(EmptyState, { key: "absent", reason: fate === "deleted" ? words.deleted : fate === "here" ? words.wordless : words.absent })];
    }
    const standing = standingOf(row).is, resolved = standing === "resolved";
    const target = about(row.on)?.key ?? row.on, scope = privacy(target), writable = matchesScope(scope, row) && matchesScope(privacy(row.on), row);
    const canPoint = writable && scope === "shared";
    return [
      h(ActionRow, {
        key: "about", label: words.doable,
        ...(!writable || standing === "resolved-unseen") ? {} : { end: h(Button, { icon: resolved ? "rotate-ccw" : "check", label: resolved ? words.reopen : words.resolve, onPress: press(resolved ? reopenThread : resolveThread, row) }) },
      }, back, canPoint && row.on.startsWith("file:") && row.anchors.length < mostPassages && h(Button, { key: "add", icon: "plus", label: words.another, onPress: () => away(() => choose({ on: row.on, thread })) })),
      !writable && (scope === "unknown"
        ? h(AlertBar, { key: "unknown", tone: "warn", text: words.unknown })
        : h(AlertBar, { key: "changed", text: row.$.private ? words.formerlyPrivate : keeping.formerlyShared,
            exits: [{ label: row.$.private ? words.startShared : words.startPrivate, onPress: () => { on.value = target; show(null); } }] })),
      writable && row.$.private && h(AlertBar, { key: "private", text: keeping.privateHere }),
      writable && resolved && h(AlertBar, { key: "resolved", text: words.isResolved }),
      writable && standing === "resolved-unseen" && h(AlertBar, { key: "unseen", tone: "warn", text: words.unseen, exits: [{ label: words.resolveAnyway, onPress: press(resolveThread, row) }] }),
      trouble(),
      canPoint && offer(thread),
      h(Thread, {
        passages: row.anchors.map(anchor => {
          const { shown: now } = places.value.get(anchor) ?? {}, file = on.value;
          return passageView(anchor, quotes.value.get(anchor) ?? "…", now, { ...now?.span ? { onJump: jump(anchor) } : {}, ...file && canPoint ? { onChoose: () => away(() => choose({ on: file, thread, anchor })) } : {} });
        }),
        key: thread, label: name.value ? fill(words.thread, { name: name.value }) : words.bare, entries: rows.map(entry), place: thread, ...at ? { at } : {},
        ...!writable ? {} : { composer: { key: `${thread} ${resolved} ${host.language.value}`, mount: writer(replyIn(stay, thread), words.answer, resolved ? words.replyReopen : words.reply, at ? Infinity : NARROW_PX) } },
      }),
    ];
  };
  return () => shown.value ? threadPage(shown.value) : writing.value ? draftPage(writing.value) : on.value && notePage(on.value);
}

export const drawWindow = (around: Around): Draw => (screen, stay) => {
  mount(around.host, screen, stay, surface => windowOf(around, surface, screen.input as WindowInput));
};

export interface Shell {
  /** The open note and what is selected in it, taken at the moment of asking. */
  here(): Promise<WindowInput | null>;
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

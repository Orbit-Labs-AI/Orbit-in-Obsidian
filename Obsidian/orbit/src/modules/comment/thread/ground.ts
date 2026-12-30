import { localRights } from "../../../contracts/access.ts";
import type { Anchors, Evidence } from "../../../contracts/anchor.ts";
import type { ItemTalk } from "../../../contracts/comment-items.ts";
import { comments, discussionPrivacy, threads, type Comment, type CommentPassages, type SelectionKey, type Thread, type ThreadKey } from "../../../contracts/comment.ts";
import type { FileKey } from "../../../contracts/document.ts";
import type { FieldsService } from "../../../contracts/editor.ts";
import { cardFor, identityChanged, identityReads, openCard, type IdentityReads, type RecordProof } from "../../../contracts/identity.ts";
import type { Asker, MentionReads } from "../../../contracts/mention.ts";
import { listModels, modelModule } from "../../../contracts/model.ts";
import { barrierOf, isItem, itemScope, watchItem } from "../items.ts";
import { Refusal, type Gesture, type Key, type Look, type Name, type Stamp, type Stay } from "../../../kernel/index.ts";
import { watchPoint } from "../../../shared/points.ts";
import { modelTitle } from "../../../shared/model/levels.ts";
import { authorLabel, nameAuthor, type AuthorIdentity } from "../../../shared/author.ts";
import {
  AlertBar, derived, fill, h, state,
  type Child, type Ground, type Host, type KernelScreen, type Life, type Live, type Surface, type ThreadAuthor, type Words,
} from "../../../ui/index.ts";
import { matchesScope, type CurrentPrivacy, type DiscussionChange } from "../privacy.ts";
import { proofNeedsSign } from "../../../shared/record-proof.ts";
import { proofOf as proofOfStamps, type CreditContext as ProofContext } from "../../../shared/record-credit.ts";
import {
  canRestoreComment, commentAuthor, creditFor, resolveIdentity,
  type AuthorCredit, type CommentIdentity, type IdentitySource,
} from "../rules.ts";
import type { Selections } from "../selections.ts";
import { firstWords } from "../window/preview.ts";
import type { Asks, Writes } from "../window/sending.ts";
import { onDevice, reasonOf, words } from "../window/words.ts";
import type { ThreadGround, TrashReads } from "./part.ts";

export type Meant = { readonly on: Key } & ({ readonly selection: SelectionKey } | { readonly thread: ThreadKey; readonly anchor?: import("../../../contracts/anchor.ts").AnchorKey });

export interface Around {
  readonly picks: Selections;
  readonly passages: CommentPassages;
  choose(meant: Meant): Promise<void>;
  /** `quiet`: the keyboard stays where it is. */
  show(on: Key, span: Evidence["span"], version?: string | null, quiet?: boolean): Promise<void>;
  /** Escape in a box of this place, where nothing else hears it. */
  onEscape?(): void;
  release(selection: SelectionKey): void;
  snapshot(file: FileKey): Promise<{ readonly version: string; readonly text: string; locate(read: Evidence): ReturnType<Anchors["locate"]> } | null>;
  versionOf(file: FileKey): Promise<string | null>;
  readonly host: Host;
  readonly fields: FieldsService;
  readonly asker: Live<Asker | null>;
  readonly mentions?: Live<MentionReads | undefined>;
  fileOf(path: string): Promise<Key<"file">>;
  about(on: Key, eye?: Look): { readonly name: string; readonly path: string; readonly key: Key; readonly keys: readonly Key[]; readonly scope: ReturnType<CurrentPrivacy> } | null;
  readonly privacy: CurrentPrivacy;
  same(one: Key, other: Key): boolean;
  readonly device?: string | null;
  readonly trash?: TrashReads;
  readonly identity?: IdentitySource;
}

export const both = ({ zh, en }: Name): Words => [zh, en];
export const previewFor = ({ host, mentions }: Around) => (text: string) => {
  const lang = host.language.value === "zh" ? 0 : 1;
  return firstWords(mentions?.value?.withDisplayNames(text) ?? text, { picture: words.picture[lang], formula: words.formula[lang] });
};

export const writeKey = (about: Around["about"], on: Key, eye?: Look): Key => about(on, eye)?.key ?? on;

export function displayModel(id: string, known: ReadonlyMap<string, string>): string {
  const name = known.get(id)?.trim();
  if (name && !name.includes("/")) return name;
  return modelTitle(id.trim().replace(/[_\s]+/g, "-"));
}

export interface WhoNamed {
  readonly author: ThreadAuthor;
  readonly label: string;
  readonly words: Words;
  readonly you: boolean;
  readonly proof?: RecordProof | undefined;
}

export interface CommentEnv {
  readonly around: Around;
  readonly stay: Stay;
  readonly life: Life;
  readonly host: Host;
  readonly ground: Ground;
  readonly fields: FieldsService;
  readonly place: "window" | "item" | "side" | "margin";
  readonly on: { value: Key | null; peek(): Key | null };
  readonly item: Live<ItemTalk | null>;
  readonly itemTitle: Live<string>;
  readonly barrier: Live<Name | null>;
  readonly credit: Live<AuthorCredit>;
  readonly name: Live<string>;
  readonly problem: { value: Words | null; peek(): Words | null };
  readonly trashTick: { value: number; peek(): number };
  say(text: Words): string;
  path(): string;
  unknown(): Words;
  previewOf(text: string): string;
  readOnly(): boolean;
  canWrite(row: Thread, change?: DiscussionChange): boolean;
  canRestore(row: Comment): boolean;
  closedReason(row: Thread): Words | null;
  whoOf(made: Stamp, stamps?: readonly (Stamp | null | undefined)[], privateRow?: boolean): WhoNamed;
  proofOf(stamps: Stamp | readonly (Stamp | null | undefined)[], privateRow?: boolean): RecordProof;
  pressed(event: unknown): Gesture | undefined;
  markPressed(): void;
  clearPressed(): void;
  report(text: Words | null): void;
  fail(error: unknown, deleting?: boolean): Words;
  attempt(work: () => PromiseLike<unknown>, options?: { readonly deleting?: boolean }): Promise<boolean>;
  away(work: () => Promise<void>): Promise<boolean>;
  trouble(): Child;
  bumpTrash(): void;
  /** Somebody has the keyboard in a box of this place. */
  readonly typing: Live<boolean>;
  /** Puts the keyboard into the box that is here. */
  write(): void;
  writer(writesOf: (asks: Asks) => Writes, hint: Words, send: Words, focusedFrom: number): (element: HTMLElement, own: Life) => () => void;
  threadGround(thread: Live<Thread>, remove: ThreadGround["remove"], own: Life): ThreadGround;
}

export function createCommentEnv(
  around: Around,
  surface: Surface<KernelScreen, Stay>,
  on: { value: Key | null; peek(): Key | null },
  place: CommentEnv["place"],
): CommentEnv {
  const { host, fields, about, device, privacy: filePrivacy, identity, release, asker, fileOf, trash } = around;
  const { stay, life, ground, screen } = surface;
  const problem = state<Words | null>(null);
  const trashTick = state(0);
  const say = (text: Words) => text[host.language.value === "zh" ? 0 : 1];

  const item = state<ItemTalk | null>(null);
  life.effect(() => {
    const key = on.value;
    item.value = key && isItem(key) ? { is: "missing" } : null;
    if (key && isItem(key)) return watchItem(stay, key, talk => { item.value = talk; });
  });
  const barrier = derived(() => item.value && barrierOf(item.value));
  const itemTitle = derived(() => {
    const key = on.value;
    if (!key || !item.value || !("private" in item.value)) return "";
    const title = stay.nameOf(key);
    return title === key ? "" : title;
  });
  const privacy: CurrentPrivacy = (key, change, eye) => !isItem(key) ? filePrivacy(key, change, eye)
    : item.value && key === on.value ? itemScope(item.value) : "unknown";
  const readOnly = () => Boolean(barrier.value);

  const identityNow = state<IdentityReads | undefined>(undefined);
  const identityTick = state(0);
  life.own(watchPoint(stay, identityReads, code => { identityNow.value = code; }).dispose);
  stay.on(identityChanged, () => { identityTick.value += 1; });

  const credit = derived(() => {
    void identityTick.value;
    return creditFor(stay.by, device, resolveIdentity(identity) ?? identityNow.value, localRights(stay, stay.by).maintains);
  });

  const canWrite = (row: Thread, change: DiscussionChange = "content") =>
    !barrier.value && matchesScope(privacy(writeKey(about, row.on), change), row, change) && matchesScope(privacy(row.on, change), row, change);

  const canRestore = (row: Comment) => {
    const parent = row.thread && stay.get(threads, row.thread);
    return Boolean(parent && row.$.private === parent.$.private && canWrite(parent, "visibility") && canRestoreComment(row, stay.by, credit.value));
  };

  const closedReason = (row: Thread): Words | null => {
    if (barrier.value) return both(barrier.value);
    if (canWrite(row)) return null;
    const scope = about(row.on)?.scope ?? privacy(row.on);
    if (scope === "unknown") return both(discussionPrivacy(about(row.on)?.path));
    if (row.$.private) return words.formerlyPrivate;
    if (scope !== "private") return words.earlierLocation;
    return stay.workspace.kind === "team" ? onDevice.formerlyShared : words.formerlyShared;
  };

  const note = derived(() => on.value && about(on.value));
  const name = derived(() => note.value?.name ?? itemTitle.value);

  const models = state<ReadonlyMap<string, string>>(new Map());
  if (stay.isOn(modelModule)) life.own(stay.answer(listModels, {}, ({ models: available }) => {
    models.value = new Map(available.map(({ model, name }) => [model, name]));
  }));
  const proofOf = (stamps: Stamp | readonly (Stamp | null | undefined)[], privateRow?: boolean): RecordProof => {
    void identityTick.value;
    const full = identityNow.value;
    const fallback = resolveIdentity(identity) as (CommentIdentity & Partial<AuthorIdentity>) | undefined;
    const source = full?.proof ? full : fallback?.proof ? fallback : undefined;
    const context: ProofContext = { workspace: stay.workspace.kind, private: privateRow, identity: source ? { proof: wrote => source.proof!(wrote) } : undefined };
    return proofOfStamps(stamps, context);
  };

  const whoOf = (made: Stamp, stamps?: readonly (Stamp | null | undefined)[], privateRow?: boolean): WhoNamed => {
    void identityTick.value;
    const resolvedIdentity = resolveIdentity(identity);
    const fullIdentity = resolvedIdentity as (typeof resolvedIdentity & Partial<AuthorIdentity>) | undefined;
    const byline = commentAuthor(resolvedIdentity);
    const reads: AuthorIdentity | undefined = byline ? {
      ...byline,
      ...(fullIdentity?.here ? { here: () => fullIdentity.here!() } : {}),
      ...(fullIdentity?.localAgents ? { localAgents: () => fullIdentity.localAgents!() } : {}),
      ...(fullIdentity?.places ? { places: () => fullIdentity.places!() } : {}),
      ...(fullIdentity?.proof ? { proof: wrote => fullIdentity.proof!(wrote) } : {}),
    } : identityNow.value;
    const proof = proofOf([made, ...(stamps ?? [])], privateRow);
    if (proofNeedsSign(proof)) {
      const neutralIdentity: AuthorIdentity = {
        byline: wrote => ({
          you: false,
          name: "",
          person: null,
          agent: wrote.by?.agent ? { name: "", model: wrote.by.agent.model ?? null, mine: false } : null,
          sure: "open",
        }),
      };
      const neutral = nameAuthor(made, {
        me: stay.me,
        workspace: stay.workspace.kind,
        device,
        identity: neutralIdentity,
        nameOf: id => stay.nameOf(id),
      });
      const displayName = say(neutral.name);
      const labelWords = authorLabel(neutral);
      const author: ThreadAuthor = neutral.kind === "agent"
        ? {
          kind: "agent",
          name: displayName,
          ...(neutral.model ? { model: displayModel(neutral.model, models.value) } : {}),
          ...(neutral.behalf ? { behalf: say(neutral.behalf) } : {}),
        }
        : { kind: "person", name: displayName };
      return { author, label: say(labelWords), words: labelWords, you: false, proof };
    }
    const named = nameAuthor(made, {
      me: stay.me,
      workspace: stay.workspace.kind,
      device,
      identity: reads,
      nameOf: id => stay.nameOf(id),
    });
    const displayName = say(named.name);
    const behalf = named.behalf ? say(named.behalf) : undefined;
    const model = named.model && displayModel(named.model, models.value);
    const of = cardFor(made), opens = of ? { onOpen: () => stay.call(openCard, of) } : {};
    const author: ThreadAuthor = named.kind === "agent"
      ? { kind: "agent", name: displayName, ...(model ? { model } : {}), ...(behalf ? { behalf } : {}), ...opens }
      : { kind: named.kind, name: displayName, ...opens };
    const labelWords = authorLabel(named);
    return { author, label: say(labelWords), words: labelWords, you: named.you, proof };
  };

  let pressedFlag = false;
  const fail = (error: unknown, deleting = false): Words => {
    pressedFlag = false;
    if (error instanceof Refusal && error.code === "too-large") { problem.value = words.tooLarge; return words.tooLarge; }
    if (error instanceof Refusal && error.code === "changed") {
      const next = deleting ? words.changedMeanwhile : words.changedLookFirst;
      problem.value = next;
      return next;
    }
    const { zh, en } = reasonOf(error);
    const next = fill(words.failed, { reason: [zh, en] });
    problem.value = next;
    return next;
  };

  const attempt = async (work: () => PromiseLike<unknown>, options?: { readonly deleting?: boolean }): Promise<boolean> => {
    problem.value = null;
    if (options?.deleting) pressedFlag = true;
    try {
      await work();
      return true;
    } catch (error) {
      fail(error, options?.deleting);
      return false;
    }
  };

  const away = (work: () => Promise<void>) => attempt(async () => { await work(); screen.close(); });
  const trouble = (): Child => problem.value && h(AlertBar, { key: "problem", tone: "crit", text: problem.value });
  const path = () => note.peek()?.path ?? "";
  const previewOf = previewFor(around);
  const byPerson = (event: unknown) => screen.pressed(event) as Gesture | undefined;

  const typing = state(false);
  let intoBox: (() => void) | null = null;
  const writer = (writesOf: (asks: Asks) => Writes, hint: Words, send: Words, focusedFrom: number) => (element: HTMLElement, own: Life) => {
    const writes = writesOf({ fileOf, bind(field, plain) {
      let submit = plain;
      own.effect(() => {
        const current = asker.value;
        if (!current) { submit = plain; return; }
        const scope = own.child();
        submit = current.box.send(element, scope, { ...field, busy: () => box.state === "sending" || box.state === "asking" });
        return () => scope.end();
      });
      return (text, sending) => submit(text, sending);
    } });
    const box = fields(own).composer(element, {
      ...writes,
      asksAgents: true,
      sendTone: place === "item" ? "quiet" : "main",
      shape: "short",
      get label() { return say(hint); },
      get hint() { return say(hint); },
      get sendLabel() { return say(send); },
      note: path,
      ...(around.onEscape ? { onEscape: around.onEscape } : {}),
    });
    const focus = () => box.field.focus("end");
    intoBox = focus;
    own.own(() => { if (intoBox === focus) intoBox = null; typing.value = false; });
    own.on(element, "focusin", () => { typing.value = true; });
    own.on(element, "focusout", () => { typing.value = false; });
    const [, , kind, id] = writes.draft;
    if (kind === "new") own.own(() => { if (box.state === "empty") release(id as SelectionKey); });
    if (place === "window" && !pressedFlag && element.ownerDocument.defaultView!.innerWidth >= focusedFrom) own.frame(focus);
    pressedFlag = false;
    return focus;
  };

  const bumpTrash = () => { trashTick.value += 1; };

  const threadGround = (thread: Live<Thread>, remove: ThreadGround["remove"], own: Life): ThreadGround => ({
    stay,
    life: own,
    host,
    ground,
    fields,
    thread,
    closed: derived(() => closedReason(thread.value)),
    canRemove: derived(() => canWrite(thread.value, "visibility")),
    remove,
    credit,
    ...(trash ? { trash } : {}),
    notePath: path,
    canShare: () => !thread.value.$.private && canWrite(thread.value),
    author: wrote => whoOf(wrote).author,
    pressed: byPerson,
    attempt,
    report: text => { problem.value = text; },
    trashChanged: bumpTrash,
  });

  return {
    around: { ...around, privacy }, stay, life, host, ground, fields, place, on, item, itemTitle, barrier, credit, name, problem, trashTick,
    say, path, previewOf, readOnly, canWrite, canRestore, closedReason, whoOf, proofOf,
    unknown: () => both(discussionPrivacy(note.value?.path)),
    pressed: byPerson,
    markPressed: () => { pressedFlag = true; },
    clearPressed: () => { pressedFlag = false; },
    report: text => { problem.value = text; },
    fail, attempt, away, trouble, bumpTrash, typing, write: () => intoBox?.(), writer, threadGround,
  };
}

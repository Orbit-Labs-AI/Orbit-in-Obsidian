import { commentOf, comments, draftOf, sourceOf, threadOf, threads, type Comment, type CommentKey, type Said, type Thread, type ThreadKey } from "../../contracts/comment.ts";
import type { By, Fate, Key, Look, Open, Stamp } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";

export { commentOf, draftOf, sourceOf, threadOf };

const DURABLE_KEY = /^[a-z][a-z0-9-]*:[A-Za-z0-9._-]+$/;

export function isDurableKey(value: string): value is Key {
  if (!DURABLE_KEY.test(value) || value.length > 400) return false;
  const id = value.slice(value.indexOf(":") + 1);
  return id.length > 0 && !id.includes("..") && !id.endsWith(".md");
}

const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, one) =>
    one && typeof one === "object" && !Array.isArray(one)
      ? Object.fromEntries(Object.entries(one as Record<string, unknown>).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : one,
  );

type MadeStamp = Stamp & { readonly old?: unknown };
const isOld = (made: { readonly old?: unknown }): boolean => "old" in made && Boolean(made.old);

export function unsettled(
  record: { readonly $: { readonly open: readonly Open[] } },
  fields: readonly string[],
): boolean {
  return record.$.open.some(one => one.is === "incomplete" || ("field" in one && fields.includes(one.field)));
}

const sameComment = (
  comment: {
    readonly thread: string | null;
    readonly after: string | null;
    readonly said: Said;
    readonly $: { readonly made: { readonly by?: By; readonly old?: unknown }; readonly open?: readonly Open[] };
  },
  now: { readonly thread: string; readonly after: string | null; readonly said: Said; readonly by: By },
): boolean =>
  !isOld(comment.$.made)
  && (!comment.$.open || !unsettled({ $: { open: comment.$.open } }, ["thread", "after", "said"]))
  && comment.$.made.by?.person === now.by.person
  && comment.$.made.by?.agent?.id === now.by.agent?.id
  && comment.thread === now.thread
  && comment.after === now.after
  && canonical(comment.said) === canonical(now.said);

export const sameAgain = sameComment;

export interface Sending {
  readonly thread: ThreadKey;
  readonly after: string | null;
  readonly said: Said;
  readonly by: By;
  readonly root?: { readonly on: Key; readonly read?: unknown };
}

export function sameSending(
  there: {
    readonly comment: Pick<Comment, "thread" | "after" | "said"> & { readonly $: { readonly made: MadeStamp; readonly open: readonly Open[] } };
    readonly thread: (Pick<Thread, "on" | "anchor"> & { readonly $: { readonly made: MadeStamp; readonly open: readonly Open[] } }) | undefined;
    readonly read?: unknown;
  },
  now: Sending,
  same: (a: Key, b: Key) => boolean = (a, b) => a === b,
): boolean {
  const { comment, thread } = there;
  if (!thread || isOld(thread.$.made) || unsettled(thread, ["on", "anchor"])) return false;
  if (!sameComment(comment, now)) return false;
  if (now.root) {
    const wantRead = now.root.read ?? null, haveRead = there.read ?? null;
    return comment.$.made.act === thread.$.made.act
      && same(thread.on, now.root.on)
      && (thread.anchor === null) === (wantRead === null)
      && canonical(haveRead) === canonical(wantRead);
  }
  return comment.$.made.act !== thread.$.made.act;
}

export function namesFit({ text, names }: Said): boolean {
  const splits = (at: number) => /[\uD800-\uDBFF]/.test(text[at - 1] ?? "") && /[\uDC00-\uDFFF]/.test(text[at] ?? "");
  return names.every(({ from, to }) =>
    Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && from < to && to <= text.length && !splits(from) && !splits(to));
}

export type DeleteRefusal = "old-record" | "unknown-author" | "not-yours";
export type Wrote = { readonly by?: By | undefined; readonly device: string | null; readonly old?: unknown };
export type CommentByline = { readonly you: boolean; readonly name: string; readonly person: string | null; readonly agent: { readonly name: string; readonly model: string | null; readonly mine: boolean } | null };
export interface CommentIdentity { author(wrote: Wrote): string | null; byline?(wrote: Wrote): CommentByline; mine?(): readonly string[]; }
export interface AuthorCredit { readonly device?: string | null | undefined; readonly author?: ((wrote: Wrote) => string | null) | undefined; readonly mine?: Iterable<string> | undefined; }

export const isKnownPerson = (person: string | undefined | null): person is string =>
  Boolean(person && person.trim() && person !== "unknown");

export function myIdsFor(by: By, extra?: Iterable<string>): ReadonlySet<string> {
  const ids = new Set<string>();
  if (isKnownPerson(by.person)) ids.add(by.person);
  if (extra) for (const id of extra) if (isKnownPerson(id)) ids.add(id);
  return ids;
}

export const creditFor = (by: By, device: string | null | undefined, identity?: CommentIdentity, extra?: (by: By) => Iterable<string>): AuthorCredit => ({
  device: device ?? null,
  ...(identity ? { author: wrote => identity.author(wrote) } : {}),
  mine: identity?.mine ? identity.mine() : extra?.(by),
});

export function authorPerson(made: Wrote, credit?: AuthorCredit): string | null {
  if (isOld(made)) return null;
  const raw = authorOf(made);
  if (!raw || raw.person === "unknown" || made.device === null) return null;
  if (credit?.author) {
    const resolved = credit.author(made);
    return isKnownPerson(resolved) ? resolved : null;
  }
  return raw.person === "me" ? (credit?.device && made.device === credit.device ? "me" : null) : raw.person;
}

export function checkDeleteRight(record: { readonly $: { readonly made: MadeStamp } }, by: By, credit?: AuthorCredit): DeleteRefusal | null {
  const { made } = record.$;
  if (isOld(made)) return "old-record";
  const raw = authorOf(made);
  if (!raw || raw.person === "unknown" || made.device === null) return "unknown-author";
  const person = authorPerson(made, credit);
  if (!person || !myIdsFor(by, credit?.mine).has(person)) return "not-yours";
  if (by.agent && raw.agent?.id !== by.agent.id) return "not-yours";
  return null;
}

export function checkDeleteThreadRight(
  thread: { readonly $: { readonly made: MadeStamp } },
  threadComments: Iterable<{ readonly $: { readonly made: MadeStamp } }>,
  by: By,
  credit?: AuthorCredit,
): DeleteRefusal | null {
  const head = checkDeleteRight(thread, by, credit);
  if (head) return head;
  for (const row of threadComments) {
    const problem = checkDeleteRight(row, by, credit);
    if (problem) return problem;
  }
  return null;
}

export function mayChange(
  comment: { readonly $: { readonly made: MadeStamp } },
  by: By,
  known: (old: By, device: string) => boolean = () => false,
  device?: string,
): boolean {
  const { made } = comment.$, raw = authorOf(made);
  if (!raw || made.device === null) return false;
  if (isOld(made) || (raw.person === "me" && (device === undefined || made.device !== device))) {
    return !by.agent && known(raw, made.device);
  }
  return checkDeleteRight(comment, by, { device: device ?? null }) === null;
}

export function deletedUnseenStamp(record: { readonly $: { readonly open: readonly Open[] } }): Stamp | null {
  const found = record.$.open.find(one => one.is === "deleted-unseen");
  return found && "wrote" in found ? found.wrote : null;
}

export const hasDeletedUnseen = (record: { readonly $: { readonly open: readonly Open[] } }): boolean =>
  deletedUnseenStamp(record) !== null;

const compareStamp = (a: Stamp, b: Stamp, tieA = a.act, tieB = b.act): number => {
  const atA = a.at ?? "", atB = b.at ?? "";
  return atA !== atB ? (atA < atB ? -1 : 1) : (a.n - b.n) || (tieA < tieB ? -1 : tieA > tieB ? 1 : 0);
};

export const orderByMade = (
  a: { readonly comment: CommentKey; readonly $: { readonly made: Stamp } },
  b: { readonly comment: CommentKey; readonly $: { readonly made: Stamp } },
): number => compareStamp(a.$.made, b.$.made, a.comment, b.comment);

export type CommentRead = Pick<Look, "get" | "deleted" | "all" | "deletedOf" | "wrote" | "fate">;
export interface VisibleComment { readonly comment: Comment; readonly deletedBeforeReply: Stamp | null }
export interface ThreadRead {
  readonly thread: Thread | undefined;
  readonly deletedThread: Thread | undefined;
  readonly deletedBeforeReply: Stamp | null;
  readonly visible: readonly VisibleComment[];
  readonly deleted: readonly Comment[];
  readonly last: CommentKey | null;
}

function threadParts(look: CommentRead, threadId: ThreadKey) {
  const thread = look.get(threads, threadId);
  const live = [...look.all(comments)].filter(one => one.thread === threadId);
  const gone = [...look.deletedOf(comments)].filter(one => one.thread === threadId);
  const liveIds = new Set(live.map(one => one.comment));
  const marks: { readonly comment: CommentKey; readonly saw: readonly string[]; readonly wrote: Stamp }[] = [];
  const seen = new Set<string>();
  const add = (comment: CommentKey, saw: readonly string[], wrote: Stamp | null) => {
    if (!wrote || liveIds.has(comment) || seen.has(comment + ":" + wrote.act)) return;
    seen.add(comment + ":" + wrote.act);
    marks.push({ comment, saw, wrote });
  };
  if (thread) {
    for (const [id, saw] of Object.entries(thread.removed ?? {})) add(id as CommentKey, saw, look.wrote(threads, threadId, "removed", id));
    for (const one of thread.$.open) {
      if (one.is === "in-question" && one.field.startsWith("removed/")) {
        add(one.field.slice(8) as CommentKey, Array.isArray(one.value) ? one.value.filter((v): v is string => typeof v === "string") : [], one.wrote);
      }
    }
  }
  return { thread, live, gone, marks };
}

export function tipsOfThread(look: CommentRead, threadId: ThreadKey, includeMarks = true): readonly string[] {
  const { live, gone, marks } = threadParts(look, threadId);
  const allComments = [...live, ...gone];
  const covered = new Set(allComments.flatMap(one => one.saw ?? []));
  const tips = allComments.map(one => one.$.made.act).filter(act => !covered.has(act));
  if (includeMarks) {
    for (const mark of marks) if (!covered.has(mark.wrote.act)) tips.push(mark.wrote.act);
  }
  return [...new Set(tips)].sort().slice(0, 200);
}

export function readThread(look: CommentRead, threadId: ThreadKey): ThreadRead {
  const { thread, live, gone, marks } = threadParts(look, threadId);
  const edges = new Map<string, readonly string[]>();
  for (const one of [...live, ...gone]) edges.set(one.$.made.act, one.saw ?? []);
  for (const one of marks) edges.set(one.wrote.act, one.saw);
  const memo = new Map<string, ReadonlySet<string>>();
  const ancestorsOf = (act: string, start: readonly string[]): ReadonlySet<string> => {
    const cached = memo.get(act);
    if (cached) return cached;
    const reached = new Set<string>(), stack = [...start];
    while (stack.length) {
      const next = stack.pop()!;
      if (reached.has(next)) continue;
      reached.add(next);
      for (const parent of edges.get(next) ?? []) if (!reached.has(parent)) stack.push(parent);
    }
    memo.set(act, reached);
    return reached;
  };
  const visible: VisibleComment[] = live.map(comment => ({ comment, deletedBeforeReply: deletedUnseenStamp(comment) }));
  const deleted: Comment[] = [];
  for (const one of gone) {
    const dels = marks.filter(mark => mark.comment === one.comment);
    const covered = !dels.length || !live.length || dels.some(del => {
      const delSeen = ancestorsOf(del.wrote.act, del.saw);
      return live.every(reply => reply.comment === one.comment || delSeen.has(reply.$.made.act) || ancestorsOf(reply.$.made.act, reply.saw ?? []).has(del.wrote.act));
    });
    if (covered) deleted.push(one);
    else visible.push({ comment: one, deletedBeforeReply: [...dels].sort((a, b) => compareStamp(a.wrote, b.wrote)).at(-1)!.wrote });
  }
  visible.sort((a, b) => orderByMade(a.comment, b.comment));
  deleted.sort(orderByMade);
  return {
    thread,
    deletedThread: thread ? undefined : look.deleted(threads, threadId),
    deletedBeforeReply: thread ? deletedUnseenStamp(thread) : null,
    visible,
    deleted,
    last: visible.at(-1)?.comment.comment ?? null,
  };
}

export function resurfacedComment(look: CommentRead, id: CommentKey): Comment | undefined {
  const gone = look.deleted(comments, id);
  return gone?.thread ? readThread(look, gone.thread).visible.find(item => item.comment.comment === id)?.comment : undefined;
}

export type Standing =
  | { readonly is: "open" }
  | { readonly is: "resolved" }
  | { readonly is: "resolved-unseen"; readonly by?: By; readonly at?: string };

export function standingOf(thread: { readonly resolved: Thread["resolved"]; readonly $: { readonly open: readonly Open[] } }): Standing {
  if (thread.resolved) return { is: "resolved" };
  const asked = thread.$.open.find(one => one.is === "in-question" && one.field === "resolved" && one.value === true);
  return asked && "wrote" in asked
    ? { is: "resolved-unseen", ...asked.wrote.by && { by: asked.wrote.by }, ...asked.wrote.at !== undefined && { at: asked.wrote.at } }
    : { is: "open" };
}

export interface Line {
  readonly comment: CommentKey;
  readonly is: "here" | "deleted" | "on-its-way";
  readonly to: CommentKey | null;
}

export function linesOf(
  rows: readonly Pick<Comment, "comment" | "after">[],
  fate: (comment: CommentKey) => Fate,
): readonly Line[] | null {
  if (!rows.length) return null;
  const here = new Set(rows.map(row => row.comment)), lines: Line[] = [], named = new Set<CommentKey>();
  for (const { comment, after } of rows) {
    if (after && !here.has(after) && !named.has(after)) {
      named.add(after);
      lines.push({ comment: after, is: fate(after) === "deleted" ? "deleted" : "on-its-way", to: null });
    }
    const above = lines.at(-1)?.comment;
    lines.push({ comment, is: "here", to: after && after !== above && after !== lines[0]?.comment ? after : null });
  }
  return lines;
}

export function readable(
  rows: readonly { readonly name: string; readonly day: string; readonly text: string; readonly private: boolean }[],
): string {
  return rows.filter(row => !row.private).map(({ name, day, text }) => {
    let fence = "";
    for (const line of text.split("\n")) {
      const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (!mark) continue;
      if (!fence) fence = mark[1]!;
      else if (mark[1]![0] === fence[0] && mark[1]!.length >= fence.length && !mark[2]!.trim()) fence = "";
    }
    const closed = fence ? `${text}\n${fence}` : text;
    return `- **${name}**, ${day}\n${closed.split("\n").map(line => line ? `  ${line}` : "").join("\n")}`;
  }).join("\n");
}

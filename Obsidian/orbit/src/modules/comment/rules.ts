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

export function canRestoreComment(row: Comment, by: By, credit: AuthorCredit): boolean {
  return !checkDeleteRight(row, by, credit) || !checkDeleteRight({ $: { made: row.$.last } }, by, credit);
}

const compareStamp = (a: Stamp, b: Stamp, tieA = a.act, tieB = b.act): number => {
  const atA = a.at ?? "", atB = b.at ?? "";
  return atA !== atB ? (atA < atB ? -1 : 1) : (a.n - b.n) || (tieA < tieB ? -1 : tieA > tieB ? 1 : 0);
};

export const orderByMade = (
  a: { readonly comment: CommentKey; readonly $: { readonly made: Stamp } },
  b: { readonly comment: CommentKey; readonly $: { readonly made: Stamp } },
): number => compareStamp(a.$.made, b.$.made, a.comment, b.comment);

export type CommentRead = Pick<Look, "get" | "all" | "deletedOf" | "wrote">;

export function readThread(look: CommentRead, threadId: ThreadKey) {
  const row = look.get(threads, threadId);
  const here = (one: Comment) => one.thread === threadId;
  return projectThread(look, row, [...look.all(comments)].filter(here), [...look.deletedOf(comments)].filter(here));
}

export function projectThread(look: Pick<Look, "wrote">, row: Thread | undefined, visible: Comment[], deleted: Comment[]) {
  visible.sort(orderByMade);
  deleted.sort(orderByMade);
  const covered = new Set(Object.values(row?.covered ?? {}).flat());
  const hidden = covered.size > 0 && visible.every(one => covered.has(one.comment));
  const last = visible.at(-1)?.comment ?? null;
  const deletion = row && !hidden && covered.size
    ? Object.keys(row.covered).map(device => look.wrote(threads, row.thread, "covered", device))
      .filter((one): one is Stamp => !!one).sort((a, b) => compareStamp(a, b)).at(-1)
    : null;
  return {
    thread: row && !hidden ? { ...row, last } : undefined,
    deletedThread: hidden ? row : undefined,
    deletedBeforeReply: deletion ?? null,
    visible, deleted, last,
  };
}

export function visibleThread(look: CommentRead, id: ThreadKey): Thread | undefined {
  const row = look.get(threads, id);
  return row && Object.keys(row.covered).length ? readThread(look, id).thread : row;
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

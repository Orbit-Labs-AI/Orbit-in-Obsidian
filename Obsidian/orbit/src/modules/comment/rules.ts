import { commentOf, draftOf, namesFit, sourceOf, threadOf, type Comment, type CommentKey, type Said, type Thread, type ThreadKey } from "../../contracts/comment.ts";
import type { Task, TaskKey } from "../../contracts/task.ts";
import { classifyTarget, type TargetWorkspace } from "../../shared/privacy.ts";
import type { By, Fate, Key, Open, Stamp } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";

export { projectThread, readThread, type CommentRead } from "../../contracts/comment.ts";
export { commentOf, draftOf, namesFit, sourceOf, threadOf };

const DURABLE_KEY = /^[a-z][a-z0-9-]*:[A-Za-z0-9._-]+$/;

export function taskBarrier(workspace: TargetWorkspace, key: TaskKey, row: Task | undefined) {
  if (workspace.kind === "team" || classifyTarget(workspace, undefined, key, () => row) !== "shared") {
    return workspace.kind === "team"
      ? { zh: "团队工作区暂时不能在任务中发表评论", en: "Task comments aren’t available in team workspaces yet" }
      : { zh: "任务已删除或暂时不可用，只能查看已有讨论", en: "This task was deleted or is unavailable. You can still read the discussion." };
  }
  return row?.$.made.old ? { zh: "旧版任务只能查看已有讨论", en: "Discussions on tasks from earlier versions are read-only" } : null;
}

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

export interface Sending {
  readonly thread: ThreadKey;
  readonly after: string | null;
  readonly said: Said;
  readonly by: By;
  readonly about?: string | null;
  readonly root?: { readonly on: Key; readonly reads: readonly unknown[] };
}

export function sameSending(
  there: {
    readonly comment: Pick<Comment, "thread" | "after" | "about" | "said"> & {
      readonly $: { readonly made: MadeStamp; readonly open: readonly Open[] };
    };
    readonly thread: (Pick<Thread, "on"> & {
      readonly $: { readonly made: MadeStamp; readonly open: readonly Open[] };
    }) | undefined;
    readonly reads: readonly unknown[];
  },
  now: Sending,
  same: (a: Key, b: Key) => boolean = (a, b) => a === b,
): boolean {
  const { comment, thread } = there;
  if (!thread || isOld(thread.$.made) || unsettled(thread, ["on"])) return false;
  if (!sameComment(comment, now) || unsettled(comment, ["about"]) || comment.about !== (now.about ?? null)) return false;
  if (now.root) {
    return comment.$.made.act === thread.$.made.act
      && same(thread.on, now.root.on)
      && canonical(there.reads) === canonical(now.root.reads);
  }
  return comment.$.made.act !== thread.$.made.act;
}

export type DeleteRefusal = "old-record" | "unknown-author" | "not-yours";
export type Wrote = { readonly by?: By | undefined; readonly device: string | null; readonly old?: unknown };
export type CommentByline = { readonly you: boolean; readonly name: string; readonly person: string | null; readonly agent: { readonly name: string; readonly model: string | null; readonly mine: boolean } | null };
export interface CommentIdentity { author(wrote: Wrote): string | null; byline?(wrote: Wrote): CommentByline; mine?(): readonly string[]; }
export interface AuthorCredit { readonly maintains?: boolean; readonly device?: string | null | undefined; readonly author?: ((wrote: Wrote) => string | null) | undefined; readonly mine?: Iterable<string> | undefined; }

export const isKnownPerson = (person: string | undefined | null): person is string =>
  Boolean(person && person.trim() && person !== "unknown");

export function myIdsFor(by: By, extra?: Iterable<string>): ReadonlySet<string> {
  const ids = new Set<string>();
  if (isKnownPerson(by.person)) ids.add(by.person);
  if (extra) for (const id of extra) if (isKnownPerson(id)) ids.add(id);
  return ids;
}

export type IdentitySource = CommentIdentity | (() => CommentIdentity | undefined);

export const resolveIdentity = (given: IdentitySource | undefined): CommentIdentity | undefined =>
  typeof given === "function" ? given() : given;

export const creditFor = (by: By, device: string | null | undefined, identity?: CommentIdentity, maintains = false): AuthorCredit => ({
  maintains: maintains && !by.agent,
  device: device ?? null,
  ...(identity ? { author: wrote => identity.author(wrote) } : {}),
  mine: identity?.mine?.(),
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

export function checkAuthorRight(record: { readonly $: { readonly made: MadeStamp } }, by: By, credit?: AuthorCredit): DeleteRefusal | null {
  const { made } = record.$;
  if (isOld(made)) return "old-record";
  const raw = authorOf(made);
  if (!raw || raw.person === "unknown" || made.device === null) return "unknown-author";
  const person = authorPerson(made, credit);
  if (!person || !myIdsFor(by, credit?.mine).has(person)) return "not-yours";
  if (by.agent && raw.agent?.id !== by.agent.id) return "not-yours";
  return null;
}

export function checkEditRight(row: Comment, latest: Stamp | null, by: By, credit: AuthorCredit): DeleteRefusal | "changed-by-person" | null {
  const problem = checkAuthorRight(row, by, credit);
  if (problem) return problem;
  if (!credit.author && row.$.made.device !== credit.device) return "not-yours";
  if (by.agent && (!latest || checkAuthorRight({ $: { made: latest } }, by, credit) ||
    row.$.open.some(issue => issue.is === "other-value" && issue.field === "said" && checkAuthorRight({ $: { made: issue.wrote } }, by, credit)))) return "changed-by-person";
  return null;
}

export function checkDeleteRight(record: { readonly $: { readonly made: MadeStamp } }, by: By, credit?: AuthorCredit): DeleteRefusal | null {
  return credit?.maintains && !by.agent ? null : checkAuthorRight(record, by, credit);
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


export function canRestoreComment(row: Comment, by: By, credit: AuthorCredit): boolean {
  return !checkDeleteRight(row, by, credit) || !checkDeleteRight({ $: { made: row.$.last } }, by, credit);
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

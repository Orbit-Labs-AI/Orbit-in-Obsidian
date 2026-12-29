import { commentOf, draftOf, sourceOf, threadOf, type Comment, type CommentKey, type Said, type Thread, type ThreadKey } from "../../contracts/comment.ts";
import type { Task, TaskKey } from "../../contracts/task.ts";
import { classifyTarget, type TargetWorkspace } from "../../shared/privacy.ts";
import type { By, Fate, Key, Open, Stamp } from "../../kernel/index.ts";

export { commentOf, draftOf, sourceOf, threadOf };

const DURABLE_KEY = /^[a-z][a-z0-9-]*:[A-Za-z0-9._-]+$/;

export function taskBarrier(workspace: TargetWorkspace, key: TaskKey, row: Task | undefined) {
  if (classifyTarget(workspace, undefined, key, () => !!row && !row.$.private) !== "shared") {
    return workspace.kind === "team"
      ? { zh: "团队工作区暂时不能在任务中发表评论", en: "Task comments aren’t available in team workspaces yet" }
      : { zh: "任务已删除或暂时不可用，只能查看已有讨论", en: "This task was deleted or is unavailable. You can still read the discussion." };
  }
  return row?.$.made.old ? { zh: "旧版任务只能查看已有讨论", en: "Discussions on tasks from earlier versions are read-only" } : null;
}

export function isDurableKey(value: string): value is Key {
  if (!DURABLE_KEY.test(value) || value.length > 400) return false;
  const colon = value.indexOf(":");
  const id = value.slice(colon + 1);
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
  now: {
    readonly thread: string;
    readonly after: string | null;
    readonly said: Said;
    readonly by: By;
  },
): boolean =>
  !isOld(comment.$.made)
  && (!comment.$.open || !unsettled({ $: { open: comment.$.open } }, ["thread", "after", "said"]))
  && comment.$.made.by?.person === now.by.person
  && comment.$.made.by?.agent?.id === now.by.agent?.id
  && comment.thread === now.thread
  && comment.after === now.after
  && canonical(comment.said) === canonical(now.said);

export function sameAgain(
  there: {
    readonly thread: string | null;
    readonly after: string | null;
    readonly said: Said;
    readonly $: { readonly made: { readonly by?: By; readonly old?: unknown }; readonly open?: readonly Open[] };
  },
  now: {
    readonly thread: string;
    readonly after: string | null;
    readonly said: Said;
    readonly by: By;
  },
): boolean {
  return sameComment(there, now);
}

export interface Sending {
  readonly thread: ThreadKey;
  readonly after: string | null;
  readonly said: Said;
  readonly by: By;
  readonly root?: { readonly on: Key; readonly read?: unknown };
}

export function sameSending(
  there: {
    readonly comment: Pick<Comment, "thread" | "after" | "said"> & {
      readonly $: { readonly made: MadeStamp; readonly open: readonly Open[] };
    };
    readonly thread: (Pick<Thread, "on" | "anchor"> & {
      readonly $: { readonly made: MadeStamp; readonly open: readonly Open[] };
    }) | undefined;
    readonly read?: unknown;
  },
  now: Sending,
  same: (a: Key, b: Key) => boolean = (a, b) => a === b,
): boolean {
  const { comment, thread } = there;
  if (!thread || isOld(thread.$.made) || unsettled(thread, ["on", "anchor"])) return false;
  if (!sameComment(comment, now)) return false;
  if (now.root) {
    const wantRead = now.root.read ?? null;
    const haveRead = there.read ?? null;
    return comment.$.made.act === thread.$.made.act
      && same(thread.on, now.root.on)
      && (thread.anchor === null) === (wantRead === null)
      && canonical(haveRead) === canonical(wantRead);
  }
  return comment.$.made.act !== thread.$.made.act;
}

export function namesFit({ text, names }: Said): boolean {
  const splits = (at: number) =>
    /[\uD800-\uDBFF]/.test(text[at - 1] ?? "") && /[\uDC00-\uDFFF]/.test(text[at] ?? "");
  return names.every(({ from, to }) =>
    Number.isSafeInteger(from)
    && Number.isSafeInteger(to)
    && from >= 0
    && from < to
    && to <= text.length
    && !splits(from)
    && !splits(to),
  );
}

export type DeleteRefusal = "old-record" | "unknown-author" | "not-yours";

export const isKnownPerson = (person: string | undefined): person is string =>
  Boolean(person && person.trim() && person !== "unknown");

export function myIdsFor(by: By, extra?: Iterable<string>): ReadonlySet<string> {
  const ids = new Set<string>();
  if (isKnownPerson(by.person)) ids.add(by.person);
  if (extra) for (const id of extra) if (isKnownPerson(id)) ids.add(id);
  return ids;
}

export function isMine(person: string | undefined, myIds: ReadonlySet<string>): boolean {
  return isKnownPerson(person) && myIds.has(person);
}

export function checkDeleteRight(
  record: { readonly $: { readonly made: MadeStamp } },
  by: By,
  myIds: ReadonlySet<string>,
): DeleteRefusal | null {
  const { made } = record.$;
  if (isOld(made)) return "old-record";
  if (!made.by || !isKnownPerson(made.by.person) || made.device === null) return "unknown-author";
  if (!isMine(made.by.person, myIds)) return "not-yours";
  if (by.agent && made.by.agent?.id !== by.agent.id) return "not-yours";
  return null;
}

export function checkDeleteThreadRight(
  thread: { readonly $: { readonly made: MadeStamp } },
  threadComments: Iterable<{ readonly $: { readonly made: MadeStamp } }>,
  by: By,
  myIds: ReadonlySet<string>,
): DeleteRefusal | null {
  const head = checkDeleteRight(thread, by, myIds);
  if (head) return head;
  for (const row of threadComments) {
    const problem = checkDeleteRight(row, by, myIds);
    if (problem) return problem;
  }
  return null;
}

export function hasDeletedUnseen(record: { readonly $: { readonly open: readonly Open[] } }): boolean {
  return record.$.open.some(one => one.is === "deleted-unseen");
}

export function orderByMade(
  a: { readonly comment: CommentKey; readonly $: { readonly made: Stamp } },
  b: { readonly comment: CommentKey; readonly $: { readonly made: Stamp } },
): number {
  const atA = a.$.made.at ?? "", atB = b.$.made.at ?? "";
  if (atA !== atB) return atA < atB ? -1 : 1;
  return (a.$.made.n - b.$.made.n) || (a.comment < b.comment ? -1 : a.comment > b.comment ? 1 : 0);
}

export function mayChange(
  comment: { readonly $: { readonly made: MadeStamp } },
  by: By,
  known: (old: By, device: string) => boolean = () => false,
  device?: string,
): boolean {
  const { made } = comment.$;
  if (!made.by || made.device === null) return false;
  if ("old" in made && made.old) return !by.agent && known(made.by, made.device);
  if (made.by.person === "me" && (device === undefined || made.device !== device)) {
    return !by.agent && known(made.by, made.device);
  }
  return made.by.person === by.person && (!by.agent || made.by.agent?.id === by.agent.id);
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
  const here = new Set(rows.map(row => row.comment));
  const lines: Line[] = [];
  const named = new Set<CommentKey>();
  for (const { comment, after } of rows) {
    if (after && !here.has(after) && !named.has(after)) {
      named.add(after);
      lines.push({ comment: after, is: fate(after) === "deleted" ? "deleted" : "on-its-way", to: null });
    }
    const above = lines.at(-1)?.comment;
    lines.push({
      comment,
      is: "here",
      to: after && after !== above && after !== lines[0]?.comment ? after : null,
    });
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

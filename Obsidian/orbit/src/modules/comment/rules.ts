import { commentOf, draftOf, sourceOf, threadOf, type Comment, type CommentKey, type Said, type Thread } from "../../contracts/comment.ts";
import type { By, Fate, Key, Open, Stamp } from "../../kernel/index.ts";

export { commentOf, draftOf, sourceOf, threadOf };

const DURABLE_KEY = /^[a-z][a-z0-9-]*:[A-Za-z0-9._-]+$/;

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

export function sameAgain(
  there: {
    readonly thread: string | null;
    readonly after: string | null;
    readonly said: Said;
    readonly $: { readonly made: { readonly by: By } };
  },
  now: {
    readonly thread: string;
    readonly after: string | null;
    readonly said: Said;
    readonly by: By;
  },
): boolean {
  return there.thread === now.thread
    && there.after === now.after
    && canonical(there.said) === canonical(now.said)
    && there.$.made.by.person === now.by.person
    && there.$.made.by.agent?.id === now.by.agent?.id;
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

type MadeStamp = Stamp & { readonly old?: unknown };

export function mayChange(
  comment: { readonly $: { readonly made: MadeStamp } },
  by: By,
  known: (old: By, device: string) => boolean = () => false,
  device?: string,
): boolean {
  const made = comment.$.made;
  if ("old" in made && made.old) return !by.agent && known(made.by, made.device);
  if (made.by.person === "me" && (device === undefined || made.device !== device)) {
    return !by.agent && known(made.by, made.device);
  }
  return made.by.person === by.person && (!by.agent || made.by.agent?.id === by.agent.id);
}

export type Standing =
  | { readonly is: "open" }
  | { readonly is: "resolved" }
  | { readonly is: "resolved-unseen"; readonly by: By; readonly at: string };

export function standingOf(thread: { readonly resolved: Thread["resolved"]; readonly $: { readonly open: readonly Open[] } }): Standing {
  if (thread.resolved) return { is: "resolved" };
  const asked = thread.$.open.find(one => one.is === "in-question" && one.field === "resolved" && one.value === true);
  return asked && "wrote" in asked
    ? { is: "resolved-unseen", by: asked.wrote.by, at: asked.wrote.at }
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

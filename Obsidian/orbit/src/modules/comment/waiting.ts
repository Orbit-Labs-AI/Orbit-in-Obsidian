import { comments, openThread, threads, type Comment, type ThreadKey } from "../../contracts/comment.ts";
import { act } from "../../contracts/detail.ts";
import { limits, type Found, type WaitingSource } from "../../contracts/inbox.ts";
import type { Eye, Key, Watch } from "../../kernel/index.ts";
import { authorOf, samePerson, writtenAt } from "../../shared/author.ts";
import { standingOf } from "./rules.ts";
import { replyIn } from "./window/sending.ts";

export type NameOfTarget = (on: Key) => string | null | Promise<string | null>;
const later = (a: Comment, b: Comment) => a.$.made.n - b.$.made.n || (a.comment < b.comment ? -1 : 1);
const start = (words: string, most: number) => { const all = Array.from(words.replace(/\s+/g, " ").trim()); return all.length > most ? all.slice(0, most - 1).join("") + "…" : all.join(""); };
const means = (target: unknown, me: string) => {
  const { to, person } = (target ?? {}) as { readonly to?: unknown; readonly person?: unknown };
  return to === "everyone" || to === "person" && person === me;
};

export const waitingThreads = (context: Pick<Watch, "me" | "workspace">, nameOf: NameOfTarget = () => null): WaitingSource => ({
  async read(look: Eye) {
    const { me } = context, solo = context.workspace.kind === "solo", last = new Map<ThreadKey, Comment>(), mine = new Set<ThreadKey>();
    for (const row of look.all(comments)) {
      if (!row.thread) continue;
      const before = last.get(row.thread), author = authorOf(row.$.made);
      if (!before || later(before, row) < 0) last.set(row.thread, row);
      if (!solo && author && (author.person === me || row.said.names.some(name => means(name.target, me)))) mine.add(row.thread);
    }
    const found: Found[] = [];
    for (const thread of look.all(threads)) {
      const row = last.get(thread.thread), author = row && authorOf(row.$.made), agent = author?.agent?.id ?? null;
      if (!row || !author || !agent && (solo || samePerson(row.$.made, me)) || !solo && !mine.has(thread.thread) || standingOf(thread).is === "resolved") continue;
      const where = await nameOf(thread.on), said = start(row.said.text, limits.title);
      found.push({
        entry: `answer/${thread.thread}`, round: row.comment, kind: !agent && row.said.names.some(name => means(name.target, me)) ? "mention" : "answer",
        item: thread.thread, title: said, line: null, where: where ?? (look.nameOf(thread.on) === thread.on ? null : look.nameOf(thread.on)),
        since: writtenAt(row.$.made), due: null, from: { person: author.person, agent }, revision: thread.$.revision, private: thread.$.private || row.$.private,
      });
    }
    return { entries: found };
  },
  opens: ({ item }) => act(openThread, { thread: item as ThreadKey }, []),
  reply: ({ item }, stay) => replyIn(stay, item as ThreadKey),
});

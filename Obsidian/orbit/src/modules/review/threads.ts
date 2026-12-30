import { comments, projectThread, threads, type ThreadKey } from "../../contracts/comment.ts";
import type { FileKey, FileRegister } from "../../contracts/document.ts";
import type { Look } from "../../kernel/index.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";
import { creditedAuthor, type CreditContext } from "../../shared/record-credit.ts";
import { canonicalFileKey } from "./state.ts";

/** A thread on the note as a review shows it: who began it, his first words and whether it is settled. */
export interface Remark { readonly thread: ThreadKey; readonly person: string | null; readonly agent: string | null; readonly at: string; readonly text: string; readonly replies: number; readonly resolved: boolean; readonly writers: ReadonlySet<string> }

type Credit = Pick<CreditContext, "workspace" | "identity">;

export function* threadsOn(look: Look, register: FileRegister | undefined, file: FileKey) {
  const here = [...look.all(threads)].filter(row => row.on.startsWith("file:") && canonicalFileKey(register, row.on as FileKey, look) === file);
  if (!here.length) return;
  const byThread = Map.groupBy(look.all(comments), row => row.thread);
  for (const row of here) {
    const { thread, visible } = projectThread(look, row, byThread.get(row.thread) ?? []);
    yield { key: row.thread, thread, visible };
  }
}

/** The threads on a note that went on since this moment, the open ones first and the oldest of them first. They belong to the comments; a review only shows the way. */
export function remarksOn(look: Look, register: FileRegister | undefined, file: FileKey, since: string, credit: Credit): readonly Remark[] {
  const remarks: Remark[] = [];
  for (const { key, thread, visible } of threadsOn(look, register, file)) {
    const first = visible[0];
    if (!thread || !first || writtenAt(visible.at(-1)!.$.made)! < since) continue;
    const author = creditedAuthor(first.$.made, first.$.last, { ...credit, private: first.$.private });
    const writers = new Set<string>();
    for (const comment of visible) {
      const by = authorOf(comment.$.made), at = writtenAt(comment.$.made), forComment = { ...credit, private: comment.$.private };
      if (!by || by.agent || !at || at < since || !comment.said.text.trim()) continue;
      const credited = creditedAuthor(comment.$.made, comment.$.last, forComment);
      if (credited && !credited.agent) writers.add(credited.person);
    }
    remarks.push({ thread: key, writers, person: author?.person ?? null, agent: author?.agent ?? null, at: writtenAt(first.$.made)!, text: first.said.text, replies: visible.length - 1, resolved: thread.resolved === true && !thread.$.open.length });
  }
  return remarks.sort((a, b) => Number(a.resolved) - Number(b.resolved) || (a.at < b.at ? -1 : 1));
}

import { comments, projectThread, threads, type ThreadKey } from "../../contracts/comment.ts";
import type { FileKey, FileRegister } from "../../contracts/document.ts";
import type { Look } from "../../kernel/index.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";
import { canonicalFileKey } from "./state.ts";

/** A thread on the note as a review shows it: who began it, his first words and whether it is settled. */
export interface Remark { readonly thread: ThreadKey; readonly person: string; readonly agent: string | null; readonly at: string; readonly text: string; readonly replies: number; readonly resolved: boolean }

/** The threads on a note that went on since this moment, the open ones first and the oldest of them first. They belong to the comments; a review only shows the way. */
export function remarksOn(look: Pick<Look, "all" | "wrote">, register: FileRegister | undefined, file: FileKey, since: string): readonly Remark[] {
  const here = [...look.all(threads)].filter(row => row.on.startsWith("file:") && canonicalFileKey(register, row.on as FileKey) === file);
  if (!here.length) return [];
  const byThread = Map.groupBy(look.all(comments), row => row.thread);
  return here.flatMap((row): Remark[] => {
    const { thread, visible } = projectThread(look, row, byThread.get(row.thread) ?? []), first = visible[0], author = first && authorOf(first.$.made);
    if (!thread || !first || !author || writtenAt(visible.at(-1)!.$.made)! < since) return [];
    return [{ thread: row.thread, person: author.person, agent: author.agent?.id ?? null, at: writtenAt(first.$.made)!, text: first.said.text, replies: visible.length - 1, resolved: thread.resolved === true && !thread.$.open.length }];
  }).toSorted((a, b) => Number(a.resolved) - Number(b.resolved) || (a.at < b.at ? -1 : 1));
}

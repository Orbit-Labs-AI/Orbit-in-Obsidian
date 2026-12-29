import { commentModule, comments, projectThread, threads, visibleComment, type Comment, type Thread, type ThreadKey } from "../../contracts/comment.ts";
import type { Discussion } from "../../contracts/context.ts";
import { registeredFiles } from "../../contracts/document.ts";
import { projects } from "../../contracts/project.ts";
import { tasks, type TaskProfile } from "../../contracts/task.ts";
import { digest, Refusal, type Context, type Eye, type Key, type Look } from "../../kernel/index.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";

function line(row: Comment): Discussion["lines"][number] {
  const stamp = row.$.made, by = authorOf(stamp);
  const author = by?.agent ? `${by.person}/${by.agent.id}` : by?.person ?? "unknown author";
  const reply = row.after ? ` reply to ${row.after}` : "";
  return {
    key: row.comment, private: row.$.private,
    text: `[${row.comment}] ${author} (${writtenAt(stamp) ?? "unknown time"}${reply}):\n${row.said.text}`,
  };
}

export const recordOf = (look: Pick<Look, "get">, key: Key) => key.startsWith("file:") ? look.get(registeredFiles, key as Key<"file">)
  : key.startsWith("task:") ? look.get(tasks, key as Key<"task">) : look.get(projects, key as Key<"project">);
const revised = (thread: Thread | undefined, rows: readonly (Comment | undefined)[]): string => digest(JSON.stringify([thread?.$.revision, ...rows.map(row => row?.$.revision)]));
/** The revision that a discussion would have now if it still consisted of the same lines. A thread that could be read is deleted only by a change to its own row or to one of these lines, so nobody has to look for others. */
export const revisionNow = (look: Pick<Look, "get">, { key, lines }: Discussion): string => {
  const rows = lines.map(line => look.get(comments, line.key));
  return key.startsWith("comment:") ? digest(rows[0]?.$.revision ?? "") : revised(look.get(threads, key as ThreadKey), rows);
};

export function discussions(context: Context, eye: Eye, on: Key): Discussion[] {
  if (!context.isOn(commentModule)) throw new Refusal("off", "Comments are off");
  const groups = new Map<ThreadKey, { thread: Thread; rows: Comment[] }>();
  const add = (thread: Thread) => groups.set(thread.thread, { thread, rows: [] });
  if (on.startsWith("task:")) {
    for (const thread of eye.all(threads)) if (thread.on === on) add(thread);
  } else {
    if (on.startsWith("comment:")) {
      const row = visibleComment(eye, on as Key<"comment">);
      if (!row) return [];
      if (!row.thread) return [{
        key: row.comment, on: null, revision: digest(row.$.revision), current: [digest(row.$.revision)], private: row.$.private,
        anchored: false, resolved: false, lines: [line(row)],
      }];
      on = row.thread;
    }
    const thread = eye.get(threads, on as ThreadKey);
    if (thread) add(thread);
  }
  if (!groups.size) return [];
  for (const row of eye.all(comments)) if (row.thread) groups.get(row.thread)?.rows.push(row);
  return [...groups.values()].sort((a, b) => b.thread.$.last.n - a.thread.$.last.n).flatMap(group => {
    const { thread, visible: rows } = projectThread(eye, group.thread, group.rows);
    if (!thread || !rows.length) return [];
    const current: string[] = [];
    if (!rows.some(row => row.$.last.n > thread.$.last.n)) {
      current.push(digest(thread.$.revision));
      const last = rows.find(row => row.comment === thread.last);
      if (last) current.push(digest(last.$.revision));
    }
    return {
      current, key: thread.thread, on: thread.on, anchored: thread.anchors.length > 0, resolved: !!thread.resolved,
      private: thread.$.private, lines: rows.map(line),
      revision: revised(thread, rows),
    };
  });
}

export function taskHeader(profile: TaskProfile): string {
  const f = profile.fields!;
  return [
    `Task: ${f.title} (${profile.task})`,
    `State: ${f.status}, priority ${f.priority}${f.archived ? ", archived" : ""}`,
    f.start && `Starts: ${f.start}`, f.due && `Due: ${f.due}`,
    f.estimate !== null && `Estimate: ${f.estimate}`, f.created && `Created: ${f.created}`,
    profile.tags.rows.length && `Tags: ${profile.tags.rows.join(", ")}`,
    profile.assignees.rows.length && `Assignees: ${profile.assignees.rows.map(a => a.to === "agent" ? `${a.person}/${a.agent}` : a.person).join(", ")}`,
    profile.people && `Asked by: ${profile.people.askedBy ?? "unknown"}; acceptor: ${profile.people.acceptor}`,
    profile.facts && `Ready: ${profile.facts.ready}; overdue: ${profile.facts.overdue}`,
  ].filter(Boolean).join("\n");
}

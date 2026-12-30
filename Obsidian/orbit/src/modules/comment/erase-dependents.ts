import { passages, type AnchorKey } from "../../contracts/anchor.ts";
import { comments, threads, type Comment, type CommentKey, type Thread, type ThreadKey } from "../../contracts/comment.ts";
import type { EraseDependentResolver, EraseOwnStaying, EraseStayingDetail, TargetRef } from "../../contracts/erase.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import { mentionLinks, type MentionLink } from "../../contracts/mention-links.ts";
import { tasks, type Task, type TaskKey } from "../../contracts/task.ts";
import type { Context } from "../../kernel/index.ts";
import { creditedPerson } from "../../shared/record-credit.ts";

function allThreads(context: Context): Map<ThreadKey, Thread> {
  const byKey = new Map<ThreadKey, Thread>();
  for (const row of context.all(threads)) byKey.set(row.thread, row);
  for (const row of context.deletedOf(threads)) {
    if (!byKey.has(row.thread)) byKey.set(row.thread, row);
  }
  return byKey;
}

function allComments(context: Context): Map<CommentKey, Comment> {
  const byKey = new Map<CommentKey, Comment>();
  for (const row of context.all(comments)) byKey.set(row.comment, row);
  for (const row of context.deletedOf(comments)) {
    if (!byKey.has(row.comment)) byKey.set(row.comment, row);
  }
  return byKey;
}

function allTasks(context: Context): Map<TaskKey, Task> {
  const byKey = new Map<TaskKey, Task>();
  for (const row of context.all(tasks)) byKey.set(row.key, row);
  for (const row of context.deletedOf(tasks)) {
    if (!byKey.has(row.key)) byKey.set(row.key, row);
  }
  return byKey;
}

function allMentionLinks(context: Context): Map<string, MentionLink> {
  const byKey = new Map<string, MentionLink>();
  for (const row of context.all(mentionLinks)) byKey.set(row.link, row);
  for (const row of context.deletedOf(mentionLinks)) {
    if (!byKey.has(row.link)) byKey.set(row.link, row);
  }
  return byKey;
}

function eraseClosure(threadMap: Map<ThreadKey, Thread>, commentMap: Map<CommentKey, Comment>, keys: ReadonlySet<string>): Set<string> {
  const erasing = new Set<string>(keys);
  for (let changed = true; changed;) {
    changed = false;
    const add = (key: string | null | undefined) => {
      if (key && !erasing.has(key)) { erasing.add(key); changed = true; }
    };
    for (const thread of threadMap.values()) {
      if (erasing.has(thread.on) || erasing.has(thread.thread)) add(thread.thread);
    }
    const rootThreads = new Set<string>();
    for (const comment of commentMap.values()) {
      if (!erasing.has(comment.comment) || !comment.thread || comment.after !== null) continue;
      const parent = threadMap.get(comment.thread);
      if (parent && comment.$.made.act === parent.$.made.act) rootThreads.add(comment.thread);
    }
    for (const comment of commentMap.values()) {
      if (comment.thread && erasing.has(comment.thread)) add(comment.comment);
      else if (comment.after && erasing.has(comment.after)) add(comment.comment);
      else if (comment.thread && rootThreads.has(comment.thread) && comment.after === null) add(comment.comment);
    }
  }
  return erasing;
}

function referencedAnchors(
  erasing: ReadonlySet<string>,
  threadMap: Map<ThreadKey, Thread>,
  commentMap: Map<CommentKey, Comment>,
  taskMap: Map<TaskKey, Task>,
  linkMap: Map<string, MentionLink>,
): Set<AnchorKey> {
  const anchors = new Set<AnchorKey>();
  for (const key of erasing) {
    const thread = threadMap.get(key as ThreadKey);
    if (thread) for (const anchor of thread.anchors) anchors.add(anchor);
    const comment = commentMap.get(key as CommentKey);
    if (comment?.about) anchors.add(comment.about);
    const task = taskMap.get(key as TaskKey);
    if (task) for (const passage of task.passages) anchors.add(passage.anchor);
  }
  for (const link of linkMap.values()) {
    if (link.anchor && (erasing.has(link.link) || !!link.task && erasing.has(link.task))) anchors.add(link.anchor);
  }
  return anchors;
}

function authorName(row: Comment, context: Context, identity: IdentityReads | undefined): string | undefined {
  const person = creditedPerson(row.$.made, { workspace: context.workspace.kind, private: row.$.private, identity })?.trim();
  if (!person) return undefined;
  return identity?.byline(row.$.made)?.name?.trim() || (person === "unknown" ? undefined : person);
}

export function createCommentEraseDependents(
  context: Context,
  loadIdentity: () => Promise<IdentityReads | undefined>,
): EraseDependentResolver {
  return {
    dependents(keys) {
      const keySet = new Set(keys);
      if (!keySet.size) return [];
      const threadMap = allThreads(context);
      const commentMap = allComments(context);
      const deps: TargetRef[] = [];
      const seen = new Set<string>();
      const add = (of: string, key: string) => {
        const id = of + "/" + key;
        if (seen.has(id)) return;
        seen.add(id);
        deps.push({ of, key });
      };

      const taskMap = allTasks(context);
      const anchorKeys: AnchorKey[] = [];
      let hasOtherKey = false;
      for (const key of keySet) {
        if (context.get(passages, key as AnchorKey) || context.deleted(passages, key as AnchorKey)) anchorKeys.push(key as AnchorKey);
        else hasOtherKey = true;
      }
      if (hasOtherKey) {
        for (const anchor of anchorKeys) {
          for (const thread of threadMap.values()) {
            if (thread.anchors.includes(anchor)) add(threads.id, thread.thread);
          }
          for (const comment of commentMap.values()) {
            if (comment.about === anchor) add(comments.id, comment.comment);
          }
          for (const task of taskMap.values()) {
            if (task.passages.some(passage => passage.anchor === anchor)) add(tasks.id, task.key);
          }
        }
      }

      const rootThreads = new Set<ThreadKey>();
      for (const thread of threadMap.values()) {
        if (keySet.has(thread.on)) add(threads.id, thread.thread);
      }
      for (const comment of commentMap.values()) {
        if (keySet.has(comment.comment) && comment.thread && comment.after === null) {
          const parent = threadMap.get(comment.thread);
          if (parent && comment.$.made.act === parent.$.made.act) rootThreads.add(comment.thread);
        }
      }
      for (const comment of commentMap.values()) {
        if (comment.thread && keySet.has(comment.thread)) add(comments.id, comment.comment);
        if (comment.after && keySet.has(comment.after)) add(comments.id, comment.comment);
        if (comment.thread && rootThreads.has(comment.thread) && comment.after === null && !keySet.has(comment.comment)) {
          add(comments.id, comment.comment);
        }
      }

      const erasing = eraseClosure(threadMap, commentMap, keySet);
      const links = allMentionLinks(context);
      for (const link of links.values()) {
        if (link.person === context.me && ((!!link.task && erasing.has(link.task)) || (!!link.anchor && erasing.has(link.anchor)))) {
          add(mentionLinks.id, link.link);
          erasing.add(link.link);
        }
      }
      const candidates = referencedAnchors(erasing, threadMap, commentMap, taskMap, links);
      if (candidates.size > 0) {
        for (const anchor of candidates) {
          if (!context.get(passages, anchor) && !context.deleted(passages, anchor)) continue;
          const kept = [...threadMap.values()].some(row => row.anchors.includes(anchor) && !erasing.has(row.thread))
            || [...commentMap.values()].some(row => row.about === anchor && !erasing.has(row.comment))
            || [...taskMap.values()].some(row => row.passages.some(passage => passage.anchor === anchor) && !erasing.has(row.key))
            || [...links.values()].some(row => row.anchor === anchor && !erasing.has(row.link) && (!row.task || taskMap.has(row.task) && !erasing.has(row.task)));
          if (!kept) add(passages.id, anchor);
        }
      }
      return deps;
    },

    async describeStaying(targets) {
      const details: EraseStayingDetail[] = [];
      const needsIdentity = targets.some(t => t.of === comments.id);
      const identity = needsIdentity ? await loadIdentity() : undefined;
      const threadMap = allThreads(context);
      const keeper = () => {
        const keep: TargetRef[] = [];
        const seenKeep = new Set<string>();
        return {
          add(of: string, key: string) {
            const id = of + "/" + key;
            if (seenKeep.has(id)) return;
            seenKeep.add(id);
            keep.push({ of, key });
          },
          list: keep,
        };
      };
      for (const target of targets) {
        if (target.of === comments.id) {
          const row = context.get(comments, target.key as CommentKey) ?? context.deleted(comments, target.key as CommentKey);
          const by = row ? authorName(row, context, identity) : undefined;
          const kept = keeper();
          const thread = row?.thread ? threadMap.get(row.thread) : undefined;
          if (row?.thread) kept.add(threads.id, row.thread);
          if (row?.about) kept.add(passages.id, row.about);
          if (thread) for (const anchor of thread.anchors) kept.add(passages.id, anchor);
          details.push({
            of: comments.id,
            key: target.key,
            kind: "comments",
            ...(by ? { by } : {}),
            ...(kept.list.length ? { keep: kept.list } : {}),
          });
        } else if (target.of === threads.id) {
          const row = threadMap.get(target.key as ThreadKey);
          const kept = keeper();
          for (const anchor of row?.anchors ?? []) kept.add(passages.id, anchor);
          details.push({
            of: threads.id,
            key: target.key,
            kind: "comments",
            skipCount: true,
            ...(kept.list.length ? { keep: kept.list } : {}),
          });
        } else if (target.of === passages.id) {
          details.push({
            of: passages.id,
            key: target.key,
            kind: "items",
          });
        }
      }
      return details;
    },

    staying(keys, erasing, allowPrivate = true) {
      const keySet = new Set(keys);
      if (!keySet.size) return [];
      const notes = new Set<string>();
      for (const thread of allThreads(context).values()) {
        if (!keySet.has(thread.thread) || (!allowPrivate && thread.$.private)) continue;
        if (thread.on.startsWith("file:") && !erasing.has("document.files/" + thread.on)) {
          notes.add(thread.on);
        }
      }
      const out: EraseOwnStaying[] = [];
      if (notes.size > 0) out.push({ kind: "notes", count: notes.size });
      return out;
    },
  };
}

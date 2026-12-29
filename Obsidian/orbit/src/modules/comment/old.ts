import { oldAnchor, oldCommentsWriter, oldKey, oldThreadsWriter, threadOf, type comments, type threads } from "../../contracts/comment.ts";
import type { OldFile, OldKind, OldRemark } from "../../contracts/old-records.ts";
import { digest, type OldRecord } from "../../kernel/index.ts";
import { acceptsPost, discussions, earlier, login, purges, signed, sumOf, unread, validId, withHistory, type Discussion, type Post } from "../../shared/old-discussion.ts";
import { oldVersions, type OldEvent } from "../../shared/old-journal.ts";
import { plain } from "../../shared/old.ts";

function attached(root: Post) {
  const a = root.state.values.anchor;
  return plain(a) && a.kind === "range";
}

const known = new Set(["owner", "documentId", "decisionId", "taskId", "parentId", "origin", "range", "anchor", "text", "authors", "agent", "deleted", "resolved"]);
const envelope = new Set(["schema", "id", "actor", "at", "entity", "entityId", "parents", "patch", "admin", "path", "text", "event"]);

function later(post: Post) {
  const rest = Object.fromEntries(Object.entries(post.state.values).filter(([key]) => !known.has(key)));
  const extra = post.events.filter(e => Object.keys(e).some(k => !envelope.has(k)));
  return extra.length ? { ...rest, events: extra.map(e => e.text) } : rest;
}

function reaction(file: OldFile, value: Record<string, unknown>, groups: Map<string, OldEvent[]>) {
  const { actor, entityId, id, patch, parents } = value;
  if (!validId(id) || !login(actor) || !plain(patch) || !Array.isArray(parents) || !parents.every(validId)
    || typeof entityId !== "string" || !validId(entityId.slice(0, 36)) || entityId.slice(36) !== "--" + actor
    || (!parents.length && (patch.owner !== actor || patch.commentId !== entityId.slice(0, 36)))
    || (parents.length && ("owner" in patch || "commentId" in patch))
    || !["like", "dislike", "neutral"].includes(String(patch.value))) return false;
  if (!groups.has(entityId)) groups.set(entityId, []);
  groups.get(entityId)!.push({ ...value, ...file } as OldEvent);
  return true;
}

function versions(post: Post, reactions: OldEvent[]) {
  const { events, first, state } = post;
  const edits = events.filter(e => e !== first && "text" in e.patch).sort(earlier);
  const rivals = state.conflicts.get("text") ?? [];
  const changes = [...edits.filter(e => !rivals.includes(e)), ...reactions].sort(earlier);
  return [first, ...changes, ...rivals.slice().reverse().filter(e => e !== first)];
}

export const oldComments: OldKind<typeof comments> = {
  feature: oldCommentsWriter.team.feature, writer: withHistory(oldCommentsWriter),
  accepts: (path, event) => acceptsPost(path, event) || event === "reaction" || purges.test(path),
  async *read(source) {
    const remarks: OldRemark[] = [], removed = new Map<string, string>(), groups = new Map<string, OldEvent[]>(), reacts = new Map<string, OldEvent[]>();
    const all = await discussions(source, remarks, (file, value) => {
      if (file.event === "reaction") return reaction(file, value, groups);
      if (!Array.isArray(value.entities) || !login(value.actor) || !validId(value.id)) return false;
      for (const entry of value.entities) {
        if (!Array.isArray(entry) || entry[0] !== "comment") continue;
        if (!validId(entry[1])) return false;
        removed.set(entry[1], value.at as string);
      }
      return true;
    });
    let work = 0;
    for (const events of groups.values()) {
      if (++work % 64 === 0) await source.pause();
      const state = oldVersions(events), id = events[0]!.entityId.slice(0, 36);
      if (!state) { remarks.push(unread(events[0]!, events.map(e => e.text).join("\n"))); continue; }
      if (!reacts.has(id)) reacts.set(id, []);
      reacts.get(id)!.push(...events);
    }
    for (const remark of remarks) yield { remark, unread: true };
    const from = source.edition + ":comments";
    for (const { root, posts, hidden, place } of all) {
      const thread = threadOf(oldKey(root.id));
      for (const post of posts) {
        const { first, id, state } = post, key = oldKey(id), made = signed(first);
        const reactions: Record<string, "like" | "dislike"> = Object.create(null);
        const edits = versions(post, reacts.get(id) ?? []), rivals = state.conflicts.get("text") ?? [];
        const deletedAt = removed.get(id) ?? (state.values.deleted ? post.events.filter(e => e.patch.deleted).sort(earlier).at(-1)?.at : undefined);
        reacts.delete(id);
        removed.delete(id);
        let text = first.patch.text as string, before: string | undefined;
        for (const e of edits) {
          if (++work % 64 === 0) await source.pause();
          if ("text" in e.patch) text = e.patch.text as string;
          else if (e.patch.value === "neutral") delete reactions[e.actor!];
          else reactions[e.actor!] = e.patch.value as "like" | "dislike";
          const record: OldRecord<typeof comments> = {
            from, place, made, ...signed(e), ...(before && rivals.includes(e) && { previous: before }),
            values: { thread, after: post.parent ? oldKey(post.parent) : null, about: null, said: { text, names: [] }, reactions: { ...reactions } },
          };
          if (rivals.length && !rivals.includes(e)) before = sumOf(record);
          const end = e === edits.at(-1);
          yield { key, record, private: hidden, ...(end && { later: later(post) }), ...(end && deletedAt && { deletedAt }) };
        }
      }
    }
    for (const events of reacts.values()) for (const event of events) yield { remark: unread(event), unread: true };
    for (const [id, at] of removed) yield { key: oldKey(id), record: { from, at, place: id, values: null } };
  },
};

function closingPosts(all: Discussion[], owners: Map<string, OldEvent[]>) {
  const newest = new Map<string, Post>(), closed = new Map<string, Post>();
  for (const { root, posts } of all) {
    if (root.target.startsWith("file:")) continue;
    for (const post of posts) {
      if (post.state.values.deleted || post.state.conflicts.size) continue;
      const prior = newest.get(root.target);
      if (!prior || earlier(post.first, prior.first) > 0) newest.set(root.target, post);
    }
  }
  for (const [key, post] of newest) {
    if (post.parent || !post.state.values.resolved) continue;
    const item = oldVersions(owners.get(key) ?? [])?.values;
    if (item && [item.owner, item.assignee].includes(post.first.actor)) closed.set(key, post);
  }
  return closed;
}

export const oldThreads: OldKind<typeof threads> = {
  feature: oldThreadsWriter.team.feature, writer: withHistory(oldThreadsWriter),
  accepts: (path, event) => acceptsPost(path, event) || event === "task" || event === "decision",
  async *read(source) {
    const owners = new Map<string, OldEvent[]>();
    const all = [...await discussions(source, [], (file, value) => {
      const key = file.event + ":" + value.entityId;
      if (!owners.has(key)) owners.set(key, []);
      owners.get(key)!.push({ ...value, ...file } as OldEvent);
      return true;
    })];
    const closed = closingPosts(all, owners);
    for (const { root, posts, on, place, hidden } of all) {
      const first = oldKey(root.id), key = threadOf(first), made = signed(root.first);
      const last = oldKey(posts.reduce((a, b) => earlier(a.first, b.first) > 0 ? a : b).id);
      const base = { from: source.edition + ":threads", place, made, marks: { on: digest(place) } };
      const values = { on, anchors: attached(root) ? [oldAnchor(root.id)] : [], last };
      yield { key, record: { ...base, ...made, values: { ...values, resolved: null } }, private: hidden };
      const closing = closed.get(root.target);
      if (root.state.values.resolved || closing) {
        const by = (closing ?? root).events.filter(e => e.patch.resolved).sort(earlier).at(-1)!;
        yield { key, record: { ...base, ...signed(by), values: { ...values, resolved: true } }, private: hidden };
      }
    }
  },
};

import { comments, oldAnchor, oldCommentsWriter, oldKey, oldThreadsWriter, threadOf, threads } from "../../contracts/comment.ts";
import type { OldFile, OldKind, OldSource, Reading } from "../../contracts/old-records.ts";
import { digest, same, type Look, type OldRecord } from "../../kernel/index.ts";
import {
  acceptsAdmin, acceptsPost, discussions, earlier, login, purges, signed, unread, validEntityId, validId, waitingRemark,
  type CommentEvent, type Discussion, type Post,
} from "../../shared/old-discussion.ts";
import { oldVersions, type OldEvent } from "../../shared/old-journal.ts";
import { canonical, plain, timeOf } from "../../shared/old.ts";

function attached(root: Post) {
  const a = root.state.values.anchor;
  return plain(a) && a.kind === "range";
}

const known = new Set(["owner", "documentId", "decisionId", "taskId", "parentId", "origin", "range", "anchor", "text", "authors", "agent", "deleted", "resolved"]);
const envelope = new Set(["schema", "id", "actor", "at", "entity", "entityId", "parents", "patch", "admin", "path", "text", "event", "byAdmin"]);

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
    || typeof patch.value !== "string" || !["like", "dislike", "neutral"].includes(patch.value)) return false;
  if (!groups.has(entityId)) groups.set(entityId, []);
  groups.get(entityId)!.push({ ...value, ...file } as OldEvent);
  return true;
}

function encodeBound(headIds: readonly string[], events: readonly OldEvent[]): string {
  const heads = [...new Set(headIds.filter(Boolean))].sort();
  const headSet = new Set(heads);
  const headPart = heads.join("+");
  const ancs = [...new Set(events.filter(e => !headSet.has(e.id)).map(e => digest(e.id).slice(0, 8)))].sort();
  if (!ancs.length) return headPart.slice(0, 200);
  let out = headPart + ":";
  for (const a of ancs) {
    const next = out.endsWith(":") ? out + a : out + "," + a;
    if (next.length > 200) break;
    out = next;
  }
  return out.endsWith(":") ? headPart.slice(0, 200) : out;
}

function parseBounds(bounds: readonly (string | undefined)[]) {
  const headIds = new Set<string>(), ancDigests = new Set<string>();
  for (const raw of bounds) {
    if (!raw) continue;
    const [headPart = "", ancPart = ""] = raw.split(":", 2);
    for (const h of headPart.split("+")) if (h) headIds.add(h);
    for (const a of ancPart.split(",")) if (a) ancDigests.add(a);
  }
  return { headIds, ancDigests };
}

function knownIn(id: string, parsed: ReturnType<typeof parseBounds>): boolean {
  return parsed.headIds.has(id) || parsed.ancDigests.has(digest(id).slice(0, 8));
}

function textWritersOf(post: Post): CommentEvent[] {
  const byId = new Map(post.events.map(e => [e.id, e]));
  const conflicts = post.state.conflicts.get("text");
  if (conflicts?.length) {
    const seen = new Set<string>(), out: CommentEvent[] = [];
    for (const e of conflicts) {
      const text = e.patch.text as string;
      if (seen.has(text)) continue;
      seen.add(text);
      out.push(byId.get(e.id) ?? (e as CommentEvent));
    }
    return out;
  }
  const win = post.events.findLast(e => "text" in e.patch && e.patch.text === post.state.values.text) ?? post.first;
  return [win];
}

export function oldComments(look: Look): OldKind<typeof comments> {
  return {
    feature: oldCommentsWriter.team.feature,
    writer: oldCommentsWriter,
    accepts: (path, event) => acceptsPost(path, event) || acceptsAdmin(path, event) || event === "reaction" || purges.test(path),
    async *read(source) {
      const removed = new Map<string, string>(), purgedDecisions = new Map<string, string>(), groups = new Map<string, OldEvent[]>();
      const { discussions: all, remarks, purgedOrphans, privatePathOf } = await discussions(source, (file, value) => {
        if (file.event === "reaction") return reaction(file, value, groups);
        if (!purges.test(file.path)) return false;
        if (value.schema !== 1 || !Array.isArray(value.entities) || !value.entities.length
          || !login(value.actor) || !validId(value.id) || typeof value.at !== "string" || !Number.isFinite(timeOf(value.at))
          || !value.entities.every(entry => Array.isArray(entry) && entry.length === 2 && validEntityId(entry[0], entry[1]))) return false;
        const at = value.at as string;
        for (const [kind, entityId] of value.entities as [string, string][]) {
          if (kind === "comment") {
            const prev = removed.get(entityId);
            if (!prev || timeOf(at) > timeOf(prev)) removed.set(entityId, at);
          } else if (kind === "decision") {
            const prev = purgedDecisions.get(entityId);
            if (!prev || timeOf(at) > timeOf(prev)) purgedDecisions.set(entityId, at);
          }
        }
        return true;
      }, { removed, purgedDecisions });
      let work = 0;
      const reacts = new Map<string, { map: Record<string, "like" | "dislike">; count: number; events: OldEvent[] }>();
      for (const events of groups.values()) {
        if (++work % 64 === 0) await source.pause();
        const state = oldVersions(events), id = events[0]!.entityId.slice(0, 36);
        if (!state) {
          const priv = privatePathOf(id);
          if (priv) remarks.push(waitingRemark(priv, true));
          else remarks.push({ remark: unread(events[0]!, events.map(e => e.text).join("\n")), unread: true });
          continue;
        }
        let entry = reacts.get(id);
        if (!entry) reacts.set(id, entry = { map: Object.create(null), count: 0, events: [] });
        entry.count += events.length;
        entry.events.push(...events);
        const actor = events[0]!.actor!;
        if (state.values.value === "like" || state.values.value === "dislike") entry.map[actor] = state.values.value;
      }
      for (const item of remarks) yield item;
      const from = source.edition + ":comments";
      const emitPost = function* (post: Post, thread: ReturnType<typeof threadOf>, place: string, hidden: boolean, purgeAt?: string): Generator<Reading<typeof comments>> {
        const key = oldKey(post.id), made = signed(post.first);
        const after = post.parent ? oldKey(post.parent) : null;
        const reactInfo = reacts.get(post.id);
        reacts.delete(post.id);
        const oldReactions: Record<string, "like" | "dislike"> = reactInfo ? { ...reactInfo.map } : Object.create(null);
        const deletedAt = purgeAt ?? removed.get(post.id) ?? (post.state.values.deleted ? post.events.findLast(e => e.patch.deleted === true)?.at : undefined);
        removed.delete(post.id);
        const writers = textWritersOf(post);
        const baseRev = 2 * (post.events.length + (reactInfo?.count ?? 0));
        const deletedRev = deletedAt !== undefined ? baseRev + 1 : undefined;
        const destKey = oldCommentsWriter.destination(look, key, from, hidden);
        const fate = look.fate(comments, destKey);
        const existing = look.get(comments, destKey);
        const mergedReactions: Record<string, "like" | "dislike"> = { ...oldReactions };
        if (existing) {
          for (const p of new Set([...Object.keys(oldReactions), ...Object.keys(existing.reactions)])) {
            const rs = look.wrote(comments, destKey, "reactions", p);
            if (rs && !rs.old) {
              if (p in existing.reactions) mergedReactions[p] = existing.reactions[p]!;
              else delete mergedReactions[p];
            }
          }
        }
        const allHeadIds = writers.map(w => w.id);
        const saidMark = digest(canonical([...allHeadIds].sort()));
        const fullBound = encodeBound(allHeadIds, post.events);
        const buildRec = (
          ev: CommentEvent,
          text: string,
          opts: { bound: string; mark: string; previous?: string; rev?: number; at?: string },
        ): OldRecord<typeof comments> => ({
          from, place, made, ...signed(ev), ...(opts.at && { at: opts.at }),
          bound: opts.bound, marks: { said: opts.mark }, rev: opts.rev ?? baseRev,
          ...(opts.previous !== undefined && { previous: opts.previous }),
          values: { thread, after, about: null, said: { text, names: [] }, reactions: mergedReactions },
        });
        const win = writers[0]!;
        const extraLater = later(post);
        if (fate === "unknown") {
          const ordered = writers.slice().reverse();
          const recs = ordered.map((ev, idx) => buildRec(ev, ev.patch.text as string, {
            bound: idx === ordered.length - 1 ? fullBound : encodeBound([ev.id], post.events),
            mark: saidMark,
            ...(idx > 0 && { previous: "" }),
          }));
          yield {
            key, record: recs[0]!, ...(recs.length > 1 && { also: recs.slice(1) }),
            private: hidden, later: extraLater, ...(deletedAt !== undefined && { deletedAt, deletedRev }),
          };
          return;
        }
        if (fate === "deleted") {
          const deletedRow = look.deleted(comments, destKey);
          const restored = deletedAt === undefined && !!deletedRow?.$.last.old;
          const rec = buildRec(win, win.patch.text as string, {
            bound: fullBound, mark: saidMark, ...(restored && { previous: "" }),
          });
          yield { key, record: rec, private: hidden, later: extraLater, ...(deletedAt !== undefined && { deletedAt, deletedRev }) };
          return;
        }
        if (!existing) return;
        const saidStamp = look.wrote(comments, destKey, "said");
        if (saidStamp && !saidStamp.old) {
          const prevBound = parseBounds([existing.$.made.old?.bound]);
          const prevMark = digest(canonical([...prevBound.headIds].sort()));
          const unseen = writers.filter(w => !knownIn(w.id, prevBound));
          const latestReact = reactInfo?.events.reduce((a, b) => earlier(a, b) > 0 ? a : b);
          const rec = buildRec(latestReact ?? win, existing.said.text, {
            bound: existing.$.made.old?.bound ?? fullBound,
            mark: prevBound.headIds.size ? prevMark : saidMark,
          });
          yield { key, record: rec, private: hidden, later: extraLater, ...(deletedAt !== undefined && { deletedAt, deletedRev }) };
          if (unseen.length) {
            yield {
              remark: {
                is: "earlier", id: destKey, path: place,
                ...(hidden ? {} : { words: unseen.map(w => w.patch.text as string).join("\n") }),
                says: {
                  en: "Another device brought an earlier wording after this comment was settled in Orbit.",
                  zh: "这条评论已在 Orbit 中确定，另一台设备带来了较早的措辞。",
                },
              },
              private: hidden,
            };
          }
          return;
        }
        const standingBounds = [
          saidStamp?.old?.bound,
          ...existing.$.open.flatMap(o => o.is === "other-value" && o.field === "said" ? [o.wrote.old?.bound] : []),
        ];
        const orbitParsed = parseBounds(standingBounds);
        const postIds = new Set(post.events.map(e => e.id));
        const allOrbitKnown = orbitParsed.headIds.size > 0 && [...orbitParsed.headIds].every(id => postIds.has(id));
        const allNewKnown = writers.every(w => knownIn(w.id, orbitParsed));
        const orbitMark = digest(canonical([...orbitParsed.headIds].sort()));
        if (allNewKnown) {
          const sameReact = same(mergedReactions, existing.reactions);
          if (sameReact && deletedAt === undefined && orbitParsed.headIds.size > 1 && writers.length === orbitParsed.headIds.size) {
            const ordered = writers.slice().reverse();
            const recs = ordered.map((ev, idx) => buildRec(ev, ev.patch.text as string, {
              bound: idx === ordered.length - 1 ? (existing.$.made.old?.bound ?? fullBound) : encodeBound([ev.id], post.events),
              mark: orbitMark, previous: "",
            }));
            yield { key, record: recs[0]!, ...(recs.length > 1 && { also: recs.slice(1) }), private: hidden, later: extraLater };
            return;
          }
          const latestReact = reactInfo?.events.reduce((a, b) => earlier(a, b) > 0 ? a : b);
          const rec = buildRec(latestReact ?? win, existing.said.text, {
            bound: existing.$.made.old?.bound ?? fullBound,
            mark: orbitParsed.headIds.size ? orbitMark : saidMark,
          });
          yield { key, record: rec, private: hidden, later: extraLater, ...(deletedAt !== undefined && { deletedAt, deletedRev }) };
          return;
        }
        if (allOrbitKnown && writers.length === 1) {
          const rec = buildRec(win, win.patch.text as string, { bound: fullBound, mark: saidMark });
          yield { key, record: rec, private: hidden, later: extraLater, ...(deletedAt !== undefined && { deletedAt, deletedRev }) };
          return;
        }
        const newHeadSet = new Set(allHeadIds);
        const missing = writers.filter(w => !knownIn(w.id, orbitParsed)).reverse();
        const supersededOrbit = [...orbitParsed.headIds].some(oid => postIds.has(oid) && !newHeadSet.has(oid));
        const unionHeads = [...new Set([...orbitParsed.headIds.values()].filter(oid => !postIds.has(oid) || newHeadSet.has(oid)), ...allHeadIds)];
        const unionMark = digest(canonical([...unionHeads].sort()));
        const unionBound = encodeBound(unionHeads, post.events);
        const recs = missing.map((ev, idx) => buildRec(ev, ev.patch.text as string, {
          bound: idx === missing.length - 1 ? unionBound : encodeBound([ev.id], post.events),
          mark: unionMark,
          ...((!supersededOrbit || idx > 0) && { previous: "" }),
        }));
        yield {
          key, record: recs[0]!, ...(recs.length > 1 && { also: recs.slice(1) }),
          private: hidden, later: extraLater, ...(deletedAt !== undefined && { deletedAt, deletedRev }),
        };
      };
      for (const { root, posts, hidden, on, place } of all) {
        if (++work % 64 === 0) await source.pause();
        if (!on) {
          for (const post of posts) {
            if (++work % 64 === 0) await source.pause();
            reacts.delete(post.id);
            removed.delete(post.id);
            yield waitingRemark(place, hidden, oldKey(post.id));
          }
          continue;
        }
        const thread = threadOf(oldKey(root.id));
        for (const post of posts) {
          if (++work % 64 === 0) await source.pause();
          yield* emitPost(post, thread, place, hidden);
        }
      }
      for (const orphan of purgedOrphans) {
        if (++work % 64 === 0) await source.pause();
        yield* emitPost(orphan.post, threadOf(oldKey(orphan.rootId)), orphan.place, orphan.hidden, orphan.at);
      }
      for (const [id, info] of reacts) {
        if (removed.has(id)) continue;
        const priv = privatePathOf(id);
        for (const event of info.events) {
          if (priv) yield waitingRemark(priv, true);
          else yield { remark: unread(event), unread: true };
        }
      }
      for (const [id, at] of removed) {
        const priv = privatePathOf(id);
        if (priv) yield waitingRemark(priv, true, oldKey(id));
        else yield { key: oldKey(id), record: { from, at, place: id, values: null } };
      }
    },
  };
}

const taskMdFile = /^(?:collaboration|agent\/collaboration)\/(?:records\/)?tasks\/([^/]+)\.md$/i;
const decisionMdFile = /^(?:collaboration|agent\/collaboration)\/(?:records\/)?decisions\/([^/]+)\.md$/i;
const memberTaskPage = /(?:^|\/)(?:任务与待办|已完成任务 \d{4} Q[1-4])\.md$/;

interface TopicMeta {
  owner?: string;
  assignees: Set<string>;
}

function addTopicPeople(map: Map<string, TopicMeta>, key: string, owner: unknown, assignee: unknown, assignees: unknown) {
  let meta = map.get(key);
  if (!meta) map.set(key, meta = { assignees: new Set() });
  if (login(owner)) meta.owner = owner;
  if (login(assignee)) meta.assignees.add(assignee);
  if (Array.isArray(assignees)) for (const a of assignees) if (login(a)) meta.assignees.add(a);
}

function parseFrontmatter(text: string): Record<string, unknown> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return {};
  const out: Record<string, unknown> = Object.create(null);
  const lines = match[1]!.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const k = kv[1]!, raw = kv[2]!.trim();
    if (raw) {
      if (raw.startsWith("[") && raw.endsWith("]")) {
        out[k] = raw.slice(1, -1).split(",").map(s => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
      } else {
        out[k] = raw.replace(/^["']|["']$/g, "");
      }
    } else {
      const list: string[] = [];
      while (i + 1 < lines.length && /^\s*-\s+(.+)$/.test(lines[i + 1]!)) {
        i++;
        list.push(/^\s*-\s+(.+)$/.exec(lines[i]!)![1]!.trim().replace(/^["']|["']$/g, ""));
      }
      if (list.length) out[k] = list;
    }
  }
  return out;
}

function readTaskPagePeople(path: string, text: string, meta: Map<string, TopicMeta>) {
  const tm = taskMdFile.exec(path);
  if (tm) {
    const fm = parseFrontmatter(text);
    const id = typeof fm.orbit_id === "string" && validId(fm.orbit_id) ? fm.orbit_id : validId(tm[1]!) ? tm[1]! : "";
    if (id) addTopicPeople(meta, "task:" + id, fm.Owner ?? fm.owner ?? fm.orbit_owner, fm.orbit_assignee ?? fm.assignee, fm.orbit_assignees ?? fm.assignees);
    return;
  }
  const dm = decisionMdFile.exec(path);
  if (dm) {
    const fm = parseFrontmatter(text);
    const id = typeof fm.orbit_decision === "string" && validId(fm.orbit_decision) ? fm.orbit_decision : validId(dm[1]!) ? dm[1]! : "";
    if (id) addTopicPeople(meta, "decision:" + id, fm.Owner ?? fm.owner, undefined, undefined);
    return;
  }
  if (memberTaskPage.test(path)) {
    for (const m of text.matchAll(/<!-- orbit-task:(\{[^\r\n]*?\}) -->/g)) {
      try {
        const obj = JSON.parse(m[1]!);
        if (plain(obj) && validId(obj.id)) addTopicPeople(meta, "task:" + obj.id, obj.owner, obj.assignee, obj.assignees);
      } catch {}
    }
  }
}

function closingPosts(all: Discussion[], owners: Map<string, OldEvent[]>, mdMeta: Map<string, TopicMeta>, admins: ReadonlySet<string>) {
  const byTarget = new Map<string, Discussion[]>();
  for (const d of all) {
    if (d.root.target.startsWith("file:")) continue;
    let list = byTarget.get(d.root.target);
    if (!list) byTarget.set(d.root.target, list = []);
    list.push(d);
  }
  const closed = new Map<string, Post>();
  for (const [target, list] of byTarget) {
    const livePosts: Post[] = [], liveRoots: Post[] = [];
    for (const { root, posts } of list) {
      for (const post of posts) {
        if (post.state.values.deleted || post.state.conflicts.size) continue;
        livePosts.push(post);
        if (!post.parent && post === root) liveRoots.push(post);
      }
    }
    if (!liveRoots.length) continue;
    const newest = liveRoots.reduce((a, b) => earlier(a.first, b.first) > 0 ? a : b);
    const latest = livePosts.reduce((a, b) => earlier(a.first, b.first) > 0 ? a : b);
    if (!newest.state.values.resolved || timeOf(newest.first.at) < timeOf(latest.first.at)) continue;
    const responsible = new Set<string>(admins);
    const journalValues = oldVersions(owners.get(target) ?? [])?.values;
    if (journalValues) {
      if (login(journalValues.owner)) responsible.add(journalValues.owner);
      if (target.startsWith("task:")) {
        if (login(journalValues.assignee)) responsible.add(journalValues.assignee);
        if (Array.isArray(journalValues.assignees)) for (const a of journalValues.assignees) if (login(a)) responsible.add(a);
      }
    }
    const pageMeta = mdMeta.get(target);
    if (pageMeta) {
      if (pageMeta.owner) responsible.add(pageMeta.owner);
      if (target.startsWith("task:")) for (const a of pageMeta.assignees) responsible.add(a);
    }
    const writer = newest.first.actor ?? (newest.state.values.owner as string | undefined);
    if (writer && responsible.has(writer)) closed.set(target, newest);
  }
  return closed;
}

export function oldThreads(look: Look): OldKind<typeof threads> {
  return {
    feature: oldThreadsWriter.team.feature,
    writer: oldThreadsWriter,
    accepts: (path, event) => acceptsPost(path, event) || acceptsAdmin(path, event),
    inspects: (path, event) => event === "task" || event === "decision" || path === "Tools/obsidian/sync.json"
      || taskMdFile.test(path) || decisionMdFile.test(path) || memberTaskPage.test(path),
    async *read(source: OldSource) {
      const owners = new Map<string, OldEvent[]>(), mdMeta = new Map<string, TopicMeta>(), admins = new Set<string>();
      const { discussions: all } = await discussions(source, (file, value) => {
        if (file.event === "task" || file.event === "decision") {
          const key = file.event + ":" + value.entityId;
          let list = owners.get(key);
          if (!list) owners.set(key, list = []);
          list.push({ ...value, ...file } as OldEvent);
          return true;
        }
        if (file.path === "Tools/obsidian/sync.json") {
          if (Array.isArray(value.maintainers)) for (const m of value.maintainers) if (login(m)) admins.add(m);
          return true;
        }
        if (typeof value.text === "string" && (taskMdFile.test(file.path) || decisionMdFile.test(file.path) || memberTaskPage.test(file.path))) {
          readTaskPagePeople(file.path, value.text, mdMeta);
          return true;
        }
        return true;
      });
      const closed = closingPosts(all, owners, mdMeta, admins);
      const from = source.edition + ":threads";
      let work = 0;
      for (const { root, posts, on, place, hidden } of all) {
        if (++work % 64 === 0) await source.pause();
        const first = oldKey(root.id), key = threadOf(first), made = signed(root.first);
        if (!on) {
          yield waitingRemark(place, hidden, key);
          continue;
        }
        const livePosts = posts.filter(p => !p.state.values.deleted);
        const effectivePosts = livePosts.length ? livePosts : posts;
        const latestPost = effectivePosts.reduce((a, b) => earlier(a.first, b.first) > 0 ? a : b);
        const finalLast = oldKey(latestPost.id);
        const anchors = attached(root) ? [oldAnchor(root.id)] : [];
        const closing = closed.get(root.target);
        const rootResEvents = root.events.filter(e => "resolved" in e.patch && (e !== root.first || e.patch.resolved));
        const rootResLast = rootResEvents.at(-1);
        const closingResolve = closing?.events.findLast(e => e.patch.resolved === true) ?? closing?.first;
        const closingApplies = closing && closing !== root && closingResolve && (!rootResLast || earlier(closingResolve, rootResLast) >= 0);
        const resolved = closingApplies ? true : Boolean(root.state.values.resolved);
        const resolveEvent = closingApplies ? closingResolve : rootResLast;
        const rev = root.events.length + posts.length + (closing && closing !== root ? 1 : 0);
        const destKey = oldThreadsWriter.destination(look, key, from, hidden);
        const existing = look.get(threads, destKey);
        const resolvedStamp = existing ? look.wrote(threads, destKey, "resolved") : null;
        const orbitTouchedResolved = !!resolvedStamp && !resolvedStamp.old;
        const resMark = digest(canonical([resolved, resolveEvent?.id ?? null]));
        const base = { from, place, made };
        if (orbitTouchedResolved && existing) {
          const prevMark = existing.$.made.old?.bound ?? resMark;
          const record: OldRecord<typeof threads> = {
            ...base, ...signed(latestPost.first), bound: prevMark, rev,
            marks: { on: digest(place), resolved: prevMark },
            values: { on, anchors, resolved: existing.resolved, last: finalLast, covered: {} },
          };
          yield { key, record, private: hidden };
          continue;
        }
        if (resolved && resolveEvent) {
          const resolveMs = timeOf(resolveEvent.at);
          const unseenReplies = livePosts.filter(p => timeOf(p.first.at) > resolveMs);
          if (unseenReplies.length) {
            const seenPosts = livePosts.filter(p => timeOf(p.first.at) <= resolveMs);
            const seenLast = oldKey((seenPosts.length ? seenPosts : [root]).reduce((a, b) => earlier(a.first, b.first) > 0 ? a : b).id);
            const rec1: OldRecord<typeof threads> = {
              ...base, ...signed(resolveEvent), bound: resMark, rev,
              marks: { on: digest(place), resolved: resMark },
              values: { on, anchors, resolved: true, last: seenLast, covered: {} },
            };
            const rec2: OldRecord<typeof threads> = {
              ...base, ...signed(latestPost.first), bound: resMark, rev: rev + 1,
              marks: { on: digest(place), resolved: resMark },
              values: { on, anchors, resolved: true, last: finalLast, covered: {} },
            };
            yield { key, record: rec1, also: [rec2], private: hidden };
            continue;
          }
          const record: OldRecord<typeof threads> = {
            ...base, ...signed(resolveEvent), bound: resMark, rev,
            marks: { on: digest(place), resolved: resMark },
            values: { on, anchors, resolved: true, last: finalLast, covered: {} },
          };
          yield { key, record, private: hidden };
          continue;
        }
        const stamp = resolveEvent ?? latestPost.first;
        const record: OldRecord<typeof threads> = {
          ...base, ...signed(stamp), bound: resMark, rev,
          marks: { on: digest(place), resolved: resMark },
          values: { on, anchors, resolved: null, last: finalLast, covered: {} },
        };
        yield { key, record, private: hidden };
      }
    },
  };
}

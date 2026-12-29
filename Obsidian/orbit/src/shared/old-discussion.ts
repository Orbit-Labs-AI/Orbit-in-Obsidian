import type { OldFile, OldRemark, OldSource } from "../contracts/old-records.ts";
import type { Thread } from "../contracts/comment.ts";
import type { Author } from "./author.ts";
import { oldVersions, type OldEvent } from "./old-journal.ts";
import { compare, plain, timeOf, UUID } from "./old.ts";

export const personal = /^Orbit\/data\/comments\/.+\.json$/;
export const hints = /\/(?:state\/)?anchors\/[^/]+\.json$/i;
export const purges = /\/(?:log\/)?purged\/[^/]+\.json$/i;
export const adminReceipts = /\/(?:log\/)?admin\/(?:[^/]+\/)?[^/]+\.json$/i;
export const acceptsPost = (path: string, event?: string) => event === "comment" || personal.test(path);
export const acceptsAdmin = (path: string, event?: string) => adminReceipts.test(path) && event === "admin:comment";
export const earlier = (a: OldEvent, b: OldEvent) => timeOf(a.at) - timeOf(b.at) || compare(b.id, a.id);
export const validId = (id: unknown): id is string => typeof id === "string" && UUID.test(id);
export const login = (name: unknown): name is string => typeof name === "string" && /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(name);
export const validPairId = (id: unknown): id is string => typeof id === "string" && validId(id.slice(0, 36)) && id.slice(36, 38) === "--" && login(id.slice(38));

export function validEntityId(kind: unknown, id: unknown): boolean {
  if (kind === "member") return login(id);
  if (kind === "reaction" || kind === "ballot") return validPairId(id);
  return (kind === "comment" || kind === "task" || kind === "decision") && validId(id);
}

export function authorPerson(authors: readonly string[]): string | undefined {
  for (let i = authors.length - 1; i >= 0; i--) if (authors[i] !== "agent") return authors[i];
  return undefined;
}

export interface CommentEvent extends OldEvent {
  readonly byAdmin?: string;
}

export function timeline(events: CommentEvent[]) {
  if (events.length < 2) return events;
  const ordered: CommentEvent[] = [], left = new Map(events.map(e => [e.id, e]));
  const pending = events.slice().sort(earlier).reverse();
  while (pending.length) {
    const next = pending.at(-1)!;
    if (!left.has(next.id)) { pending.pop(); continue; }
    const parent = next.parents.find(id => left.has(id));
    if (parent) { pending.push(left.get(parent)!); continue; }
    ordered.push(next);
    left.delete(next.id);
    pending.pop();
  }
  return ordered;
}

export function unread(file: OldFile, words = file.text): OldRemark {
  return { is: "damaged", words, path: file.path, says: {
    en: "The old thread is incomplete or inconsistent. Check the original before trying again.",
    zh: "旧版讨论不完整或记录不一致，请核对原文后重试。",
  } };
}

export type RemarkReading = { readonly remark: OldRemark; readonly unread?: boolean; readonly waiting?: boolean; readonly private?: boolean };

export function waitingRemark(path: string, hidden: boolean, id?: string): RemarkReading {
  return {
    remark: {
      is: "waiting", path, ...(id && { id }),
      says: hidden
        ? { en: "This thread belongs to a private note and stays where it is until private records can take it.", zh: "这段讨论属于私密笔记，在私密记录可用前保留在原处。" }
        : { en: "This note cannot be matched yet. The thread stays where it is until the note is found.", zh: "尚无法匹配这篇笔记，找到笔记前讨论保留在原处。" },
    },
    waiting: true, ...(hidden && { private: true }),
  };
}

export function isPrivatePath(source: OldSource, path: unknown, at = ""): boolean {
  if (typeof path !== "string" || !path) return false;
  if (source.private(path)) return true;
  source.file(path, at);
  return source.private(path);
}

export function signed(event: CommentEvent) {
  const { authors, agent } = event.patch;
  const writer = event.byAdmin ?? (Array.isArray(authors) ? authorPerson(authors) : undefined) ?? event.actor;
  const by: Author | undefined = writer ? {
    person: writer, ...(plain(agent) && typeof agent.harness === "string" && typeof agent.model === "string" && {
      agent: { id: agent.harness, model: agent.model },
    }),
  } : undefined;
  return { at: event.at, ...(by && { by }) };
}

export interface Post {
  id: string; first: CommentEvent; events: CommentEvent[]; parent: string; target: string;
  state: NonNullable<ReturnType<typeof oldVersions>>;
}
export interface Discussion {
  root: Post; posts: Post[]; place: string; on: Thread["on"] | null; hidden: boolean;
}
export interface DiscussionResult {
  discussions: Discussion[];
  remarks: RemarkReading[];
  purgedOrphans: { post: Post; rootId: string; place: string; hidden: boolean; at: string }[];
  privatePathOf(id: string): string | undefined;
}
export interface AdminReceipt {
  event: string; entity: string; entityId: string; admin: string; owner: string; at: string;
}
type Extra = (file: OldFile, value: Record<string, unknown>, privatePathOf: (id: string) => string | undefined) => boolean;

export function validAdminReceipt(v: unknown, entity: "comment" | "decision" = "comment"): v is AdminReceipt {
  if (!plain(v)) return false;
  if (Object.keys(v).sort().join(",") !== "admin,at,entity,entityId,event,owner,schema") return false;
  return v.schema === 1 && validId(v.event) && v.entity === entity && validId(v.entityId)
    && login(v.admin) && login(v.owner) && v.admin !== v.owner && typeof v.at === "string" && Number.isFinite(timeOf(v.at));
}

function postOf(id: string, rawEvents: CommentEvent[], team: boolean, receipts: ReadonlyMap<string, AdminReceipt>): Post | undefined {
  const state = oldVersions(rawEvents), first = state?.roots[0];
  if (!state || !first || state.roots.length !== 1) return;
  const { owner, documentId, taskId, decisionId, parentId = "", text } = first.patch;
  const targets = [documentId, taskId, decisionId].filter(Boolean);
  if (targets.length !== 1 || !validId(targets[0]) || parentId !== "" && !validId(parentId)
    || typeof text !== "string" || !text.trim() || (team && (!login(owner) || first.actor !== owner))
    || (documentId && (documentId === id) === !!parentId)) return;
  const events: CommentEvent[] = [];
  for (const e of rawEvents) {
    const p = e.patch, legacyAdmin = "admin" in e && (e as { admin?: unknown }).admin === true;
    if (team && e.actor !== owner && !(legacyAdmin && e !== first && Object.keys(p).every(k => ["resolved", "authors", "agent"].includes(k)))) return;
    if (e !== first && ["owner", "documentId", "taskId", "decisionId", "parentId", "origin"].some(k => k in p)) return;
    if ("authors" in p) {
      if (!Array.isArray(p.authors) || !p.authors.every(login) || !p.authors.length) return;
      const who = authorPerson(p.authors);
      if (!who || (team && (e === first || "text" in p) && who !== e.actor)) return;
    }
    if ("text" in p && (typeof p.text !== "string" || !p.text.trim())) return;
    if ("resolved" in p && typeof p.resolved !== "boolean") return;
    if ("deleted" in p && typeof p.deleted !== "boolean") return;
    if (!Number.isFinite(timeOf(e.at))) return;
    const r = team ? receipts.get(e.id) : undefined;
    const byAdmin = r && !legacyAdmin && e.parents.length > 0 && r.entityId === e.entityId && r.at === e.at && r.owner === e.actor && r.owner === owner && !("text" in p)
      ? r.admin : undefined;
    events.push(byAdmin ? { ...e, byAdmin } : e);
  }
  const ordered = timeline(events);
  const target = documentId ? "file:" + documentId : taskId ? "task:" + taskId : "decision:" + decisionId;
  return { id, first: ordered[0]!, events: ordered, parent: parentId as string, target, state };
}

function eventPathOf(value: Record<string, unknown>): string | undefined {
  const patch = plain(value.patch) ? value.patch : undefined;
  const a = plain(patch?.anchor) ? patch.anchor : undefined;
  if (typeof a?.path === "string" && a.path) return a.path;
  const o = plain(patch?.origin) ? patch.origin : undefined;
  if (typeof o?.path === "string" && o.path) return o.path;
  return undefined;
}

export async function discussions(
  source: OldSource,
  extra?: Extra,
  options?: { removed?: Map<string, string>; purgedDecisions?: Map<string, string> },
): Promise<DiscussionResult> {
  const groups = new Map<string, CommentEvent[]>(), team = source.edition === "team";
  const receipts = new Map<string, AdminReceipt>(), receiptFiles: { file: OldFile; value: unknown }[] = [];
  const deferred: { file: OldFile; value: Record<string, unknown> }[] = [];
  const remarks: RemarkReading[] = [];
  const docPrivate = new Map<string, string>(), entityDoc = new Map<string, string>();
  const notePrivate = (id: unknown, docId: unknown, path: unknown, at: unknown) => {
    const when = typeof at === "string" ? at : "";
    if (validId(id) && validId(docId)) entityDoc.set(id, docId);
    if (typeof path === "string" && path && isPrivatePath(source, path, when)) {
      if (validId(id)) docPrivate.set(id, path);
      if (validId(docId)) docPrivate.set(docId, path);
    }
  };
  const privatePathOf = (id: string): string | undefined => {
    const direct = docPrivate.get(id);
    if (direct) return direct;
    const doc = entityDoc.get(id);
    return doc ? docPrivate.get(doc) : undefined;
  };
  const reject = (events: OldFile[], id?: string, hintPath?: string) => {
    const priv = (hintPath && isPrivatePath(source, hintPath) ? hintPath : undefined) ?? (id ? privatePathOf(id) : undefined);
    if (priv) remarks.push(waitingRemark(priv, true));
    else remarks.push({ remark: unread(events[0]!, events.map(e => e.text).join("\n")), unread: true });
  };
  let work = 0;
  for await (const file of source.files()) {
    if (++work % 64 === 0) await source.pause();
    if (!file.event && !file.path.endsWith(".json")) {
      extra?.(file, { text: file.text }, privatePathOf);
      continue;
    }
    let value: unknown;
    try { value = JSON.parse(file.text); } catch { if (acceptsPost(file.path, file.event) || acceptsAdmin(file.path, file.event) || hints.test(file.path) || purges.test(file.path)) remarks.push({ remark: unread(file), unread: true }); continue; }
    if (!plain(value)) { if (acceptsPost(file.path, file.event) || acceptsAdmin(file.path, file.event) || hints.test(file.path) || purges.test(file.path)) remarks.push({ remark: unread(file), unread: true }); continue; }
    if (acceptsAdmin(file.path, file.event)) {
      receiptFiles.push({ file, value });
      continue;
    }
    if (!acceptsPost(file.path, file.event)) {
      deferred.push({ file, value });
      continue;
    }
    const path = eventPathOf(value);
    const patch = plain(value.patch) ? value.patch : undefined;
    notePrivate(value.entityId, patch?.documentId, path, value.at);
    const { id, entity, entityId, parents, schema } = value;
    if (schema !== 1 || entity !== "comment" || !validId(id) || !validId(entityId) || !plain(patch)
      || !Array.isArray(parents) || !parents.every(validId) || (team && !login(value.actor))) {
      reject([file], typeof entityId === "string" ? entityId : undefined, path);
      continue;
    }
    if (!groups.has(entityId)) groups.set(entityId, []);
    groups.get(entityId)!.push({ ...value, ...file } as CommentEvent);
  }
  for (const { file, value } of receiptFiles) {
    if (++work % 64 === 0) await source.pause();
    if (!validAdminReceipt(value)) {
      const entityId = plain(value) && typeof value.entityId === "string" ? value.entityId : undefined;
      reject([file], entityId);
      continue;
    }
    const existing = receipts.get(value.event);
    if (existing && (existing.admin !== value.admin || existing.owner !== value.owner || existing.entityId !== value.entityId || existing.at !== value.at)) {
      reject([file], value.entityId);
      continue;
    }
    receipts.set(value.event, value);
  }
  for (const { file, value } of deferred) {
    if (++work % 64 === 0) await source.pause();
    if (extra && !extra(file, value, privatePathOf)) {
      const hintPath = typeof value.path === "string" ? value.path : undefined;
      const refId = typeof value.topicId === "string" ? value.topicId
        : typeof value.entityId === "string" ? value.entityId.slice(0, 36) : undefined;
      reject([file], refId, hintPath);
    }
  }
  const posts = new Map<string, Post>();
  for (const [id, events] of groups) {
    if (++work % 64 === 0) await source.pause();
    const post = postOf(id, events, team, receipts);
    if (!post) reject(events, id, eventPathOf(events[0] as unknown as Record<string, unknown>));
    else posts.set(id, post);
  }
  const removed = options?.removed, purgedDecisions = options?.purgedDecisions;
  if (removed || purgedDecisions) {
    const children = new Map<string, string[]>();
    const link = (parent: string, child: string) => {
      if (!parent || parent === child) return;
      let list = children.get(parent);
      if (!list) children.set(parent, list = []);
      list.push(child);
    };
    for (const post of posts.values()) {
      link(post.parent, post.id);
      if (post.target.startsWith("file:")) link(post.target.slice(5), post.id);
      if (post.target.startsWith("decision:") && purgedDecisions?.has(post.target.slice(9))) {
        const at = purgedDecisions.get(post.target.slice(9))!;
        if (!removed?.has(post.id)) removed?.set(post.id, at);
      }
    }
    if (removed) {
      const queue = [...removed.entries()];
      for (let i = 0; i < queue.length; i++) {
        const [parentId, at] = queue[i]!;
        for (const childId of children.get(parentId) ?? []) {
          if (removed.has(childId)) continue;
          removed.set(childId, at);
          queue.push([childId, at]);
        }
      }
    }
  }
  const roots = new Map<string, Post[]>();
  for (const post of posts.values()) if (!post.parent) roots.set(post.id, [post]);
  const rootCache = new Map<string, string | null>();
  const rootOf = (post: Post): string | null => {
    if (rootCache.has(post.id)) return rootCache.get(post.id)!;
    const seen = new Set<string>();
    let cur: Post | undefined = post;
    while (cur && cur.parent) {
      if (seen.has(cur.id)) { rootCache.set(post.id, null); return null; }
      seen.add(cur.id);
      const next = posts.get(cur.parent);
      if (!next || next.target !== post.target) { rootCache.set(post.id, null); return null; }
      cur = next;
    }
    const id = cur?.id ?? null;
    rootCache.set(post.id, id);
    return id;
  };
  const purgedOrphans: DiscussionResult["purgedOrphans"] = [];
  for (const post of posts.values()) {
    if (!post.parent) continue;
    const top = rootOf(post);
    if (top && roots.has(top)) { roots.get(top)!.push(post); continue; }
    const purgeAt = removed?.get(post.id);
    if (purgeAt) {
      const rootId = post.target.startsWith("file:") ? post.target.slice(5) : post.parent;
      const priv = privatePathOf(post.id) ?? privatePathOf(rootId);
      purgedOrphans.push({ post, rootId, place: priv ?? post.first.path, hidden: !!priv, at: purgeAt });
      continue;
    }
    reject(post.events, post.id);
  }
  const list: Discussion[] = [];
  for (const listPosts of roots.values()) {
    if (++work % 64 === 0) await source.pause();
    const [root] = listPosts;
    let place = root!.first.path, on: Thread["on"] | null = root!.target as Thread["on"], hidden = false;
    if (root!.target.startsWith("file:")) {
      const a = root!.state.values.anchor;
      const path = plain(a) && typeof a.path === "string" && a.path ? a.path : "";
      if (!path) {
        for (const p of listPosts) reject(p.events, p.id);
        continue;
      }
      place = path;
      await source.ensure?.(path, root!.state.heads[0]!.at);
      const file = source.file(path, root!.state.heads[0]!.at);
      hidden = isPrivatePath(source, path, root!.state.heads[0]!.at);
      on = file;
    }
    list.push({ root: root!, posts: listPosts, place, on, hidden });
  }
  return { discussions: list, remarks, purgedOrphans, privatePathOf };
}

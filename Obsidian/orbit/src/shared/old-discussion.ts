import type { OldFile, OldKind, OldRemark, OldSource, OldWriter, Reading } from "../contracts/old-records.ts";
import type { Thread } from "../contracts/comment.ts";
import type { Author } from "./author.ts";
import { oldVersions, type OldEvent } from "./old-journal.ts";
import { canonical, compare, plain, sha256, timeOf, UUID } from "./old.ts";

export const personal = /^Orbit\/data\/comments\/.+\.json$/;
export const hints = /\/state\/anchors\/[^/]+\.json$/;
export const purges = /\/(?:log\/)?purged\/[^/]+\.json$/;
export const acceptsPost = (path: string, event?: string) => event === "comment" || personal.test(path);
export const earlier = (a: OldEvent, b: OldEvent) => timeOf(a.at) - timeOf(b.at) || compare(b.id, a.id);
export const validId = (id: unknown): id is string => typeof id === "string" && UUID.test(id);
export const login = (name: unknown): name is string => typeof name === "string" && /^(?!.*--)[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(name);

export function timeline(events: OldEvent[]) {
  if (events.length < 2) return events;
  const ordered: OldEvent[] = [], left = new Map(events.map(e => [e.id, e]));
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
    en: "The old discussion is incomplete or inconsistent. Check the original before trying again.",
    zh: "旧版讨论不完整或记录不一致，请核对原文后重试。",
  } };
}

export function signed(event: OldEvent) {
  const { authors, agent } = event.patch, writer = Array.isArray(authors) ? authors.at(-1) : event.actor;
  const by: Author | undefined = writer && {
    person: writer, ...(plain(agent) && typeof agent.harness === "string" && typeof agent.model === "string" && {
      agent: { id: agent.harness, model: agent.model },
    }),
  };
  return { at: event.at, ...(by && { by }) };
}

type AnyCollection = OldKind["writer"]["of"];
type RecordOf<C extends AnyCollection> = Extract<Reading<C>, { record: unknown }>["record"];

export function sumOf(record: Pick<RecordOf<AnyCollection>, "place" | "by" | "at" | "made" | "values">) {
  return sha256(canonical([record.place, record.by ?? null, record.at ?? null, record.made ?? null, record.values])).slice(0, 20);
}

export function withHistory<C extends AnyCollection>(writer: OldWriter<C>): OldWriter<C> {
  return { ...writer, take(tx, item) {
    const record = item.record as RecordOf<C>, key = Object.values(writer.of.key)[0]!.check(item.key, "key");
    if (record.values !== null) {
      const known = tx.oldSums(writer.of, key, record.from);
      if (known.length && known.includes(sumOf(record))) return "nothing-new";
      if (record.previous) {
        if (!known.includes(record.previous)) return "no-predecessor";
        return tx.takeOver(writer.of, key, record);
      }
    }
    return writer.take(tx, item);
  } };
}

export interface Post {
  id: string; first: OldEvent; events: OldEvent[]; parent: string; target: string;
  state: NonNullable<ReturnType<typeof oldVersions>>;
}
export interface Discussion {
  root: Post; posts: Post[]; place: string; on: Thread["on"] | null; hidden: boolean;
}
type Extra = (file: OldFile, value: Record<string, unknown>) => boolean;

function postOf(id: string, events: OldEvent[], team: boolean): Post | undefined {
  const state = oldVersions(events), first = state?.roots[0];
  if (!state || !first || state.roots.length !== 1) return;
  const { owner, documentId, taskId, decisionId, parentId = "", text } = first.patch;
  const targets = [documentId, taskId, decisionId].filter(Boolean);
  if (targets.length !== 1 || !validId(targets[0]) || parentId !== "" && !validId(parentId)
    || typeof text !== "string" || !text.trim() || (team && !login(owner))
    || (documentId && (documentId === id) === !!parentId)) return;
  for (const e of events) {
    const p = e.patch, admin = "admin" in e && e.admin === true;
    if (team && e.actor !== owner && !(admin && e !== first && Object.keys(p).every(k => ["resolved", "authors", "agent"].includes(k)))) return;
    if (e !== first && ["owner", "documentId", "taskId", "decisionId", "parentId", "origin"].some(k => k in p)) return;
    if ("authors" in p && (!Array.isArray(p.authors) || !p.authors.every(login) || !p.authors.length || (team && (e === first || "text" in p) && p.authors.at(-1) !== owner))) return;
    if ("agent" in p && (!plain(p.agent) || typeof p.agent.harness !== "string" || typeof p.agent.model !== "string")) return;
    if ("text" in p && (typeof p.text !== "string" || !p.text.trim() || p.text.length > 20_000)) return;
    if (["resolved", "deleted"].some(k => k in p && typeof p[k] !== "boolean") || (parentId && (p.anchor || p.resolved))) return;
  }
  const target = documentId ? "file:" + documentId : taskId ? "task:" + taskId : "decision:" + decisionId;
  return { id, events: timeline(events), first, state, target, parent: parentId };
}

export async function discussions(source: OldSource, remarks: OldRemark[], extra?: Extra) {
  const groups = new Map<string, OldEvent[]>(), seen = new Map<string, string>();
  const team = source.edition === "team";
  let work = 0;
  for await (const file of source.files()) {
    if (++work % 64 === 0) await source.pause();
    let value;
    try { value = JSON.parse(file.text); } catch { remarks.push(unread(file)); continue; }
    if (!plain(value) || value.schema !== 1 || typeof value.at !== "string" || !Number.isFinite(timeOf(value.at))) {
      remarks.push(unread(file)); continue;
    }
    if (!acceptsPost(file.path, file.event)) {
      if (!extra?.(file, value)) remarks.push(unread(file));
      continue;
    }
    if (!validId(value.id) || !validId(value.entityId) || value.entity !== "comment" ||
        !plain(value.patch) || !Array.isArray(value.parents) || !value.parents.every(validId)) {
      remarks.push(unread(file)); continue;
    }
    if (seen.has(value.id)) {
      if (seen.get(value.id) !== file.text) remarks.push(unread(file));
      continue;
    }
    seen.set(value.id, file.text);
    if (!groups.has(value.entityId)) groups.set(value.entityId, []);
    groups.get(value.entityId)!.push({ ...value, ...file } as OldEvent);
  }
  const posts = new Map<string, Post>(), roots = new Map<string, Discussion>();
  const reject = (events: OldEvent[]) => remarks.push(unread(events[0]!, events.map(e => e.text).join("\n")));
  for (const [id, events] of groups) {
    if (++work % 64 === 0) await source.pause();
    const post = postOf(id, events, team);
    if (!post) { reject(events); continue; }
    posts.set(id, post);
    if (post.parent) continue;
    const a = post.state.values.anchor;
    const place = plain(a) && typeof a.path === "string" ? a.path : post.first.path;
    const on = post.target.startsWith("file:") ? source.file(place, post.first.at) : post.target as Thread["on"];
    const hidden = source.private(place) || events.some(e => plain(e.patch.anchor) && typeof e.patch.anchor.path === "string" && source.private(e.patch.anchor.path));
    if (!on && !hidden) { reject(events); continue; }
    roots.set(id, { root: post, posts: [post], on, place, hidden });
  }
  const known = new Map<string, Discussion | undefined>(roots);
  for (const post of posts.values()) {
    if (++work % 64 === 0) await source.pause();
    if (!post.parent) continue;
    let parent = posts.get(post.parent);
    const chain = new Set([post.id]);
    while (parent && parent.target === post.target && !known.has(parent.id) && !chain.has(parent.id)) {
      chain.add(parent.id);
      parent = posts.get(parent.parent);
    }
    const discussion = parent?.target === post.target ? known.get(parent.id) : undefined;
    for (const id of chain) known.set(id, discussion);
    if (!discussion) { reject(post.events); continue; }
    discussion.posts.push(post);
  }
  return roots.values();
}

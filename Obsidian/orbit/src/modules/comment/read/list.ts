import type { ItemTalk } from "../../../contracts/comment-items.ts";
import {
  listThreads, readThreads, threads,
  type Comment, type Thread, type ThreadKey,
} from "../../../contracts/comment.ts";
import { Refusal, type Eye, type Key, type Of, type Stamp } from "../../../kernel/index.ts";
import {
  activityStampOf, commentPreviewText, compareThreadOrder, matchesCheapFilter, matchesWordsFilter,
  passagePreview, stampMsOf, stateOfThread, threadReadable,
} from "./match.ts";
import { authorToolsFor, participantIdsFor, PrivateGate, writerOf } from "./scope.ts";
import { resolveOnKeys, resolveTarget, type ReadEnv, type ResolvedTarget } from "./targets.ts";

export type ListThreadsInput = Of<typeof listThreads.input>;
export type ListThreadsOutput = Of<typeof listThreads.output>;

interface Candidate {
  readonly thread: ThreadKey;
  readonly row: Thread;
  readonly visible: readonly Comment[];
  readonly target: ResolvedTarget;
  readonly state: "open" | "resolved" | "resolved-unseen";
  readonly stamp: Stamp;
  readonly atMs: number;
}

function matchesOnSet(on: Key, wanted: ReadonlySet<string>, same: ReadEnv["same"], eye: Eye, allowSame: boolean): boolean {
  if (wanted.has(on)) return true;
  if (!allowSame) return false;
  for (const key of wanted) {
    if (same(on, key as Key, eye)) return true;
  }
  return false;
}

export async function readThreadList(input: ListThreadsInput, eye: Eye, env: ReadEnv): Promise<ListThreadsOutput> {
  const [register, identityReads] = await Promise.all([env.register(), env.identity()]);
  const baseGate = new PrivateGate(eye, env.context.me);
  const items = new Map<Key, ItemTalk>();
  const lookup = async (key: Key) => {
    const cached = items.get(key);
    if (cached) return cached;
    const talk = await env.item(key, eye, baseGate);
    items.set(key, talk);
    return talk;
  };

  let onKeys: ReadonlySet<string> | null = null;
  let forceSharedList = false;
  if (input.on !== undefined) {
    const resolved = await resolveOnKeys(input.on, eye, env, register, baseGate, lookup);
    onKeys = resolved.keys;
    forceSharedList = resolved.allShared;
  }

  const gate = forceSharedList ? new PrivateGate(eye, env.context.me, true) : baseGate;
  const tools = authorToolsFor(eye, env, identityReads);
  const matched: Candidate[] = [];

  if (onKeys === null || onKeys.size > 0) {
    const look = gate.look(false);
    const viewOf = readThreads(look);
    const myIds = participantIdsFor(eye, env, identityReads);
    const needle = input.words ? input.words.toLowerCase() : "";
    const sinceMs = input.since !== undefined ? Date.parse(input.since) : null;
    const validSince = sinceMs !== null && Number.isFinite(sinceMs) ? sinceMs : null;

    const targetCache = new Map<string, ResolvedTarget | null>();
    const getTarget = async (on: Key, isPrivate: boolean): Promise<ResolvedTarget | null> => {
      const cacheKey = isPrivate ? `1\0${on}` : `0\0${on}`;
      if (targetCache.has(cacheKey)) return targetCache.get(cacheKey)!;
      const found = await resolveTarget(on, isPrivate, eye, env, register, gate, lookup);
      targetCache.set(cacheKey, found);
      return found;
    };

    for (const rawRow of look.all(threads)) {
      if (!threadReadable(rawRow)) continue;
      if (onKeys !== null && !matchesOnSet(rawRow.on, onKeys, env.same, eye, !register || (gate.listScope === undefined && gate.check()))) continue;

      const view = viewOf(rawRow.thread);
      if (!view.thread || view.visible.length === 0) continue;

      const state = stateOfThread(view.thread);
      if (!matchesCheapFilter(input, view.thread, view.visible, state, eye, tools, myIds, validSince, gate)) {
        continue;
      }

      const target = await getTarget(view.thread.on, view.thread.$.private);
      if (!target) continue;

      if (needle && !matchesWordsFilter(needle, view.thread, view.visible, target, eye, gate)) {
        continue;
      }

      const stamp = activityStampOf(view.thread, view.visible);
      matched.push({
        thread: view.thread.thread,
        row: view.thread,
        visible: view.visible,
        target,
        state,
        stamp,
        atMs: stampMsOf(stamp),
      });
    }
  }

  matched.sort(compareThreadOrder);

  const most = input.most ?? 50;
  let start = 0;
  if (input.after !== undefined) {
    const idx = matched.findIndex(item => item.thread === input.after);
    if (idx < 0) throw new Refusal("stale", listThreads.refuses.stale);
    start = idx + 1;
  }

  const page = matched.slice(start, start + most);
  if (page.length === 0) {
    return { threads: [], all: matched.length, more: null };
  }

  const say = env.context.say.bind(env.context);
  const remark = (row: Comment | undefined) => row
    ? {
      comment: row.comment,
      by: writerOf(row.$.made, tools, { stamps: [row.$.last], private: row.$.private }),
      at: row.$.made.at ?? null,
      start: commentPreviewText(row, say),
    }
    : null;

  const outThreads: ListThreadsOutput["threads"] = page.map(item => ({
    thread: item.thread,
    on: item.target.on,
    title: item.target.title,
    path: item.target.path,
    is: item.target.is,
    state: item.state,
    passages: item.row.anchors.map(anchor => passagePreview(eye, anchor, gate)),
    comments: item.visible.length,
    first: remark(item.visible[0]),
    last: remark(item.visible.at(-1)),
    revision: item.row.$.revision,
  }));

  const more = start + most < matched.length && outThreads.length > 0 ? outThreads.at(-1)!.thread : null;
  return { threads: outThreads, all: matched.length, more };
}

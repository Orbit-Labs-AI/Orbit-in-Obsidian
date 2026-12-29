import { passages, type PassageReport } from "../../../contracts/anchor.ts";
import { comments, getThread, readThread, threads } from "../../../contracts/comment.ts";
import { Refusal, type Eye, type Of } from "../../../kernel/index.ts";
import {
  authorToolsFor, commentStateOf, createPrivateGate, fallbackPassageReports, orderedCommentEntries,
  participantIdsFor, reactionsOf, resolveTarget, rivalWordingsOf, scopedLook, stateOfThread, threadReadable, writerOf,
  type ReadEnv,
} from "./match.ts";

export type GetThreadInput = Of<typeof getThread.input>;
export type GetThreadOutput = Of<typeof getThread.output>;

export async function readOneThread(input: GetThreadInput, eye: Eye, env: ReadEnv): Promise<GetThreadOutput> {
  const gate = createPrivateGate(eye, env.context.me);
  const rawRow = eye.get(threads, input.thread);
  if (!rawRow || (rawRow.$.private && !gate.check()) || !threadReadable(rawRow)) {
    throw new Refusal("missing", getThread.refuses.missing);
  }

  const threadGate = rawRow.$.private ? gate : createPrivateGate(eye, env.context.me, true);
  const look = scopedLook(eye, threadGate, true);
  const view = readThread(look, input.thread);
  if (!view.thread) {
    throw new Refusal("missing", getThread.refuses.missing);
  }

  const [register, identityReads] = await Promise.all([env.register(), env.identity()]);
  const target = await resolveTarget(view.thread.on, view.thread.$.private, eye, env, register, gate);
  if (!target) {
    throw new Refusal("missing", getThread.refuses.missing);
  }

  const ordered = orderedCommentEntries(rawRow, view.visible, view.deleted, eye, gate);
  if (ordered.length === 0) {
    throw new Refusal("missing", getThread.refuses.missing);
  }

  const most = input.most ?? 100;
  let start = 0;
  if (input.after !== undefined) {
    const idx = ordered.findIndex(item => (item.kind === "stub" ? item.comment : item.row.comment) === input.after);
    if (idx < 0) throw new Refusal("stale", getThread.refuses.stale);
    start = idx + 1;
  }

  const tools = authorToolsFor(eye, env, identityReads);
  const myIds = participantIdsFor(eye, env, identityReads);
  const solo = env.context.workspace.kind === "solo";
  const state = stateOfThread(view.thread);

  let resolved: GetThreadOutput["resolved"] = null;
  if (state === "resolved") {
    const stamp = eye.wrote(threads, view.thread.thread, "resolved");
    resolved = { by: writerOf(stamp, tools), at: stamp?.at ?? null };
  } else if (state === "resolved-unseen") {
    const asked = view.thread.$.open.find(one => one.is === "in-question" && one.field === "resolved" && one.value === true);
    if (asked && "wrote" in asked) {
      resolved = { by: writerOf(asked.wrote, tools), at: asked.wrote.at ?? null };
    }
  }

  let reportList: readonly PassageReport[] = [];
  if (view.thread.anchors.length > 0) {
    const engine = target.canReadPassages ? await env.anchors() : undefined;
    if (engine) {
      const allowedAnchors = view.thread.anchors.filter(anchor => {
        const row = eye.get(passages, anchor);
        return Boolean(row && (!row.$.private || gate.check()));
      });
      if (allowedAnchors.length === view.thread.anchors.length) {
        reportList = await engine.report(view.thread.anchors, eye);
      } else {
        const byKey = new Map<string, PassageReport>();
        if (allowedAnchors.length > 0) {
          for (const item of await engine.report(allowedAnchors, eye)) byKey.set(item.anchor, item);
        }
        const fallback = new Map(fallbackPassageReports(view.thread.anchors, target.is, eye, gate).map(item => [item.anchor, item]));
        reportList = view.thread.anchors.map(anchor => byKey.get(anchor) ?? fallback.get(anchor)!);
      }
    } else {
      reportList = fallbackPassageReports(view.thread.anchors, target.is, eye, gate);
    }
  }

  const slice = ordered.slice(start, start + most);
  const entries: GetThreadOutput["comments"] = slice.map(item => {
    if (item.kind === "stub") {
      return {
        comment: item.comment,
        after: null,
        about: null,
        is: item.is,
        by: null,
        at: null,
        revision: null,
        text: null,
        names: null,
        changed: null,
        others: [],
        reactions: [],
      };
    }
    const { row } = item;
    if (item.kind === "deleted") {
      return {
        comment: row.comment,
        after: row.after,
        about: row.about,
        is: "deleted",
        by: writerOf(row.$.made, tools),
        at: row.$.made.at ?? null,
        revision: row.$.revision,
        text: null,
        names: null,
        changed: null,
        others: [],
        reactions: [],
      };
    }
    const is = commentStateOf(row);
    if (is !== "here") {
      return {
        comment: row.comment,
        after: row.after,
        about: row.about,
        is,
        by: writerOf(row.$.made, tools),
        at: row.$.made.at ?? null,
        revision: row.$.revision,
        text: null,
        names: null,
        changed: null,
        others: [],
        reactions: [],
      };
    }
    const change = eye.wrote(comments, row.comment, "said");
    return {
      comment: row.comment,
      after: row.after,
      about: row.about,
      is: "here",
      by: writerOf(row.$.made, tools),
      at: row.$.made.at ?? null,
      revision: row.$.revision,
      text: row.said.text,
      names: row.said.names,
      changed: change && change.act !== row.$.made.act ? { by: writerOf(change, tools), at: change.at ?? null } : null,
      others: [...rivalWordingsOf(row, tools)],
      reactions: reactionsOf(row, solo, myIds),
    };
  });

  const more = start + most < ordered.length && entries.length > 0 ? entries.at(-1)!.comment : null;
  return {
    thread: view.thread.thread,
    on: target.on,
    title: target.title,
    path: target.path,
    is: target.is,
    state,
    resolved,
    passages: [...reportList],
    revision: view.thread.$.revision,
    comments: entries,
    all: ordered.length,
    more,
  };
}

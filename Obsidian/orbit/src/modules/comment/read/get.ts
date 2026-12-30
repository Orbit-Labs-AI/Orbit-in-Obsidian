import { passages, type PassageReport } from "../../../contracts/anchor.ts";
import { comments, getThread, readThread, threads, type Comment, type CommentKey } from "../../../contracts/comment.ts";
import { Refusal, type Eye, type Stamp, type Of } from "../../../kernel/index.ts";
import {
  fallbackPassageReports, orderedCommentEntries, reactionsOf, rivalWordingsOf, stateOfThread, threadReadable,
} from "./match.ts";
import { isCreditedTo } from "../../../shared/record-credit.ts";
import { authorToolsFor, commentStateOf, participantIdsFor, PrivateGate, writerOf, type AuthorTools } from "./scope.ts";
import { resolveTarget, type ReadEnv } from "./targets.ts";

export type GetThreadInput = Of<typeof getThread.input>;
export type GetThreadOutput = Of<typeof getThread.output>;
type ThreadComment = GetThreadOutput["comments"][number];

function blankEntry(
  comment: CommentKey,
  is: Exclude<ThreadComment["is"], "here">,
  row?: Comment,
  tools?: AuthorTools,
): ThreadComment {
  return {
    comment,
    after: row?.after ?? null,
    about: row?.about ?? null,
    is,
    by: row && tools ? writerOf(row.$.made, tools, { stamps: [row.$.last], private: row.$.private }) : null,
    at: row?.$.made.at ?? null,
    revision: row?.$.revision ?? null,
    text: null,
    names: null,
    changed: null,
    others: [],
    reactions: [],
  };
}

export async function readOneThread(input: GetThreadInput, eye: Eye, env: ReadEnv): Promise<GetThreadOutput> {
  const gate = new PrivateGate(eye, env.context.me);
  const rawRow = eye.get(threads, input.thread);
  if (!gate.canRead(rawRow) || !threadReadable(rawRow!)) {
    throw new Refusal("missing", getThread.refuses.missing);
  }

  const threadGate = rawRow!.$.private ? gate : new PrivateGate(eye, env.context.me, true);
  const view = readThread(threadGate.look(true), input.thread);
  if (!view.thread) {
    throw new Refusal("missing", getThread.refuses.missing);
  }

  const [register, identityReads] = await Promise.all([env.register(), env.identity()]);
  const target = await resolveTarget(view.thread.on, view.thread.$.private, eye, env, register, gate);
  if (!target) {
    throw new Refusal("missing", getThread.refuses.missing);
  }

  const ordered = orderedCommentEntries(rawRow!, view.visible, view.deleted, eye, gate);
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
  const proofIdentity = identityReads ?? env.identityOption ?? undefined;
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
  const { thread } = view, nameOf = (stamp: Stamp) => writerOf(stamp, tools, { private: thread.$.private })?.person ?? null;
  if (view.thread.anchors.length > 0) {
    const engine = target.canReadPassages ? await env.anchors() : undefined;
    if (engine) {
      const allowedAnchors = view.thread.anchors.filter(anchor => gate.canRead(eye.get(passages, anchor)));
      if (allowedAnchors.length === view.thread.anchors.length) {
        reportList = await engine.report(view.thread.anchors, eye);
      } else {
        const byKey = new Map<string, PassageReport>();
        if (allowedAnchors.length > 0) {
          for (const item of await engine.report(allowedAnchors, eye)) byKey.set(item.anchor, item);
        }
        const fallback = new Map(fallbackPassageReports(view.thread.anchors, target.is, eye, gate, nameOf).map(item => [item.anchor, item]));
        reportList = view.thread.anchors.map(anchor => byKey.get(anchor) ?? fallback.get(anchor)!);
      }
    } else {
      reportList = fallbackPassageReports(view.thread.anchors, target.is, eye, gate, nameOf);
    }
  }

  const entries: GetThreadOutput["comments"] = ordered.slice(start, start + most).map(item => {
    if (item.kind === "stub") return blankEntry(item.comment, item.is);
    const { row } = item;
    if (item.kind === "deleted") return blankEntry(row.comment, "deleted", row, tools);
    const is = commentStateOf(row);
    if (is !== "here") return blankEntry(row.comment, is, row, tools);
    const change = eye.wrote(comments, row.comment, "said");
    return {
      comment: row.comment,
      after: row.after,
      about: row.about,
      is: "here",
      by: writerOf(row.$.made, tools, { stamps: [row.$.last], private: row.$.private }),
      at: row.$.made.at ?? null,
      revision: row.$.revision,
      text: row.said.text,
      names: row.said.names,
      changed: change && change.act !== row.$.made.act ? { by: writerOf(change, tools), at: change.at ?? null } : null,
      others: [...rivalWordingsOf(row, tools)],
      reactions: reactionsOf(row, solo, myIds, person => {
        const stamp = eye.wrote(comments, row.comment, "reactions", person);
        if (!stamp) return false;
        return isCreditedTo(stamp, { person }, { workspace: env.context.workspace.kind, private: row.$.private, identity: proofIdentity });
      }),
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

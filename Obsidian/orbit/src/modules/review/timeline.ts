import { comments, projectThread, threads, type ThreadKey } from "../../contracts/comment.ts";
import { type FileKey } from "../../contracts/document.ts";
import { lifecycleModule, moves, outcomes } from "../../contracts/lifecycle.ts";
import { reviewLimits, reviewModule, type ReviewRequest, type ReviewStep } from "../../contracts/review.ts";
import type { Context, Implementation } from "../../kernel/index.ts";
import { writtenAt } from "../../shared/author.ts";
import { creditedAuthor } from "../../shared/record-credit.ts";
import { canonicalFileKey, readVaultFile, refuse, resolveTarget } from "./state.ts";
import type { Reviews } from "./read.ts";

type Ops = Implementation<typeof reviewModule>["operations"];

const cut = (text: string, most: number) => text.length <= most ? text : text.slice(0, most - 1) + "…";
const digestOrNull = (version: string) => version && version.length <= 64 ? version : null;

const requestKind: Record<ReviewRequest["kind"], ReviewStep["kind"]> = {
  submit: "ask", revise: "revise", reopen: "reopen", withdraw: "withdraw", "give-back": "give-back",
};

/** Plain data of review.list-steps: requests, answers (including ones that do not count), comments and replies, and file moves, newest first. */
export function listingSteps(context: Context, reads: Reviews): Pick<Ops, "listSteps"> {
  return {
    async listSteps(input, eye) {
      const register = await reads.register(), vault = reads.vault, target = resolveTarget(input, eye, register, vault);
      if (!target.rows.length && target.fileState !== "here") refuse("no-note");
      const path = target.path, file = target.file;
      const read = path && target.fileState === "here" ? await readVaultFile(path, eye, register, vault) : null;
      const version = read?.is === "ok" ? read.note.version : null;
      const { held, evaluation } = reads.standing(eye, target.rows, version), roundNow = evaluation.round, reviewKey = target.review;
      const credit = { workspace: context.workspace.kind, identity: reads.identity };
      const missing: { source: string; why: string }[] = [];

      missing.push({
        source: "history",
        why: context.say({ zh: "修改记录来源未接入这个列表，这里只列出审阅、评论和文件记录中的经过。", en: "Edit history sources are not connected here; these steps come from review, comments, and file records." }),
      });
      const all = new Map<string, ReviewStep>();
      const add = (step: ReviewStep) => { if (!all.has(step.id)) all.set(step.id, step); };
      const roundAt = (at: string | null): number => {
        if (!at) return roundNow;
        let round = 0;
        for (const request of held.requests) if (request.at <= at && request.round > round) round = request.round;
        return round;
      };

      for (const request of held.requests) {
        add({
          id: `req:${request.id}`, kind: requestKind[request.kind], at: request.at || null, person: request.by || null, agent: request.agent ?? null,
          round: request.round, words: cut(request.note, reviewLimits.reason), version: digestOrNull(request.version), opens: reviewKey, counts: request.round === roundNow,
        });
      }
      for (const decision of held.decisions) {
        add({
          id: `dec:${decision.id}`, kind: decision.kind, at: decision.at || null, person: decision.by, agent: null,
          round: decision.round, words: cut(decision.reason, reviewLimits.reason), version: digestOrNull(decision.version), opens: reviewKey, counts: decision.round === roundNow,
        });
      }
      for (const decision of held.void) {
        const why = context.say({ zh: "不计入当前结果（并非受邀审阅人本人给出的结论）", en: "Does not count toward the present standing (not given by an invited reviewer)" });
        add({
          id: `void:${decision.id}`, kind: decision.kind, at: decision.at || null, person: decision.by, agent: null,
          round: decision.round, words: cut(decision.reason ? `${why}: ${decision.reason}` : why, reviewLimits.reason),
          version: digestOrNull(decision.version), opens: reviewKey, counts: false,
        });
      }

      if (file) {
        const threadRows = [...eye.all(threads)].filter(row => row.on.startsWith("file:") && canonicalFileKey(register, row.on as FileKey, eye) === file);
        if (threadRows.length) {
          const byThread = Map.groupBy([...eye.all(comments)], comment => comment.thread as ThreadKey);
          for (const thread of threadRows) {
            const { visible } = projectThread(eye, thread, byThread.get(thread.thread) ?? []);
            for (const [index, comment] of visible.entries()) {
              const author = creditedAuthor(comment.$.made, comment.$.last, { ...credit, private: comment.$.private }), at = writtenAt(comment.$.made);
              add({
                id: `comment:${comment.comment}`, kind: comment.after || index > 0 ? "reply" : "comment", at, person: author?.person ?? null, agent: author?.agent ?? null,
                round: roundAt(at), words: cut(comment.said.text, reviewLimits.reason), version: null, opens: thread.thread, counts: false,
              });
            }
          }
        }
        if (context.isOn(lifecycleModule)) for (const move of eye.all(moves)) {
          const matches = move.file ? canonicalFileKey(register, move.file, eye) === file : Boolean(path && move.path === path);
          if (!matches) continue;
          const author = creditedAuthor(move.$.made, move.$.last, { ...credit, private: move.$.private }), at = writtenAt(move.$.made), outcome = eye.get(outcomes, move.ticket);
          const where = outcome?.destination || move.destination || move.path;
          const words = move.action === "archive"
            ? context.say({ zh: "移到归档：" + where, en: "Moved to archive: " + where })
            : context.say({ zh: "删除：" + move.path, en: "Deleted: " + move.path });
          add({
            id: `move:${move.ticket}`, kind: "file", at, person: author?.person ?? null, agent: author?.agent ?? null,
            round: roundAt(at), words: cut(words, reviewLimits.reason), version: null, opens: null, counts: false,
          });
        }
      }

      const kinds = input.kinds ? new Set<string>(input.kinds) : null;
      const sorted = [...all.values()].filter(step => !kinds || kinds.has(step.kind))
        .sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "") || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const at = input.before ? sorted.findIndex(step => step.id === input.before) : -1, start = at >= 0 ? at + 1 : 0, limit = input.limit ?? reviewLimits.atOnce;
      return { steps: sorted.slice(start, start + limit), more: start + limit < sorted.length, missing: missing.slice(0, 10) };
    },
  };
}

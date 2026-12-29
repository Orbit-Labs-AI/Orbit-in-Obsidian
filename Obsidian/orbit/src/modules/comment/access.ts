import type { MayChange } from "../../contracts/access.ts";
import { commentRefusals, comments, readThread, threads, updateComment, type Thread } from "../../contracts/comment.ts";
import type { By, Context, May } from "../../kernel/index.ts";
import { matchesScope, type CurrentPrivacy, type DiscussionChange } from "./privacy.ts";
import { canRestoreComment, checkAuthorRight, checkEditRight, checkDeleteRight, checkDeleteThreadRight, unsettled, type AuthorCredit, type DeleteRefusal } from "./rules.ts";

const yes = { yes: true } as const;
const no = (code: DeleteRefusal | "private"): May => ({ yes: false, code, says: commentRefusals[code] });

export function commentRules(context: Context, creditOf: (by: By) => AuthorCredit, current?: CurrentPrivacy) {
  const inScope = (row: Thread, change: DiscussionChange = "content") =>
    !!current && !!row.on && !unsettled(row, ["on"]) && matchesScope(current(row.on, change, context), row, change);
  const comment: MayChange<typeof comments, typeof threads> = (change, by) => {
    if (change.is === "create") return yes;
    const row = change.before, credit = creditOf(by);
    if (by.restores) {
      const parent = row.thread && change.other(threads, row.thread, "restoring");
      const kind: DiscussionChange = change.is === "change" ? "content" : "visibility";
      if (!parent || parent === "new" || parent.before.$.private !== row.$.private || !inScope(parent.before, kind)) return no("private");
    }
    if (change.is === "restore") return canRestoreComment(row, by, credit) ? yes : no("not-yours");
    if (change.is === "change") {
      if (change.field === "reactions") return yes;
      if (change.field === "thread" && change.new !== row.thread) return no("private");
      if (change.field === "said") {
        const problem = checkEditRight(row, change.wrote("said"), by, credit);
        return problem ? { yes: false, code: problem, says: updateComment.refuses[problem] } : yes;
      }
      const problem = checkAuthorRight(row, by, credit);
      if (problem) return no(problem);
      return !credit.author && row.$.made.device !== by.device ? no("not-yours") : yes;
    }
    const problem = checkDeleteRight(row, by, credit);
    return problem ? no(problem) : yes;
  };
  const thread: MayChange<typeof threads, typeof comments> = (change, by) => {
    if (change.is === "create") return yes;
    const row = change.before;
    const kind: DiscussionChange = change.is === "change" && (change.field === "covered" || change.field === "last") ? "visibility" : "content";
    if (by.restores && !inScope(row, kind)) return no("private");
    if (change.is === "restore") return yes;
    if (change.is === "change") {
      if (change.field === "on" && !inScope({ ...row, on: change.new })) return no("private");
      if (change.field !== "covered" || !Object.keys(change.new).length) return yes;
    }
    const problem = checkDeleteThreadRight(row, readThread(context, row.thread).visible, by, creditOf(by));
    return problem ? no(problem) : yes;
  };
  return { [comments.id]: comment, [threads.id]: thread };
}

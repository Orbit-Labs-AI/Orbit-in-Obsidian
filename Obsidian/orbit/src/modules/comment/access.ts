import type { MayChange } from "../../contracts/access.ts";
import { commentRefusals, comments, readThread, threads, type Thread } from "../../contracts/comment.ts";
import type { By, Context, Key, May } from "../../kernel/index.ts";
import type { TargetPrivacy } from "../../shared/privacy.ts";
import { matchesScope } from "./privacy.ts";
import { canRestoreComment, checkAuthorRight, checkDeleteRight, checkDeleteThreadRight, unsettled, type AuthorCredit, type DeleteRefusal } from "./rules.ts";

const yes = { yes: true } as const;
const no = (code: DeleteRefusal | "private"): May => ({ yes: false, code, says: commentRefusals[code] });

export function commentRules(context: Context, creditOf: (by: By) => AuthorCredit, current?: (on: Key) => TargetPrivacy) {
  const inScope = (row: Thread) => !!current && !!row.on && !unsettled(row, ["on"]) && matchesScope(current(row.on), row);
  const comment: MayChange<typeof comments, typeof threads> = (change, by) => {
    if (change.is === "create") return yes;
    const row = change.before, credit = creditOf(by);
    if (by.restores) {
      const parent = row.thread && change.other(threads, row.thread, "restoring");
      if (!parent || parent === "new" || parent.before.$.private !== row.$.private || !inScope(parent.before)) return no("private");
    }
    if (change.is === "restore") return canRestoreComment(row, by, credit) ? yes : no("not-yours");
    if (change.is === "change") {
      if (change.field === "reactions") return yes;
      if (change.field === "thread" && change.new !== row.thread) return no("private");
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
    if (by.restores && !inScope(row)) return no("private");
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

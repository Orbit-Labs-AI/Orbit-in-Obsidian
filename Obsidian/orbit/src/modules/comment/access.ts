import type { MayChange } from "../../contracts/access.ts";
import { barrierOf, isItem, itemScope, type Discussions } from "./items.ts";
import { commentRefusals, comments, itemRefusals, readThread, threads, updateComment, type Thread } from "../../contracts/comment.ts";
import type { By, Context, Look, May } from "../../kernel/index.ts";
import { matchesScope, type CurrentPrivacy, type DiscussionChange } from "./privacy.ts";
import { canRestoreComment, checkAuthorRight, checkEditRight, checkDeleteRight, checkDeleteThreadRight, unsettled, type AuthorCredit, type DeleteRefusal } from "./rules.ts";

const yes = { yes: true } as const;
const no = (code: DeleteRefusal | "private"): May => ({ yes: false, code, says: commentRefusals[code] });

export function commentRules(context: Context, creditOf: (by: By) => AuthorCredit, items: Discussions, current?: CurrentPrivacy) {
  const permission = (row: Thread, visible: Look | undefined, change: DiscussionChange = "content"): May => {
    if (!row.on || unsettled(row, ["on"])) return no("private");
    if (!isItem(row.on)) return current && matchesScope(current(row.on, change, visible ?? context), row, change) ? yes : no("private");
    if (!visible) return { yes: false, code: "missing", says: itemRefusals.missing };
    const talk = items.current(row.on, visible);
    if (talk.is !== "open") return { yes: false, code: talk.is, says: barrierOf(talk)! };
    return matchesScope(itemScope(talk), row, change) ? yes : no("private");
  };

  const comment: MayChange<typeof comments, typeof threads> = (change, by) => {
    if (change.is === "create") {
      const parent = change.set.thread && change.other(threads, change.set.thread);
      if (parent && parent !== "new") {
        const expected = parent.before.on.startsWith("message:") ? parent.before.on : null;
        if ((change.set.message ?? null) !== expected) return no("private");
      }
      return yes;
    }
    const row = change.before, credit = creditOf(by);
    if (by.restores || change.is === "change" && change.field === "reactions") {
      const parent = row.thread && change.other(threads, row.thread, "restoring");
      const kind: DiscussionChange = change.is === "change" ? "content" : "visibility";
      if (!parent || parent === "new" || parent.before.$.private !== row.$.private) return no("private");
      const may = permission(parent.before, change.visible, kind);
      if (!may.yes) return may;
    }
    if (change.is === "restore") return canRestoreComment(row, by, credit) ? yes : no("not-yours");
    if (change.is === "change") {
      if (change.field === "reactions") return yes;
      if (change.field === "thread" && change.new !== row.thread) return no("private");
      if (change.field === "message" && change.new !== row.message) return no("private");
      if (change.field === "said") {
        const latest = change.wrote("said");
        if (by.imports && row.$.made.old && latest?.old) return yes;
        const problem = checkEditRight(row, latest, by, credit);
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
    if (by.restores || isItem(row.on) && change.is === "change" && change.field === "covered") {
      const may = permission(row, change.visible, kind);
      if (!may.yes) return may;
    }
    if (change.is === "restore") return yes;
    if (change.is === "change") {
      if (change.field === "on") return permission({ ...row, on: change.new }, change.visible);
      if (change.field !== "covered" || !Object.keys(change.new).length) return yes;
    }
    const problem = checkDeleteThreadRight(row, readThread(context, row.thread).visible, by, creditOf(by));
    return problem ? no(problem) : yes;
  };
  return { [comments.id]: comment, [threads.id]: thread };
}

import { talkAbout } from "../../contracts/comment-items.ts";
import { nameOfAssignee, tasks } from "../../contracts/task.ts";
import type { Context } from "../../kernel/index.ts";
import { heldOf, identities } from "../../shared/held.ts";

export const talk = (context: Context) => talkAbout(tasks, (row, { by, wrote }) => {
  if (row.$.private) return { is: "closed", private: true, says: { zh: "私密任务只能查看已有讨论", en: "Discussions on private tasks are read-only." } };
  if (row.$.made.old) return { is: "closed", private: false, says: { zh: "旧版任务只能查看已有讨论", en: "Discussions on tasks from earlier versions are read-only" } };
  const who = identities(context.workspace.kind, context.me, context.device);
  const held = heldOf(row, who, (field, member) => wrote(tasks, row.key, field, member), nameOfAssignee);
  return {
    is: "open", private: false,
    resolveAll: (held.askedBy ?? held.madeBy) === by.person || held.assignees.some(one => one.person === by.person),
  };
});

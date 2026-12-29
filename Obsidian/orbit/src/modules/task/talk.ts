import { talkAbout } from "../../contracts/comment.ts";
import { tasks } from "../../contracts/task.ts";

export const talk = talkAbout(tasks, (row, { by }) => {
  if (row.$.private) return { is: "closed", private: true, says: { zh: "私密任务只能查看已有讨论", en: "Discussions on private tasks are read-only." } };
  if (row.$.made.old) return { is: "closed", private: false, says: { zh: "旧版任务只能查看已有讨论", en: "Discussions on tasks from earlier versions are read-only" } };
  return {
    is: "open", private: row.$.private,
    resolveAll: !by.agent && (row.askedBy === by.person || row.assignees.some(one => one.to === "person" && one.person === by.person)),
  };
});

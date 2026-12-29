import type { Feature } from "../../shared/registry.ts";

export const features = [
  {"id":"decision.archive","zh":"归档决策","en":"Archive a decision","what":"Sets a decision aside until it is restored. It stays readable but cannot be edited and no task waits for it. An agent asks first."},
  {"id":"decision.browse","zh":"浏览决策","en":"Browse decisions","what":"Shows questions to decide, decisions to look at again and earlier answers, with separate lists for the archive and trash."},
  {"id":"decision.create","zh":"新建决策","en":"New decision","what":"Records a question with up to 20 options, points for and against, background, dates, relations and tasks that wait for it. An agent can prepare a question but cannot replace a settled decision."},
  {"id":"decision.delete","zh":"删除与恢复决策","en":"Delete and restore a decision","what":"Names the tasks that will stop waiting before moving a decision to the trash. Restore brings it back. An agent asks first."},
  {"id":"decision.edit","zh":"修改决策","en":"Change a decision","what":"Checks the options and points being added, not duplicates left by a merge. The page shows and can remove links to earlier decisions. A person can correct the wording. An agent must ask the person to reopen a decision before editing it."},
  {"id":"decision.outcome","zh":"作出决定","en":"Decide","what":"Only a person can decide or reopen a decision. The draft stays with its author and question across option changes. The reason and day to look again are offered before confirmation. The result belongs to the wording shown. Competing answers are offered by their option names. Reopening keeps the last reason available. A new answer records only the reason submitted with it."},
  {"id":"decision.query","zh":"查找决策","en":"Find decisions","what":"Finds questions by text, state, date or relation and shows the options, outcome, reason and tasks that wait. Unknown authors and dates remain unknown."},
  {"id":"decision.record","zh":"决策记录","en":"Record of a decision","what":"Keeps a question with its options, what speaks for and against each, the outcome with the chosen words, the reason and what follows from it, so that it can be looked up years later."},
  {"id":"decision.waits","zh":"等决策的任务","en":"A task waits for a decision","what":"A task that names a decision as prerequisite can begin once it is decided, and waits again when it is opened again. Archiving or deleting the decision lets it go; if it was replaced before it was settled, only the successor can be decided and release the task."},
] as const satisfies readonly Feature<"decision">[];

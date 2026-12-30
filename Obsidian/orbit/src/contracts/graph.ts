import { touching, type CreationNames } from "./access-touches.ts";
import {
  collection, command, contract, day, dialog, event, files, flag, give, key, list, maybe, number, one, operation, orNull, shape, text, way, whole, writes,
} from "../kernel/index.ts";
import type { Key, Name, Of, Rec } from "../kernel/index.ts";
import { oldKinds, oldWriter } from "./old-records.ts";
import { boardLayouts, boardModule, openBoard } from "./board.ts";
import { detailModule } from "./detail.ts";
import { projects } from "./project.ts";
import { limits, taskModule, tasks, type TaskKey } from "./task.ts";

export const graphLimits = { canvas: 200, name: 160, cards: 10_000, plane: 10_000_000, named: 200, faults: 500, next: 100 } as const;

/** What a line between two tasks can mean. Drawn from one card to another, it is written at the second. */
export const tieKinds = {
  blocks: { name: { zh: "前置", en: "Prerequisite" }, draw: { zh: "先完成它", en: "Finish this first" }, icon: "arrow-right" },
  parent: { name: { zh: "子任务", en: "Subtask" }, draw: { zh: "作为子任务", en: "As subtask" }, icon: "list-tree" },
  related: { name: { zh: "相关", en: "Related" }, draw: { zh: "关联", en: "Relate" }, icon: "link" },
} as const satisfies Record<string, { readonly name: Name; readonly draw: Name; readonly icon: string }>;
export type TieKind = keyof typeof tieKinds;

/** Why two tasks can't be tied that way. {path} is the way back to the beginning, in titles: “A” waits for “B”, “B” is part of “C”. */
export const tieRefusals = {
  self: { zh: "任务不能和自己建立关联", en: "A task can't be tied to itself" },
  cycle: { zh: "这样会互相等待，谁都无法开始：{path}", en: "They would wait for each other, so none could begin: {path}" },
  family: { zh: "父任务和它的子任务不能互相等待：{path}", en: "A task can't wait for its own parent or subtask: {path}" },
  conflicted: { zh: "其中一项的记录有问题，请先打开处理", en: "The record of one of them is damaged; open it and settle that first" },
  inline: { zh: "笔记里的复选框要先转为任务", en: "A checkbox of a note has to become a task first" },
  missing: { zh: "其中一项已不在这里", en: "One of them is no longer here" },
  notTask: { zh: "只有任务可以等待", en: "Only a task can wait" },
} as const satisfies Record<string, Name>;
/** One step of such a way. */
export const tieSteps = {
  waitsFor: { zh: "“{a}”等待“{b}”", en: "“{a}” waits for “{b}”" }, partOf: { zh: "“{a}”属于“{b}”", en: "“{a}” is part of “{b}”" },
  contains: { zh: "“{a}”包含“{b}”", en: "“{a}” contains “{b}”" }, related: { zh: "“{a}”与“{b}”相关", en: "“{a}” is related to “{b}”" },
} as const satisfies Record<string, Name>;

/** What contradicts itself, said at the task; {other} is the other one, {days} a number with its noun, such as "3 days". */
export const faults = {
  loop: { zh: "互相等待，谁都无法开始：{path}", en: "They wait for each other, so none can begin: {path}" },
  late: { zh: "截止日期比它等待的“{other}”早 {days}", en: "Due {days} before “{other}”, for which it waits" },
  "parent-early": { zh: "截止日期比自己的子任务“{other}”早 {days}", en: "Due {days} before its own subtask “{other}”" },
  missing: { zh: "等待的内容还没到这台设备", en: "Waits for something that isn't here yet" },
  deleted: { zh: "前置“{other}”已删除，不再等它", en: "Its prerequisite “{other}” was deleted and no longer counts" },
  canceled: { zh: "前置“{other}”已取消，不再等它", en: "Its prerequisite “{other}” was canceled and no longer counts" },
  "missing-parent": { zh: "父任务不在这台设备上", en: "Its parent isn't on this device" },
  "done-with-open": { zh: "已完成，但还有子任务没做完", en: "Done, but some of its subtasks are open" },
  "canceled-with-open": { zh: "已取消，但还有子任务没做完", en: "Canceled, but some of its subtasks are open" },
  duplicate: { zh: "有两份内容不同的记录用了同一个编号", en: "Two different records have the same ID" },
  damaged: { zh: "记录读不完整", en: "Its record can't be read whole" },
} as const satisfies Record<string, Name>;
export type FaultName = keyof typeof faults;

/** Why a task stands among what can be done now, the weightiest first. {n} is how many tasks it frees at once. */
export const reasons = {
  overdue: { zh: "逾期", en: "Overdue" }, "due-soon": { zh: "即将截止", en: "Due soon" }, deciding: { zh: "决定完成时间", en: "Decides when all is done" },
  frees: { zh: "完成后可开始 {n} 项", en: "Frees {n}" }, going: { zh: "接着做", en: "Go on with it" }, accept: { zh: "待验收", en: "Awaiting acceptance" }, ready: { zh: "可开始", en: "Ready" },
} as const satisfies Record<string, Name>;

export const chains = {
  /** Every task on the way has an estimate, so the chain is counted in working days. */
  "critical-path": { zh: "关键路径", en: "Critical path" },
  "longest-chain": { zh: "最长未完成链", en: "Longest open chain" },
} as const satisfies Record<string, Name>;

const task = key("task"), item = text(400, { zh: "任务、决策或审阅的编号", en: "Key of a task, a decision or a review" });
const named = shape({ key: item, title: text(limits.title) });
const tie = shape({ kind: one(["blocks", "parent", "related"]), from: item, to: item });
const fault = shape({
  is: one(faults), items: list(named, graphLimits.named, { zh: "先是出问题的任务，然后是另一项；循环则按等待的顺序", en: "First the task, then the other one; for a loop all of them in the order in which they wait" }),
  days: orNull(whole(1, 100_000)), cut: orNull(tie, { zh: "去掉这条关联就能解决", en: "Taking away this relation settles it" }),
});
export type Fault = Of<typeof fault>;
const about = maybe(key("project", { zh: "只看这个项目", en: "Only this project" }));

export const explainTask = operation({
  id: "graph.explain", feature: "graph.explain", does: "read", agent: "may",
  name: { zh: "说明任务的前因后果", en: "Explain what comes before and after a task" },
  what: { zh: "说明一项任务能不能开始、在等什么、根源在哪里、完成后放开哪些任务、通向哪个终点，以及有什么矛盾。", en: "Says whether a task can begin, what it waits for and where that begins, what it frees, to which goal it leads and what contradicts itself." },
  input: shape({ task: key("task", { zh: "哪一项任务", en: "Which task" }) }),
  output: shape({
    task, ready: flag(), steps: orNull(shape({ from: whole(1, 1e6), to: whole(1, 1e6) }), { zh: "在第几步做；1 是现在", en: "In which steps it is done; 1 is now" }),
    waits: list(shape({ key: item, title: text(limits.title), through: orNull(named, { zh: "随这项父任务等待", en: "It waits because this parent does" }) }), graphLimits.named), until: orNull(day({ zh: "这一天起才能做", en: "It can begin on this day" })),
    roots: list(named, graphLimits.named, { zh: "最先要做的是这些", en: "Where it all begins" }),
    dependents: list(named, graphLimits.named, { zh: "直接等它的", en: "What waits for this task itself" }), frees: list(named, graphLimits.named, { zh: "它一完成就能开始的", en: "What can begin as soon as it is done" }),
    affects: whole(0, 1e6, { zh: "迟早受它影响的未完成任务数", en: "How many open tasks wait for it in the end" }), goals: list(named, graphLimits.named, { zh: "最后通向哪里", en: "Where it leads in the end" }),
    chain: orNull(one(chains), { zh: "它在决定某个终点的链上", en: "It lies on the chain that decides one of these goals" }), faults: list(fault, graphLimits.named),
    partial: flag({ zh: "还有没列出的，或有内容不在这台设备上", en: "More than is listed here, or something isn't on this device" }),
  }),
  refuses: { missing: { zh: "这项任务已不在这里", en: "This task is no longer here" } },
  example: { input: { task: "task:it12bhwxblp5xmmv" } },
});
export type Explained = Of<typeof explainTask.output>;

export const listNext = operation({
  id: "graph.list-next", feature: "graph.next", does: "read", agent: "may",
  name: { zh: "接下来做什么", en: "What to do next" },
  what: { zh: "列出现在就能做的任务，包括已经在做的和等人验收的，最值得先做的在前，并说明原因。与依赖图的“现在”一列相同；验收只能由人来做。", en: "What can be done now, also what is under way and what awaits acceptance, the most worthwhile first, each with its reasons. The same tasks as in the column Now of the dependency graph; only a person accepts." },
  input: shape({ project: about, mine: maybe(flag({ zh: "只看交给我和我的 Agent 的", en: "Only what I or my agents have" })), limit: maybe(whole(1, graphLimits.next)) }),
  output: shape({
    tasks: list(shape({ task, title: text(limits.title), due: orNull(day()), reasons: list(one(reasons), 6), frees: whole(0, 1e6) }), graphLimits.next),
    all: whole(0, 1e6),
  }),
  example: { input: { limit: 5 } },
});

export const listSteps = operation({
  id: "graph.list-steps", feature: "graph.deciding-chain", does: "read", agent: "may",
  name: { zh: "列出通向终点的步骤", en: "List the steps to a goal" },
  what: { zh: "给出决定某个终点的那条链，从现在能做的到最后一步；不指定终点时，给出最长的一条。", en: "The chain that decides when a goal is reached, from what can be done now to the last step; without a goal, the longest one." },
  input: shape({ to: maybe(key("task", { zh: "哪一个终点", en: "Which goal" })), project: about }),
  output: shape({
    chain: one(chains), goal: orNull(named), due: orNull(day()), days: orNull(number(0, 1e6), { zh: "工作日之和；只有每一步都有预计用时才给出，不是预测", en: "Sum of the working days, given only when every step has an estimate; no forecast" }),
    steps: list(shape({ step: whole(1, 1e6), task, title: text(limits.title), due: orNull(day()), estimate: orNull(number(0, 1_000)) }), limits.atOnce),
    held: orNull(shape({ task, title: text(limits.title), from: day() }), { zh: "这一项的开始日期比前面全部做完还晚，所以是它决定何时完成", en: "This one starts later than all before it is finished, so its start day decides the end" }),
    lacks: list(one({ estimate: { zh: "有任务没有预计用时", en: "Some tasks have no estimate" }, unread: { zh: "有内容读不出来或不在这里", en: "Something can't be read or isn't here" }, loop: { zh: "有任务互相等待", en: "Some tasks wait for each other" }, holidays: { zh: "跨进没有节假日表的年份，日期只按周一至周五估算、不作准", en: "Reaches into a year without a holiday table, so weekdays only and no day is certain" } }), 4),
  }),
  example: { input: {} },
});

export const checkRelations = operation({
  id: "graph.check", feature: "graph.contradictions", does: "read", agent: "may",
  name: { zh: "检查任务之间的矛盾", en: "Check for contradictions between tasks" },
  what: { zh: "找出互相等待、日期前后颠倒、前置已删除或不在这里、记录重复的任务，并说明去掉哪条关联能解决。", en: "Finds tasks that wait for each other, days in the wrong order, prerequisites that are gone and records that are there twice, and names the relation that settles it." },
  input: shape({ project: about }),
  output: shape({ faults: list(fault, graphLimits.faults), all: whole(0, 1e6) }),
  example: { input: {} },
});

const where = { x: number(-graphLimits.plane, graphLimits.plane), y: number(-graphLimits.plane, graphLimits.plane) };
const at = shape(where, { zh: "卡片左上角的位置", en: "Where the upper left corner of the card lies" });
/** Of one task there is one place, whichever device puts it there first. */
export const cardOf = (one: TaskKey) => `card:${one.slice("task:".length)}` as Key<"card">;
export const taskOf = (card: Key<"card">) => `task:${card.slice("card:".length)}` as TaskKey;
export const places = collection({
  id: "graph.places", feature: "graph.positions", name: { zh: "卡片的位置", en: "Places of cards" },
  key: { card: key("card") }, fields: { at }, quiet: ["at"], oldRights: {},
  replaces: ["team/orbit-board/record/Collaboration/state/boards/<login>--<device>.json", "personal/orbit-personal/record/Orbit/data/state/<name>--<device>.json"],
});
export type CardPlace = Rec<typeof places>;
export const oldPlaceWriter = oldWriter(places, "graph.positions");

export const listPlaces = operation({
  id: "graph.list-places", feature: "graph.positions", does: "read", agent: "may",
  name: { zh: "读取卡片的位置", en: "Read where the cards lie" }, what: { zh: "给出“自由摆放”里由人摆过的卡片在哪里；没有摆过的不列出。", en: "Where people have put the cards of Free arrangement; those that nobody has moved are left out." },
  input: shape({}), output: shape({ cards: list(shape({ task, ...where }), graphLimits.cards) }),
  replaces: ["team/orbit-identity/operation/board.layout.get", "personal/orbit-personal/operation/board.layout.get"],
  example: { input: {} },
});
export const moveCards = operation({
  id: "graph.move-card", feature: "graph.positions", does: "write", agent: "may",
  name: { zh: "移动自由摆放卡片", en: "Move plane cards" },
  what: { zh: "把卡片放到“自由摆放”里的新位置，团队都看得到。写明看到的位置，期间被别人移动过的卡片就留在对方放的地方。", en: "Puts cards of Free arrangement into a new place, for everybody in the team. Say where you saw them: a card that somebody else has moved meanwhile stays where they put it." },
  input: shape({ cards: list(shape({ task: key("task", { zh: "哪一张", en: "Which one" }), to: at, seen: orNull(at, { zh: "移动前看到的位置；还没有人摆过就写空", en: "Where it was seen before; null if nobody had put it anywhere" }) }), graphLimits.cards) }),
  output: shape({ moved: whole(0, graphLimits.cards), kept: list(task, graphLimits.cards, { zh: "期间被别人移动过，没有动的", en: "Those that somebody else had moved meanwhile" }) }),
  writes: [writes(places, { create: true, fields: ["at"] })],
  says: ({ cards }, language) => language === "zh" ? `移动 ${cards.length} 张卡片` : `Move ${cards.length} ${cards.length === 1 ? "card" : "cards"}`,
  replaces: ["team/orbit-identity/operation/board.layout.set", "personal/orbit-personal/operation/board.layout.set"],
});
/** For whoever wants to follow the moves of others; the plane itself follows `places`. */
export const cardMoved = event({
  id: "graph.card-moved", feature: "graph.positions", name: { zh: "卡片被移动", en: "Card moved" }, of: places, is: "changed", fields: ["at"],
  replaces: ["team/orbit-identity/event/orbit-board-layout:changed", "personal/orbit-personal/event/orbit-board-layout:changed"],
});

const chosen = list(item, graphLimits.canvas, { zh: "看板上的哪些条目，最多 200 项", en: "Which of what the board shows, 200 at most" });
export const createCanvas = operation({
  id: "graph.create-canvas", feature: "graph.canvas-export", does: "reach", agent: "may", uses: [files], intoVault: true,
  name: { zh: "导出为白板", en: "Export to a canvas" },
  what: { zh: "把选中的任务和其他条目连同笔记和前置关系写成一个新的 Obsidian 白板。从不覆盖已有文件，之后的修改也不会回到任务里。", en: "Writes the chosen tasks and other items with their notes and prerequisites into a new Obsidian canvas. It never overwrites a file, and what is changed there doesn't come back into the tasks." },
  input: shape({ items: chosen, name: text(graphLimits.name, { zh: "白板的名称", en: "Name of the canvas" }), folder: maybe(text(400, { zh: "放在哪个文件夹；不写就用新笔记的位置", en: "In which folder; without it where new notes go" })) }),
  output: shape({ path: text(1_000), left: list(item, graphLimits.canvas, { zh: "仅自己可见，没有写进去的", en: "Those that only you can see, which were left out" }) }),
  refuses: {
    nothing: { zh: "请至少选一项", en: "Choose at least one" }, unnamed: { zh: "请写名称", en: "It needs a name" },
    private: { zh: "这些内容仅自己可见，不能写进别人能读到的文件", en: "Only you can see these, so they can't go into a file that others read" }, "not-written": { zh: "没有写成，请再试一次", en: "It could not be written; try again" },
  },
  says: ({ name, items: which }, language) => language === "zh" ? `把 ${which.length} 项导出为白板“${name}”` : `Export ${which.length} ${which.length === 1 ? "item" : "items"} to the canvas ${name}`,
  saysField: "name",
  replaces: ["team/orbit-identity/operation/workspace.canvas", "personal/orbit-personal/operation/workspace.canvas"],
});
export function canvasTarget(input: Of<typeof createCanvas.input>, names: Pick<CreationNames, "normalizeVaultPath" | "portableFileName">) {
  const parts = names.normalizeVaultPath(input.folder?.trim() ?? "").split("/").filter(Boolean);
  const folder = parts.map(part => names.portableFileName(part, "folder", 120)).join("/");
  const base = names.portableFileName(input.name.trim(), "Orbit tasks", graphLimits.name);
  const path = (attempt = 1) => (folder ? folder + "/" : "") + base + (attempt === 1 ? "" : " " + attempt) + ".canvas";
  return { parts, path };
}
export const canvasDialog = dialog({
  id: "graph.canvas", feature: "graph.canvas-export", name: createCanvas.name, icon: "layout-dashboard", size: "medium", main: createCanvas,
  input: shape({ items: list(item, limits.places, { zh: "看板上显示的条目", en: "What the board shows" }) }),
});

/** What each part of the module gives; it goes into `graphModule` together with the code that does it. */
export const mapLayout = give(boardLayouts, {
  id: "graph.map", feature: "graph.map", order: 10,
  data: { layout: "graph", name: { zh: "依赖图", en: "Dependency graph" }, of: ["task"], begins: { layout: "graph", order: [{ field: "due" }, { field: "rank" }], fields: ["assignees", "due"], done: 0 }, takes: ["closed", "fields"] },
});
export const openGraph = command(openBoard, { id: "graph.open", name: { zh: "打开依赖图", en: "Open the dependency graph" }, input: { view: { layout: "graph" } }, icon: "workflow" });
export const planeLayout = give(boardLayouts, {
  id: "graph.plane", feature: "graph.whiteboard", order: 20,
  data: { layout: "whiteboard", name: { zh: "自由摆放", en: "Free arrangement" }, of: ["task"], begins: { layout: "whiteboard", order: [{ field: "due" }, { field: "rank" }], fields: ["assignees", "status", "due"], done: 0 }, takes: ["closed", "fields"], level: "advanced" },
});
/** On the board under Display, Advanced: it opens the dialog with what is shown. */
export const canvasWay = way("menu", createCanvas, { id: "graph.export", at: "board", group: "copy", icon: "layout-dashboard" });

export const graphModule = contract({
  id: "graph", name: { zh: "关联", en: "Relations" }, what: { zh: "知道谁属于谁、谁要等谁，并从头到尾画出来。", en: "Knows what belongs to what and what waits for what, and draws it from beginning to end." },
  needs: [boardModule, detailModule, taskModule], reads: [projects, tasks],
  collections: [places],
  operations: { checkRelations, createCanvas, explainTask, importTeam: oldPlaceWriter.team, importSolo: oldPlaceWriter.solo, listNext, listPlaces, listSteps, moveCards },
  events: [cardMoved],
  gives: [canvasDialog, touching(createCanvas, (input, names) => [{ does: "create", path: canvasTarget(input, names).path() }]), canvasWay, mapLayout, give(oldKinds, { id: "graph.old", feature: "graph.positions", data: { feature: "graph.positions" } }), openGraph, planeLayout],
  skill: {
    zh: "问“接下来做什么”用 graph.list-next（验收只能由人来做）；问“为什么还不能做”或“它影响什么”用 graph.explain；问“还要多久、卡在哪里”用 graph.list-steps，没有给出 days 时只说步数，lacks 含 holidays 时不把任何日期说成确定。建立或去掉前置、相关用 task.update，换父任务用 task.move；会形成循环时它们会拒绝并说明路径。graph.check 只报告矛盾，去掉哪条关联由人决定。",
    en: "For “what next” use graph.list-next (only a person accepts), for “why not yet” or “what does it hold up” graph.explain, for “how far is it and where is it stuck” graph.list-steps; without days speak of steps only, and when lacks includes holidays call no calendar day certain. Prerequisites and related tasks are written with task.update, another parent with task.move; both refuse a loop and name the way. graph.check only reports; which relation goes is for the person to decide.",
  },
});

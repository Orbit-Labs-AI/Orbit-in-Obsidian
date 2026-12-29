import { requests, runJournal } from "./agent.ts";
import { answers } from "./answer.ts";
import { readings } from "./alphaino.ts";
import { comments } from "./comment.ts";
import { decisions } from "./decision.ts";
import { registeredFiles } from "./document.ts";
import { entries } from "./memory.ts";
import { exchanges } from "./model.ts";
import { projects } from "./project.ts";
import { tasks } from "./task.ts";
import { syncChanged } from "./sync.ts";
import {
  collection, give, command, contract, day, flag, json, key, list, maybe, moment, named, one, operation, orNull, point, runtimeDiagnostics, shape, signal, text, view, whole, writes,
} from "../kernel/index.ts";
import type { Act, ActId, Change, Day, Event, Eye, Key, Moment, Name, Of, Rec, Signal, Words } from "../kernel/index.ts";
import { clipboard } from "./services.ts";
import { eraseCopies } from "./erase.ts";

export type IncidentDayKey = Key<"day">;
export type RunKey = Key<"run">;
export type RequestKey = Key<"request">;

/** Bounds for device-local logs and paginated reads. */
export const logLimits = {
  /** Days of device-local incidents retained on this device (matches dev.23 14-day window). */
  incidentDays: 14,
  /** Max incident entries retained per day before oldest entries of that day are trimmed. */
  incidentsPerDay: 200,
  /** Days of device-local agent run traces kept on this device. */
  runDays: 30,
  /** Max device-local agent run traces kept on this device. */
  runsMax: 1_000,
  /** Default and maximum entries returned by one log query. */
  page: 50,
  pageMax: 200,
  /** Max source pointers and changed-act references kept per run trace. */
  readRefs: 64,
  changedActs: 64,
  /** Max live state entries returned by logs.state. */
  stateItems: 200,
  /** Max size in UTF-8 bytes of one exported report. */
  reportBytes: 128_000,
  where: 160,
  code: 80,
  op: 120,
  message: 400,
  question: 400,
  title: 200,
  address: 500,
  sources: 50,
} as const;

export const logKinds = {
  mine: { zh: "我的操作", en: "What I did" },
  agent: { zh: "Agent 代做", en: "Agent on my behalf" },
  incoming: { zh: "同步与他人", en: "From sync and others" },
  failed: { zh: "失败与拒绝", en: "Failed or refused" },
} as const satisfies Record<string, Name>;
export type LogKind = keyof typeof logKinds;

export const incidentKinds = {
  error: { zh: "模块错误", en: "Module error" },
  refused: { zh: "操作被拒绝", en: "Refused operation" },
  job: { zh: "后台工作失败", en: "Job failed" },
  sync: { zh: "同步失败", en: "Sync failure" },
  agent: { zh: "Agent 失败", en: "Agent failure" },
} as const satisfies Record<string, Name>;
export type IncidentKind = keyof typeof incidentKinds;

export const runOutcomes = {
  running: { zh: "正在运行", en: "Running" },
  answered: { zh: "已完成", en: "Finished" },
  stopped: { zh: "已停止", en: "Stopped" },
  failed: { zh: "失败", en: "Failed" },
} as const satisfies Record<string, Name>;
export type RunOutcome = keyof typeof runOutcomes;

/** The most urgent first: in this order they are listed. */
export const stateBuckets = {
  blocked: { zh: "无法继续", en: "Blocked" },
  waiting: { zh: "正在等待", en: "Waiting" },
  syncing: { zh: "正在同步", en: "Syncing" },
  running: { zh: "正在进行", en: "Running" },
} as const satisfies Record<string, Name>;
export type StateBucket = keyof typeof stateBuckets;

const words = shape({ zh: text(400), en: text(400) });
const personId = text(80, { zh: "成员编号", en: "Person ID" });
const agentId = text(80, { zh: "Agent 编号", en: "Agent ID" });
const itemKey = text<Key>(logLimits.address, { zh: "条目或文件编号", en: "Item or file key" });
const actId = text<ActId>(120, { zh: "记录编号", en: "Act ID" });

const incidentEntry = shape({
  at: moment({ zh: "发生时间", en: "When it happened" }),
  kind: one(incidentKinds),
  where: text(logLimits.where, { zh: "所属模块或子系统", en: "Module or subsystem" }),
  code: text(logLimits.code, { zh: "错误或拒绝代码", en: "Error or refusal code" }),
  op: maybe(text(logLimits.op, { zh: "涉及的操作编号", en: "Operation ID, if any" })),
  person: maybe(personId),
  agent: maybe(agentId),
  item: maybe(itemKey),
  message: text(logLimits.message, { zh: "不含正文的简短说明", en: "Short reason without note text" }),
  private: flag({ zh: "是否涉及私密内容", en: "Whether this touches something private" }),
});
export type IncidentEntry = Of<typeof incidentEntry>;

/**
 * Bounded device-local record of failures and refusals that no other module keeps.
 * Keyed by day (`day:YYYY-MM-DD`) so day queries are O(1) and the kernel evicts days beyond `most`.
 */
export const incidentDays = collection({
  id: "logs.incidents",
  feature: "logs.incidents",
  name: { zh: "这台设备的错误与拒绝日志", en: "Device error and refusal log" },
  place: "device",
  most: logLimits.incidentDays,
  key: { day: key("day") },
  fields: {
    date: text<Day>(10, { zh: "哪一天", en: "Which day" }),
    dropped: whole(0, 1_000_000, { zh: "当天超出上限而被裁掉的较早条数", en: "Older entries trimmed on this day after hitting the cap" }),
    entries: named(incidentEntry, logLimits.incidentsPerDay, text(80)),
  },
  quiet: ["dropped"],
});
export type IncidentDay = Rec<typeof incidentDays>;

const readRef = shape({
  at: text(logLimits.address, { zh: "读取的位置编号", en: "Address of what was read" }),
  kind: text(40, { zh: "来源类型，如 note、task、memory", en: "Source kind such as `note`, `task` or `memory`" }),
  title: text(logLimits.title, { zh: "读取时的标题", en: "Title when it was read" }),
  private: flag({ zh: "是否为私密来源", en: "Whether the source is private" }),
});
export type RunReadRef = Of<typeof readRef>;

const changedRef = shape({
  act: actId,
  op: text(logLimits.op, { zh: "执行的操作编号", en: "Operation ID" }),
  item: maybe(itemKey),
  title: text(logLimits.title, { zh: "修改时的简短标题", en: "Short title of what changed" }),
});
export type RunChangedRef = Of<typeof changedRef>;

/**
 * Bounded device-local trace of what an agent run read, changed and how long it took.
 * Live request state, answer placement and token/cost totals stay in agent.requests, agent.answers and model.exchanges.
 */
export const runs = collection({
  id: "logs.runs",
  feature: "logs.runs",
  name: { zh: "Agent 运行记录", en: "Agent run traces" },
  place: "device",
  most: logLimits.runsMax,
  key: { run: key("run") },
  fields: {
    request: text<RequestKey>(160, { zh: "对应的请求编号", en: "Request key" }),
    agent: agentId,
    person: personId,
    day: text<Day>(10, { zh: "开始日期", en: "Day the run started" }),
    started: text<Moment>(40, { zh: "开始时间", en: "When the run started" }),
    ended: maybe(moment({ zh: "结束时间", en: "When the run ended" })),
    outcome: one(runOutcomes),
    why: maybe(text(logLimits.code, { zh: "结束原因代码", en: "Reason code if stopped or failed" })),
    model: maybe(text(200, { zh: "使用的模型", en: "Model used" })),
    question: text(logLimits.question, { zh: "提问摘要，复制报告默认隐去", en: "Short question summary, omitted from reports by default" }),
    read: list(readRef, logLimits.readRefs, { zh: "本次读取的来源列表", en: "Sources read during the run" }),
    changed: list(changedRef, logLimits.changedActs, { zh: "本次写出的修改列表", en: "Acts written during the run" }),
    steps: whole(0, 10_000, { zh: "模型或工具步骤数", en: "Number of model or tool steps" }),
    private: flag({ zh: "是否发生在私密位置或读取了私密内容", en: "Whether the run touched private content" }),
  },
  quiet: ["ended", "outcome", "why", "model", "steps"],
});
export type RunTrace = Rec<typeof runs>;

/** Shared kernel door into workspace acts (#6912, built once by task-past in the exact shape of contracts/activity.ts). */
export interface Past {
  past(ask: {
    readonly before?: string;
    readonly until?: string;
    readonly most: number;
    readonly records?: readonly string[];
    readonly arrived?: string;
  }): Promise<{
    readonly acts: readonly {
      readonly act: Act;
      readonly fresh: boolean;
      readonly happened: readonly { readonly event: Event; readonly change: Change }[];
    }[];
    readonly next: string | null;
    readonly arrived: string;
    readonly since: string | null;
  }>;
}

const stateAction = shape({
  label: words,
  kind: one(["open-item", "open-view", "call", "retry-module"]),
  target: text(logLimits.address, { zh: "条目、页面、操作或模块的编号", en: "ID of the item, view, operation or module" }),
  input: maybe(json(16_000)),
});
export type StateAction = Of<typeof stateAction>;

export const stateEntry = shape({
  id: text(200),
  bucket: one(stateBuckets),
  module: text(80),
  title: words,
  reason: words,
  since: orNull(moment()),
  item: orNull(itemKey),
  private: flag(),
  action: orNull(stateAction),
});
export type StateEntry = Of<typeof stateEntry>;

/** What a module has running, waiting, syncing or blocked now. What a person has to decide goes to `inbox.waiting` instead. */
export interface StateSource {
  read(eye: Eye): readonly StateEntry[] | Promise<readonly StateEntry[]>;
}

/** `changes`: the signals after which its entries are read again. Records that `read` looks at need none. */
export const stateSources = point<{ readonly changes?: readonly Signal<never>[] }, StateSource>({
  id: "logs.state-sources",
  feature: "logs.state",
  name: { zh: "当前状态来源", en: "Live state sources" },
});

export const stateChanged = signal<null>({
  id: "logs.state-changed",
  feature: "logs.state",
  name: { zh: "当前状态有变化", en: "The current state changed" },
});

export interface RunUsage {
  readonly model: string | null;
  readonly read: number;
  readonly reread: number;
  readonly cacheWrite: number;
  readonly written: number;
  readonly costMicros: number | null;
  readonly counted: boolean;
}

export interface RunEnrichment {
  readonly state?: string;
  readonly answer?: Key | null;
  readonly answerState?: string | null;
  readonly usage?: RunUsage | null;
}

/** Agent and model modules enrich a run trace live from agent.requests, agent.answers and model.exchanges. */
export interface RunSource {
  forRun(eye: Eye, run: RunKey, request: RequestKey): RunEnrichment | null | Promise<RunEnrichment | null>;
}

export const runSources = point<{ readonly order?: number }, RunSource>({
  id: "logs.run-sources",
  feature: "logs.runs",
  name: { zh: "Agent 运行补充来源", en: "Agent run enrichment sources" },
});

export { runtimeDiagnostics, type RuntimeDiagnostics, type ProblemEvent } from "../kernel/index.ts";

const onlyOrbit: Words = {
  zh: "只有 Orbit 程序本身可以写入日志记录。",
  en: "Only Orbit itself records program log entries.",
};
const notFound: Words = {
  zh: "在这台设备上找不到这条运行记录。",
  en: "This run trace was not found on this device.",
};
const agentUnredacted: Words = {
  zh: "Agent 只能读取脱敏后的报告，不能导出名称或正文内容。",
  en: "An agent may only read a redacted report, never names or contents.",
};

export const recordIncident = operation({
  id: "logs.record-incident",
  feature: "logs.incidents",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "记下错误或拒绝", en: "Record an error or refusal" },
  what: { zh: "由程序将模块错误、操作拒绝、后台工作或同步失败记入这台设备的有限日志，不存正文与密钥。", en: "Records a module error, refused operation, job or sync failure in this device's bounded log without note text or secrets." },
  input: shape({
    at: maybe(moment()),
    kind: one(incidentKinds),
    where: text(logLimits.where),
    code: text(logLimits.code),
    op: maybe(text(logLimits.op)),
    person: maybe(personId),
    agent: maybe(agentId),
    item: maybe(itemKey),
    message: text(logLimits.message),
    private: maybe(flag()),
  }),
  output: shape({ day: key("day"), id: text(80), trimmed: whole(0, 1_000_000) }),
  writes: [writes(incidentDays, { create: true, fields: ["date", "dropped", "entries"] })],
  refuses: { "not-allowed": onlyOrbit },
  example: { input: { kind: "refused", where: "task", code: "unseen", op: "task.delete", message: "The record changed before deletion." } },
});

export const recordRun = operation({
  id: "logs.record-run",
  feature: "logs.runs",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "记下 Agent 运行经过", en: "Record an agent run trace" },
  what: { zh: "由程序在 Agent 运行开始、检查点或结束时记下提问摘要、读取来源、写出的修改与耗时，供本人查阅。", en: "Records an agent run's question summary, read sources, written acts and timestamps at start, checkpoint or end." },
  input: shape({
    run: key("run"),
    request: key("request"),
    agent: agentId,
    person: personId,
    started: moment(),
    ended: maybe(orNull(moment())),
    outcome: one(runOutcomes),
    why: maybe(orNull(text(logLimits.code))),
    model: maybe(orNull(text(200))),
    question: text(logLimits.question),
    read: maybe(list(readRef, logLimits.readRefs)),
    changed: maybe(list(changedRef, logLimits.changedActs)),
    steps: maybe(whole(0, 10_000)),
    private: maybe(flag()),
  }),
  output: shape({ run: key("run") }),
  writes: [writes(runs, { create: true, fields: ["ended", "outcome", "why", "model", "question", "read", "changed", "steps", "private"] })],
  refuses: { "not-allowed": onlyOrbit },
  example: { input: { run: "run:demo1", request: "request:demo1", agent: "alphaino", person: "ada", started: "2026-12-29T03:00:00.000Z", outcome: "answered", question: "Summarize open tasks" } },
});

export const clearIncidents = operation({
  id: "logs.clear-incidents",
  feature: "logs.incidents",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "清空这台设备的错误日志", en: "Clear device error log" },
  what: { zh: "由本人点击清空这台设备上的错误与拒绝日志，不影响工作空间记录。", en: "Clears error and refusal entries on this device when clicked by the person; workspace acts are untouched." },
  input: shape({}),
  output: shape({ clearedDays: whole(0, 1_000_000), clearedEntries: whole(0, 1_000_000) }),
  writes: [writes(incidentDays, { delete: true })],
  refuses: { "person-only": { zh: "只有本人可以在窗口中清空这台设备的错误日志。", en: "Only the person in the window can clear this device’s error log." } },
  example: { input: {} },
});

export const scrubIncidents = operation({
  id: "logs.scrub-incidents",
  feature: "logs.incidents",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "清理已抹除记录的设备错误条目", en: "Remove local incident entries referencing erased records" },
  what: {
    zh: "由 Orbit 在彻底抹除记录时清理这台设备上关联到该记录的错误条目。",
    en: "Removes local incident entries referencing permanently erased records.",
  },
  input: shape({
    incidents: list(shape({ day: key("day"), entries: list(text(80), logLimits.incidentsPerDay) }), 30),
  }),
  output: shape({ removed: whole(0, 10_000) }),
  writes: [writes(incidentDays, { fields: ["entries"], delete: true })],
  refuses: { "not-allowed": onlyOrbit },
});

export const scrubRuns = operation({
  id: "logs.scrub-runs",
  feature: "logs.runs",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "清理已抹除记录的设备运行记录", en: "Remove local run traces referencing erased records" },
  what: {
    zh: "由 Orbit 在彻底抹除记录时清理这台设备上关联到该记录的运行记录。",
    en: "Removes local run traces referencing permanently erased records.",
  },
  input: shape({ runs: list(key("run"), 1_000) }),
  output: shape({ removed: whole(0, 1_000) }),
  writes: [writes(runs, { delete: true })],
  refuses: { "not-allowed": onlyOrbit },
});

export const clearRuns = operation({
  id: "logs.clear-runs",
  feature: "logs.runs",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "清空这台设备的运行记录", en: "Clear device run traces" },
  what: { zh: "由本人点击清空这台设备上的 Agent 运行记录，不影响工作空间记录。", en: "Clears agent run traces on this device when clicked by the person; workspace acts are untouched." },
  input: shape({}),
  output: shape({ cleared: whole(0, 1_000_000) }),
  writes: [writes(runs, { delete: true })],
  refuses: { "person-only": { zh: "只有本人可以在窗口中清空这台设备的运行记录。", en: "Only the person in the window can clear this device’s run traces." } },
  example: { input: {} },
});

const logEntry = shape({
  id: text(200),
  at: moment(),
  kind: one(logKinds),
  source: one(["act", "incident", "run"]),
  by: orNull(shape({ person: personId, agent: orNull(agentId) })),
  op: orNull(text(logLimits.op)),
  where: text(logLimits.where),
  title: words,
  reason: orNull(text(logLimits.message)),
  item: orNull(itemKey),
  act: orNull(actId),
  canUndo: flag(),
  run: orNull(key("run")),
  private: flag(),
});
export type LogEntry = Of<typeof logEntry>;

const listFilter = {
  day: maybe(day({ zh: "按哪一天加载，不写则为今天", en: "Which day to load; today if omitted" })),
  kind: maybe(one(logKinds, { zh: "筛选类别", en: "Filter by kind" })),
  person: maybe(personId),
  agent: maybe(agentId),
  item: maybe(itemKey),
};

export const listEntries = operation({
  id: "logs.list",
  feature: "logs.acts",
  does: "read",
  agent: "may",
  name: { zh: "列出日志", en: "List log entries" },
  what: { zh: "按天分页列出我的操作、Agent 代做、同步与他人修改以及失败记录；不越权返回私密记录。", en: "Lists what I did, what my agents did, incoming changes and failures one day at a time, enforcing privacy." },
  input: shape({
    ...listFilter,
    before: maybe(text(300, { zh: "上一页给出的游标", en: "Cursor returned by the previous page" })),
    limit: maybe(whole(1, logLimits.pageMax, { zh: "最多条数，默认 50", en: "Max entries, 50 by default" })),
  }),
  output: shape({
    day: day(),
    entries: list(logEntry, logLimits.pageMax),
    next: orNull(text(300)),
    daysAvailable: list(day(), 366),
    droppedOnDay: whole(0, 1_000_000),
    incomplete: flag(),
    missing: list(shape({ source: text(100), why: text(400) }), logLimits.sources),
  }),
  example: { input: { day: "2026-12-29", kind: "agent", limit: 20 } },
});

const runUsageShape = shape({
  model: orNull(text(200)),
  read: whole(0, Number.MAX_SAFE_INTEGER),
  reread: whole(0, Number.MAX_SAFE_INTEGER),
  cacheWrite: whole(0, Number.MAX_SAFE_INTEGER),
  written: whole(0, Number.MAX_SAFE_INTEGER),
  costMicros: orNull(whole(0, Number.MAX_SAFE_INTEGER)),
  counted: flag(),
});

export const getRun = operation({
  id: "logs.get-run",
  feature: "logs.runs",
  does: "read",
  agent: "may",
  name: { zh: "查看 Agent 运行详情", en: "Read one agent run" },
  what: { zh: "给出一次 Agent 运行的提问、读取来源、写出的修改、耗时、费用与结束方式。", en: "Returns one agent run's question, read sources, written acts, duration, cost and outcome." },
  input: shape({
    run: maybe(key("run")),
    request: maybe(key("request")),
  }),
  output: shape({
    run: key("run"),
    request: key("request"),
    agent: agentId,
    person: personId,
    started: moment(),
    ended: orNull(moment()),
    durationMs: orNull(whole(0, Number.MAX_SAFE_INTEGER)),
    outcome: one(runOutcomes),
    why: orNull(text(logLimits.code)),
    model: orNull(text(200)),
    question: text(logLimits.question),
    read: list(readRef, logLimits.readRefs),
    changed: list(changedRef, logLimits.changedActs),
    steps: whole(0, 10_000),
    answer: orNull(itemKey),
    answerState: orNull(text(40)),
    usage: orNull(runUsageShape),
    private: flag(),
  }),
  refuses: { "not-found": notFound },
  example: { input: { run: "run:demo1" } },
});

export const getState = operation({
  id: "logs.state",
  feature: "logs.state",
  does: "read",
  agent: "may",
  name: { zh: "读取当前状态", en: "Read current state" },
  what: { zh: "列出正在进行、等待、同步和无法继续的事项，附原因与可做的一步，最急的在前。等本人决定的事在 inbox.list。", en: "Lists what is running, waiting, syncing or blocked right now, with the reason and one action for each, the most urgent first. What waits for the person's decision is in inbox.list." },
  input: shape({
    bucket: maybe(one(stateBuckets, { zh: "只列这一类", en: "Only this group" })),
    module: maybe(text(80, { zh: "只列这个模块", en: "Only this module" })),
  }),
  output: shape({
    at: moment(),
    counts: shape({
      running: whole(0, 100_000),
      waiting: whole(0, 100_000),
      syncing: whole(0, 100_000),
      blocked: whole(0, 100_000),
    }),
    items: list(stateEntry, logLimits.stateItems),
    missing: list(shape({ source: text(100), why: text(400) }), logLimits.sources),
  }),
  example: { input: {} },
});

export const exportReport = operation({
  id: "logs.export-report",
  feature: "logs.report",
  does: "read",
  agent: "may",
  name: { zh: "生成问题报告", en: "Build a report excerpt" },
  what: { zh: "把选定范围的日志、运行与当前状态整理为可复制文本；默认隐去所有名称、路径与内容，除非本人勾选。", en: "Formats a chosen slice of logs, runs and state for copying; strips names, paths and contents unless the person ticks them in." },
  input: shape({
    ...listFilter,
    runs: maybe(list(key("run"), 20)),
    includeState: maybe(flag({ zh: "包含当前状态汇总", en: "Include current state summary" })),
    includeNames: maybe(flag({ zh: "包含成员、路径与标题名称（默认关闭）", en: "Include member names, paths and titles (off by default)" })),
    includeContents: maybe(flag({ zh: "包含提问摘要与错误详情（默认关闭）", en: "Include question summaries and error messages (off by default)" })),
  }),
  output: shape({
    text: text(logLimits.reportBytes),
    bytes: whole(0, logLimits.reportBytes),
    redacted: shape({ names: flag(), contents: flag() }),
    counts: shape({
      entries: whole(0, 100_000),
      runs: whole(0, 100_000),
      state: whole(0, 100_000),
    }),
  }),
  refuses: { "agent-unredacted": agentUnredacted },
  example: { input: { day: "2026-12-29", includeState: true } },
});

export const openLogs = operation({
  id: "logs.open",
  feature: "logs.acts",
  does: "read",
  agent: "may",
  name: { zh: "打开日志与状态", en: "Open Logs and state" },
  what: { zh: "打开日志与状态页面，可定位到指定标签、日期、条目或某次 Agent 运行。", en: "Opens the Logs and state page, optionally focused on a tab, day, item or agent run." },
  input: shape({
    tab: maybe(one(["log", "state"])),
    ...listFilter,
    run: maybe(key("run")),
  }),
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  example: { input: { tab: "state" }, output: { shown: "here" } },
});

export const logsPage = view({
  id: "logs.page",
  feature: "logs.acts",
  name: { zh: "日志与状态", en: "Logs and state" },
  icon: "scroll-text",
  place: "main",
  rank: 80,
  input: openLogs.input,
});

export const logsModule = contract({
  id: "logs",
  name: { zh: "日志与状态", en: "Logs and state" },
  what: { zh: "由程序记录 Agent 与模块做过什么，以及每件工作现在进行到哪里，供本人与 Agent 查阅。", en: "Shows by program what agents and modules did and where each piece of work stands right now, for both people and agents." },
  collections: [incidentDays, runs], reads: [requests, answers, readings, exchanges, comments, decisions, registeredFiles, entries, projects, tasks],
  uses: [clipboard, runtimeDiagnostics],
  signals: [stateChanged],
  operations: { clearIncidents, clearRuns, exportReport, getRun, listEntries, openLogs, recordIncident, recordRun, scrubIncidents, scrubRuns, getState },
  points: [stateSources, runSources],
  gives: [
    give(runJournal, { id: "logs.agent-run", feature: "logs.runs", data: {} }),
    give(eraseCopies, {
      id: "logs.erase-copies",
      feature: "store.erase-copies",
      data: { collections: [runs.id, incidentDays.id], label: { en: "Local run traces and error log", zh: "这台设备的运行记录与错误日志" } },
    }),
    command(openLogs, { icon: "scroll-text" }),
    command(openLogs, { id: "logs.open-state", name: { zh: "查看当前状态", en: "Open current state" }, input: { tab: "state" }, icon: "activity" }),
    logsPage,
    give(runSources, { id: "logs.usage", feature: "logs.runs", data: {} }),
    give(stateSources, { id: "logs.work", feature: "logs.state", data: { changes: [syncChanged] } }),
  ],
  labels: { ...logKinds, ...incidentKinds, ...runOutcomes, ...stateBuckets },
  skill: {
    zh: "日志与状态由这台设备上的程序维护。不要改写记录，也不要把日志内容发给他人。",
    en: "Orbit maintains logs and state on this device. Do not edit the records or send their contents to others.",
  },
});

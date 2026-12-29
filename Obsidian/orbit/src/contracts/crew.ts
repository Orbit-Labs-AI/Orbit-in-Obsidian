import {
  collection, dialog, flag, key, list, maybe, moment, number, one, operation, orNull, point, Refusal, setting, settingsPart, shape, text, whole, writes,
  type Contract, type Of, type Rec, type Speaker, type Stop, type Words,
} from "../kernel/index.ts";
import type { RunKey, State, Why } from "./agent.ts";
import type { RequestKey } from "./mention.ts";
import { processes } from "./services.ts";

export const crewLimits = {
  maxDepth: 2,
  maxAtOnce: 4,
  maxParts: 12,
  maxProgramPaths: 20,
  maxModels: 200,
  maxActivity: 240,
  maxOutputBytes: 8 * 1024 * 1024,
  maxTimeoutMinutes: 240,
} as const;

const partStates = ["working", "publishing", "answered", "failed", "stopped"] as const satisfies readonly [State, ...State[]];
const partReasons = [
  "expired", "interrupted", "unclear", "unavailable", "limit", "provider",
  "busy", "model", "steps", "time", "changed", "rule", "cut", "no-answer", "not-placed",
] as const satisfies readonly [Why, ...Why[]];

export const programKinds = {
  claude: { zh: "Claude Code", en: "Claude Code" },
  codex: { zh: "Codex", en: "Codex" },
  agy: { zh: "Antigravity", en: "Antigravity" },
  pi: { zh: "Pi", en: "Pi" },
} as const satisfies Record<string, Words>;
export type ProgramKind = keyof typeof programKinds;

export const programProtocols = {
  once: { zh: "单次流式命令行", en: "One-shot streaming CLI" },
  acp: { zh: "ACP 协议", en: "Agent Client Protocol (ACP)" },
  rpc: { zh: "Pi RPC 协议", en: "Pi RPC protocol" },
} as const satisfies Record<string, Words>;
export type ProgramProtocol = keyof typeof programProtocols;

export const programBounds = {
  "read-only": { zh: "仅读取并回答", en: "Read and answer only" },
  "orbit-tools": { zh: "仅通过 Orbit 操作修改", en: "Changes only through Orbit’s operations" },
  "unbounded-own": { zh: "程序自身策略（仅限本人只读回答）", en: "Program’s own policy (own person, read and answer only)" },
} as const satisfies Record<string, Words>;
export type ProgramBound = keyof typeof programBounds;

export const programStatuses = {
  ready: { zh: "可用", en: "Ready" },
  missing: { zh: "未找到", en: "Not found" },
  "refused-wrapper": { zh: "已拒绝（Windows .cmd/.bat 脚本）", en: "Refused (Windows .cmd/.bat wrapper)" },
  unsupported: { zh: "版本不受支持", en: "Unsupported version" },
  failed: { zh: "检查失败", en: "Check failed" },
} as const satisfies Record<string, Words>;
export type ProgramStatus = keyof typeof programStatuses;

export const costSources = {
  reported: { zh: "程序上报", en: "Reported by program" },
  estimated: { zh: "按用量估算", en: "Estimated from tokens" },
  unknown: { zh: "未提供费用", en: "Cost not reported" },
} as const satisfies Record<string, Words>;
export type CostSource = keyof typeof costSources;

export const costScopes = {
  attempt: { zh: "本次尝试", en: "This attempt" },
  turn: { zh: "本轮问答", en: "This turn" },
  session: { zh: "整段会话", en: "Whole session" },
  subtree: { zh: "含子任务累计", en: "Cumulative with child parts" },
} as const satisfies Record<string, Words>;
export type CostScope = keyof typeof costScopes;

export const crewRefusals = {
  "desktop-only": {
    zh: "其他 Agent 程序只能在电脑上运行。你可以在这里请 AlphainO 回答，或通过跨设备投递请求你电脑上的程序。",
    en: "External agent programs run only on a computer. Ask AlphainO here, or ask a program on your computer through delivery.",
  },
  "wrapper-cmd": {
    zh: "不能通过命令行外壳启动 Windows 的 .cmd 或 .bat 包装脚本。请在「设置 → Agent → 运行 → 其他 Agent 程序的位置」中指定真实可执行文件（如 .exe 或 node.exe）。",
    en: "Windows .cmd and .bat wrappers cannot run without a shell. Choose the real executable (such as .exe or node.exe) in Settings → Agents → Runs → Where other agent programs are.",
  },
  unbounded: {
    zh: "这个程序的权限无法限制在 Orbit 操作内，因此只为本人只读回答，不能替他人执行。",
    en: "This program’s own permissions cannot be limited to Orbit’s operations, so it only answers for its own person.",
  },
  "cross-person": {
    zh: "来自他人的请求不能拆分成多个 Agent 分工执行。",
    en: "A request from another person cannot be split among several agents.",
  },
  "depth-limit": {
    zh: "分工最多嵌套两层，不能继续向下拆分。",
    en: "Swarm parts can go at most two levels deep.",
  },
  "parts-limit": {
    zh: "同一次请求最多拆分为 12 个子任务。",
    en: "One request can split into at most 12 parts in all.",
  },
  "at-once-limit": {
    zh: "同时运行的子任务已达上限，请等待其中一个结束。",
    en: "The limit on parts running at once is reached; wait for one to finish.",
  },
  "not-running": {
    zh: "只有正在运行中的请求才能拆分或停止子任务。",
    en: "Only an active run can start or stop a part.",
  },
  "program-missing": {
    zh: "这台电脑上没有找到对应的 Agent 程序。",
    en: "This agent program was not found on this computer.",
  },
  "forbidden-flag": {
    zh: "禁止传入跳过权限确认的参数。",
    en: "Flags that skip a program’s own permission prompts are forbidden.",
  },
  "not-trusted": {
    zh: "只有这台设备的本人可以管理其他 Agent 程序或停止分工。",
    en: "Only the person of this device can manage external agent programs or stop swarm parts.",
  },
} as const satisfies Record<string, Words>;
export type CrewRefusal = keyof typeof crewRefusals;
export const crewCannot = (code: CrewRefusal, says: Words = crewRefusals[code]): Refusal => new Refusal(code, says);

export const FORBIDDEN_FLAGS: readonly string[] = [
  "--dangerously-skip-permissions",
  "--allow-dangerously-skip-permissions",
  "--dangerously-bypass-approvals-and-sandbox",
  "--yolo",
  "-y",
];

const wordsShape = shape({ zh: text(400), en: text(400) });

export const programModel = shape({
  model: text(200),
  name: text(120),
  levels: list(text(40), 16),
  blocked: orNull(wordsShape),
});
export type ProgramModel = Of<typeof programModel>;

export const costRecord = shape({
  inputTokens: whole(0, Number.MAX_SAFE_INTEGER),
  outputTokens: whole(0, Number.MAX_SAFE_INTEGER),
  cacheReadTokens: whole(0, Number.MAX_SAFE_INTEGER),
  amount: orNull(number(0, 1_000_000)),
  currency: orNull(text(12)),
  source: one(costSources),
  scope: one(costScopes),
  cumulative: flag(),
});
export type CostRecord = Of<typeof costRecord>;

export const programs = collection({
  id: "agent.programs",
  feature: "agent.programs",
  name: { zh: "本机可用的 Agent 程序", en: "Agent programs on this computer" },
  place: "device",
  key: { program: key("program") },
  fields: {
    kind: one(programKinds),
    agent: text(40),
    name: text(80),
    status: one(programStatuses),
    executable: maybe(text(600)),
    version: maybe(text(80)),
    protocol: one(programProtocols),
    bounds: one(programBounds),
    bounded: flag(),
    models: list(programModel, crewLimits.maxModels),
    why: maybe(text(400)),
    checkedAt: text(40),
  },
});
export type ProgramRow = Rec<typeof programs>;

export const swarmParts = collection({
  id: "agent.parts",
  feature: "agent.swarm",
  name: { zh: "分工子任务", en: "Swarm parts" },
  place: "device",
  key: { part: key("part") },
  fields: {
    root: text<RequestKey>(80),
    parent: text<RequestKey>(80),
    request: text<RequestKey>(80),
    run: maybe(key("run")),
    depth: whole(1, crewLimits.maxDepth),
    agent: text(40),
    title: text(200),
    model: maybe(text(200)),
    thinking: maybe(text(80)),
    state: one(partStates),
    activity: text(crewLimits.maxActivity),
    why: maybe(one(partReasons)),
    cost: maybe(costRecord),
    result: maybe(text(200_000)),
    session: text(80),
    startedAt: text(40),
    endedAt: maybe(text(40)),
  },
  quiet: ["activity", "cost", "result"],
});
export type SwarmPartRow = Rec<typeof swarmParts>;
export type PartKey = KeyOfPart;
type KeyOfPart = SwarmPartRow["part"];

export const atOnce = setting({
  id: "agent.at-once",
  feature: "agent.limits",
  for: "device",
  level: "advanced",
  at: "agents/runs",
  order: 10,
  type: whole(1, 8, { zh: "个请求", en: "requests" }),
  normal: 2,
  name: { zh: "同时处理的请求", en: "Requests at the same time" },
  short: { zh: "同时处理", en: "At the same time" },
  what: { zh: "其余请求排队，轮到时自动开始。", en: "The others wait in line and begin by themselves." },
  words: [
    { zh: "并发 同时 排队 数量", en: "parallel concurrency queue" },
    { zh: "Agent 太占电脑", en: "agents slow down my computer" },
  ],
  says: {
    some: { zh: "这台设备同时处理 {<n> 个请求}。", en: "This device works on {<n|request|requests>} at once." },
  },
});

export const maxMinutes = setting({
  id: "agent.minutes",
  feature: "agent.limits",
  for: "person",
  level: "advanced",
  at: "agents/runs",
  order: 20,
  type: whole(1, crewLimits.maxTimeoutMinutes, { zh: "分钟", en: "minutes" }),
  normal: 60,
  name: { zh: "一次最长运行多久", en: "Longest run" },
  short: { zh: "一次最长", en: "Longest run" },
  what: { zh: "到时间后停下，已经做的保留，可以继续。", en: "Then it stops; what is done stays, and it can go on." },
  words: [
    { zh: "时间 限制 超时 运行多久", en: "time limit timeout duration" },
    { zh: "Agent 中途停了", en: "agent stopped halfway" },
  ],
  says: {
    some: { zh: "Agent 一次最多运行 {<n> 分钟}。", en: "An agent runs for at most {<n|minute|minutes>} at a time." },
  },
});

export const programPaths = setting({
  id: "agent.program-paths",
  feature: "agent.programs",
  for: "device",
  level: "advanced",
  when: { device: "computer" },
  at: "agents/runs",
  order: 40,
  type: list(text(400), crewLimits.maxProgramPaths),
  normal: [],
  name: { zh: "其他 Agent 程序的位置", en: "Where other agent programs are" },
  short: { zh: "其他 Agent 程序", en: "Other agent programs" },
  what: { zh: "只在 Orbit 找不到已经安装的程序时需要。", en: "Needed only where Orbit doesn't find an installed program." },
  words: [
    { zh: "Claude Codex Pi 路径 外部 Agent 命令行", en: "claude codex pi path outside agent command line" },
    { zh: "找不到 Claude Code 找不到 Codex", en: "claude code not found codex not found" },
  ],
  says: {
    none: { zh: "这台设备{自动查找}其他 Agent 程序。", en: "This device {finds other agent programs by itself}." },
    one: { zh: "这台设备为 {<first>} 指定了位置，其余自动查找。", en: "This device looks for {<first>} where I said and finds the others by itself." },
    some: { zh: "这台设备为 {<n> 个 Agent 程序}指定了位置，其余自动查找。", en: "This device looks for {<n> agent programs} where I said and finds the others by itself." },
  },
});

export const programsSettingsPart = settingsPart({
  id: "agent.programs",
  feature: "agent.programs",
  name: { zh: "其他 Agent 程序", en: "Other agent programs" },
  icon: "terminal",
  when: { device: "computer" },
});

export const swarmDialog = dialog({
  id: "agent.swarm",
  feature: "agent.swarm",
  name: { zh: "分工进度", en: "Swarm progress" },
  icon: "git-fork",
  size: "medium",
  input: shape({ request: key("request") }),
});

const programView = shape({
  kind: one(programKinds),
  agent: text(40),
  name: text(80),
  status: one(programStatuses),
  executable: orNull(text(600)),
  version: orNull(text(80)),
  protocol: one(programProtocols),
  bounds: one(programBounds),
  bounded: flag(),
  models: list(programModel, crewLimits.maxModels),
  why: orNull(text(400)),
  checkedAt: orNull(moment()),
});
export type ProgramSummary = Of<typeof programView>;

export const listPrograms = operation({
  id: "agent.list-programs",
  feature: "agent.programs",
  does: "read",
  agent: "may",
  name: { zh: "列出其他 Agent 程序", en: "List external agent programs" },
  what: {
    zh: "返回本机已发现的 Claude Code、Codex、Antigravity 和 Pi 状态；在手机或平板上说明仅电脑可运行并给出跨设备状态。",
    en: "Returns the status of Claude Code, Codex, Antigravity and Pi on this computer, or on phone and tablet explains that they run on your computer.",
  },
  input: shape({}),
  output: shape({
    canRunHere: flag(),
    note: orNull(wordsShape),
    programs: list(programView, 20),
  }),
  example: { input: {} },
});

export const scanPrograms = operation({
  id: "agent.scan-programs",
  feature: "agent.programs",
  does: "write",
  silent: true,
  agent: "never",
  uses: [processes],
  name: { zh: "检查本机 Agent 程序", en: "Check external agent programs" },
  what: {
    zh: "在电脑上用不产生费用的版本检查探测已安装的 Agent 程序；拒绝 Windows 的 .cmd/.bat 脚本。",
    en: "Probes installed agent programs on a computer with non-paid version checks, refusing Windows .cmd/.bat wrappers.",
  },
  input: shape({ kinds: maybe(list(one(programKinds), 4)) }),
  output: shape({ programs: list(programView, 20) }),
  writes: [writes(programs, { create: true, fields: ["kind", "agent", "name", "status", "executable", "version", "protocol", "bounds", "bounded", "models", "why", "checkedAt"] })],
  refuses: {
    "desktop-only": crewRefusals["desktop-only"],
    "not-trusted": crewRefusals["not-trusted"],
  },
  example: { input: {} },
});

export const startPart = operation({
  id: "agent.start-part",
  feature: "agent.swarm",
  does: "write",
  agent: "asks",
  name: { zh: "分出一个子任务", en: "Start a swarm part" },
  what: {
    zh: "从本人正在运行的请求里分出一个子任务交给自己的另一个 Agent，最多两层、同时四个、总共十二个。",
    en: "Hands one part of an active own-person request to another of your own agents, within 2 levels, 4 at once and 12 in all.",
  },
  input: shape({
    root: key("request", { zh: "顶层请求", en: "Root request" }),
    parent: key("request", { zh: "父级请求", en: "Parent request" }),
    agent: text(40, { zh: "交给哪个 Agent", en: "Which agent takes this part" }),
    title: text(200, { zh: "这一步做什么", en: "Short description of this part" }),
    prompt: text(60_000, { zh: "给子任务的指令", en: "Prompt for this part" }),
    model: maybe(orNull(text(200))),
    thinking: maybe(orNull(text(80))),
  }),
  output: shape({ part: key("part"), request: key("request"), depth: whole(1, crewLimits.maxDepth) }),
  writes: [writes(swarmParts, { create: true })],
  refuses: {
    "cross-person": crewRefusals["cross-person"],
    "depth-limit": crewRefusals["depth-limit"],
    "parts-limit": crewRefusals["parts-limit"],
    "at-once-limit": crewRefusals["at-once-limit"],
    "not-running": crewRefusals["not-running"],
    "program-missing": crewRefusals["program-missing"],
    unbounded: crewRefusals.unbounded,
    "not-trusted": crewRefusals["not-trusted"],
  },
  says: ({ agent, title }, language) =>
    language === "zh" ? `分派子任务给 ${agent}：${title}` : `Assign part to ${agent}: ${title}`,
  example: {
    input: {
      root: "request:k7m2q9xd4p",
      parent: "request:k7m2q9xd4p",
      agent: "claude",
      title: "Check open questions",
      prompt: "List the unresolved questions in this note.",
    },
  },
});

export const updatePart = operation({
  id: "agent.update-part",
  feature: "agent.progress",
  does: "write",
  silent: true,
  agent: "asks",
  name: { zh: "更新子任务进度", en: "Update swarm part progress" },
  what: {
    zh: "只由执行该子任务的运行记录当前活动、费用、结果或结束状态。",
    en: "Recorded only by the executing run for live activity, cost, result or final state.",
  },
  input: shape({
    part: key("part"),
    run: maybe(key("run")),
    state: maybe(one(partStates)),
    activity: maybe(text(crewLimits.maxActivity)),
    model: maybe(orNull(text(200))),
    thinking: maybe(orNull(text(80))),
    why: maybe(orNull(one(partReasons))),
    cost: maybe(costRecord),
    result: maybe(text(200_000)),
    endedAt: maybe(moment()),
  }),
  writes: [writes(swarmParts, { fields: ["run", "state", "activity", "model", "thinking", "why", "cost", "result", "endedAt"] })],
  refuses: { "not-running": crewRefusals["not-running"] },
  example: { input: { part: "part:k7m2q9xd4p", activity: "Reading note" } },
});

export const stopPart = operation({
  id: "agent.stop-part",
  feature: "agent.stop",
  does: "write",
  agent: "asks",
  name: { zh: "停止子任务", en: "Stop a swarm part" },
  what: {
    zh: "停止一个正在运行的子任务及其下级子任务；其余子任务继续。",
    en: "Stops one active swarm part and its children while other parts continue.",
  },
  input: shape({ part: key("part", { zh: "要停止的子任务", en: "Which part to stop" }) }),
  writes: [writes(swarmParts, { fields: ["state", "why", "endedAt"] })],
  refuses: {
    "not-trusted": crewRefusals["not-trusted"],
    "not-running": crewRefusals["not-running"],
  },
  says: (_, language) => language === "zh" ? "停止一个分工子任务" : "Stop one swarm part",
  example: { input: { part: "part:k7m2q9xd4p" } },
});

const partSummary = shape({
  part: key("part"),
  root: key("request"),
  parent: key("request"),
  request: key("request"),
  depth: whole(1, crewLimits.maxDepth),
  agent: text(40),
  title: text(200),
  model: orNull(text(200)),
  thinking: orNull(text(80)),
  state: one(partStates),
  activity: text(crewLimits.maxActivity),
  why: orNull(one(partReasons)),
  cost: orNull(costRecord),
  startedAt: moment(),
  endedAt: orNull(moment()),
});

export const listParts = operation({
  id: "agent.list-parts",
  feature: "agent.swarm",
  does: "read",
  agent: "may",
  name: { zh: "查看分工进度", en: "List swarm parts" },
  what: {
    zh: "列出一次请求的所有分工子任务、当前状态、正在做什么以及不重复计算的费用汇总。",
    en: "Lists every part of a request with its state, current activity and de-duplicated cost summary.",
  },
  input: shape({ root: key("request", { zh: "顶层请求", en: "Root request" }) }),
  output: shape({
    parts: list(partSummary, crewLimits.maxParts),
    active: whole(0, crewLimits.maxParts),
    totalCost: orNull(costRecord),
  }),
  example: { input: { root: "request:k7m2q9xd4p" } },
});

export interface ProgramChoiceSource {
  choices(agent: string): Promise<readonly ProgramModel[]>;
  watch?(changed: () => void): Stop;
}
export const programChoices = point<Record<never, never>, ProgramChoiceSource>({
  id: "agent.program-choices",
  feature: "agent.programs",
  name: { zh: "外部 Agent 可选的模型和思考档位", en: "Models and thinking levels of external agent programs" },
});

export interface HarnessCapabilities {
  readonly partials: boolean;
  readonly steering: boolean;
  readonly permissions: boolean;
  readonly resume: boolean;
  readonly orbitTools: boolean;
  readonly bounded: boolean;
  readonly cost: CostSource;
}

export interface HarnessLaunch {
  readonly kind: ProgramKind;
  readonly executable: string;
  readonly cwd: string;
  readonly request: RequestKey;
  readonly run: RunKey;
  readonly model: string | null;
  readonly thinking: string | null;
  readonly bounds: ProgramBound;
  readonly sessionRef?: string | undefined;
  readonly orbitDoor?: { readonly url: string; readonly secret: string } | undefined;
}

export type HarnessEvent =
  | { readonly kind: "accepted"; readonly seq: number; readonly replay: boolean; readonly sessionId: string }
  | { readonly kind: "draft"; readonly seq: number; readonly replay: boolean; readonly mode: "append" | "replace"; readonly text: string }
  | { readonly kind: "activity"; readonly seq: number; readonly replay: boolean; readonly line: string }
  | { readonly kind: "permission"; readonly seq: number; readonly replay: boolean; readonly id: string; readonly what: string; readonly options: readonly { readonly id: string; readonly label: string }[] }
  | { readonly kind: "usage"; readonly seq: number; readonly replay: boolean; readonly cost: CostRecord }
  | { readonly kind: "answer"; readonly seq: number; readonly replay: boolean; readonly text: string }
  | { readonly kind: "settled"; readonly seq: number; readonly replay: boolean; readonly stopReason: string }
  | { readonly kind: "failed"; readonly seq: number; readonly replay: boolean; readonly why: Why; readonly detail?: string | undefined }
  | { readonly kind: "disconnected"; readonly seq: number; readonly replay: boolean; readonly detail?: string | undefined };

export interface HarnessSession {
  readonly sessionId: string;
  readonly capabilities: HarnessCapabilities;
  readonly events: AsyncIterable<HarnessEvent>;
  submit(prompt: string, signal: AbortSignal): Promise<"started" | "queued" | "rejected">;
  decide?(permissionId: string, optionId: string | null): Promise<void>;
  cancel(): Promise<void>;
  close(): Promise<void>;
}

export interface HarnessAdapter {
  readonly protocol: ProgramProtocol;
  readonly kinds: readonly ProgramKind[];
  open(launch: HarnessLaunch, signal: AbortSignal): Promise<HarnessSession>;
}

export interface OrbitDoorOpener {
  open(run: Speaker, signal: AbortSignal): Promise<{ readonly url: string; readonly secret: string }>;
}

export const harnessAdapters = point<{ readonly protocol: ProgramProtocol; readonly kinds: readonly ProgramKind[] }, HarnessAdapter>({
  id: "agent.harness-adapters",
  feature: "agent.programs",
  name: { zh: "外部 Agent 协议适配器", en: "External agent protocol adapters" },
});

export const crewToBuild = {
  once: {
    collections: [programs],
    settings: [programPaths, atOnce, maxMinutes],
    operations: { listPrograms, scanPrograms },
    points: [programChoices, harnessAdapters],
  },
  acp: {},
  rpc: {},
  swarm: {
    collections: [swarmParts],
    operations: { listParts, startPart, stopPart, updatePart },
  },
  mention: {},
  views: {
    gives: [programsSettingsPart, swarmDialog],
  },
} as const satisfies Readonly<Record<string, Partial<Contract>>>;

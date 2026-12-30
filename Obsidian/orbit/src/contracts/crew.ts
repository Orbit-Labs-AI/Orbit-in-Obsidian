import {
  collection, dialog, flag, key, list, maybe, moment, number, one, operation, orNull, point, Refusal, setting, settingsPart, shape, text, whole, writes,
  type Key, type Look, type Of, type Rec, type Speaker, type Words,
} from "../kernel/index.ts";
import type { Handoff, RunKey, Terms } from "./agent.ts";
import { reasons, states, type Why } from "./agent-state.ts";
import type { Ask, RequestKey } from "./mention.ts";
import { processes } from "./services.ts";

export const crewLimits = {
  maxDepth: 2,
  maxAtOnce: 4,
  maxParts: 12,
  maxProgramPaths: 20,
  maxModels: 1_000,
  maxActivity: 240,
  maxOutputBytes: 8 * 1024 * 1024,
  maxTimeoutMinutes: 240,
} as const;


export const programKinds = {
  claude: { zh: "Claude Code", en: "Claude Code" },
  codex: { zh: "Codex", en: "Codex" },
  agy: { zh: "Antigravity", en: "Antigravity" },
  pi: { zh: "Pi", en: "Pi" },
} as const satisfies Record<string, Words>;
export type ProgramKind = keyof typeof programKinds;

export const programBounds = {
  "read-only": { zh: "仅读取并回答", en: "Read and answer only" },
  "orbit-tools": { zh: "仅通过 Orbit 操作修改", en: "Changes only through Orbit’s operations" },
  "unbounded-own": { zh: "按程序自己的权限（只为本人回答）", en: "By the program’s own permissions (answers only its own person)" },
} as const satisfies Record<string, Words>;
export type ProgramBound = keyof typeof programBounds;

/** The model of a program that follows its own settings. */
export const OWN_MODEL = "default";

/** All that a check asks of a program. It costs nothing and loads nothing that somebody has added to the program. */
export const probes = {
  version: ["--version"],
  models: ["--no-extensions", "--no-mcp", "--offline", "--list-models"],
} as const;

export const piPlans = {
  "openai-codex": "ChatGPT (Codex)",
  "github-copilot": "GitHub Copilot",
  "google-ai-ultra": "Google AI Ultra",
} as const;
export type PiPlan = keyof typeof piPlans;
export const piCompanies = {
  "openai-codex": "OpenAI",
  "github-copilot": "GitHub",
  "google-ai-ultra": "Google",
} as const satisfies Record<PiPlan, string>;
export const piProvider = (rawModel: string): string => {
  const slash = rawModel.indexOf("/");
  return slash > 0 ? rawModel.slice(0, slash) : "";
};
export const piCompany = (provider: string | null | undefined): string | null =>
  provider && Object.hasOwn(piCompanies, provider) ? piCompanies[provider as PiPlan] : null;
export const piReceives = (provider: string | null | undefined): Words => {
  const company = piCompany(provider);
  return company
    ? { zh: `${company}，经由 Pi`, en: `${company}, via Pi` }
    : { zh: "Pi 中所选模型的服务商", en: "the provider of the model that Pi uses" };
};
export const maxPiProfiles = 100;
const piSlot = whole(0, maxPiProfiles), piPlan = one(...Object.keys(piPlans) as PiPlan[]);
const piSelection = shape({ slot: piSlot, add: maybe(piPlan) });
export type PiSelection = Of<typeof piSelection>;
const piProfile = shape({ slot: piSlot, plans: list(piPlan, maxPiProfiles), ready: flag() });
export type PiProfile = Of<typeof piProfile>;
export const piFolder = (name: string) => /^~\/\.orbit-pi-[a-z0-9]{20}$/.test(name);
export const piCheck = (provider: PiPlan) => ["auth", "check", "--provider", provider, "--json", "--no-refresh"] as const;
export const isPiCheck = (args: readonly string[]) => {
  const provider = args[5];
  if (args[0] !== "--agent-dir" || !piFolder(args[1] ?? "") || !provider || !Object.hasOwn(piPlans, provider)) return false;
  const expected = piCheck(provider as PiPlan);
  return args.length === expected.length + 2 && expected.every((word, index) => args[index + 2] === word);
};

export const programStatuses = {
  unchecked: { zh: "还没有检查", en: "Not checked yet" },
  ready: { zh: "已安装", en: "Installed" },
  missing: { zh: "没有找到", en: "Not found" },
  "refused-wrapper": { zh: "只找到启动脚本", en: "Only a launcher script found" },
  failed: { zh: "没有正常回应检查", en: "Didn’t answer the check" },
} as const satisfies Record<string, Words>;
export type ProgramStatus = keyof typeof programStatuses;

/** Orbit never looks for a sign-in. It knows only what the program said when it was last asked. */
export const signIns = {
  unknown: { zh: "还不知道是否已登录", en: "Not known yet" },
  in: { zh: "已登录", en: "Signed in" },
  out: { zh: "没有登录", en: "Not signed in" },
} as const satisfies Record<string, Words>;
export type SignIn = keyof typeof signIns;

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
  unbounded: {
    zh: "这个程序的权限无法限制在 Orbit 操作内，因此只为本人只读回答，不能替他人执行。",
    en: "This program’s own permissions cannot be limited to Orbit’s operations, so it only answers for its own person.",
  },
  "cross-person": {
    zh: "来自他人的请求不能拆成多个 Swarm 子任务。",
    en: "A request from another person cannot be split into multiple Swarm subtasks.",
  },
  "depth-limit": {
    zh: "Swarm 最多嵌套两层，不能继续向下拆分。",
    en: "Swarm subtasks can be nested at most two levels deep and cannot be split further.",
  },
  "parts-limit": {
    zh: "同一次请求最多拆分为 12 个子任务。",
    en: "One request can be split into at most 12 subtasks.",
  },
  "at-once-limit": {
    zh: "同时运行的子任务已达上限，请等待其中一个结束。",
    en: "The maximum number of concurrently running subtasks is reached; wait for one to finish.",
  },
  "not-running": {
    zh: "只有正在运行中的请求才能拆分或停止子任务。",
    en: "Only an active run can start or stop a subtask.",
  },
  "program-missing": {
    zh: "这台电脑上没有找到对应的 Agent 程序。",
    en: "This agent program was not found on this computer.",
  },
  "not-connected": {
    zh: "请先检查这个程序，再连接它。",
    en: "Check this program first, then connect it.",
  },
  "notice-changed": {
    zh: "说明刚刚已更改，请重新阅读。",
    en: "The description has just changed. Please read it again.",
  },
  "not-trusted": {
    zh: "只有这台设备的本人可以管理其他 Agent 程序或停止 Swarm 子任务。",
    en: "Only the person using this device can manage external agent programs or stop Swarm subtasks.",
  },
  model: {
    zh: "这个程序现在没有这个模型或思考档位，请换一个。",
    en: "This program doesn’t offer this model or thinking level now. Choose another.",
  },
  secret: {
    zh: "这段文字里可能有密钥或登录凭据，不能交给 Swarm 子任务。",
    en: "This text may hold a key or sign-in credential, so it can’t be handed to a Swarm part.",
  },
} as const satisfies Record<string, Words>;
export type CrewRefusal = keyof typeof crewRefusals;
export const crewCannot = (code: CrewRefusal, says: Words = crewRefusals[code]): Refusal => new Refusal(code, says);

const wordsShape = shape({ zh: text(1_000), en: text(1_000) });

export const programModel = shape({
  model: text(200),
  name: text(120),
  levels: list(text(40), 16),
  blocked: orNull(wordsShape),
  sees: maybe(flag({ zh: "能否读图片", en: "Whether it reads pictures" })),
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
    status: one(programStatuses),
    executable: maybe(text(600)),
    version: maybe(text(80)),
    models: list(programModel, crewLimits.maxModels),
    why: maybe(wordsShape),
    place: maybe(text(400)),
    checkedAt: text(40),
    agreed: maybe(text(80)),
    pi: maybe(piProfile),
  },
});
export type ProgramRow = Rec<typeof programs>;

export const swarmParts = collection({
  id: "agent.parts",
  feature: "agent.swarm",
  name: { zh: "Swarm 子任务", en: "Swarm subtasks" },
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
    prompt: text(60_000),
    name: maybe(text(80)),
    place: maybe(text(80)),
    model: maybe(text(200)),
    thinking: maybe(text(80)),
    state: one(states),
    activity: text(crewLimits.maxActivity),
    why: maybe(one(reasons)),
    cost: maybe(costRecord),
    result: maybe(text(200_000)),
    session: text(80),
    startedAt: text(40),
    endedAt: maybe(text(40)),
  },
  quiet: ["activity", "cost", "result", "prompt"],
});
export type SwarmPartRow = Rec<typeof swarmParts>;
export type PartKey = KeyOfPart;
type KeyOfPart = SwarmPartRow["part"];

export const atOnce = setting({
  id: "agent.at-once",
  agent: "asks",
  feature: "agent.limits",
  for: "device",
  level: "advanced",
  at: "agents/runs",
  order: 10,
  type: whole(1, 8, { zh: "个子任务", en: "subtasks" }),
  normal: 2,
  name: { zh: "并行 Swarm 子任务", en: "Parallel Swarm subtasks" },
  short: { zh: "并行子任务", en: "Parallel subtasks" },
  what: { zh: "每个请求同时最多运行这么多个 Swarm 子任务；这台设备上所有请求合计最多四个。", en: "Each request runs at most this many Swarm subtasks at once; on this device all requests together run at most four." },
  words: [
    { zh: "并发 同时 排队 数量", en: "parallel concurrency queue" },
    { zh: "Agent 太占电脑", en: "agents slow down my computer" },
  ],
  says: {
    some: { zh: "这台设备上每个请求同时最多运行 {<n> 个 Swarm 子任务}。", en: "On this device each request runs up to {<n|subtask|subtasks>} at once." },
  },
});

export const dailyRemote = setting({
  id: "agent.daily-remote", feature: "agent.limits", agent: "asks", for: "device", level: "advanced", at: "agents/runs", order: 15,
  when: { workspace: "team" },
  type: whole(0, 1_000, { zh: "个请求", en: "requests" }), normal: 20,
  name: {zh: "每天可接收的异地请求数",en: "Daily remote requests"}, short: {zh: "每天的请求",en: "Daily requests"},
  what: {
    zh: "这台设备每天自动回复的异地请求数，按本地时间在午夜重置，不计你自己的其他设备。设为 0 时，每条来自他人的请求都要等你确认才会回复。",
    en: "The daily limit on automatic replies resets at local midnight on this device. Your own devices don’t count. At 0, each request from someone else needs your approval.",
  },
  words: [{zh: "每天 上限 次数 异地 远程",en: "daily limit remote requests"}],
  says: {
    none: { zh: "这台设备收到他人的请求时，{每条都要你确认}才会回复。", en: "This device {waits for your approval} before answering each request from someone else." },
    some: { zh: "这台设备每天最多自动回复他人的 {<n> 个异地请求}。", en: "This device automatically answers up to {<n|request|requests>} per day from other people." },
  },
});

export const maxMinutes = setting({
  id: "agent.minutes",
  agent: "asks",
  feature: "agent.limits",
  for: "person",
  level: "advanced",
  at: "agents/runs",
  order: 20,
  type: whole(1, crewLimits.maxTimeoutMinutes, { zh: "分钟", en: "minutes" }),
  normal: 60,
  name: { zh: "单次运行时长上限", en: "Longest run" },
  short: { zh: "一次最长", en: "Longest run" },
  what: { zh: "设置 Agent 单次运行的最长时间。到时停止，已完成的内容保留，可以继续运行。", en: "Sets the longest time of a single run. The agent then stops; what is done stays, and the run can be continued." },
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
  agent: "asks",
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
  what: { zh: "指定 Agent 程序的完整路径，仅在 Orbit 找不到已安装的程序时需要填写。", en: "Gives the full path of agent programs. It is needed only where Orbit doesn't find an installed program." },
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
});

export const swarmDialog = dialog({
  id: "agent.swarm",
  feature: "agent.swarm",
  name: { zh: "Swarm 进度", en: "Swarm progress" },
  icon: "git-fork",
  size: "medium",
  input: shape({ request: key("request") }),
});

/** `says` is one true sentence about now, and `act` the one thing that leads on from there. `provider` is empty where the program itself lets him choose one. */
const programView = shape({
  kind: one(programKinds),
  agent: text(40),
  name: text(80),
  provider: orNull(text(80)),
  status: one(programStatuses),
  connected: flag(),
  signIn: one(signIns),
  says: wordsShape,
  act: orNull(one(["check", "choose"])),
  notice: shape({ id: text(80), says: wordsShape }),
  bounds: one(programBounds),
  executable: orNull(text(600)),
  version: orNull(text(80)),
  models: list(programModel, crewLimits.maxModels),
  why: orNull(wordsShape),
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
    zh: "说明 Claude Code、Codex、Antigravity 和 Pi 在这台电脑上是否已安装、已连接，以及连接前要读的说明；在手机和平板上说明它们在电脑上运行。",
    en: "Says for Claude Code, Codex, Antigravity and Pi whether each is installed and connected on this computer, with the notice to read before connecting. On a phone or tablet it says that they run on a computer.",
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
    zh: "本人点按后，在这台电脑上检查程序版本、模型列表和所选 Pi 账号的本地登录状态，不刷新登录信息，不提问。",
    en: "Checks versions, model lists and the selected Pi profile’s local sign-in status on a person’s press, without refreshing credentials or asking a question.",
  },
  input: shape({ kinds: maybe(list(one(programKinds), 4)), pi: maybe(piSelection) }),
  output: shape({ programs: list(programView, 20) }),
  writes: [writes(programs, { create: true, fields: ["status", "executable", "version", "models", "why", "place", "checkedAt", "agreed", "pi"] })],
  example: { input: {} },
});

export const connectProgram = operation({
  id: "agent.connect-program",
  feature: "agent.programs",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "连接 Agent 程序", en: "Connect an agent program" },
  what: {
    zh: "本人读过说明后，同意在这台电脑上把自己的问题交给这个程序。说明有变化时会再问一次。",
    en: "After reading the notice, the person agrees that his questions go to this program on this computer. A changed notice asks again.",
  },
  input: shape({ kind: one(programKinds), notice: text(80, { zh: "所读说明的编号", en: "Number of the notice that was read" }) }),
  writes: [writes(programs, { fields: ["agreed"] })],
  refuses: {
    "not-connected": crewRefusals["not-connected"],
    "notice-changed": crewRefusals["notice-changed"],
  },
});

export const disconnectProgram = operation({
  id: "agent.disconnect-program",
  feature: "agent.programs",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "断开 Agent 程序", en: "Disconnect an agent program" },
  what: {
    zh: "从现在起不再把问题交给这个程序，正在进行的回答也会停止。",
    en: "From now on no question goes to this program, and an answer it is working on stops.",
  },
  input: shape({ kind: one(programKinds) }),
  writes: [writes(programs, { fields: ["agreed"] })],
  example: { input: { kind: "claude" } },
});

export const noteModels = operation({
  id: "agent.note-models",
  feature: "agent.programs",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "记下程序提供的模型", en: "Note the models that a program offers" },
  what: {
    zh: "只由提问的运行自己记录：程序在回答之前列出的模型和思考档位，供下次选择。",
    en: "Recorded only by the run that asks: the models and thinking levels that the program named before it answered, to choose from next time.",
  },
  input: shape({ run: key("run"), kind: one(programKinds), models: list(programModel, crewLimits.maxModels) }),
  writes: [writes(programs, { fields: ["models"] })],
  refuses: { over: { zh: "请求已撤回或已过期", en: "The request was withdrawn or its time has passed" } },
});

export const askProgram = operation({
  id: "agent.ask-program",
  feature: "agent.programs",
  does: "reach",
  agent: "may",
  uses: [processes],
  name: { zh: "把问题交给 Agent 程序", en: "Hand a question to an agent program" },
  what: {
    zh: "只由处理请求的运行自己调用：把本人确认过的问题和要读的内容交给他连接的程序，每次运行只交一次。",
    en: "Called only by the run that works on a request: hands the confirmed question and what is read for it to the program he has connected, once for each run.",
  },
  input: shape({ request: key("request"), run: key("run") }),
  says: (_, language) => language === "zh" ? "把问题交给 Agent 程序" : "Hand the question to an agent program",
  refuses: { over: { zh: "请求已撤回或已过期", en: "The request was withdrawn or its time has passed" } },
});

export const startPart = operation({
  id: "agent.start-part",
  feature: "agent.swarm",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "分出 Swarm 子任务", en: "Start a Swarm subtask" },
  what: {
    zh: "从本人正在运行的请求里分出一个子任务交给自己的另一个 Agent，最多 2 层、同时 4 个、总共 12 个。",
    en: "Hands one subtask from your own active request to another of your own agents, with at most 2 levels, 4 running at once and 12 in total.",
  },
  input: shape({
    root: key("request", { zh: "顶层请求", en: "Root request" }),
    parent: key("request", { zh: "父级请求", en: "Parent request" }),
    agent: text(40, { zh: "交给哪个 Agent", en: "Which agent takes this part" }),
    title: text(200, { zh: "这一步做什么", en: "Short description of this part" }),
    prompt: text(60_000, { zh: "给子任务的指令", en: "Prompt for this part" }),
    name: maybe(text(80, { zh: "子任务的名字；用同一个名字再问一次，得到的是同一个子任务", en: "A name for this part; asking again with the same name gives the same part back" })),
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
    "not-connected": crewRefusals["not-connected"],
    unbounded: crewRefusals.unbounded,
    "not-trusted": crewRefusals["not-trusted"],
    model: crewRefusals.model,
    secret: crewRefusals.secret,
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

export type Assignment = Omit<Of<typeof startPart.input>, "root" | "parent" | "name">;
export interface Branch {
  start(input: Assignment, key: string): Promise<Of<typeof startPart.output>>;
}
export interface Crew extends Branch {
  join(text: string): Promise<string>;
}
export interface PartPlace { readonly shared: boolean }
export interface PartWork extends Branch, Assignment {
  readonly root: RequestKey;
  readonly request: RequestKey;
  readonly run: RunKey;
  readonly depth: number;
  readonly place: PartPlace;
  readonly signal: AbortSignal;
  progress(activity: string, cost?: CostRecord): Promise<void>;
}
export interface PartWorker {
  readonly owner: string;
  permits(input: Assignment, at: PartPlace): boolean;
  work(part: PartWork): Promise<{ readonly text: string; readonly cost?: CostRecord }>;
}

export const updatePart = operation({
  id: "agent.update-part",
  feature: "agent.progress",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "更新 Swarm 子任务进度", en: "Update Swarm subtask progress" },
  what: {
    zh: "只由执行该子任务的运行记录当前活动、费用、结果或结束状态。",
    en: "Only the run executing this subtask records its live activity, cost, result or final state.",
  },
  input: shape({
    part: key("part"),
    run: maybe(key("run")),
    state: maybe(one(states)),
    activity: maybe(text(crewLimits.maxActivity)),
    model: maybe(orNull(text(200))),
    thinking: maybe(orNull(text(80))),
    why: maybe(orNull(one(reasons))),
    cost: maybe(costRecord),
    result: maybe(text(200_000)),
    endedAt: maybe(moment()),
  }),
  writes: [writes(swarmParts, { fields: ["run", "state", "activity", "model", "thinking", "why", "cost", "result", "endedAt", "title", "prompt"] })],
  refuses: { "not-running": crewRefusals["not-running"] },
  example: { input: { part: "part:k7m2q9xd4p", activity: "Reading note" } },
});

export const stopPart = operation({
  id: "agent.stop-part",
  feature: "agent.stop",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "停止 Swarm 子任务", en: "Stop a Swarm subtask" },
  what: {
    zh: "停止一个正在运行的子任务及其下级子任务；其余子任务继续。",
    en: "Stops one active Swarm subtask and its child subtasks while other subtasks continue.",
  },
  input: shape({ part: key("part", { zh: "要停止的子任务", en: "Which subtask to stop" }) }),
  writes: [writes(swarmParts, { fields: ["state", "why", "endedAt", "prompt"] })],
  refuses: {
    "not-trusted": crewRefusals["not-trusted"],
    "not-running": crewRefusals["not-running"],
  },
  says: (_, language) => language === "zh" ? "停止一个 Swarm 子任务" : "Stop one Swarm subtask",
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
  state: one(states),
  activity: text(crewLimits.maxActivity),
  why: orNull(one(reasons)),
  cost: orNull(costRecord),
  startedAt: moment(),
  endedAt: orNull(moment()),
});

export const listParts = operation({
  id: "agent.list-parts",
  feature: "agent.swarm",
  does: "read",
  agent: "may",
  name: { zh: "列出 Swarm 子任务", en: "List Swarm subtasks" },
  what: {
    zh: "列出一次请求的所有 Swarm 子任务、当前状态、正在做什么以及不重复计算的费用汇总。",
    en: "Lists every Swarm subtask of a request with its state, current activity and deduplicated cost summary.",
  },
  input: shape({ root: key("request", { zh: "顶层请求", en: "Root request" }) }),
  output: shape({
    parts: list(partSummary, crewLimits.maxParts),
    active: whole(0, crewLimits.maxParts),
    totalCost: orNull(costRecord),
  }),
  example: { input: { root: "request:k7m2q9xd4p" } },
});

/** The programs of this computer as they stand now, for a module that has to answer at once; none where they can't run. Whoever asks declares that it reads `programs` and `requests`, so that its own answer follows them. */
export interface ProgramsHere { list(seen: Pick<Look, "get" | "all">): readonly ProgramSummary[] }
export const programsHere = point<Record<never, never>, ProgramsHere>({
  id: "agent.programs-here", feature: "agent.programs", name: { zh: "这台电脑上的 Agent 程序", en: "Agent programs on this computer" }, eager: true,
});

const ofPi = /^pi-(\d{1,3})\/(.+)$/;
/** A model as one sign-in of the person's own Pi offers it to AlphainO: `pi-1/openai-codex/gpt-6.2`. What stands before the first slash is the sign-in, so the same model elsewhere is another choice. */
export const piModel = (slot: number, model: string): string => `pi-${slot}/${model}`;
export function piModelOf(name: string | null | undefined): { readonly slot: number; readonly model: string } | null {
  const [, slot, model] = ofPi.exec(name ?? "") ?? [];
  return slot && model ? { slot: Number(slot), model } : null;
}

/** One sign-in of the person's own Pi. `blocked` says why it can't answer now, and then it has no models. */
export interface PiAccount {
  readonly slot: number;
  readonly provider: string;
  readonly account: Key<"account">;
  readonly label: string;
  readonly receives: Words;
  readonly notice: Words;
  readonly models: readonly ProgramModel[];
  readonly blocked: { readonly why: string; readonly says: Words } | null;
}
export interface PiTool { readonly name: string; readonly description: string; readonly parameters: Readonly<Record<string, unknown>> }
export interface PiPicture { readonly data: string; readonly mimeType: string }
export interface PiCall { readonly name: string; readonly input: Readonly<Record<string, unknown>> }
/** What Pi gets instead of a door: the tools of the agent that asks. Each call comes back to it, and Pi waits for as long as that takes. */
export interface PiTools {
  readonly offered: readonly PiTool[];
  invoke(call: PiCall, signal: AbortSignal): Promise<{ readonly text: string; readonly isError: boolean } | { readonly why: Why }>;
}
/** `question` is asked when Pi is ready to take it, so that nothing leaves that was withdrawn while Pi started. */
export interface PiErrand {
  readonly handoff: Handoff;
  readonly says: string;
  readonly tools: PiTools | null;
  readonly pictures?: number;
  may(me: Speaker): boolean;
  question(): Promise<{ readonly text: string; readonly pictures?: readonly PiPicture[] } | { readonly why: Why }>;
  say(whole: string): void;
}
/** The way by which AlphainO answers with a sign-in that only the person's own Pi holds. It serves his own questions on his own computer and nobody else's. */
export interface OwnPi {
  /** Why no Pi can answer on this device (such as on a phone), or null. */
  readonly blocked: Words | null;
  accounts(seen: Pick<Look, "get" | "all">): readonly PiAccount[];
  /** Why a chosen Pi model can't answer now, or null when it can. */
  whyNot(seen: Pick<Look, "get" | "all">, wanted: { readonly model: string; readonly level?: string | null | undefined; readonly pictures?: number | undefined }): { readonly why: string; readonly says: Words } | null;
  terms(ask: Ask, wish: { readonly model: string; readonly thinking: string | null }, remote?: boolean): Terms;
  answer(errand: PiErrand): Promise<{ readonly text: string } | { readonly why: Why }>;
}
export const ownPi = point<Record<never, never>, OwnPi>({
  id: "agent.own-pi", feature: "agent.programs", name: { zh: "用自己在 Pi 中的登录回答", en: "Answering with one’s own sign-in in Pi" }, eager: true,
});

import {
  agentEntry, collection, contract, digest, flag, give, json, key, list, maybe, moment, one, operation, orNull, point, Refusal, setting, settingsPart, shape, signal, text, writes,
  whole, type AnyOperation, type By, type Draw, type Gesture, type Json, type Key, type Look, type Of, type Rec, type Speaker, type Stop, type Watch, type Words,
} from "../kernel/index.ts";
import { happened } from "./activity.ts";
import { atOnce, dailyRemote, listParts, startPart, stopPart, swarmParts, updatePart, type Crew, type PartWorker } from "./crew.ts";
import { answerGift, answering, answers, confirmAnswer, dropAnswer, keepAnswer, placeAnswer, viewAnswer } from "./answer.ts";
import { askProgram, connectProgram, costRecord, disconnectProgram, listPrograms, maxMinutes, noteModels, programKinds, programPaths, programs, programsHere, programsSettingsPart, scanPrograms, swarmDialog, type CostRecord } from "./crew.ts";
import { counted, units, type Metric } from "./metrics.ts";
import { below, comments, threads, visibleComment, visibleThread, type CommentKey, type ThreadKey } from "./comment.ts";
import { messages } from "./message-records.ts";
import { tasks } from "./task.ts";
import type { Reader } from "./context.ts";
import { parts } from "./detail.ts";
import { eraseCopies, type EraseCopyData, type EraseCopyScrubber } from "./erase.ts";
import { asked, digestOf, isWhole, stops, type Ask, type CannotAsk, type Handle, type NewRequest, type RequestKey, type Requests, type Stopped } from "./ask.ts";

export const BUILT_IN = "alphaino";
export const canDeliver = (agent: string, mine: boolean): boolean => agent === BUILT_IN || mine && Object.hasOwn(programKinds, agent);

const item = text<Key>(400);
const replies = whole(0, 1_000_000);
const terms = shape({
  model: text(400),
  thinking: orNull(text(80)),
  account: text(400),
  destination: text(400),
  seal: text(400),
});
export type Terms = Of<typeof terms>;

export const refusals = {
  "not-trusted": { zh: "这台设备没有确认这个请求", en: "This device hasn’t authorized the request" },
  "no-home": { zh: "这台设备上没有这个 Agent", en: "This agent isn’t on this device" },
  unavailable: { zh: "Agent 现在无法在这里工作，没有向它发出任何内容", en: "The agent can’t work here now; nothing was sent to it" },
  limit: { zh: "等候的请求已满，或额度已用完", en: "The queue is full or the limit is reached" },
  "day-limit": { zh: "{person} 的这台设备今天接收的请求已满，本地零点后再试。", en: "{person}'s device has taken its requests for today; try after local midnight." },
  over: { zh: "请求已撤回或已过期", en: "The request was withdrawn or its time has passed" },
  reused: { zh: "这个请求已经交给 Agent，内容不能再改", en: "The agent already has this request; it can’t be changed" },
  "too-long": { zh: "内容太长，Agent 无法处理", en: "This is too long for the agent" },
  rule: { zh: "你的设置不允许这样请求", en: "Your settings don’t allow this request" },
} as const satisfies Partial<Record<CannotAsk, Words>>;
export const cannot = (code: keyof typeof refusals, says: Words = refusals[code]): Refusal => new Refusal(code, says, { cannot: code });

const other = {
  no: { zh: "你选择了返回，没有发给 Agent", en: "You went back; nothing was sent to the agent" },
  closed: { zh: "窗口已关闭，没有发给 Agent", en: "The window was closed; nothing was sent to the agent" },
};

export function whyNot(why: string, { dropped = [], says }: Pick<Stopped, "dropped" | "says"> = {}): Words {
  if (says) return says;
  const said = { ...stops, ...refusals, ...other }[why as Stopped["stopped"] & keyof typeof stops] ?? stops.unusable, names = [...new Set(dropped.map(({ text }) => text))];
  return { zh: said.zh.replace("{names}", names.join("、")), en: said.en.replace("{names}", names.join(", ")) };
}

export const states = {
  waiting: { zh: "排队中", en: "Waiting in line" },
  working: { zh: "处理中", en: "Working" },
  publishing: { zh: "正在写入回答", en: "Writing the answer" },
  answered: { zh: "已答复", en: "Answered" },
  failed: { zh: "没有完成", en: "Not finished" },
  stopped: { zh: "已停止", en: "Stopped" },
} as const satisfies Record<string, Words>;
export type State = keyof typeof states;
export const isActive = (state: State): boolean => state === "waiting" || state === "working" || state === "publishing";

export const reasons = {
  unsent: { zh: "等待时 Orbit 已关闭，没有发送", en: "Orbit closed while this question was waiting. Nothing was sent." },
  expired: { zh: "请求在开始处理之前已经过期，没有发出任何内容", en: "The request expired before it started; nothing was sent" },
  interrupted: { zh: "Orbit 或 Agent 在处理途中关闭，没有写入回答。请再问一次。", en: "Orbit or the agent closed while it was working; no answer was written. Ask again." },
  unclear: { zh: "写入回答时中断，请先查看原处再决定是否重新请求", en: "It broke off while the answer was being written; look at the place before you ask again" },
  unavailable: { zh: "Agent 没能完成回答，请再问一次。", en: "The agent couldn’t finish. Ask again." },
  limit: { zh: "Agent 本月的费用已达到你设的上限，请下个月再问。", en: "You’ve reached your monthly spending limit for the agent. Ask again next month." },
  provider: { zh: "模型服务暂时不再接受请求，可以稍后再问", en: "The model provider takes no more questions at the moment; you can ask again later" },
  "rate-limit": { zh: "服务商限制了请求频率，请稍后再问。", en: "The provider is limiting requests. Ask again later." },
  payment: { zh: "服务商要求付费，请查看账号余额。", en: "The provider requires payment. Check your account credit." },
  service: { zh: "模型服务出错，请稍后再问。", en: "The model service returned an error. Ask again later." },
  denied: { zh: "服务商拒绝访问，请检查账号是否有权使用这个模型。", en: "The provider denied access. Check whether your account can use this model." },
  refused: { zh: "服务商拒绝了这个请求，请换个问法。", en: "The provider declined this request. Rephrase your question." },
  "key-refused": { zh: "服务商不接受这个密钥，请更换账号的 API 密钥。", en: "The provider didn’t accept the API key. Replace it in the account settings." },
  account: { zh: "当前没有可用的模型账号，请检查账号设置。", en: "No model account is ready. Check your account settings." },
  gone: { zh: "所选模型不可用，请换一个模型。", en: "This model isn’t available. Choose another model." },
  "no-choice": { zh: "还没选择模型，请先选一个模型。", en: "No model is selected. Choose one for this question." },
  level: { zh: "当前的思考档位不可用，请选一个模型支持的档位。", en: "The thinking level isn’t available. Choose a level this model supports." },
  longest: { zh: "回答长度上限不适合这个模型，请调整「一次回答最长」。", en: "The answer limit doesn’t fit this model. Adjust Longest answer." },
  "too-large": { zh: "请求过大，请缩短问题。", en: "The request is too large. Shorten your question." },
  pictures: { zh: "模型无法处理这些图片，请去掉图片再问。", en: "The model can’t use these images. Ask without them." },
  "net-off": { zh: "网络访问已关闭，问题未发出。请开启网络访问。", en: "Network access is switched off. The question wasn’t sent. Turn on network access." },
  offline: { zh: "设备离线，问题未发出。请重新联网。", en: "This device is offline. The question wasn’t sent. Reconnect to the internet." },
  unreachable: { zh: "连不上模型服务，问题未发出。请检查网络连接。", en: "The model service couldn’t be reached. The question was not sent. Check your connection." },
  "stream-cut": { zh: "回答中断了，请再问一次。", en: "The answer was interrupted. Ask again." },
  busy: { zh: "另一个请求正在处理，这个没有开始", en: "Another request was being worked on, so this one didn’t begin" },
  model: { zh: "没有收到回答，请再问一次。", en: "No answer came back from the model. Ask again." },
  steps: { zh: "达到步数上限", en: "It reached the number of steps one run may take" },
  time: { zh: "超过时间上限", en: "It took longer than one run may take" },
  changed: { zh: "提问之后，条件、问题或所问的原文有变化，或 Agent 已不能读取，没有再发出任何内容", en: "The terms, the question or its passage changed, or the agent may no longer read them; nothing more was sent" },
  rule: { zh: "有规则不允许把这个问题发给模型，此后没有再发出任何内容", en: "A rule doesn’t allow this question to go to a model; nothing was sent after that" },
  cut: { zh: "回答达到了长度上限，请让模型简短回答。", en: "The answer reached its length limit. Ask for a shorter answer." },
  "no-answer": { zh: "Agent 没有给出回答，请换个问法。", en: "The agent gave no answer. Rephrase your question." },
  "not-placed": { zh: "回答没有写入原处", en: "The answer couldn’t be written in its place" },
  "signed-out": { zh: "这个程序还没有登录。请打开它登录，再问一次。", en: "This program isn’t signed in. Open it and sign in, then ask again." },
  program: { zh: "这个程序没能启动，或中途出错退出。请先确认它本身能正常使用，再问一次。", en: "This program didn’t start or stopped with an error. Check that it works on its own, then ask again." },
  tools: { zh: "这个程序没有按要求关闭自己的工具，Orbit 停止了它，没有采用它的回答。", en: "This program kept its own tools switched on, so Orbit stopped it and used none of its answer." },
} as const satisfies Record<string, Words>;
export type Why = keyof typeof reasons;

export const requests = collection({
  id: "agent.requests",
  feature: "agent.progress",
  name: { zh: "给 Agent 的请求", en: "Requests to the agent" },
  place: "device",
  key: { request: key("request") },
  fields: {
    agent: maybe(text(40)),
    state: one(states),
    why: maybe(one(reasons)),
    on: list(item, 1_000),
    to: maybe(shape({ answer: one(["reply", "below", "instead"]), place: maybe(text(4_000)), seen: maybe(text(80)), was: maybe(text(80)) })),
    digest: text(80),
    until: text(40),
    terms: maybe(terms),
    session: text(80),
    from: maybe(shape({ person: text(80), device: text(64), key: text(60), letter: text(80) })),
    run: maybe(key("run")),
    answer: maybe(item),
    unread: maybe(replies),
    cost: maybe(costRecord),
    attempt: maybe(whole(0, 1_000)),
    hadStep: maybe(flag()),
  },
});
export type RequestRow = Rec<typeof requests>;
export type RunKey = Key<"run">;
export interface VerifiedPlace { readonly version: string; readonly words: string }
const handleOf = (k: Key): Handle => ({ on: k.startsWith("file:") ? { to: "file", file: k as Key<"file"> } : { to: "item", item: k }, seen: null, words: null, why: "here" });
export function targetOf({ answer, about: [first] }: Ask): NonNullable<RequestRow["to"]> {
  return {
    answer,
    ...first.on.to === "place" && {
      place: first.on.place,
      ...first.seen && { seen: first.seen },
      ...first.words !== null && { was: digest(first.words.trim()) },
    },
  };
}
export function resumePlace(row: Pick<RequestRow, "request" | "on" | "to">): string | undefined {
  const head = row.on[0] ?? row.request, dest = row.to;
  return dest?.place ?? (dest && dest.answer !== "reply" && head.startsWith("file:") ? head : undefined);
}
export function resumeAsk(row: RequestRow, me: string, question: string, look: Pick<Look, "get" | "all">, verified?: VerifiedPlace): Ask {
  const keys = row.on.length ? row.on : [row.request], head = keys[0]!, dest = row.to;
  const drifted = () => new Refusal("changed", resumeRequest.refuses.changed);
  if (!dest && head.startsWith("file:")) throw drifted();
  const answer = dest?.answer ?? "reply";
  if (dest?.place) {
    if (!verified || dest.was && digest(verified.words.trim()) !== dest.was) throw drifted();
  } else if (answer !== "reply" && head.startsWith("file:")) {
    if (!verified) throw drifted();
  } else if (head.startsWith("thread:") && !visibleThread(look, head as ThreadKey) || head.startsWith("comment:") && !visibleComment(look, head as CommentKey)?.thread) {
    throw drifted();
  }
  const first: Handle = dest?.place
    ? { on: { to: "place", place: dest.place }, seen: verified!.version, words: verified!.words, why: "here" }
    : handleOf(head);
  const base: Ask = {
    request: row.request, digest: "", asker: me,
    to: { to: "agent", person: me, agent: row.agent ?? BUILT_IN },
    words: question.trim(), names: [],
    about: [first, ...keys.slice(1).map(handleOf)],
    wish: { model: row.terms?.model ?? null, thinking: row.terms?.thinking ?? null },
    answer,
  };
  return { ...base, digest: digestOf(base) };
}

export const tryAgain = setting({
  id: "agent.try-again",
  feature: "agent.go-on",
  for: "person",
  level: "advanced",
  agent: "asks",
  at: "agents/runs",
  order: 30,
  type: flag(),
  normal: false,
  name: { zh: "中断后自动再试", en: "Try again after an interruption" },
  short: { zh: "中断后自动再试", en: "Try again after a break" },
  what: { zh: "运行中断后自动重试。重试可能产生额外的模型请求，因此默认关闭。", en: "Tries again by itself after an interruption. This may cost another request to the model, so it is off by default." },
  says: {
    on: { zh: "请求中断后，Orbit {自动再试一次}。", en: "When a request breaks off, Orbit {tries once more by itself}." },
    off: { zh: "请求中断后，Orbit {等我重新开始}。", en: "When a request breaks off, Orbit {waits until I start it again}." },
  },
  words: [
    { zh: "重试 中断 恢复 继续", en: "retry interrupted resume" },
    { zh: "请求中断了没有继续", en: "request broke off" },
  ],
});

export const createRequest = operation({
  id: "agent.create-request",
  feature: "agent.request",
  does: "write",
  silent: true,
  shown: true,
  agent: "never",
  name: { zh: "请求 Agent", en: "Ask the agent" },
  what: { zh: "把一个完整的请求交给这台设备上自带的 Agent；先试运行看清条件，再由本人点击确认。", en: "Hands one whole request to the built-in agent on this device: a dry run shows the terms, then the person’s own click sends it." },
  input: shape({ ask: asked, until: moment({ zh: "最晚开始时间", en: "Nobody begins after this" }) }),
  output: shape({
    device: text(400),
    pays: text(200),
    stays: one(["device"]),
    starts: one(["at-once"]),
    change: one({ suggest: { zh: "只回答，不修改其他内容", en: "Only answers; changes nothing else" } }),
    ...terms.fields,
  }),
  writes: [writes(requests, { create: true })],
  refuses: refusals,
});

/** What a person agreed to beforehand, for requests that nobody presses for. */
export type Agreed = Pick<Terms, "model" | "thinking" | "account" | "destination">;
/** `of`: the kind of key by which such an agreement is named. The code gives the terms that were agreed to for exactly this request, or refuses. It is asked before the request and again as it is written. */
export const consents = point<{ readonly of: string }, (consent: Key, request: NewRequest, look: Pick<Look, "get">) => Agreed>({
  id: "agent.consents", feature: "agent.request", name: { zh: "事先同意的请求", en: "Requests agreed to beforehand" },
});

export const startRequest = operation({
  id: "agent.start-request",
  feature: "agent.request",
  does: "write",
  silent: true,
  agent: "asks",
  name: { zh: "按事先的同意请求 Agent", en: "Ask the agent as agreed beforehand" },
  what: { zh: "只由 Orbit 自己调用。本人事先同意过的请求，核对内容、模型、账号和去向都与同意时一致后才开始。", en: "Called only by Orbit itself. A request the person agreed to beforehand begins once its words, model, account and destination are proven to be those of the agreement." },
  input: shape({ consent: item, ask: asked, until: moment({ zh: "最晚开始时间", en: "Nobody begins after this" }) }),
  writes: [writes(requests, { create: true })],
  refuses: { ...refusals, "not-agreed": { zh: "本人没有同意过这样的请求", en: "The person hasn’t agreed to this request" }, gone: { zh: "请求所涉及的内容已不在", en: "What the request is about is no longer there" } },
});

export interface Permit {
  readonly from: NonNullable<RequestRow["from"]>;
  readonly signal: AbortSignal;
  readonly beyondDayLimit?: true;
  valid(): boolean;
}
export const permission = point<Record<never, never>, (input: NewRequest) => Permit | undefined>({
  id: "agent.permission", feature: "agent.rules", name: { zh: "在这台设备确认的异地请求", en: "Remote requests allowed on this device" },
});

export const receiveRequest = operation({
  id: "agent.receive-request", feature: "agent.request", does: "write", silent: true, agent: "may",
  name: { zh: "接受异地请求", en: "Accept a remote request" },
  what: { zh: "只接受这台设备已核对并允许的请求。", en: "Accepts only a request verified and allowed on this device." },
  input: createRequest.input, output: createRequest.output, writes: [writes(requests, { create: true, fields: ["digest", "session", "run"] })], refuses: refusals,
});

export const stopRequest = operation({
  id: "agent.stop-request",
  feature: "agent.stop",
  does: "write",
  agent: "may",
  name: { zh: "停止请求", en: "Stop the request" },
  says: (_, language) => language === "zh" ? "停止请求" : "Stop the request",
  what: { zh: "停止正在处理的请求；还没有到达的请求从此不能开始。回答开始写入后不能再停止。", en: "Stops a request that is being worked on; one that hasn’t arrived yet can never begin. Once the answer is being written it is too late." },
  input: shape({
    request: key("request", { zh: "哪一个请求", en: "Which request" }),
    next: maybe(key("request", { zh: "接下来优先处理的请求", en: "Queued request to start next" })),
  }),
  writes: [writes(requests, { create: true, fields: ["state", "on", "to", "terms", "answer"] })],
  refuses: { "not-trusted": { zh: "只有这台设备的本人可以停止请求", en: "Only the person of this device can stop a request" }, late: { zh: "回答已经在写入，不能再停止", en: "The answer is already being written, so it can’t be stopped" } },
});

export const resumeRequest = operation({
  id: "agent.resume-request",
  feature: "agent.go-on",
  does: "write",
  agent: "never",
  name: { zh: "继续已中断的请求", en: "Resume an interrupted request" },
  what: { zh: "在中断后由本人亲自点击继续这个请求，重新检查权限与额度后再开始下一次尝试。", en: "Starts a new attempt for an interrupted request only after the owner clicks Resume and current rights and allowance still hold." },
  input: shape({
    request: key("request", { zh: "哪一个请求", en: "Which request" }),
    ask: maybe(asked),
    question: maybe(text(1_000_000, { zh: "重启后重新输入的问题内容", en: "Re-entered question text after a restart" })),
  }),
  output: shape({ request: key("request"), attempt: whole(1, 1_000), run: key("run") }),
  writes: [writes(requests, { fields: ["digest", "state", "why", "terms", "session", "run", "attempt", "hadStep"] })],
  refuses: {
    ...refusals,
    "need-question": { zh: "重启后未保存原问题，请重新输入问题以继续", en: "The original question isn’t kept across restarts; re-enter it to resume" },
    changed: stops.changed,
  },
  says: (_, language) => language === "zh" ? "继续已中断的请求" : "Resume an interrupted request",
  example: { input: { request: "request:k7m2q9xd4p" } },
});

export const moveRequest = operation({
  id: "agent.move-request",
  feature: "agent.progress",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "记录请求的进度", en: "Record the progress of a request" },
  what: { zh: "只由处理这个请求的运行自己记录。", en: "Recorded only by the run that works on the request." },
  input: shape({
    request: key("request"),
    run: key("run"),
    to: one(["waiting", "working", "publishing", "answered", "failed"]),
    why: orNull(one(reasons)),
    answer: orNull(item),
    unread: replies,
    cost: maybe(costRecord),
    hadStep: maybe(flag()),
    session: maybe(text(80)),
    nextRun: maybe(key("run")),
    terms: maybe(terms),
    attempt: maybe(whole(0, 1_000)),
  }),
  writes: [writes(requests, { fields: ["state", "why", "answer", "on", "to", "terms", "unread", "cost", "hadStep", "session", "run", "attempt"] })],
  refuses: { over: refusals.over },
});

export const settleRequest = operation({
  id: "agent.settle-request",
  feature: "agent.progress",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "补记已写入的回答", en: "Record an answer that is in its place" },
  what: { zh: "回答确实已在原处时，由 Orbit 自己补记；停止过的请求保持停止。", en: "Recorded only by Orbit itself once the answer is proven to stand in its place; a request that was stopped stays stopped." },
  input: shape({ request: key("request"), answer: orNull(item) }),
  writes: [writes(requests, { fields: ["state", "why", "answer"] })],
  refuses: { over: refusals.over },
});

/** `ask`: the very one whose terms were looked at last. `unread`: how many newer replies the answer doesn't know. `used`: what a program outside Orbit says that it used; Orbit itself counts what AlphainO uses. */
export interface AgentStepChange {
  readonly operation: string;
  readonly input: Json;
  readonly expect?: readonly string[];
}
export interface AgentChangeRequest {
  readonly key: string;
  readonly steps: readonly AgentStepChange[];
  readonly why?: string | undefined;
  readonly conversation?: string | undefined;
}
export interface AgentChangeOutcome {
  readonly plan: string;
  readonly state: string;
  readonly steps: readonly { readonly state: string; readonly out: Json | null; readonly why: string | null }[];
  readonly said: string | null;
  readonly proposal?: Key<"proposal"> | undefined;
}
export interface AskBackInput {
  readonly question: string;
  readonly defaultAnswer: string;
  readonly options?: readonly string[] | undefined;
}

export const askBackStates = {
  waiting: { zh: "等你回答", en: "Waiting for your answer" },
  answered: { zh: "已回答", en: "Answered" },
  cancelled: { zh: "已取消", en: "Cancelled" },
} as const satisfies Record<string, Words>;

export const askBacks = collection({
  id: "agent.ask-backs",
  feature: "agent.ask-back",
  name: { zh: "Agent 的追问", en: "Questions from an agent" },
  place: "device",
  key: { askBack: key("ask-back") },
  fields: {
    request: text<RequestKey>(80),
    run: text<RunKey>(80),
    question: text(2_000),
    defaultAnswer: text(2_000),
    options: list(text(400), 10),
    state: one(askBackStates),
    answer: maybe(text(4_000)),
  },
});
export type AskBackRow = Rec<typeof askBacks>;

export const askBack = operation({
  id: "agent.ask-back",
  feature: "agent.ask-back",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "记下 Agent 的追问", en: "Record a question from an agent" },
  what: { zh: "只由处理请求的运行记录：每个请求同时只能有一个待回答的问题，等待期间不计时。", en: "Recorded only by the active run: at most one live question per request at a time, while the run clock rests." },
  input: shape({ askBack: key("ask-back"), request: key("request"), run: key("run"), question: text(2_000), defaultAnswer: text(2_000), options: list(text(400), 10) }),
  writes: [writes(askBacks, { create: true, only: { state: ["waiting"] } })],
  refuses: {
    over: refusals.over,
    "already-asking": { zh: "这个请求已经有一个问题在等待回答", en: "This request already has a question waiting for an answer" },
  },
});

export const answerAskBack = operation({
  id: "agent.answer-ask-back",
  feature: "agent.ask-back",
  does: "write",
  agent: "never",
  name: { zh: "回答 Agent 的追问", en: "Answer an agent’s question" },
  what: { zh: "由本人回答 Agent 的追问后继续运行；留空时采用 Agent 预选的默认回答。", en: "Answers the waiting question so the run continues; uses the pre-filled default answer when left blank." },
  input: shape({ askBack: key("ask-back"), answer: maybe(text(4_000)) }),
  writes: [writes(askBacks, { fields: ["answer"], only: { state: ["answered"] } })],
  refuses: {
    "not-trusted": { zh: "只有这台设备的本人可以回答", en: "Only the person on this device can answer" },
    over: refusals.over,
  },
  says: (_, language) => language === "zh" ? "回答 Agent 的追问" : "Answer the agent’s question",
  example: { input: { askBack: "ask-back:k7m2q9xd4p", answer: "Use the Q4 template" } },
});

export const cancelAskBack = operation({
  id: "agent.cancel-ask-back",
  feature: "agent.ask-back",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "结束等待中的追问", en: "End a waiting question" },
  what: { zh: "只由 Orbit 在请求停止或结束时取消尚未回答的追问。", en: "Orbit alone cancels an unanswered question when its run stops or ends." },
  input: shape({ askBack: key("ask-back") }),
  writes: [writes(askBacks, { only: { state: ["cancelled"] } })],
  refuses: { over: refusals.over },
});

export const proposalStates = {
  open: { zh: "待采纳", en: "Ready to apply" },
  partial: { zh: "部分已采纳", en: "Partially applied" },
  applied: { zh: "已采纳", en: "Applied" },
  undone: { zh: "已撤销", en: "Undone" },
  dismissed: { zh: "已忽略", en: "Dismissed" },
} as const satisfies Record<string, Words>;

const proposedStep = shape({
  operation: text(200),
  input: json(1_000_000),
  expect: maybe(list(text(1_600), 50)),
  says: shape({ zh: text(2_000), en: text(2_000) }),
});
export type ProposedStep = Of<typeof proposedStep>;

export const proposals = collection({
  id: "agent.proposals",
  feature: "agent.proposals",
  name: { zh: "Agent 的修改建议", en: "Changes proposed by an agent" },
  place: "device",
  key: { proposal: key("proposal") },
  fields: {
    request: text<RequestKey>(80),
    run: maybe(key("run")),
    agent: text(40),
    why: maybe(text(1_000)),
    steps: list(proposedStep, 50),
    state: one(proposalStates),
    appliedActs: maybe(list(text(200), 50)),
    fromPrivate: maybe(flag()),
  },
});
export type ProposalRow = Rec<typeof proposals>;

export const recordProposal = operation({
  id: "agent.record-proposal",
  feature: "agent.proposals",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "记录 Agent 的修改建议", en: "Record changes proposed by an agent" },
  what: { zh: "当 Agent 不能直接执行修改时，由 Orbit 记录建议的修改供接收者一键采纳。", en: "Recorded only by Orbit when an agent cannot apply changes directly, so the recipient can apply them with one click." },
  input: shape({ proposal: key("proposal"), request: maybe(key("request")), run: maybe(key("run")), agent: maybe(text(40)), why: maybe(text(1_000)), steps: maybe(list(proposedStep, 50)), state: maybe(one(["open", "partial", "applied", "undone"])), appliedActs: maybe(list(text(200), 50)) }),
  writes: [writes(proposals, { create: true, fields: ["appliedActs"], only: { state: ["open", "partial", "applied", "undone"] } })],
  refuses: { over: refusals.over },
});

export const applyProposal = operation({
  id: "agent.apply-proposal",
  feature: "agent.proposals",
  does: "reach",
  agent: "never",
  name: { zh: "采纳建议的修改", en: "Apply proposed changes" },
  what: { zh: "由本人按当前权限和版本一次性执行 Agent 带回的修改建议，支持常规撤销。", en: "Applies the agent’s proposed changes once under your current rights and revisions, with ordinary Undo." },
  input: shape({ proposal: key("proposal") }),
  output: shape({ proposal: key("proposal"), applied: whole(0, 50), acts: list(text(200), 50) }),
  refuses: {
    "not-trusted": { zh: "只有本人可以采纳修改建议", en: "Only the person can apply a proposed change" },
    "not-found": { zh: "找不到这条修改建议", en: "This proposed change wasn’t found" },
    "already-applied": { zh: "这条修改建议已经处理过", en: "This proposed change was already handled" },
  },
  says: (_, language) => language === "zh" ? "采纳建议的修改" : "Apply proposed changes",
  example: { input: { proposal: "proposal:k7m2q9xd4p" } },
});

export const dismissProposal = operation({
  id: "agent.dismiss-proposal",
  feature: "agent.proposals",
  does: "write",
  agent: "never",
  name: { zh: "忽略建议的修改", en: "Dismiss proposed changes" },
  what: { zh: "不再采纳这条修改建议。", en: "Dismisses this proposed change without applying it." },
  input: shape({ proposal: key("proposal") }),
  writes: [writes(proposals, { only: { state: ["dismissed"] } })],
  refuses: {
    "not-trusted": { zh: "只有本人可以忽略修改建议", en: "Only the person can dismiss a proposed change" },
    "already-applied": { zh: "这条修改建议已经处理过", en: "This proposed change was already handled" },
  },
  says: (_, language) => language === "zh" ? "忽略建议的修改" : "Dismiss proposed changes",
  example: { input: { proposal: "proposal:k7m2q9xd4p" } },
});

export const undoProposal = operation({
  id: "agent.undo-proposal",
  feature: "agent.proposals",
  does: "reach",
  agent: "never",
  name: { zh: "撤销已采纳的修改建议", en: "Undo applied proposed changes" },
  what: { zh: "在本人一次点击下逆序撤销这条修改建议已执行的全部步骤。", en: "Reverses all applied steps of this proposal in reverse order under a single click." },
  input: shape({ proposal: key("proposal") }),
  output: shape({ proposal: key("proposal"), undone: whole(0, 50), stayed: whole(0, 50) }),
  refuses: {
    "not-trusted": { zh: "只有本人可以撤销修改建议", en: "Only the person can undo a proposed change" },
    "not-found": { zh: "找不到这条修改建议", en: "This proposed change wasn’t found" },
    "nothing-to-undo": { zh: "这条修改建议没有可撤销的修改", en: "This proposed change has nothing to undo" },
  },
  says: (_, language) => language === "zh" ? "撤销已采纳的修改建议" : "Undo applied proposed changes",
  example: { input: { proposal: "proposal:k7m2q9xd4p" } },
});

export interface Handoff {
  readonly request: RequestKey;
  readonly run: RunKey;
  readonly session: string;
  readonly by: By;
  readonly ask: Ask;
  readonly terms: Terms;
  readonly signal: AbortSignal;
  readonly as: Reader;
  readonly crew?: Crew;
  rests(is: boolean): void;
  change(input: AgentChangeRequest): Promise<AgentChangeOutcome>;
  askBack(input: AskBackInput): Promise<{ readonly answer: string }>;
  unread(replies: number): void;
  used(cost: CostRecord): void;
  publish(write: (signal: AbortSignal) => PromiseLike<Key | null>): Promise<void>;
}
export interface Driver {
  participants?(ask: Ask): ReadonlyMap<string, PartWorker>;
  terms(request: NewRequest, as: Reader): Promise<Terms>;
  run(handoff: Handoff): Promise<Why | null>;
}
/** `sends`: the operation by which the driver reaches a model. The rules of the agent are asked about it as well as those of the person, who starts it. */
export interface DriverData { readonly agent: string; readonly sends?: AnyOperation }
export const drivers = point<DriverData, Driver>({
  id: "agent.drivers", feature: "agent.request", name: { zh: "在这台设备上运行 Agent", en: "Runs an agent on this device" },
});

export const requestEnded = signal<null>({
  id: "agent.request-ended", feature: "agent.progress", name: { zh: "请求处理已结束", en: "Request finished" },
});

export interface RecordedRun {
  readonly run: RunKey;
  readonly request: RequestKey;
  readonly started: number;
  readonly ended?: number;
  readonly question: string;
  readonly model: string;
}
export const runJournal = point<Record<never, never>, (event: RecordedRun) => void>({
  id: "agent.run-journal", feature: "agent.progress", eager: true,
  name: { en: "Local agent run journal", zh: "本机 Agent 运行日志" },
});

export const desk = point<Record<never, never>, { readonly session: string; askedByOwner(by: By): boolean }>({
  id: "agent.desk", feature: "agent.progress", name: { zh: "正在处理请求的地方", en: "Where requests are worked on" },
});

export interface RequestAct { readonly name: Words; run(event: Event): void; readonly ready?: () => boolean }
/**
 * Draws what holds for the requests that were asked at `on`, or for the one that `on` names. `done`: also those whose answer stands elsewhere and needs nothing more.
 * `stops`: the place has a Stop of its own for what is at work. `end`: what the place itself offers in the same line; the press goes along, for what only a person may start.
 */
export interface RequestsShown { readonly on: Key; readonly done?: true; readonly stops?: true; readonly beside?: true; readonly end?: RequestAct; readonly again?: RequestAct }
export const requestsView = point<Record<never, never>, { readonly draw: Draw }>({
  id: "agent.requests-view", feature: "agent.progress", name: { zh: "请求进行到哪一步", en: "How far a request came" }, eager: true,
});

/** Stands below an answer wherever it was written, in a chat, a thread or a note: what it rests on, what the agent would remember of it. `screen.input` is `AnswerShown`. */
export interface AnswerShown { readonly request: RequestKey }
export const belowAnswer = point<{ readonly order: number }, { readonly draw: Draw }>({
  id: "agent.below-answer", feature: "agent.progress", name: { zh: "回答下方的内容", en: "What stands below an answer" }, eager: true,
});

export const agentMetrics: readonly Metric[] = [
  {
    id: "agent.assisted-answers",
    name: { zh: "Agent 完成的回答", en: "Answers by agents" },
    unit: units.times,
    how: { zh: "Agent 完成并记录的回答次数，与成员手动写作分开统计，标明代表的人与模型。", en: "Completed answers produced by agents, counted separately from human writing with the person and model credited." },
    alone: { how: { zh: "你自己的 Agent 或外部程序完成的回答次数，与你自己写的内容分开统计。", en: "Completed answers by your own agents or external programs, counted separately from your own writing." } },
  },
  {
    id: "agent.assisted-requests",
    name: { zh: "Agent 请求次数", en: "Agent requests" },
    unit: units.times,
    how: { zh: "交给 Agent 处理的请求总数。", en: "Total requests handed to an agent." },
  },
];

export const creditActivity = operation({
  id: "agent.credit-activity",
  feature: "agent.activity-credit",
  does: "read",
  agent: "may",
  name: { zh: "识别 Agent 参与的修改", en: "Identify assisted changes" },
  what: {
    zh: "根据请求记录、协作署名标记或 Agent 笔记路径，判断一次修改属于本人、Agent 还是外部程序，并标明代表的人与模型。",
    en: "Classifies a change as human, agent-assisted or outside Orbit from request records, Assisted-by trailers or agent page paths, naming the person and model.",
  },
  input: shape({
    request: maybe(key("request")),
    text: maybe(text(20_000)),
    path: maybe(text(1_000)),
    person: maybe(text(80)),
    agent: maybe(text(80)),
    model: maybe(text(200)),
    fromOutside: maybe(flag()),
  }),
  output: shape({
    source: one(["own", "agent", "outside"]),
    assisted: flag(),
    person: orNull(text(80)),
    agent: orNull(text(80)),
    model: orNull(text(200)),
    reason: one(["request", "trailer", "agent-page", "stamp", "outside", "person"]),
    says: shape({ zh: text(300), en: text(300) }),
  }),
  example: { input: { text: "fix(agent): clarify summary\n\nAssisted-by: Pi:claude-sonnet-4", person: "me" } },
});

export const purgeAnswers = operation({
  id: "agent.purge-answers",
  feature: "agent.answer-in-note",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "清理已抹除记录的保留回答副本", en: "Remove kept answers referencing erased records" },
  what: {
    zh: "由 Orbit 在彻底抹除记录时清理这台设备上的对应保留回答。",
    en: "Removes device-local kept answers referencing permanently erased records.",
  },
  input: shape({ answers: list(key("request"), 1_000) }),
  output: shape({ removed: whole(0, 1_000) }),
  writes: [writes(answers, { delete: true })],
  refuses: { "not-trusted": refusals["not-trusted"] },
});

export const requestCopies = point<EraseCopyData, EraseCopyScrubber>({
  id: "agent.request-copies", feature: "store.erase-copies", eager: true,
  name: { zh: "抹除请求的本机副本", en: "Erase local copies of a request" },
});

export const purgeAskBack = operation({
  id: "agent.purge-ask-back", feature: "agent.ask-back", does: "write", silent: true, agent: "never",
  name: { zh: "抹除请求的追问", en: "Erase a follow-up question" },
  what: { zh: "彻底抹除请求时，清理这台设备上的追问和答复。", en: "Remove the question and reply on this device when its request is erased." },
  input: shape({ askBack: key("ask-back") }), writes: [writes(askBacks, { delete: true })],
  refuses: { "not-trusted": refusals["not-trusted"] },
});

export const purgeProposal = operation({
  id: "agent.purge-proposal", feature: "agent.proposals", does: "write", silent: true, agent: "never",
  name: { zh: "抹除请求的修改建议", en: "Erase a proposed change" },
  what: { zh: "彻底抹除请求时，清理这台设备上的修改建议。", en: "Remove the proposed change on this device when its request is erased." },
  input: shape({ proposal: key("proposal") }), writes: [writes(proposals, { delete: true })],
  refuses: { "not-trusted": refusals["not-trusted"] },
});

export const purgeRequests = operation({
  id: "agent.purge-requests",
  feature: "agent.progress",
  does: "write",
  silent: true,
  agent: "never",
  name: { zh: "清理已抹除记录的请求副本", en: "Remove device requests referencing erased records" },
  what: {
    zh: "由 Orbit 在彻底抹除记录时清理这台设备上的对应请求。",
    en: "Removes device-local agent requests referencing permanently erased records.",
  },
  input: shape({ requests: list(key("request"), 1_000) }),
  output: shape({ removed: whole(0, 1_000) }),
  writes: [writes(requests, { delete: true })],
  refuses: { "not-trusted": refusals["not-trusted"] },
});

export const describeAttribution = operation({
  id: "agent.describe-attribution",
  feature: "agent.notification-attribution",
  does: "read",
  agent: "may",
  name: { zh: "标出更新中的 Agent 作者", en: "Recognize agent work in updates" },
  what: {
    zh: "为一条编辑、评论或消息生成包含人、Agent 与模型标记的作者信息；个人空间中不显示他人的名字。",
    en: "Formats the person, agent and model markers for an edit, comment or message; solo workspaces never show names of others.",
  },
  input: shape({
    person: maybe(text(80)),
    agent: maybe(text(80)),
    model: maybe(text(200)),
    trailer: maybe(text(500)),
    kind: maybe(one(["edit", "comment", "message"])),
  }),
  output: shape({
    assisted: flag(),
    person: orNull(text(200)),
    agent: orNull(text(200)),
    model: orNull(text(200)),
    label: shape({ zh: text(300), en: text(300) }),
    summary: shape({ zh: text(400), en: text(400) }),
    tags: list(shape({ kind: one(["agent", "model", "person"]), text: text(200) }), 8),
  }),
  example: { input: { person: "me", agent: "alphaino", model: "claude-sonnet-4", kind: "comment" } },
});

export const agentModule = contract({
  id: "agent",
  name: { zh: "Agent", en: "Agents" },
  what: { zh: "把一个由本人确认的请求交给这台设备上的 Agent，并如实显示进度。", en: "Hands a request that the person confirmed to the agent on this device and says truly how far it came." },
  collections: [answers, askBacks, swarmParts, programs, proposals, requests],
  reads: [comments, messages, threads, tasks],
  uses: [agentEntry],
  settings: [atOnce, dailyRemote, maxMinutes, programPaths, tryAgain],
  operations: {
    answerAskBack, applyProposal, askBack, askProgram, cancelAskBack, confirmAnswer, connectProgram, createRequest, creditActivity, describeAttribution, disconnectProgram, dismissProposal, dropAnswer, keepAnswer, listParts, listPrograms, moveRequest, noteModels, placeAnswer, purgeAnswers, purgeAskBack, purgeProposal, purgeRequests, receiveRequest, recordProposal, resumeRequest, scanPrograms, settleRequest, startPart, startRequest, stopPart, stopRequest, undoProposal, updatePart, viewAnswer,
  },
  signals: [requestEnded],
  points: [answering, belowAnswer, consents, desk, drivers, permission, programsHere, requestCopies, requestsView, runJournal],
  gives: [
    answerGift,
    give(below, { id: "agent.below-comment", feature: "agent.progress", data: {} }),
    give(counted, { id: "agent.counted", feature: "agent.activity-credit", data: { metrics: agentMetrics } }),
    give(eraseCopies, {
      id: "agent.erase-copies",
      feature: "store.erase-copies",
      data: { collections: [requests.id, answers.id, askBacks.id, proposals.id], label: { en: "Agent requests, answers, questions and proposals", zh: "Agent 请求、回答、追问和修改建议" } },
    }),
    give(happened, { id: "agent.happened", feature: "agent.activity-credit", data: { name: { zh: "Agent 请求", en: "Agent requests" } } }),
    give(desk, { id: "agent.here", feature: "agent.progress", data: {} }),
    give(parts, { id: "agent.on-message", feature: "agent.progress", data: { on: ["message"], name: { zh: "Agent", en: "Agent" }, place: "centre", order: 140, as: "own" } }),
    give(parts, { id: "agent.on-task", feature: "agent.progress", data: { on: ["task"], name: { zh: "AlphainO", en: "AlphainO" }, place: "folded", order: 120, as: "own" } }),
    give(drivers, { id: "agent.program-agy", feature: "agent.programs", data: { agent: "agy", sends: askProgram } }),
    give(drivers, { id: "agent.program-claude", feature: "agent.programs", data: { agent: "claude", sends: askProgram } }),
    give(drivers, { id: "agent.program-codex", feature: "agent.programs", data: { agent: "codex", sends: askProgram } }),
    give(drivers, { id: "agent.program-pi", feature: "agent.programs", data: { agent: "pi", sends: askProgram } }),
    programsSettingsPart,
    give(programsHere, { id: "agent.programs-now", feature: "agent.programs", data: {} }),
    give(belowAnswer, { id: "agent.proposals-below", feature: "agent.proposals", data: { order: 6 } }),
    give(requestsView, { id: "agent.requests-here", feature: "agent.progress", data: {} }),
    settingsPart({ id: "agent.rules", feature: "agent.rules", name: { zh: "Agent 可以做什么", en: "What agents may do" }, icon: "shield-check" }),
    swarmDialog,
  ],
});

export interface RequestSeen {
  readonly request: RequestKey;
  readonly agent: string;
  readonly state: State;
  readonly why: Why | null;
  readonly at: string;
  readonly model: string | null;
  readonly answer: Key | null;
  readonly unread: number;
  readonly attempt: number;
  readonly resumable: boolean;
}
export const brokeOff = (state: State): Why => state === "waiting" ? "unsent" : state === "working" ? "interrupted" : "unclear";
const RESUMABLE_WHYS: ReadonlySet<Why> = new Set(["interrupted", "unsent", "stream-cut", "time", "unavailable"]);
export function isResumable(row: RequestRow, session: string | null, now?: number): boolean {
  if (row.from) return false;
  if (now !== undefined && Date.parse(row.until) <= now) return false;
  const lost = isActive(row.state) && row.session !== session;
  const state = lost ? "failed" : row.state;
  const why = lost ? brokeOff(row.state) : row.why ?? null;
  return state === "failed" && why !== null && RESUMABLE_WHYS.has(why);
}
export function seen(row: RequestRow, session: string | null): RequestSeen {
  const lost = isActive(row.state) && row.session !== session;
  return {
    request: row.request, agent: row.agent ?? BUILT_IN, at: row.$.last.at!, model: row.terms?.model ?? null, answer: row.answer ?? null, unread: row.unread ?? 0,
    attempt: row.attempt ?? 1,
    resumable: isResumable(row, session),
    state: lost ? "failed" : row.state, why: lost ? brokeOff(row.state) : row.why ?? null,
  };
}

export function requestsOn(stay: Watch, on: Key, show: (found: readonly RequestSeen[]) => void): Stop {
  let rows: readonly RequestRow[] | undefined, session: string | null | undefined;
  const tell = (): void => { if (rows && session !== undefined) show(rows.map(row => seen(row, session!))); };
  const stops = [
    stay.items(desk, ([here]) => { session = here?.code?.session ?? null; tell(); }),
    stay.live(requests, { where: row => row.request === on || row.on[0] === on || on.startsWith("comment:") && row.answer === on }, found => { rows = found; tell(); }),
  ];
  return () => { for (const stop of stops) stop(); };
}

export const standsAs = (row: Pick<RequestRow, "state" | "digest" | "until">, { ask, until }: NewRequest): "here" | "over" | "reused" =>
  row.state === "stopped" ? "over" : row.digest === ask.digest && row.until === until && isWhole(ask) ? "here" : "reused";

const ofKernel: Readonly<Record<string, CannotAsk | "plan-changed">> = {
  "plan-changed": "plan-changed", off: "off", unknown: "unavailable", failed: "unavailable", "too-long": "unavailable",
};
const isBusy = (error: unknown): boolean => error instanceof Refusal && error.code === "stale";
const isOwn = (error: unknown): error is Refusal & { readonly detail: { readonly cannot: CannotAsk } } => error instanceof Refusal && !!(error.detail as { readonly cannot?: CannotAsk } | null)?.cannot;
const ownSays = (error: unknown): Words | undefined => isOwn(error) && error.says !== refusals[error.detail.cannot as keyof typeof refusals] ? error.says : undefined;
const codeOf = (error: unknown): CannotAsk | "plan-changed" | null => isOwn(error) ? error.detail.cannot : error instanceof Refusal ? ofKernel[error.code] ?? null : null;

export function requestsBy(stay: Speaker & Pick<Watch, "get">, press: () => Gesture | undefined): Requests {
  const rowOf = (request: RequestKey): RequestRow | null | undefined => {
    try { return stay.get(requests, request) ?? null; } catch (error) { if (error instanceof Refusal) return undefined; throw error; }
  };
  const had = (request: NewRequest): null | "over" | "reused" | undefined => {
    const row = rowOf(request.ask.request), stands = row && standsAs(row, request);
    return stands === "here" ? null : stands || undefined;
  };
  const offer: Requests["offer"] = async request => {
    try { const { out, plan } = await stay.call(createRequest, request, { dry: true }); return plan ? { offer: out, seal: plan.seal } : { cannot: "unavailable" }; }
    catch (error) {
      const code = codeOf(error), says = ownSays(error);
      if (!code || code === "plan-changed") throw error;
      return { cannot: code, ...(says && { says }) };
    }
  };
  return {
    offer,
    async create(request, seal) {
      const before = had(request);
      if (before !== undefined) return before;
      try {
        await stay.call(createRequest, request, { plan: seal, press: press() });
        return null;
      } catch (error) {
        if (isBusy(error)) await offer(request);
        const now = had(request);
        if (now !== undefined) return now;
        const code = codeOf(error), says = ownSays(error);
        if (!code) throw error;
        return says && code !== "plan-changed" ? { cannot: code, says } : code;
      }
    },
    known(request) { const row = rowOf(request); return row ? "here" : row === null ? "never" : "unsure"; },
    async stop(request) { for (;;) try { return void await stay.call(stopRequest, { request }); } catch (error) { if (!isBusy(error)) throw error; } },
  };
}

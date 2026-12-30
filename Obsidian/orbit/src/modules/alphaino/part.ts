import { BUILT_IN, cannot, type Terms } from "../../contracts/agent.ts";
import { without } from "../../contracts/agent-state.ts";
import type { Wish } from "../../contracts/ask.ts";
import { crewLimits, piModelOf, type Assignment, type Branch, type CostRecord, type PartWork, type PartWorker } from "../../contracts/crew.ts";
import type { ModelAnswer, ModelDoor } from "../../contracts/door.ts";
import { workers, type WorkerChannel } from "../../contracts/services.ts";
import { Refusal, type Context } from "../../kernel/index.ts";
import type { ToolSpec } from "../../shared/model/session.ts";
import { unmarked } from "./cite.ts";
import { withQuestion } from "./question.ts";
import { talk, type Talk, type ToolInvoke } from "./talk.ts";

/** How long the worker of a part may still close its own storage once it has been told to, before the channel ends it. */
const LEAVES = 5_000;
/** How long a part waits before it looks for a free worker again. */
const SLOT_WAIT = 250;
const UNSOUND = /[\0\uD800-\uDFFF]/u;
export const SWARM_NEEDS_API = {
  code: "not-allowed",
  says: {
    zh: "Swarm 子任务不能使用你在 Pi 中登录的订阅；请为 AlphainO 改选 API 模型后再拆分任务。",
    en: "Swarm subtasks can’t use a subscription signed in to Pi. Choose an API model for AlphainO before starting subtasks.",
  },
} as const;
const needsApi = () => new Refusal(SWARM_NEEDS_API.code, SWARM_NEEDS_API.says);
const WAITING_WORKER = { zh: "等待空闲工作线程", en: "Waiting for a free worker" } as const;
const ANSWERING_WITH = { zh: "正在使用 {model} 回答", en: "Answering with {model}" } as const;

/** What a model gets to hand a part of its work to another agent of the same person. */
export const SWARM_TOOL: ToolSpec = {
  name: "swarm",
  description: "Hand one bounded part of this request to another agent of the same person. The part receives your prompt alone: it reads nothing in the vault and changes nothing, and its answer is joined to yours once it has ended. Give it a self-contained brief with the goal, the facts it needs and the form of the answer you expect. A request has at most twelve parts, two levels deep, and only a few run at once.",
  parameters: {
    type: "object",
    properties: {
      key: { type: "string", description: "A short name of your own for this part; asking again with the same name returns the same part instead of starting a second one" },
      title: { type: "string", description: "What this part does, in a few words" },
      prompt: { type: "string", description: "The complete brief of the part" },
      agent: { type: "string", description: "Which agent of the person takes it; the built-in one is alphaino" },
    },
    required: ["key", "title", "prompt"],
    additionalProperties: false,
  },
};

const word = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const sound = (text: string): boolean => !!text.trim() && !UNSOUND.test(text);

/** Starts the part the model asked for, or tells it in its own words why none began. */
export async function startPart(branch: Branch | undefined, input: Readonly<Record<string, unknown>>): Promise<{ readonly text: string; readonly isError: boolean }> {
  if (!branch) return { text: JSON.stringify({ error: "unknown-tool", message: "Unknown tool: swarm" }), isError: true };
  const key = word(input["key"]), title = word(input["title"]), prompt = word(input["prompt"]), agent = word(input["agent"]) || BUILT_IN;
  if (![key, title, prompt, agent].every(sound)) {
    return { text: JSON.stringify({ error: "invalid", message: "key, title and prompt are required, each a text without control characters." }), isError: true };
  }
  try {
    return { text: JSON.stringify(await branch.start({ agent, title, prompt }, key)), isError: false };
  } catch (error) {
    if (error instanceof Refusal) return { text: JSON.stringify({ error: error.code, message: error.says.en }), isError: true };
    throw error;
  }
}

/** How a part reaches the model: the door of the device, the terms the person confirmed, and the guards of the run it belongs to. */
export interface PartGate {
  door(): Promise<ModelDoor>;
  /** What the person confirmed for the request this part belongs to; a part goes to that model, effort and seal, whatever the device offers now. */
  terms(): Terms | undefined;
  /** The guards of the run, then the reach that carries this part to the model; refuses with `rule` when it may not leave. */
  leaves(part: PartWork, begin: () => Promise<unknown>): Promise<void>;
  /** Whether the person and the agent of the run may still send this part at this moment. */
  may(part: PartWork): Promise<boolean>;
}

type Used = Extract<Parameters<ModelAnswer["take"]>[0], { readonly kind: "used" }>;
function costOf({ usage, evidence }: Used): CostRecord | null {
  if (usage.status !== "known" || !evidence.streamComplete) return null;
  const { read, reread, written, costMicrodollars: micro } = usage;
  return {
    inputTokens: read, outputTokens: written, cacheReadTokens: reread,
    amount: micro === null ? null : micro / 1_000_000, currency: micro === null ? null : "USD",
    source: micro === null ? "unknown" : "reported", scope: "attempt", cumulative: false,
  };
}
function spent(was: CostRecord | null, one: CostRecord): CostRecord {
  if (!was) return { ...one, cumulative: true };
  const known = was.amount !== null && one.amount !== null;
  return {
    inputTokens: was.inputTokens + one.inputTokens, outputTokens: was.outputTokens + one.outputTokens, cacheReadTokens: was.cacheReadTokens + one.cacheReadTokens,
    amount: known ? was.amount! + one.amount! : null, currency: known ? was.currency : null,
    source: known ? "reported" : "unknown", scope: "attempt", cumulative: true,
  };
}

/**
 * The built-in agent as a part worker: it answers the brief of a part with the model and the effort the person confirmed
 * for the request, in a worker and a conversation of its own. It has no tool that reads or writes, so what a part learns
 * is what its brief says, and its worker knows the brief only by the name of the part.
 */
export function partWorker(context: Context, gate: PartGate, wish: Wish): PartWorker {
  const permits = (input: Assignment): boolean => {
    if (input.agent !== BUILT_IN) return false;
    const terms = gate.terms(), model = terms ? terms.model : wish.model, thinking = terms ? terms.thinking : wish.thinking;
    if (piModelOf(input.model ?? model)) throw needsApi();
    return sound(input.title) && sound(input.prompt)
      && (input.model == null || input.model === model) && (input.thinking == null || input.thinking === thinking);
  };
  return { owner: context.me, permits, work: part => answer(context, gate, part) };
}

/**
 * A worker of this device, once one is free: the pool is shared with every other module, so a part waits instead of failing.
 * It waits outside the reach, which may take a minute at most, and asks the guards again before it takes a worker.
 */
async function workerFor(context: Context, gate: PartGate, part: PartWork, life: AbortSignal, over: AbortSignal): Promise<WorkerChannel> {
  const key = `slot:${part.request}`, waited = AbortSignal.any([life, context.signal]);
  try {
    for (;;) {
      waited.throwIfAborted();
      if (!(await gate.may(part))) throw cannot("rule");
      try { return context.use(workers).start("alphaino", over); }
      catch (error) {
        if (!(error instanceof Refusal) || error.code !== "too-large") throw error;
        await part.progress(context.say(WAITING_WORKER));
        await new Promise<void>(resolve => { waited.onabort = () => resolve(); context.work.after(SLOT_WAIT, key, () => resolve(), context.own); });
      }
    }
  } finally {
    waited.onabort = null;
    context.work.forget(key);
  }
}

async function answer(context: Context, gate: PartGate, part: PartWork): Promise<{ readonly text: string; readonly cost?: CostRecord }> {
  const { signal, request } = part, close = `close:${request}`;
  signal.throwIfAborted();
  if (!(await gate.may(part))) throw cannot("rule");
  const terms = gate.terms();
  if (!terms) throw cannot("rule");
  if (piModelOf(terms.model)) throw needsApi();
  const model = await gate.door();
  const activity = context.say(ANSWERING_WITH, { model: terms.model }).slice(0, crewLimits.maxActivity);
  const over = new AbortController(), life = AbortSignal.any([signal, over.signal]), report = (error: unknown): void => {
    if (!context.signal.aborted) context.work.once(`failed:${request}`, "now", () => { throw error; }, context.own);
  };
  let now: Talk | undefined, closed: Promise<void> | undefined, cost: CostRecord | null = null, forbidden = false;
  const opened = await model.open({ request, seal: terms.seal, signal, model: terms.model, level: terms.thinking ?? undefined, reply: message => now?.reply(message) });
  const take: ModelAnswer["take"] = (event, last) => {
    if (event.kind === "used") {
      const one = costOf(event);
      if (one) {
        cost = spent(cost, one);
        void part.progress(activity, cost).catch(report);
      }
    }
    if (event.kind === "send") {
      const asked = withQuestion(event, request, part.prompt);
      void gate.may(part).then(ok => {
        if (ok) return opened.take(asked, last ?? (async () => () => asked.body));
        forbidden = true;
        now?.reply({ kind: "no", exchangeId: event.exchangeId, reason: "not-allowed" });
      }, report);
      return;
    }
    opened.take(event, last);
  };
  try {
    await part.progress(activity);
    const channel = await workerFor(context, gate, part, life, over.signal);
    await gate.leaves(part, async () => {
      now = talk(channel, {
        open: { kind: "open", vaultId: JSON.stringify([context.device, context.workspace.name]), agentId: `${BUILT_IN}/${request}` },
        call: { callId: request, revision: request, model: terms.model, text: request, route: opened.route, tools: [SWARM_TOOL] },
        take,
        invoke: (call: ToolInvoke) => call.operation === SWARM_TOOL.name
          ? startPart(part, call.input)
          : Promise.resolve({ text: JSON.stringify({ error: "unknown-tool", message: `Unknown tool: ${call.operation}` }), isError: true }),
        say: () => undefined,
      });
      closed = now.closed.catch(error => { report(error); });
      if (signal.aborted) now.close();
      else signal.onabort = () => now?.close();
      return now.begun;
    });
    const ended = await now!.ended;
    signal.throwIfAborted();
    if (forbidden) throw cannot("rule");
    if ("why" in ended) throw without(ended.why);
    signal.throwIfAborted();
    return cost ? { text: unmarked(ended.text), cost } : { text: unmarked(ended.text) };
  } finally {
    signal.onabort = null;
    now?.close();
    if (context.signal.aborted) over.abort();
    else context.work.after(LEAVES, close, () => over.abort(), context.own);
    await closed;
    context.work.forget(close);
    over.abort();
    await opened.close();
  }
}

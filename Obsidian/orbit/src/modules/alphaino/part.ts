import { BUILT_IN, cannot, type Why } from "../../contracts/agent.ts";
import { crewLimits, type Assignment, type Branch, type CostRecord, type PartWork, type PartWorker } from "../../contracts/crew.ts";
import type { ModelAnswer, ModelDoor } from "../../contracts/door.ts";
import { workers } from "../../contracts/services.ts";
import { Refusal, type Context } from "../../kernel/index.ts";
import type { ToolSpec } from "../../shared/model/session.ts";
import { unmarked } from "./cite.ts";
import { talk, type Talk, type ToolInvoke } from "./talk.ts";

/** How long the worker of a part may still close its own storage once it has answered, before the channel ends it. */
const LEAVES = 5_000;
const UNSOUND = /[\0\uD800-\uDFFF]/u;
const utf8 = new TextEncoder();
/** What ends a part without an answer although the person did nothing wrong: his own settings, not the provider. */
const RULES = new Set<Why>(["rule", "changed", "unavailable", "limit", "tools"]);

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
 * The built-in agent as a part worker: it answers the brief of a part with the model of the person, in a worker and a
 * conversation of its own. It has no tool that reads or writes, so what a part learns is what its brief says.
 */
export function partWorker(context: Context, door: () => Promise<ModelDoor>): PartWorker {
  const permits = (input: Assignment): boolean => input.agent === BUILT_IN && sound(input.title) && sound(input.prompt)
    && (input.model == null || sound(input.model)) && (input.thinking == null || sound(input.thinking));
  return { owner: context.me, permits, work: part => answer(context, door, part) };
}

async function answer(context: Context, door: () => Promise<ModelDoor>, part: PartWork): Promise<{ readonly text: string; readonly cost?: CostRecord }> {
  const { signal, request } = part, close = `close:${request}`;
  signal.throwIfAborted();
  const model = await door();
  const terms = await model.terms({ model: part.model ?? undefined, level: part.thinking ?? undefined }, signal);
  const activity = `Answering with ${terms.model}`.slice(0, crewLimits.maxActivity);
  let now: Talk | undefined, closed: Promise<void> | undefined, cost: CostRecord | null = null;
  const opened = await model.open({ request, seal: terms.seal, signal, model: terms.model, level: terms.level ?? undefined, reply: message => now?.reply(message) });
  const over = new AbortController();
  const take: ModelAnswer["take"] = (event, last) => {
    if (event.kind === "used") {
      const one = costOf(event);
      if (one) {
        cost = spent(cost, one);
        void part.progress(activity, cost);
      }
    }
    if (event.kind === "send") return opened.take({ ...event, bytes: utf8.encode(event.body).byteLength }, last ?? (async () => () => event.body));
    opened.take(event, last);
  };
  try {
    await part.progress(activity);
    now = talk(context.use(workers).start("alphaino", AbortSignal.any([signal, over.signal])), {
      open: { kind: "open", vaultId: JSON.stringify([context.device, context.workspace.name]), agentId: `${BUILT_IN}/${request}` },
      call: { callId: request, revision: request, model: terms.model, text: part.prompt, route: opened.route, tools: [SWARM_TOOL] },
      take,
      invoke: (call: ToolInvoke) => startPart(part, call.input),
      say: () => undefined,
    });
    /** The channel may end under the worker; that is no reason to lose the answer it has already settled. */
    closed = now.closed.catch(error => { if (!context.signal.aborted) context.work.once(`failed:${request}`, "now", () => { throw error; }); });
    const ended = await now.ended;
    if ("why" in ended) throw RULES.has(ended.why) ? cannot("rule") : new Error(`The part ended as ${ended.why}`);
    signal.throwIfAborted();
    context.work.after(LEAVES, close, () => over.abort());
    await closed;
    return cost ? { text: unmarked(ended.text), cost } : { text: unmarked(ended.text) };
  } finally {
    context.work.forget(close);
    over.abort();
    await closed;
    await opened.close();
  }
}

import type { Why } from "../../contracts/agent.ts";
import { crewLimits, type ProgramModel } from "../../contracts/crew.ts";
import { costOf, fieldsOf, lastWord, listOf, textOf, type Fields, type Harness, type Launch, type Line, type Said } from "./harness.ts";

const VERSION = 1, NOT_SIGNED_IN = -32000, NOT_OFFERED = -32601;
/** The way of working in which a program asks before each step. */
const ASKS_FIRST = "default";
const ends: Readonly<Record<string, Why>> = { max_tokens: "cut", max_turn_requests: "steps", refusal: "refused", cancelled: "interrupted" };

/** Orbit offers no files and no terminal, and it says no to every step for which the program asks. With a no it goes on and answers from the question alone. */
function answerTo({ id, method, params }: Fields): Fields {
  if (method !== "session/request_permission") return { jsonrpc: "2.0", id, error: { code: NOT_OFFERED, message: "Orbit offers no files, no terminal and no forms" } };
  const no = listOf(fieldsOf(params).options).map(fieldsOf).find(({ kind, optionId }) => kind === "reject_once" && typeof optionId === "string");
  return { jsonrpc: "2.0", id, result: { outcome: no ? { outcome: "selected", optionId: no.optionId } : { outcome: "cancelled" } } };
}

type Category = "model" | "thought_level";
/** What can be chosen in a session, in one list or in groups. */
function choiceOf(options: unknown, category: Category) {
  const found = listOf(options).map(fieldsOf).find(one => one.category === category && one.type === "select");
  const values = listOf(found?.options).map(fieldsOf).flatMap(one => one.options === undefined ? [one] : listOf(one.options).map(fieldsOf));
  return { id: textOf(found?.id), values: values.map(({ value, name }) => ({ value: textOf(value), name: textOf(name) })).filter(({ value }) => value) };
}
function offersOf(options: unknown): readonly ProgramModel[] {
  const levels = choiceOf(options, "thought_level").values.map(({ value }) => value.slice(0, 40)).slice(0, 16);
  return choiceOf(options, "model").values.slice(0, crewLimits.maxModels).map(({ value, name }) => ({ model: value.slice(0, 200), name: (name || value).slice(0, 120), levels, blocked: null }));
}

/** One conversation over the Agent Client Protocol. What belongs to another session, or came before the question, is a replay and counts for nothing. */
class Conversation {
  readonly #line: Line;
  readonly #records: AsyncGenerator<Fields, void>;
  #calls = 0;
  #session = "";
  #text = "";
  #message: unknown;
  #isAsked = false;
  #options: unknown;

  constructor(line: Line) { this.#line = line; this.#records = line.records(); }

  /** Null if the program has left without an answer. */
  async *#call(method: string, params: Fields): AsyncGenerator<Said, Fields | null> {
    const id = ++this.#calls;
    await this.#line.tell({ jsonrpc: "2.0", id, method, params });
    for (;;) {
      const next = await this.#records.next();
      if (next.done) return null;
      const said = next.value;
      if (typeof said.method !== "string") { if (said.id === id) return said; }
      else if (said.id !== undefined) await this.#line.tell(answerTo(said));
      else if (said.method === "session/update" && this.#hears(fieldsOf(said.params))) yield { kind: "text", text: this.#text };
    }
  }

  #hears({ sessionId, update }: Fields): boolean {
    const { sessionUpdate, messageId, content } = fieldsOf(update);
    if (!this.#isAsked || sessionId !== this.#session) return false;
    if (sessionUpdate === "tool_call") this.#message = null;
    if (sessionUpdate !== "agent_message_chunk") return false;
    if (messageId !== this.#message) this.#text = "";
    this.#message = messageId;
    this.#text += textOf(fieldsOf(content).text);
    return true;
  }

  async *open(): AsyncGenerator<Said, Why | null | "left"> {
    const greeted = yield* this.#call("initialize", {
      protocolVersion: VERSION, clientInfo: { name: "orbit", title: "Orbit" }, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    });
    if (!greeted) return "left";
    if (greeted.error) return fieldsOf(greeted.error).code === NOT_SIGNED_IN ? "signed-out" : "program";
    if (fieldsOf(greeted.result).protocolVersion !== VERSION) return "program";
    const opened = yield* this.#call("session/new", { cwd: await this.#line.folder(), mcpServers: [] });
    if (!opened) return "left";
    const { sessionId, modes, configOptions } = fieldsOf(opened.result), { currentModeId, availableModes } = fieldsOf(modes);
    if (typeof sessionId !== "string" || !sessionId) return fieldsOf(opened.error).code === NOT_SIGNED_IN ? "signed-out" : "program";
    this.#session = sessionId;
    this.#options = configOptions;
    if (currentModeId === undefined || currentModeId === ASKS_FIRST) return null;
    if (!listOf(availableModes).some(mode => fieldsOf(mode).id === ASKS_FIRST)) return "tools";
    const set = yield* this.#call("session/set_mode", { sessionId, modeId: ASKS_FIRST });
    return !set ? "left" : set.error ? "tools" : null;
  }

  /** Tells what it offers and sets what the person has chosen. The levels can differ from model to model, so they are looked up again. */
  async *choose({ model, thinking }: Pick<Launch, "model" | "thinking">): AsyncGenerator<Said, Why | null | "left"> {
    const models = offersOf(this.#options);
    if (models.length) yield { kind: "offers", models };
    for (const [category, wanted, missing] of [["model", model, "gone"], ["thought_level", thinking, "level"]] as const) {
      if (wanted === null) continue;
      const { id, values } = choiceOf(this.#options, category);
      if (!id || !values.some(({ value }) => value === wanted)) return missing;
      const set = yield* this.#call("session/set_config_option", { sessionId: this.#session, configId: id, value: wanted });
      if (!set) return "left";
      if (set.error) return missing;
      this.#options = fieldsOf(set.result).configOptions ?? this.#options;
    }
    return null;
  }

  async *ask(text: string): AsyncGenerator<Said, void> {
    this.#isAsked = true;
    this.#line.farewell = [{ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: this.#session } }];
    const done = yield* this.#call("session/prompt", { sessionId: this.#session, prompt: [{ type: "text", text }] });
    if (!done) return;
    this.#line.farewell = [];
    if (done.error) return yield { kind: "failed", why: fieldsOf(done.error).code === NOT_SIGNED_IN ? "signed-out" : "model" };
    const { stopReason, usage } = fieldsOf(done.result), used = fieldsOf(usage);
    if (usage) yield costOf({ read: used.inputTokens, written: used.outputTokens, reread: used.cachedReadTokens });
    yield stopReason === "end_turn" ? lastWord(this.#text) : { kind: "failed", why: ends[textOf(stopReason)] ?? "no-answer" };
  }
}

/** Antigravity as an ACP server on its input and output. */
export const acp: Harness = {
  command: () => ({ args: ["acp", "--sandbox", "--disable-telemetry"] }),
  async *talk(line, launch, question) {
    const conversation = new Conversation(line), why = (yield* conversation.open()) ?? (yield* conversation.choose(launch));
    if (why === "left") return;
    if (why) return yield { kind: "failed", why };
    const asked = await question();
    if ("why" in asked) return yield { kind: "failed", ...asked };
    yield* conversation.ask(asked.text);
  },
};

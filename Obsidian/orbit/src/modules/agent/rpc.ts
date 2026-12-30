import type { Why } from "../../contracts/agent.ts";
import { crewCannot, piFolder, type PiTools } from "../../contracts/crew.ts";
import { costOf, fieldsOf, isSignedOut, lastWord, listOf, textOf, whyOfStatus, type Fields, type Harness, type Line, type Said } from "./harness.ts";
import { bridgeBack, bridged, bridgeFile, bridgeTo, calls, inPi } from "./orbit-bridge.ts";

const ALONE = [
  "--mode", "rpc", "--no-session", "--no-extensions", "--no-mcp", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files", "--no-approve", "--offline",
];
const ends: Readonly<Record<string, Why>> = { length: "cut", aborted: "interrupted" };

const wordsOf = (message: Fields): string => listOf(message.content).map(fieldsOf).filter(({ type }) => type === "text").map(({ text }) => textOf(text)).join("");
function whyOf(message: string): Why {
  return isSignedOut(message) ? "signed-out" : whyOfStatus(Number(/(?:^\D{0,20}|\bstatus:?\s*)(\d{3})\b/i.exec(message)?.[1]));
}

function calledIn({ method, title, placeholder }: Fields): Fields {
  if (method !== "input" || title !== calls) return {};
  try { return fieldsOf(JSON.parse(textOf(placeholder))); } catch { return {}; }
}
const DIALOGS = new Set(["select", "confirm", "input", "editor"]);
/** What isn't one of its tools is a question for a person at Pi, and nobody sits there. */
async function reply(line: Line, asked: Fields, tools: PiTools | null, signal: AbortSignal, stop: (why: Why) => void): Promise<void> {
  if (!DIALOGS.has(textOf(asked.method))) return;
  const { name, input } = calledIn(asked), tool = tools?.offered.find(one => one.name === name), to = { type: "extension_ui_response", id: asked.id };
  if (!tools || !tool) return line.tell({ ...to, cancelled: true });
  const said = await tools.invoke({ name: tool.name, input: fieldsOf(input) }, signal)
    .catch((error: unknown) => ({ text: error instanceof Error ? error.message : String(error), isError: true }));
  if (signal.aborted) return;
  if ("why" in said) { stop(said.why); return; }
  await line.tell({ ...to, value: JSON.stringify(said) });
}

/** Pi goes on by itself after a failed attempt, so only `agent_settled` says that its last message is the answer. */
async function* answer(line: Line, records: AsyncGenerator<Fields, void>, tools: PiTools | null, isPlan: boolean, over: AbortController): AsyncGenerator<Said, void> {
  const used = { read: 0, written: 0, reread: 0, dollars: 0 };
  let text = "", last: Fields = {}, stopped: Why | null = null;
  const stop = (why: Why): void => { stopped ??= why; over.abort(); line.farewell = []; line.close(); };
  try {
  for await (const said of records) {
    if (stopped) return yield { kind: "failed", why: stopped };
    const message = fieldsOf(said.message), event = fieldsOf(said.assistantMessageEvent), data = fieldsOf(said.data);
    if (said.type === "response" && said.command === "prompt") {
      if (said.success !== true) return yield { kind: "failed", why: whyOf(textOf(said.error)) };
      if (data.disposition === "handled") return yield lastWord("");
    } else if (said.type === "extension_ui_request") void reply(line, said, tools, over.signal, stop).catch(() => { line.close(); });
    else if (said.type === "message_start" && message.role === "assistant") text = "";
    else if (said.type === "message_update" && event.type === "text_delta") yield { kind: "text", text: text += textOf(event.delta) };
    else if (said.type === "message_end" && message.role === "assistant") {
      const { input, output, cacheRead, cost } = fieldsOf(message.usage), { total } = fieldsOf(cost);
      last = message;
      used.read += Number(input ?? 0);
      used.written += Number(output ?? 0);
      used.reread += Number(cacheRead ?? 0);
      used.dollars += Number(total ?? 0);
    } else if (said.type === "agent_settled") {
      if (stopped) return yield { kind: "failed", why: stopped };
      line.farewell = [];
      // Pi counts nothing for a model whose price it doesn't know, nor for a subscription plan.
      yield costOf({ ...used, dollars: isPlan ? null : used.dollars || null });
      const stop = textOf(last.stopReason);
      if (stop === "error") return yield { kind: "failed", why: whyOf(textOf(last.errorMessage)) };
      return yield ends[stop] ? { kind: "failed", why: ends[stop] } : lastWord(wordsOf(last));
    }
  }
  } catch (error) {
    if (stopped) return yield { kind: "failed", why: stopped };
    throw error;
  }
  if (stopped) return yield { kind: "failed", why: stopped };
}

async function modelOf(line: Line, records: AsyncGenerator<Fields, void>): Promise<string | null> {
  await line.tell({ id: "state", type: "get_state" });
  for (;;) {
    const next = await records.next();
    if (next.done) return null;
    if (next.value.type !== "response" || next.value.id !== "state") continue;
    const { provider, id } = fieldsOf(fieldsOf(next.value.data).model);
    return `${textOf(provider)}/${textOf(id)}`;
  }
}

/** Pi over its RPC mode. Its own tools are off; it gets those of Orbit when Orbit has opened a door for the run. */
export const rpc: Harness = {
  command({ model, thinking, door, folder, voice }) {
    if (!folder || !piFolder(folder)) throw crewCannot("not-connected");
    const own = voice?.tools?.offered ?? [], bridge = door ? bridgeTo(door) : own.length ? bridgeBack(own) : null;
    return {
      args: [
        "--agent-dir", folder, ...ALONE, ...bridge ? ["--extension", bridgeFile, "--tools", (door ? bridged : own.map(({ name }) => inPi(name))).join(",")] : ["--no-tools"],
        ...voice ? ["--system-prompt", voice.says] : [],
        ...model === null ? [] : ["--model", model], ...thinking === null ? [] : ["--thinking", thinking],
      ],
      ...bridge && { files: { [bridgeFile]: bridge } },
    };
  },
  async *talk(line, { model, voice }, question) {
    const records = line.records(), now = await modelOf(line, records);
    if (now === null) return;
    if (model !== null && now !== model) return yield { kind: "failed", why: "gone" };
    const asked = await question();
    if ("why" in asked) return yield { kind: "failed", ...asked };
    line.farewell = [{ type: "clear_queue" }, { type: "abort" }];
    const images = asked.pictures?.map(({ data, mimeType }) => ({ type: "image", data, mimeType })), over = new AbortController();
    try {
      await line.tell({ id: "ask", type: "prompt", message: asked.text, ...images?.length && { images } });
      yield* answer(line, records, voice?.tools ?? null, Boolean(voice), over);
    } finally { over.abort(); }
  },
};

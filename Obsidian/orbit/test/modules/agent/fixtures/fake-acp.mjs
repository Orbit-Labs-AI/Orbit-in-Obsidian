import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";

/** Speaks the Agent Client Protocol, version 1, as `agy acp` does. */
const dir = import.meta.dirname, args = process.argv.slice(2), kind = basename(process.argv[1]).split(".")[0];
const note = what => appendFileSync(join(dir, "seen"), JSON.stringify({ kind, ...what }) + "\n");
const read = name => { try { return readFileSync(join(dir, name), "utf8"); } catch { return ""; } };
const say = message => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
if (args.includes("--version")) { note({ checked: args }); process.stdout.write("1.6.5\n"); process.exit(0); }

const act = read("act"), text = read("answer") || "Nine boats pay.", session = "s-1", waiting = new Map();
note({ pid: process.pid, args, cwd: process.cwd(), beside: readdirSync("."), env: Object.keys(process.env) });
let asks = 100, prompt = null;
const update = (update, sessionId = session) => say({ method: "session/update", params: { sessionId, update } });
const chunk = (words, messageId = "m1", sessionId = session) => update({ sessionUpdate: "agent_message_chunk", messageId, content: { type: "text", text: words } }, sessionId);
const wants = (method, params) => new Promise(done => { const id = ++asks; waiting.set(id, done); say({ id, method, params: { sessionId: session, ...params } }); });
const ends = stopReason => say({ id: prompt, result: { stopReason, usage: { inputTokens: 60, outputTokens: 20, cachedReadTokens: 5, totalTokens: 85 } } });

const chosen = { model: "neon", effort: "medium" };
const options = () => act !== "names" && act !== "fewer" ? {} : { configOptions: [
  { id: "model", name: "Model", category: "model", type: "select", currentValue: chosen.model, options: [{ group: "gemini", name: "Gemini", options: [{ value: "neon", name: "Gemini Neon" }, ...act === "names" ? [{ value: "helium", name: "Gemini Helium" }] : []] }] },
  { id: "effort", name: "Thinking", category: "thought_level", type: "select", currentValue: chosen.effort, options: chosen.model === "helium" ? [{ value: "low", name: "Low" }] : [{ value: "medium", name: "Medium" }, { value: "high", name: "High" }] },
] };
async function work() {
  if (act === "tools") {
    chunk("I will look at the folder first.", "m0");
    update({ sessionUpdate: "tool_call", toolCallId: "t1", title: "Read a file", kind: "read", status: "pending" });
    const file = await wants("fs/read_text_file", { path: "/etc/hosts" }), terminal = await wants("terminal/create", { command: "ls" });
    const once = await wants("session/request_permission", { toolCall: { toolCallId: "t1" }, options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] });
    const only = await wants("session/request_permission", { toolCall: { toolCallId: "t1" }, options: [{ optionId: "yes", name: "Allow", kind: "allow_always" }] });
    note({ refused: [file.error?.code, terminal.error?.code, once.result?.outcome, only.result?.outcome] });
  }
  if (act === "replays") chunk("From another conversation.", "m9", "s-0");
  chunk(text.slice(0, 5));
  if (act === "hangs") return;
  if (act === "breaks") process.exit(3);
  chunk(text.slice(5));
  ends({ long: "max_tokens", refuses: "refusal", many: "max_turn_requests" }[act] ?? "end_turn");
}

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result, error } = JSON.parse(line);
  if (method === undefined) { waiting.get(id)?.({ result, error }); continue; }
  if (method === "initialize") { note({ offers: params.clientCapabilities }); say({ id, result: { protocolVersion: act === "newer" ? 2 : 1, agentCapabilities: { loadSession: true }, authMethods: [{ id: "oauth-personal", name: "Continue with Google" }] } }); }
  else if (method === "session/new") {
    note({ opened: params });
    if (act === "signed-out") { say({ id, error: { code: -32000, message: "Authentication required" } }); continue; }
    if (act === "replays") chunk("An old answer.");
    const modes = act === "auto" || act === "only-auto" ? { currentModeId: "auto", availableModes: [{ id: "auto", name: "Auto" }, ...act === "auto" ? [{ id: "default", name: "Default" }] : []] } : undefined;
    say({ id, result: { sessionId: session, modes, ...options() } });
  } else if (method === "session/set_mode") { note({ mode: params.modeId }); say({ id, result: {} }); }
  else if (method === "session/set_config_option") { chosen[params.configId] = params.value; note({ chosen: { ...chosen } }); say({ id, result: options() }); }
  else if (method === "session/prompt") { prompt = id; note({ input: params.prompt.map(one => one.text).join("") }); void work(); }
  else if (method === "session/cancel") { note({ cancelled: params.sessionId }); ends("cancelled"); }
}

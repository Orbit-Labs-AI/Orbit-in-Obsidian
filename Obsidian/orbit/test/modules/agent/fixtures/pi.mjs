#!/usr/bin/env node
import { appendFileSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

/** Speaks as `pi` 1.12.0 does for what Orbit calls: --version, auth check, --list-models and its RPC mode with an extension over ctx.ui.input. */
const dir = import.meta.dirname, args = process.argv.slice(2), kind = basename(process.argv[1]).split(".")[0];
const note = what => appendFileSync(join(dir, "seen"), JSON.stringify({ kind, ...what }) + "\n");
const read = name => { try { return readFileSync(join(dir, name), "utf8"); } catch { return ""; } };
const say = message => process.stdout.write(JSON.stringify(message) + "\n");
const after = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : null;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

if (args.includes("--version")) { note({ checked: args }); process.stdout.write("1.12.0\n"); process.exit(0); }
if (args.includes("auth") && args.includes("check")) {
  note({ checked: args });
  const provider = after("--provider");
  if (read("act") === "signed-out") { process.stdout.write(JSON.stringify({ status: "not_ready", provider, reason: "credentials_not_configured" }) + "\n"); process.exit(1); }
  process.stdout.write(JSON.stringify({ status: "ready", provider, authType: "oauth" }) + "\n");
  process.exit(0);
}
if (args.includes("--list-models")) {
  note({ checked: args });
  if (read("act") === "signed-out") { process.stderr.write("No models available. Use /login to log into a provider via OAuth or API key.\n"); process.exit(1); }
  process.stdout.write("provider      model             context  max-out  thinking  images\n"
    + "openai-codex  gpt-6.2           400K     4.1K     yes       yes   \n"
    + "openai-codex  gpt-6.2-mini      400K     8.2K     no        no    \n"
    + "anthropic     claude-opus-5-6   1M       128K     yes       yes   \n");
  process.exit(0);
}

const files = readdirSync(".");
note({ pid: process.pid, args, cwd: process.cwd(), beside: files, modes: files.map(name => (statSync(name).mode & 0o777).toString(8)), env: Object.keys(process.env) });
const own = new Map();
if (after("--extension")) await (await import(pathToFileURL(join(process.cwd(), after("--extension"))).href)).default({ registerTool: tool => { own.set(tool.name, tool); } });

let aborted = false, ui = 0;
const pending = new Map();
const uiOf = {
  input(title, placeholder, options) {
    const id = `ui-${++ui}`;
    return new Promise((resolve, reject) => {
      pending.set(id, resolve);
      options?.signal?.addEventListener("abort", () => { if (pending.delete(id)) reject(new Error("aborted")); });
      say({ type: "extension_ui_request", id, method: "input", title, placeholder });
    });
  },
};
const usage = (input, output) => ({ input, output, cacheRead: 2, cacheWrite: 0, cost: { total: 0 } });
function message(words, stopReason) {
  say({ type: "message_start", message: { role: "assistant", content: [], stopReason: "pending" } });
  for (const delta of words ? [words.slice(0, 5), words.slice(5)] : []) say({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta } });
  say({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: words }], stopReason, usage: usage(40, 10) } });
}

async function work() {
  const state = read("act"), text = read("answer") || "Nine boats pay, and three lie empty.";
  say({ type: "agent_start" });
  if (state === "hangs") {
    say({ type: "message_start", message: { role: "assistant", content: [], stopReason: "pending" } });
    say({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "Nine boats" } });
    return;
  }
  if (state === "breaks") process.exit(3);
  if (own.size) {
    const name = own.has("orbit_read") ? "orbit_read" : [...own.keys()][0], tool = own.get(name);
    message("Let me look.", "toolUse");
    try {
      const answered = await tool.execute("t1", { operation: "task.list", input: {} }, undefined, undefined, { ui: uiOf });
      note({ tool: name, answered: JSON.stringify(answered).slice(0, 200) });
    } catch (error) { note({ tool: name, error: String(error) }); }
  }
  say({ type: "message_start", message: { role: "assistant", content: [], stopReason: "pending" } });
  for (const delta of text.match(/.{1,4}/gs) ?? []) {
    if (aborted) return;
    say({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta } });
    await wait(60);
  }
  if (aborted) return;
  say({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop", usage: usage(40, 10) } });
  say({ type: "agent_end", messages: [], willRetry: false });
  say({ type: "agent_settled", aborted: false });
}

for await (const line of createInterface({ input: process.stdin })) {
  let message;
  try { message = JSON.parse(line); } catch { continue; }
  const { id, type } = message, answer = more => say({ id, type: "response", command: type, success: true, ...more });
  if (type === "get_state") {
    const [provider, ...rest] = (after("--model") ?? "openai-codex/gpt-6.2").split("/"), model = rest.join("/");
    say({ id, type: "response", command: "get_state", success: true, data: {
      model: { id: model, name: model, provider, baseUrl: "http://127.0.0.1:47653/v1", input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, api: "openai-completions", reasoning: false, contextWindow: 128000, maxTokens: 4096 },
      thinkingLevel: "off", isStreaming: false, isCompacting: false, steeringMode: "one-at-a-time", followUpMode: "one-at-a-time", sessionId: "standin-session", autoCompactionEnabled: true, messageCount: 0, pendingMessageCount: 0,
    } });
  } else if (type === "prompt") {
    note({ input: message.message, images: message.images?.length ?? 0 });
    if (read("act") === "signed-out") { say({ id, type: "response", command: "prompt", success: false, error: "No API key found for the selected model.\n\nUse /login to log into a provider." }); continue; }
    answer({ data: { disposition: "started" } });
    void work();
  } else if (type === "extension_ui_response") {
    const resolve = pending.get(id);
    pending.delete(id);
    resolve?.(message.cancelled ? undefined : message.value);
  } else { if (type === "abort") aborted = true; note({ command: type }); answer({}); }
}

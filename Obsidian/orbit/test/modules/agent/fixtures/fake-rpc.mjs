import { appendFileSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

/** Speaks as `pi --mode rpc` 1.12.0 does, with the records that it was seen to write. */
const dir = import.meta.dirname, args = process.argv.slice(2), kind = basename(process.argv[1]).split(".")[0];
const note = what => appendFileSync(join(dir, "seen"), JSON.stringify({ kind, ...what }) + "\n");
const read = name => { try { return readFileSync(join(dir, name), "utf8"); } catch { return ""; } };
const say = message => process.stdout.write(JSON.stringify(message) + "\n");
if (args.includes("--version")) { note({ checked: args }); process.stdout.write("1.12.0\n"); process.exit(0); }
if (args.includes("auth") && args.includes("check")) {
  note({ checked: args });
  const provider = args[args.indexOf("--provider") + 1], state = read("act");
  process.stdout.write(JSON.stringify({ status: "ready", provider, authType: state === "key" ? "api_key" : "oauth", ...state === "leak" && { credentials: "synthetic-private-value" } }));
  process.exit(0);
}
if (args.includes("--list-models")) {
  note({ checked: args });
  if (read("act") === "plan") process.stdout.write("openai-codex  pro  1M  32K  yes  yes\n");
  process.stdout.write("provider   model            context  max-out  thinking  images\nanthropic  claude-opus-5-6  1M       128K     yes       yes   \nlocal      small            32K      8K       no        no    \n");
  process.exit(0);
}

const act = read("act"), text = read("answer") || "Nine boats pay.", after = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : null;
const files = readdirSync(".");
note({ pid: process.pid, args, cwd: process.cwd(), beside: files, modes: files.map(name => (statSync(name).mode & 0o777).toString(8)), env: Object.keys(process.env) });
const own = new Map();
if (after("--extension")) await (await import(pathToFileURL(join(process.cwd(), after("--extension"))).href)).default({ registerTool: tool => { own.set(tool.name, tool); } });

const pending = new Map();
let uiCalls = 0;
const ctx = {
  ui: {
    input(title, placeholder, opts) {
      const id = `ui-${++uiCalls}`;
      return new Promise(resolve => {
        const done = value => { pending.delete(id); opts?.signal?.removeEventListener("abort", onAbort); resolve(value); };
        const onAbort = () => done(undefined);
        opts?.signal?.addEventListener("abort", onAbort, { once: true });
        pending.set(id, response => done(response.cancelled ? undefined : response.value));
        say({ type: "extension_ui_request", id, method: "input", title, placeholder });
      });
    },
  },
};

const usage = (input, output) => ({ input, output, cacheRead: 2, cacheWrite: 0, cost: { total: 0.002 } });
function message(words, stopReason, more = {}) {
  say({ type: "message_start", message: { role: "assistant", content: [], stopReason: "pending" } });
  for (const delta of words ? [words.slice(0, 5), words.slice(5)] : []) say({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta } });
  say({ type: "message_end", message: { role: "assistant", content: [{ type: "thinking", thinking: "Hm." }, { type: "text", text: words }], stopReason, usage: usage(40, 10), ...more } });
}
async function work() {
  say({ type: "agent_start" });
  if (act === "hangs") { say({ type: "message_start", message: { role: "assistant" } }); say({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "Begun" } }); return; }
  if (act === "breaks") process.exit(3);
  if (own.size) {
    message("Let me look.", "toolUse");
    const wanted = read("tool") ? JSON.parse(read("tool")) : { name: "orbit_read", input: { operation: "task.list", input: {} } };
    const tool = own.get(wanted.name);
    try {
      const told = await tool.execute("t1", wanted.input, undefined, undefined, ctx);
      note({ tools: [...own.keys()], told });
    } catch (error) {
      note({ tools: [...own.keys()], toolError: error instanceof Error ? error.message : String(error) });
    }
  }
  if (act === "retries") { message("", "error", { errorMessage: "529: overloaded" }); say({ type: "agent_end", messages: [], willRetry: true }); }
  if (act === "busy") message("", "error", { errorMessage: "429: {\"message\":\"slow down\"}" });
  else message(text, act === "long" ? "length" : "stop");
  say({ type: "agent_end", messages: [], willRetry: false });
  say({ type: "agent_settled", aborted: false });
}

for await (const line of createInterface({ input: process.stdin })) {
  const parsed = JSON.parse(line), { id, type, message: promptText, images } = parsed;
  if (type === "extension_ui_response") {
    const settle = pending.get(id);
    if (settle) settle(parsed);
    continue;
  }
  const answer = more => say({ id, type: "response", command: type, success: true, ...more });
  if (type === "get_state") { const [provider, model] = (act === "another" ? "local/small" : after("--model") ?? "local/small").split("/"); answer({ data: { model: { provider, id: model }, thinkingLevel: after("--thinking") ?? "off" } }); }
  else if (type === "prompt") {
    note({ input: promptText, ...images && { images: images.map(one => ({ mimeType: one.mimeType, bytes: one.data.length })) } });
    if (act === "signed-out") { answer({ success: false, error: "No API key found for the selected model.\n\nUse /login to log into a provider." }); continue; }
    answer({ data: { disposition: act === "handled" ? "handled" : "started" } });
    if (act !== "handled") void work();
  } else {
    note({ command: type });
    answer({});
    if (type === "abort" && act === "hangs") {
      say({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "Begun" }], stopReason: "aborted", usage: usage(40, 2) } });
      say({ type: "agent_end", messages: [], willRetry: false });
      say({ type: "agent_settled", aborted: true });
    }
  }
}

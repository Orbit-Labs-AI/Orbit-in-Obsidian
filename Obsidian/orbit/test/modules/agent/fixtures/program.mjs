import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import process from "node:process";

const dir = import.meta.dirname, kind = basename(process.argv[1]).split(".")[0], args = process.argv.slice(2);
const note = what => appendFileSync(join(dir, "seen"), JSON.stringify({ kind, ...what }) + "\n");
const read = name => { try { return readFileSync(join(dir, name), "utf8"); } catch { return ""; } };
const says = value => process.stdout.write(typeof value === "string" ? value : JSON.stringify(value) + "\n");
const versions = { claude: "2.1.358 (Claude Code)", codex: "codex-cli 0.180.0", agy: "1.6.5", pi: "1.12.0" };
if (args.includes("--version")) {
  note({ checked: args });
  says((read("version") || versions[kind]) + "\n");
} else {
  const act = read("act");
  note({ pid: process.pid, args, cwd: process.cwd(), beside: readdirSync("."), env: Object.keys(process.env) });
  let input = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) input += chunk;
  note({ input });
  const text = read("answer") || "Nine boats pay.", begun = text.slice(0, 5), used = { input_tokens: 120, output_tokens: 45 };
  const speak = kind === "claude" ? {
    begin: () => says({ type: "system", subtype: "init", session_id: "s", tools: act === "tools" ? ["Read"] : [], mcp_servers: [] }),
    grow: words => says({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: words } } }),
    end: () => says({ type: "result", subtype: "success", is_error: false, api_error_status: null, api_error: null, result: text, total_cost_usd: 0.012, usage: { ...used, cache_read_input_tokens: 10 } }),
    refuse: status => says({ type: "result", subtype: "success", is_error: true, api_error_status: status, api_error: status ? "refused" : "no_credential", result: status ? `API Error: ${status}` : "Not logged in · Please run /login" }),
  } : {
    begin: () => { says({ type: "thread.started", thread_id: "t" }); says({ type: "turn.started" }); },
    grow: words => says({ type: "item.completed", item: { id: "item_0", type: "agent_message", text: words } }),
    end: () => { says({ type: "item.completed", item: { id: "item_1", type: "agent_message", text } }); says({ type: "turn.completed", usage: { ...used, cached_input_tokens: 10 } }); },
    refuse: status => status
      ? says({ type: "turn.failed", error: { message: `exceeded retry limit, last status: ${status} Too Many Requests.` } })
      : process.stderr.write("Reading prompt from stdin...\nError: Not logged in. Run `codex login` or set CODEX_API_KEY.\n"),
  };
  if (act === "nonsense") says("hello {not json\n[1,2]\n{\"type\":7}\n");
  else if (act === "much") for (let i = 0; i < 140; i++) says({ type: "noise", text: "x".repeat(64 * 1024) });
  else {
    if (act !== "signed-out" || kind === "claude") speak.begin();
    if (act === "signed-out" || act === "busy") { speak.refuse(act === "busy" ? 429 : null); process.exitCode = 1; }
    else {
      speak.grow(begun);
      if (act === "breaks") process.exitCode = 3;
      else if (act !== "hangs") speak.end();
      if (act === "hangs" || act === "lingers") setTimeout(() => {}, 60_000);
    }
  }
}

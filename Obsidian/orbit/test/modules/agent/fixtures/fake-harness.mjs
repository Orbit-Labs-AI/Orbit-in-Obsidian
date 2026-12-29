#!/usr/bin/env node
import process from "node:process";

const args = process.argv.slice(2);
const forbidden = new Set([
  "--dangerously-skip-permissions",
  "--allow-dangerously-skip-permissions",
  "--dangerously-bypass-approvals-and-sandbox",
  "--yolo",
  "-y",
]);

for (const arg of args) {
  if (forbidden.has(arg)) {
    process.stderr.write("forbidden flag: " + arg + "\n");
    process.exit(98);
  }
}

if (process.env.PI_SESSION_ID || process.env.PI_SESSION_FILE || process.env.MCP_POOL_HOME) {
  process.stderr.write("leaked parent session env\n");
  process.exit(99);
}

const write = obj => process.stdout.write(JSON.stringify(obj) + "\n");

if (args.includes("--version")) {
  process.stdout.write("2.1.358 (Fake Harness)\n");
} else if (args.includes("--list-models")) {
  process.stdout.write("provider model\nanthropic/claude-sonnet-4-6\nopenai/gpt-5.4\n");
} else {
  const prompt = args[args.length - 1] ?? "";
  const isCodex = args[0] === "exec";
  const isPi = args.includes("--mode") && args.includes("json");
  const isClaude = args.includes("--include-partial-messages");
  const mode = isCodex ? "codex" : isPi ? "pi" : isClaude ? "claude" : "agy";

  if (prompt.includes("TRIGGER_BIG")) {
    const chunk = "x".repeat(64 * 1024);
    const line = JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: chunk } } }) + "\n";
    let i = 0;
    const push = () => {
      while (i < 160) {
        i += 1;
        if (!process.stdout.write(line)) {
          process.stdout.once("drain", push);
          return;
        }
      }
    };
    push();
  } else if (prompt.includes("TRIGGER_HANG")) {
    if (mode === "claude") {
      write({ type: "system", subtype: "init", session_id: "sess-hang" });
      write({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Starting..." } } });
    } else if (mode === "pi") {
      write({ type: "session", id: "sess-hang" });
      write({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "Starting..." } });
    } else {
      write({ type: "delta", conversation_id: "sess-hang", text: "Starting..." });
    }
    setTimeout(() => {}, 60_000);
  } else if (prompt.includes("TRIGGER_ERROR")) {
    if (mode === "claude") {
      write({ type: "system", subtype: "init", session_id: "sess-err" });
      write({ type: "result", is_error: true, result: "simulated upstream error" });
    } else if (mode === "codex") {
      write({ type: "thread.started", thread_id: "sess-err" });
      write({ type: "turn.failed", error: { message: "simulated upstream error" } });
    } else {
      write({ type: "error", message: "simulated upstream error" });
    }
    process.exitCode = 1;
  } else if (prompt.includes("TRIGGER_EMPTY")) {
    if (mode === "claude") {
      write({ type: "system", subtype: "init", session_id: "sess-empty" });
    }
  } else {
    const reply = prompt.includes("TRIGGER_ECHO_ARGS")
      ? "ARGS:" + JSON.stringify(args.slice(0, -1))
      : "Answer from " + mode + ": ready.";
    if (mode === "claude") {
      write({ type: "system", subtype: "init", session_id: "sess-claude-1" });
      write({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: reply.slice(0, 8) } } });
      write({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: reply.slice(8) } } });
      write({ type: "result", subtype: "success", is_error: false, result: reply, total_cost_usd: 0.012, usage: { input_tokens: 120, output_tokens: 45, cache_read_input_tokens: 10 } });
    } else if (mode === "pi") {
      write({ type: "session", id: "sess-pi-1" });
      write({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: reply } });
      write({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: reply }], usage: { input: 80, output: 30, cacheRead: 5, cost: { total: 0.005 } } } });
      write({ type: "agent_end" });
    } else if (mode === "codex") {
      write({ type: "thread.started", thread_id: "sess-codex-1" });
      write({ type: "item.completed", item: { type: "agent_message", text: reply } });
      write({ type: "turn.completed", usage: { input_tokens: 90, output_tokens: 35, cached_input_tokens: 0 } });
    } else {
      write({ type: "delta", conversation_id: "sess-agy-1", text: reply });
      write({ type: "result", conversation_id: "sess-agy-1", text: reply, stop_reason: "end", usage: { input_tokens: 60, output_tokens: 20, cost_usd: 0.003 } });
    }
  }
}

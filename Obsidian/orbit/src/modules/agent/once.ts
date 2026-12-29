import {
  crewLimits,
  type CostRecord, type HarnessAdapter, type HarnessCapabilities, type HarnessEvent, type HarnessLaunch, type HarnessSession, type ProgramKind,
} from "../../contracts/crew.ts";
import type { Processes } from "../../contracts/services.ts";
import { assertExecutableSafe, assertSafeArgs, PROGRAM_SPECS } from "./programs.ts";

export function buildOnceArgs(launch: HarnessLaunch, prompt: string): readonly string[] {
  assertExecutableSafe(launch.executable);
  const model = launch.model && launch.model !== "default" ? launch.model : null;
  const thinking = launch.thinking;
  let args: string[];
  if (launch.kind === "claude") {
    args = [
      "-p",
      "--output-format", "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--restricted",
      "--strict-mcp-config",
      "--tools", "",
      "--permission-prompts", "none",
      ...(model ? ["--model", model] : []),
      ...(thinking ? ["--effort", thinking] : []),
      prompt,
    ];
  } else if (launch.kind === "codex") {
    args = [
      "exec",
      "--json",
      "--sandbox", "read-only",
      "--skip-git-repo-check",
      "-C", launch.cwd,
      ...(model ? ["-m", model] : []),
      ...(thinking ? ["--effort", thinking] : []),
      prompt,
    ];
  } else if (launch.kind === "agy") {
    args = [
      "-p",
      "--output-format", "stream-json",
      "--sandbox",
      ...(model ? ["--model", model] : []),
      ...(thinking ? ["--effort", thinking] : []),
      prompt,
    ];
  } else {
    args = [
      "-p",
      "--mode", "json",
      "--no-session",
      "--no-tools",
      "--no-extensions",
      "--no-skills",
      ...(model ? ["--model", model] : []),
      ...(thinking ? ["--thinking", thinking] : []),
      prompt,
    ];
  }
  assertSafeArgs(args);
  return args;
}

interface ParseState {
  seq: number;
  sessionId: string;
  text: string;
  gotPartials: boolean;
  gotAnswer: boolean;
  settled: boolean;
  failed: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0;
}

function optNum(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function extractTextBlocks(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map(part => {
      const rec = asRecord(part);
      return rec && rec["type"] === "text" && typeof rec["text"] === "string" ? rec["text"] : "";
    })
    .join("");
}

function nextSeq(state: ParseState): number {
  state.seq += 1;
  return state.seq;
}

function parseClaude(obj: Record<string, unknown>, state: ParseState, out: HarnessEvent[]): void {
  const type = obj["type"];
  if (type === "system" && typeof obj["session_id"] === "string") {
    state.sessionId = obj["session_id"];
    out.push({ kind: "accepted", seq: nextSeq(state), replay: false, sessionId: state.sessionId });
    return;
  }
  if (type === "stream_event") {
    const ev = asRecord(obj["event"]);
    const delta = asRecord(ev?.["delta"]);
    if (ev?.["type"] === "content_block_delta" && delta?.["type"] === "text_delta" && typeof delta["text"] === "string") {
      state.gotPartials = true;
      state.text += delta["text"];
      out.push({ kind: "draft", seq: nextSeq(state), replay: false, mode: "append", text: delta["text"] });
    }
    return;
  }
  if (type === "assistant") {
    const message = asRecord(obj["message"]);
    const chunk = extractTextBlocks(message?.["content"]);
    if (chunk && !state.gotPartials) {
      state.text = chunk;
      out.push({ kind: "draft", seq: nextSeq(state), replay: false, mode: "replace", text: chunk });
    }
    return;
  }
  if (type === "result") {
    const usage = asRecord(obj["usage"]);
    const usd = optNum(obj["total_cost_usd"]);
    if (usage || usd !== null) {
      const cost: CostRecord = {
        inputTokens: num(usage?.["input_tokens"]),
        outputTokens: num(usage?.["output_tokens"]),
        cacheReadTokens: num(usage?.["cache_read_input_tokens"]),
        amount: usd,
        currency: usd !== null ? "USD" : null,
        source: usd !== null ? "reported" : "unknown",
        scope: "turn",
        cumulative: true,
      };
      out.push({ kind: "usage", seq: nextSeq(state), replay: false, cost });
    }
    if (obj["is_error"] === true) {
      state.failed = true;
      out.push({ kind: "failed", seq: nextSeq(state), replay: false, why: "model", detail: typeof obj["result"] === "string" ? obj["result"] : undefined });
      return;
    }
    const finalText = typeof obj["result"] === "string" && obj["result"] ? obj["result"] : state.text;
    if (finalText) {
      state.text = finalText;
      state.gotAnswer = true;
      out.push({ kind: "answer", seq: nextSeq(state), replay: false, text: finalText });
    }
    state.settled = true;
    out.push({ kind: "settled", seq: nextSeq(state), replay: false, stopReason: String(obj["subtype"] ?? "success") });
  }
}

function parsePi(obj: Record<string, unknown>, state: ParseState, out: HarnessEvent[]): void {
  const type = obj["type"];
  if (type === "session" && typeof obj["id"] === "string") {
    state.sessionId = obj["id"];
    out.push({ kind: "accepted", seq: nextSeq(state), replay: false, sessionId: state.sessionId });
    return;
  }
  if (type === "message_update") {
    const ev = asRecord(obj["assistantMessageEvent"]);
    if (ev?.["type"] === "text_delta" && typeof ev["delta"] === "string") {
      state.gotPartials = true;
      state.text += ev["delta"];
      out.push({ kind: "draft", seq: nextSeq(state), replay: false, mode: "append", text: ev["delta"] });
    }
    return;
  }
  if (type === "tool_execution_start" && typeof obj["toolName"] === "string") {
    out.push({ kind: "activity", seq: nextSeq(state), replay: false, line: obj["toolName"].slice(0, crewLimits.maxActivity) });
    return;
  }
  if (type === "message_end") {
    const message = asRecord(obj["message"]);
    if (message?.["role"] !== "assistant") return;
    const text = extractTextBlocks(message["content"]);
    if (text && !state.gotPartials) {
      state.text = text;
      out.push({ kind: "draft", seq: nextSeq(state), replay: false, mode: "replace", text });
    }
    const usage = asRecord(message["usage"]);
    if (usage) {
      const costObj = asRecord(usage["cost"]);
      const total = optNum(costObj?.["total"]);
      const cost: CostRecord = {
        inputTokens: num(usage["input"]),
        outputTokens: num(usage["output"]),
        cacheReadTokens: num(usage["cacheRead"]),
        amount: total,
        currency: total !== null ? "USD" : null,
        source: total !== null ? "reported" : "unknown",
        scope: "turn",
        cumulative: false,
      };
      out.push({ kind: "usage", seq: nextSeq(state), replay: false, cost });
    }
    if (message["stopReason"] === "error") {
      state.failed = true;
      out.push({ kind: "failed", seq: nextSeq(state), replay: false, why: "model", detail: typeof message["errorMessage"] === "string" ? message["errorMessage"] : undefined });
    }
    return;
  }
  if (type === "agent_end") {
    if (!state.failed && state.text) {
      state.gotAnswer = true;
      out.push({ kind: "answer", seq: nextSeq(state), replay: false, text: state.text });
    }
    state.settled = true;
    out.push({ kind: "settled", seq: nextSeq(state), replay: false, stopReason: state.failed ? "error" : "end" });
  }
}

function parseCodex(obj: Record<string, unknown>, state: ParseState, out: HarnessEvent[]): void {
  const type = obj["type"];
  if (type === "thread.started" && typeof obj["thread_id"] === "string") {
    state.sessionId = obj["thread_id"];
    out.push({ kind: "accepted", seq: nextSeq(state), replay: false, sessionId: state.sessionId });
    return;
  }
  if (type === "item.completed") {
    const item = asRecord(obj["item"]);
    if (item?.["type"] === "agent_message" && typeof item["text"] === "string") {
      state.text = item["text"];
      out.push({ kind: "draft", seq: nextSeq(state), replay: false, mode: "replace", text: item["text"] });
    }
    return;
  }
  if (type === "turn.completed") {
    const usage = asRecord(obj["usage"]);
    if (usage) {
      const cost: CostRecord = {
        inputTokens: num(usage["input_tokens"]),
        outputTokens: num(usage["output_tokens"]),
        cacheReadTokens: num(usage["cached_input_tokens"]),
        amount: null,
        currency: null,
        source: "unknown",
        scope: "turn",
        cumulative: false,
      };
      out.push({ kind: "usage", seq: nextSeq(state), replay: false, cost });
    }
    if (state.text) {
      state.gotAnswer = true;
      out.push({ kind: "answer", seq: nextSeq(state), replay: false, text: state.text });
    }
    state.settled = true;
    out.push({ kind: "settled", seq: nextSeq(state), replay: false, stopReason: "completed" });
    return;
  }
  if (type === "turn.failed" || type === "error") {
    state.failed = true;
    const err = asRecord(obj["error"]);
    const detail = typeof obj["message"] === "string" ? obj["message"] : typeof err?.["message"] === "string" ? err["message"] : undefined;
    out.push({ kind: "failed", seq: nextSeq(state), replay: false, why: "model", detail });
  }
}

function parseAgy(obj: Record<string, unknown>, state: ParseState, out: HarnessEvent[]): void {
  const type = obj["type"];
  if (typeof obj["conversation_id"] === "string" && !state.sessionId) {
    state.sessionId = obj["conversation_id"];
    out.push({ kind: "accepted", seq: nextSeq(state), replay: false, sessionId: state.sessionId });
  }
  if (type === "delta" && typeof obj["text"] === "string") {
    state.gotPartials = true;
    state.text += obj["text"];
    out.push({ kind: "draft", seq: nextSeq(state), replay: false, mode: "append", text: obj["text"] });
    return;
  }
  if (type === "message" && obj["role"] === "assistant") {
    const text = extractTextBlocks(obj["content"]) || (typeof obj["text"] === "string" ? obj["text"] : "");
    if (text && !state.gotPartials) {
      state.text = text;
      out.push({ kind: "draft", seq: nextSeq(state), replay: false, mode: "replace", text });
    }
    return;
  }
  if (type === "result") {
    const usage = asRecord(obj["usage"]);
    if (usage) {
      const cost: CostRecord = {
        inputTokens: num(usage["input_tokens"]),
        outputTokens: num(usage["output_tokens"]),
        cacheReadTokens: num(usage["cache_read_tokens"]),
        amount: optNum(usage["cost_usd"]),
        currency: optNum(usage["cost_usd"]) !== null ? "USD" : null,
        source: optNum(usage["cost_usd"]) !== null ? "reported" : "unknown",
        scope: "turn",
        cumulative: true,
      };
      out.push({ kind: "usage", seq: nextSeq(state), replay: false, cost });
    }
    const finalText = typeof obj["text"] === "string" && obj["text"] ? obj["text"] : typeof obj["result"] === "string" && obj["result"] ? obj["result"] : state.text;
    if (finalText) {
      state.text = finalText;
      state.gotAnswer = true;
      out.push({ kind: "answer", seq: nextSeq(state), replay: false, text: finalText });
    }
    state.settled = true;
    out.push({ kind: "settled", seq: nextSeq(state), replay: false, stopReason: String(obj["stop_reason"] ?? "end") });
    return;
  }
  if (type === "error") {
    state.failed = true;
    out.push({ kind: "failed", seq: nextSeq(state), replay: false, why: "model", detail: typeof obj["message"] === "string" ? obj["message"] : undefined });
  }
}

export function parseOnceLine(kind: ProgramKind, rawLine: string, state: ParseState): readonly HarnessEvent[] {
  const line = rawLine.trim();
  if (!line.startsWith("{")) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return [];
  }
  const obj = asRecord(parsed);
  if (!obj) return [];
  const out: HarnessEvent[] = [];
  if (kind === "claude") parseClaude(obj, state, out);
  else if (kind === "pi") parsePi(obj, state, out);
  else if (kind === "codex") parseCodex(obj, state, out);
  else parseAgy(obj, state, out);
  return out;
}

class EventQueue implements AsyncIterable<HarnessEvent> {
  readonly #items: HarnessEvent[] = [];
  readonly #waiters: ((result: IteratorResult<HarnessEvent>) => void)[] = [];
  #closed = false;

  push(event: HarnessEvent): void {
    if (this.#closed) return;
    const waiter = this.#waiters.shift();
    if (waiter) waiter({ value: event, done: false });
    else this.#items.push(event);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    while (this.#waiters.length) this.#waiters.shift()!({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<HarnessEvent> {
    return {
      next: () => {
        if (this.#items.length) return Promise.resolve({ value: this.#items.shift()!, done: false });
        if (this.#closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise(resolve => this.#waiters.push(resolve));
      },
    };
  }
}

export function createOnceAdapter(processes: Processes): HarnessAdapter {
  return {
    protocol: "once",
    kinds: ["claude", "codex", "agy", "pi"],
    async open(launch: HarnessLaunch, openSignal: AbortSignal): Promise<HarnessSession> {
      assertExecutableSafe(launch.executable);
      const spec = PROGRAM_SPECS[launch.kind];
      const capabilities: HarnessCapabilities = {
        partials: launch.kind !== "codex",
        steering: false,
        permissions: false,
        resume: false,
        orbitTools: false,
        bounded: spec.bounded,
        cost: launch.kind === "claude" || launch.kind === "pi" ? "reported" : "unknown",
      };
      const queue = new EventQueue();
      const ownAbort = new AbortController();
      let submitted = false;
      let running: Promise<void> | null = null;
      const state: ParseState = { seq: 0, sessionId: String(launch.run), text: "", gotPartials: false, gotAnswer: false, settled: false, failed: false };

      const pump = async (prompt: string, runSignal: AbortSignal): Promise<void> => {
        const signal = AbortSignal.any([openSignal, runSignal, ownAbort.signal]);
        const args = buildOnceArgs(launch, prompt);
        const decoder = new TextDecoder();
        let buffer = "";
        let totalBytes = 0;
        let handle;
        try {
          handle = processes.open({ program: launch.executable, args, cwd: launch.cwd }, signal);
        } catch (error) {
          queue.push({ kind: "failed", seq: nextSeq(state), replay: false, why: "unavailable", detail: error instanceof Error ? error.message : String(error) });
          queue.close();
          return;
        }
        try {
          for await (const chunk of handle.out) {
            totalBytes += chunk.byteLength;
            if (totalBytes > crewLimits.maxOutputBytes) {
              state.failed = true;
              ownAbort.abort();
              queue.push({ kind: "failed", seq: nextSeq(state), replay: false, why: "cut", detail: "Output exceeded 8 MiB limit" });
              await handle.ended.catch(() => undefined);
              return;
            }
            buffer += decoder.decode(chunk, { stream: true });
            let nl = buffer.indexOf("\n");
            while (nl !== -1) {
              const line = buffer.slice(0, nl);
              buffer = buffer.slice(nl + 1);
              for (const ev of parseOnceLine(launch.kind, line, state)) queue.push(ev);
              nl = buffer.indexOf("\n");
            }
          }
          buffer += decoder.decode();
          if (buffer.trim()) {
            for (const ev of parseOnceLine(launch.kind, buffer, state)) queue.push(ev);
          }
          const code = await handle.ended;
          if (signal.aborted) {
            queue.push({ kind: "disconnected", seq: nextSeq(state), replay: false, detail: "aborted" });
          } else if (code !== 0 && !state.failed) {
            queue.push({ kind: "failed", seq: nextSeq(state), replay: false, why: "model", detail: `exit ${code}` });
          } else if (!state.failed && !state.gotAnswer) {
            if (state.text) {
              state.gotAnswer = true;
              queue.push({ kind: "answer", seq: nextSeq(state), replay: false, text: state.text });
              if (!state.settled) queue.push({ kind: "settled", seq: nextSeq(state), replay: false, stopReason: "eof" });
            } else {
              queue.push({ kind: "failed", seq: nextSeq(state), replay: false, why: "no-answer" });
            }
          }
        } catch (error) {
          if (signal.aborted) {
            queue.push({ kind: "disconnected", seq: nextSeq(state), replay: false, detail: "aborted" });
          } else if (!state.failed) {
            queue.push({ kind: "failed", seq: nextSeq(state), replay: false, why: "model", detail: error instanceof Error ? error.message : String(error) });
          }
        } finally {
          await handle.ended.catch(() => undefined);
          queue.close();
        }
      };

      return {
        get sessionId() {
          return state.sessionId;
        },
        capabilities,
        events: queue,
        async submit(prompt: string, runSignal: AbortSignal) {
          if (submitted || openSignal.aborted || ownAbort.signal.aborted) return "rejected";
          submitted = true;
          running = pump(prompt, runSignal);
          return "started";
        },
        async cancel() {
          ownAbort.abort();
          if (running) await running.catch(() => undefined);
        },
        async close() {
          ownAbort.abort();
          if (running) await running.catch(() => undefined);
          queue.close();
        },
      };
    },
  };
}

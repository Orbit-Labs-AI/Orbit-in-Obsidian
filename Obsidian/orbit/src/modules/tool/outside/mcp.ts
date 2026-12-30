import { getHelp, runSteps, tools, type OutsideReply } from "../../../contracts/tool.ts";
import { digest, type Json } from "../../../kernel/index.ts";
import type { PlanProgress } from "../steps.ts";

export interface McpChange extends PlanProgress {
  readonly key: string;
}

export interface McpBridge {
  instructions(): string;
  wait(ms: number, signal: AbortSignal): Promise<void>;
  call(toolName: "help" | "read" | "change", args: Record<string, Json>, signal: AbortSignal, change?: McpChange): Promise<OutsideReply>;
}

const PROTOCOL_VERSION = "2025-03-26";
const CHANGE_WAIT_MS = 45_000;

interface JsonRpcRequest {
  readonly jsonrpc?: string;
  readonly id?: string | number | null;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
}

function rpcOk(id: string | number | null | undefined, result: unknown) {
  return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: id ?? null, result }) };
}

function rpcError(id: string | number | null | undefined, code: number, message: string, data?: unknown) {
  return { status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data !== undefined ? { data } : {}) } }) };
}

export function mcpToolDefinitions() {
  return [
    {
      name: "help",
      description: tools.help.what.en,
      inputSchema: tools.help.input.json,
    },
    {
      name: "read",
      description: tools.read.what.en,
      inputSchema: tools.read.input.json,
    },
    {
      name: "change",
      description: tools.change.what.en,
      inputSchema: tools.change.input.json,
    },
  ];
}

export async function handleMcpBody(
  body: string,
  bridge: McpBridge,
  signal: AbortSignal,
  waitMs = CHANGE_WAIT_MS,
): Promise<{ readonly status: number; readonly body: string }> {
  let req: JsonRpcRequest;
  try {
    const parsed = JSON.parse(body);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { status: 400, body: JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } }) };
    }
    req = parsed as JsonRpcRequest;
  } catch {
    return { status: 400, body: JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) };
  }

  const method = req.method;
  if (typeof method !== "string") return rpcError(req.id, -32600, "Invalid Request");

  if (method === "notifications/initialized") {
    return { status: 202, body: "" };
  }
  if (method === "ping") {
    return rpcOk(req.id, {});
  }
  if (method === "initialize") {
    return rpcOk(req.id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: "orbit", version: "0.1.0-dev.24" },
      instructions: bridge.instructions(),
    });
  }
  if (method === "tools/list") {
    return rpcOk(req.id, { tools: mcpToolDefinitions() });
  }
  if (method === "tools/call") {
    const params = req.params ?? {};
    const name = params["name"];
    const args = (params["arguments"] && typeof params["arguments"] === "object" && !Array.isArray(params["arguments"])
      ? params["arguments"]
      : {}) as Record<string, Json>;

    if (name !== "help" && name !== "read" && name !== "change") {
      return rpcError(req.id, -32602, `Unknown tool: ${String(name)}`);
    }

    let reply: OutsideReply;
    if (name === "change") {
      const change: McpChange = { key: digest(JSON.stringify([req.id, args])) };
      const work = bridge.call(name, args, signal, change);
      const waitStop = new AbortController();
      const timeout = bridge.wait(waitMs, AbortSignal.any([signal, waitStop.signal])).then((): OutsideReply => {
        const plan = change.current?.();
        return { ok: true, result: plan
          ? { state: "waits", plan, note: "Use read with tool.get-steps and this plan in the same session. Do not send the change again." }
          : { state: "waits", note: "No plan is available yet. Ask the person to check Orbit. Do not send the change again." } };
      });
      try {
        reply = await Promise.race([work, timeout]);
      } finally {
        waitStop.abort();
      }
    } else {
      reply = await bridge.call(name, args, signal);
    }

    if (!reply.ok) {
      return rpcOk(req.id, {
        isError: true,
        content: [{ type: "text", text: JSON.stringify({ code: reply.code, error: reply.error, ...(reply.detail !== undefined ? { detail: reply.detail } : {}) }) }],
      });
    }
    const text = typeof reply.result === "string" ? reply.result : JSON.stringify(reply.result);
    return rpcOk(req.id, { content: [{ type: "text", text }] });
  }

  return rpcError(req.id, -32601, `Method not found: ${method}`);
}

export { getHelp, runSteps };

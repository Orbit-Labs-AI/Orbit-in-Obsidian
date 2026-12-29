import type { FileSystemAdapter, Plugin } from "obsidian";
import { commandLine, type CommandReply } from "../contracts/platform.ts";
import type { OutsideRequest } from "../contracts/tool.ts";
import type { Orbit } from "../kernel/index.ts";

export function registerCommand(
  plugin: Plugin,
  live: () => Promise<Orbit | undefined>,
  take: (orbit: Orbit, way: "command-line", request: OutsideRequest, session: string, signal: AbortSignal) => Promise<CommandReply>,
  language: "zh" | "en",
) {
  const adapter = plugin.app.vault.adapter as Partial<FileSystemAdapter>;
  if (typeof plugin.registerCliHandler !== "function" || typeof adapter.getBasePath !== "function") return;
  const zh = language === "zh";
  plugin.registerCliHandler(commandLine.id, zh ? "在这个仓库中向 Orbit 发送请求或查询结果" : "Send a request to Orbit in this vault or check its result", {
    request: { value: "ticket", description: zh ? "私有请求的票据" : "Private request ticket" },
    became: { value: "ticket", description: zh ? "只查询上次请求的结果" : "Check an earlier request without running it again" },
  }, async params => {
    const orbit = await live();
    if (!orbit || !adapter.getBasePath || orbit.me.signal.aborted) return commandLine.declined;
    const { handleCommand } = await import("./desktop/cli.ts");
    return handleCommand(params, {
      vault: adapter.getBasePath(), signal: orbit.me.signal, clock: orbit.host.clock,
      take: (request, session, signal) => take(orbit, "command-line", request, session, signal),
    });
  });
}

import { commandLine, outsideRequest, type CommandReply } from "../../contracts/platform.ts";
import { outside, type Outside, type OutsideRequest } from "../../contracts/tool.ts";
import type { Params } from "../../contracts/links.ts";
import type { Item, Orbit } from "../../kernel/index.ts";

export async function takeOutside(orbit: Orbit, way: "command-line" | "link", request: OutsideRequest, session: string, signal: AbortSignal): Promise<CommandReply> {
  const stop = AbortSignal.any([orbit.me.signal, signal]);
  const disabled = () => ({ ok: false as const, code: "tool-off", error: orbit.me.say(commandLine.disabled) });
  let item: Item<Record<never, never>, Outside> | undefined;
  const end = orbit.me.items(outside, items => { item = items.find(x => x.module === "tool" && x.id === "tool.outside-here"); });
  end();
  if (!item || stop.aborted) return disabled();
  const door = await item.load();
  if (!door || stop.aborted || !orbit.me.isOn(orbit.part("tool").of)) return disabled();
  return door.take({ way, session, agent: way === "link" ? "orbit-link" : "orbit-cli" }, request, stop);
}

export function fromLink(params: Params): OutsideRequest | null {
  if (params.dry !== undefined && params.dry !== "true" && params.dry !== "false") return null;
  return outsideRequest({
    ...params,
    input: params.input === undefined ? {} : JSON.parse(params.input),
    ...(params.dry !== undefined && { dry: params.dry === "true" }),
    ...(params.expect !== undefined && { expect: JSON.parse(params.expect) }),
  });
}

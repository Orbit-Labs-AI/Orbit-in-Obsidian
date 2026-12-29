import type { AgentId, OldName } from "../../contracts/identity.ts";
import { ME, UNKNOWN } from "./legacy.ts";
import { isOpaqueId } from "../../shared/author.ts";

export const oldFromOf = (old: unknown): string => {
  if (typeof old === "object" && old !== null && "from" in old && typeof (old as { from?: unknown }).from === "string") {
    return (old as { from: string }).from;
  }
  return "old";
};

export const oldName = (from: string, name: string): OldName => `old:${from.split("/")[0]}:${name}`;

export const oldAgentDisplayName = (id: AgentId): string => {
  if (id.startsWith("old:")) {
    const raw = id.slice(4).trim();
    return raw && !isOpaqueId(raw) ? raw : "";
  }
  if (id.toLowerCase() === "alphaino") return "AlphainO";
  return "";
};

export function oldDisplayName(from: string, rawPerson: string, language: "zh" | "en" = "en"): string {
  if (rawPerson === ME && from.split("/")[0] === "personal") {
    return language === "zh" ? "早先的个人版" : "Earlier Personal version";
  }
  if (rawPerson.startsWith("gh-")) {
    const stripped = rawPerson.slice(3);
    return isOpaqueId(stripped) ? "" : stripped;
  }
  if (rawPerson.startsWith("old:")) {
    const stripped = rawPerson.slice(4);
    return isOpaqueId(stripped) ? "" : stripped;
  }
  if (rawPerson === UNKNOWN || isOpaqueId(rawPerson)) return "";
  return rawPerson;
}

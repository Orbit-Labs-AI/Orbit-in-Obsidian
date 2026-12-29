import { GITHUB_LOGIN, personOfLogin, type AgentId, type By, type OldName, type PersonId } from "../../contracts/identity.ts";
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

export const ME: PersonId = "me";
export const UNKNOWN: PersonId = "unknown";
export const agentOfHarness = (harness: string): AgentId => `old:${harness}`;
export const harnessOf = (agent: AgentId) => (agent.startsWith("old:") ? agent.slice(4) : null);
export const sameReceiver = (a: AgentId, b: AgentId) =>
  a === b || (harnessOf(a) !== null && harnessOf(a)?.toLowerCase() === harnessOf(b)?.toLowerCase());

export function loginFromEmail(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const trimmed = email.trim();
  const match = /^(?:\d+\+)?([^@\s<>]+)@users\.noreply\.github\.com$/i.exec(trimmed);
  if (!match) return null;
  const login = match[1]!.toLowerCase();
  return GITHUB_LOGIN.test(login) ? login : null;
}

export interface OldAuthors {
  readonly edition: "team" | "personal";
  readonly authors: readonly string[];
  readonly agent?: { readonly harness: string; readonly model: string } | null;
}

export function readOldAuthors({ edition, authors, agent: label }: OldAuthors): readonly By[] {
  const names = authors.filter(one => one !== "agent");
  const people = new Set(
    names.map(one => (edition === "team" ? personOfLogin(one) : one === "me" || one === "local" ? ME : `old:${one}`)),
  );
  const agent = label
    ? { id: agentOfHarness(label.harness), model: label.model }
    : authors.includes("agent")
      ? { id: UNKNOWN }
      : undefined;
  if (agent && !people.size) people.add(UNKNOWN);
  return [...people].map(person => (agent ? { person, agent } : { person }));
}

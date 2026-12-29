import { GITHUB_LOGIN, personOfLogin, type AgentId, type By, type PersonId } from "../../contracts/identity.ts";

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

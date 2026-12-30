import type { Plan, Report, Side } from "./types.ts";

export interface PeerIdentity {
  readonly name: string;
  readonly personId?: string | undefined;
}

export function peerOf(plan: Plan, reports: Partial<Record<Side, Report>>, side: Side): PeerIdentity {
  return { name: plan.people[side], personId: reports[side]?.personId };
}

export function peersOf(plan: Plan, reports: Partial<Record<Side, Report>>): readonly PeerIdentity[] {
  return [peerOf(plan, reports, "here"), peerOf(plan, reports, "mini")];
}

export function samePeerAuthor(author: string, peer: PeerIdentity): boolean {
  const value = author.trim();
  if (!value) return false;
  return value === peer.name || Boolean(peer.personId && value === peer.personId);
}

export function sharedLineError(report: Report, path: string, words: string, author: string, label: string): string | null {
  const shared = report.shared;
  if (!shared) return "the bare repository did not report the shared revision and blame";
  if ("error" in shared) return `cannot read the shared branch: ${shared.error}`;
  if (!/^[0-9a-f]{40}$/.test(shared.revision)) return "invalid shared revision";
  const lines = shared.blame[path]?.filter(entry => entry.line.includes(words)) ?? [];
  const source = `git blame ${shared.revision} -- ${path}`;
  if (!lines.length) return `${source}: missing ${label}`;
  const wrong = lines.find(entry => entry.author !== author);
  return wrong ? `${source}: ${label} attributed to ${wrong.author || "nobody"} instead of ${author}: ${wrong.line}` : null;
}

export function describeAuthor(author: string, peers: readonly PeerIdentity[]): string {
  const hit = peers.find(peer => samePeerAuthor(author, peer));
  return hit ? hit.name : author;
}

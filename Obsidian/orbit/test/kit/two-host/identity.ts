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

export function describeAuthor(author: string, peers: readonly PeerIdentity[]): string {
  const hit = peers.find(peer => samePeerAuthor(author, peer));
  return hit ? hit.name : author;
}

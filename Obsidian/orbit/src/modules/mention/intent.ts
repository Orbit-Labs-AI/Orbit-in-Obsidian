type ExplicitProposal = Readonly<{
  actorId: string;
  content: string;
  revision: string;
} & (
  | { kind: "agent"; ownerId: string; agentId: string }
  | { kind: "external-tool"; toolId: string }
)>;

export type MentionProposal = { readonly kind: "reference" } | ExplicitProposal;

export type MentionEvent = Readonly<{ localId: symbol } & (
  | { kind: "select" | "submit" | "confirm"; proposal: MentionProposal }
  | { kind: "cancel" }
)>;

const pending = Symbol("pending mention");

export type MentionState = "ready" | "closed" | Readonly<{ localId: symbol; [pending]: ExplicitProposal }>;

type Step = Readonly<{ state: MentionState; decision: "inert" | "confirm" | "request" }>;

const closed = Object.freeze({ state: "closed", decision: "inert" });
const request = Object.freeze({ state: "closed", decision: "request" });

function concrete(id: string): boolean {
  return typeof id === "string" && id !== "" && id !== "*" && id === id.trim();
}

function explicit(proposal: MentionProposal): proposal is ExplicitProposal {
  if (!proposal || proposal.kind === "reference" || !concrete(proposal.actorId)
    || !concrete(proposal.revision) || typeof proposal.content !== "string") return false;
  if (proposal.kind === "agent") return concrete(proposal.ownerId) && concrete(proposal.agentId);
  return proposal.kind === "external-tool" && concrete(proposal.toolId);
}

function sameProposal(a: ExplicitProposal, b: ExplicitProposal): boolean {
  if (a.actorId !== b.actorId || a.revision !== b.revision || a.content !== b.content) return false;
  if (a.kind === "agent") return b.kind === "agent" && a.ownerId === b.ownerId && a.agentId === b.agentId;
  return b.kind === "external-tool" && a.toolId === b.toolId;
}

export function decideMention(state: MentionState, event: MentionEvent): Step {
  if (state === "closed" || typeof event?.localId !== "symbol") return { state, decision: "inert" };
  const proposing = event.kind === "select" || event.kind === "submit";
  if (state !== "ready" && state.localId !== event.localId) {
    return proposing ? closed : { state, decision: "inert" };
  }
  if (event.kind === "cancel") return closed;
  if (!proposing && event.kind !== "confirm") return { state, decision: "inert" };

  const { proposal, localId } = event;
  if (!explicit(proposal)) return closed;
  if (state !== "ready") {
    if (!sameProposal(state[pending], proposal)) return closed;
    return event.kind === "confirm" ? request : { state, decision: "inert" };
  }

  if (event.kind === "confirm") return closed;
  if (proposal.kind === "agent" && proposal.actorId === proposal.ownerId) return request;
  const next = Object.freeze({ localId, [pending]: Object.freeze({ ...proposal }) });
  return { state: next, decision: "confirm" };
}

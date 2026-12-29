import {
  isHumanActor,
  type ActionCheck,
  type ActionName,
  type Actor,
  type AllowedActions,
  type CountedDecision,
  type DecisionInput,
  type DecisionPhase,
  type PersonActionPermission,
  type RevisitState,
  type TallyResult,
  type VotePermission,
  type WaitingFor,
} from "./types.ts";

export function resolveTieBreaker(decision: DecisionInput, teamTieBreaker?: string): string {
  if (decision.decider) return decision.decider;
  if (teamTieBreaker) return teamTieBreaker;
  return decision.owner;
}

export interface AllowedContext {
  readonly decision: DecisionInput;
  readonly workspace: "team" | "solo";
  readonly phase: DecisionPhase;
  readonly counting: boolean;
  readonly conflicted: boolean;
  readonly archived: boolean;
  readonly waiting: WaitingFor;
  readonly result: TallyResult;
  readonly outcome: string;
  readonly hasApplied: boolean;
  readonly tieBreaker: string;
  readonly tiebreakUnlocked: boolean;
  readonly eligible: readonly string[];
  readonly revisit: RevisitState;
}

const NONE_PERSON: PersonActionPermission = {
  allowed: false,
  people: [],
  adminsAllowed: false,
};

function personAllow(people: readonly string[], adminsAllowed: boolean): PersonActionPermission {
  return { allowed: people.length > 0, people, adminsAllowed };
}

function personDeny(reason: string): PersonActionPermission {
  return { allowed: false, people: [], adminsAllowed: false, reason };
}

export function computeAllowedActions(ctx: AllowedContext): AllowedActions {
  const {
    decision,
    workspace,
    phase,
    counting,
    conflicted,
    archived,
    waiting,
    result,
    outcome,
    hasApplied,
    tieBreaker,
    tiebreakUnlocked,
    eligible,
    revisit,
  } = ctx;

  const owners = decision.owner ? [decision.owner] : [];
  const isTeam = workspace === "team";

  if (archived) {
    return {
      vote: { allowed: false, scope: "none", eligible: [], reason: "archived" },
      end: personDeny("archived"),
      tiebreak: personDeny("archived"),
      conclude: personDeny("archived"),
      apply: personDeny("archived"),
      reopen: personDeny("archived"),
      revisit: personDeny("archived"),
      resolveConflict: personDeny("archived"),
    };
  }

  if (conflicted) {
    return {
      vote: { allowed: false, scope: "none", eligible: [], reason: "conflicted" },
      end: personDeny("conflicted"),
      tiebreak: personDeny("conflicted"),
      conclude: personDeny("conflicted"),
      apply: personDeny("conflicted"),
      reopen: personDeny("conflicted"),
      revisit: personDeny("conflicted"),
      resolveConflict: personAllow(owners, isTeam),
    };
  }

  let vote: VotePermission;
  if (!isTeam) {
    vote = { allowed: false, scope: "none", eligible: [], reason: "solo" };
  } else if (phase === "open" && !counting) {
    vote = {
      allowed: true,
      scope: eligible.length > 0 ? "eligible" : "any-member",
      eligible,
    };
  } else {
    vote = {
      allowed: false,
      scope: "none",
      eligible,
      reason: counting ? "counting" : phase,
    };
  }

  let end: PersonActionPermission;
  if (!isTeam) {
    end = personDeny("solo");
  } else if (phase !== "open") {
    end = personDeny(counting ? "counting" : phase);
  } else if (result.incomplete) {
    end = personDeny("held");
  } else if (result.empty) {
    end = personDeny("empty");
  } else if (result.belowQuorum) {
    end = personDeny("below-quorum");
  } else {
    end = personAllow(owners, true);
  }

  let tiebreak: PersonActionPermission;
  if (!isTeam) {
    tiebreak = personDeny("solo");
  } else if (phase === "ended" && waiting === "tiebreak") {
    if (!tiebreakUnlocked) {
      tiebreak = personDeny("grace-period");
    } else {
      tiebreak = personAllow(tieBreaker ? [tieBreaker] : owners, false);
    }
  } else if (phase === "counting" && result.tied && result.tied.length > 1 && !result.other && !result.incomplete) {
    tiebreak = personDeny("counting");
  } else {
    tiebreak = personDeny("not-tied");
  }

  let conclude: PersonActionPermission;
  if (phase === "draft") {
    conclude = personDeny("draft");
  } else if (!isTeam) {
    conclude = personAllow(owners, false);
  } else if (phase === "open" || phase === "counting" || phase === "ended" || phase === "closed") {
    const deciders = tieBreaker && tieBreaker !== decision.owner ? [decision.owner, tieBreaker] : owners;
    conclude = personAllow(deciders, true);
  } else {
    conclude = personDeny(phase);
  }

  const hasDecision =
    Boolean(outcome) ||
    (isTeam && result.kind === "multiple" && (phase === "ended" || phase === "closed") && !result.empty && !result.belowQuorum && !result.incomplete);

  let apply: PersonActionPermission;
  if (hasApplied) {
    apply = personDeny("already-applied");
  } else if (!hasDecision) {
    apply = personDeny("not-decided");
  } else if (phase === "closed" || phase === "ended" || phase === "chosen") {
    apply = personAllow(owners, isTeam);
  } else {
    apply = personDeny(phase);
  }

  let reopen: PersonActionPermission;
  if (phase === "closed" || phase === "ended" || phase === "chosen" || phase === "applied") {
    reopen = personAllow(owners, isTeam);
  } else {
    reopen = personDeny(phase);
  }

  let revisitPerm: PersonActionPermission;
  if (revisit.status === "due" || revisit.status === "soon") {
    revisitPerm = personAllow(owners, isTeam);
  } else {
    revisitPerm = personDeny(revisit.status === "none" ? "no-revisit" : revisit.status);
  }

  return {
    vote,
    end,
    tiebreak,
    conclude,
    apply,
    reopen,
    revisit: revisitPerm,
    resolveConflict: NONE_PERSON,
  };
}

const PROPOSEABLE_FINAL_ACTIONS: ReadonlySet<ActionName> = new Set([
  "end",
  "tiebreak",
  "conclude",
  "apply",
]);

export function canAct(
  state: CountedDecision,
  action: ActionName,
  by: Actor,
  options: { readonly isAdmin?: boolean } = {},
): ActionCheck {
  if (!by.person) return { allowed: false, asProposal: false, reason: "no-actor" };

  if (action === "vote") {
    if (!isHumanActor(by)) return { allowed: false, asProposal: false, reason: "agent-cannot-vote" };
    const perm = state.allowed.vote;
    if (!perm.allowed) return { allowed: false, asProposal: false, reason: perm.reason ?? "not-allowed" };
    if (perm.scope === "eligible" && !perm.eligible.includes(by.person)) {
      return { allowed: false, asProposal: false, reason: "not-eligible" };
    }
    return { allowed: true, asProposal: false };
  }

  const perm = state.allowed[action];
  if (!perm.allowed) {
    return { allowed: false, asProposal: false, reason: perm.reason ?? "not-allowed" };
  }
  const personAuthorized =
    perm.people.includes(by.person) || (perm.adminsAllowed && options.isAdmin === true);

  if (!personAuthorized) {
    return { allowed: false, asProposal: false, reason: "not-authorized" };
  }

  if (!isHumanActor(by)) {
    if (PROPOSEABLE_FINAL_ACTIONS.has(action)) {
      return { allowed: false, asProposal: true, reason: "agent-must-propose" };
    }
    return { allowed: false, asProposal: false, reason: "human-only" };
  }

  return { allowed: true, asProposal: false };
}

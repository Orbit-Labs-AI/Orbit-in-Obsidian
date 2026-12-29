export const EXTENSION_DAYS = 3;
export const MAX_EXTENSIONS = 3;
export const VOTE_GRACE_MS = 120_000;
export const DAY_MS = 86_400_000;
export const MAX_CLOCK_AHEAD_MS = DAY_MS;
export const DEFAULT_WAKE_CAP_MS = 15 * 60_000;
export const LEGACY_DECISION_FORMAT = 2;

export interface AgentRef {
  readonly id: string;
  readonly model?: string | undefined;
  readonly session?: string | undefined;
}

export interface Actor {
  readonly person: string;
  readonly agent?: AgentRef | undefined;
}

export interface DecisionOption {
  readonly id: string;
  readonly label: string;
  readonly pros?: readonly string[] | undefined;
  readonly cons?: readonly string[] | undefined;
  readonly description?: string | undefined;
}

export type VoteMode = "single" | "multiple";
export type DecisionStatus = "draft" | "open" | "closed";
export type WordingChangeKind = "initial" | "substantive" | "typo";
export type WordingPolicy = "strict" | "legacy-recheck";

export interface WordingRevision {
  readonly id: string;
  readonly at: string;
  readonly by: Actor;
  readonly parents?: readonly string[] | undefined;
  readonly kind: WordingChangeKind;
  readonly title: string;
  readonly options: readonly DecisionOption[];
  readonly mode: VoteMode;
  readonly allowOther: boolean;
}

export interface BallotEvent {
  readonly id: string;
  readonly decisionId: string;
  readonly voter: string;
  readonly at: string;
  readonly by: Actor;
  readonly parents?: readonly string[] | undefined;
  readonly wordingId?: string | undefined;
  readonly choices: readonly string[];
  readonly otherText?: string | undefined;
  readonly withdrawn?: boolean | undefined;
}

export interface LifecycleEvent {
  readonly id: string;
  readonly at: string;
  readonly by: Actor;
  readonly parents?: readonly string[] | undefined;
  readonly kind: "open" | "close" | "reopen" | "edit";
  readonly outcome?: string | undefined;
  readonly outcomeOtherText?: string | undefined;
  readonly rationale?: string | undefined;
  readonly closesAt?: string | undefined;
  readonly tallyFieldsChanged?: boolean | undefined;
  readonly definitionChanged?: boolean | undefined;
}

export interface TiebreakAct {
  readonly id: string;
  readonly at: string;
  readonly by: Actor;
  readonly choice: string;
  readonly since?: string | undefined;
}

export interface ExtensionAct {
  readonly id: string;
  readonly at: string;
  readonly by: Actor;
  readonly extensions: number;
  readonly deadline: string;
  readonly reason: "empty" | "quorum";
  readonly since: string;
}

export interface DecisionInput {
  readonly id: string;
  readonly owner: string;
  readonly decider?: string | undefined;
  readonly status: DecisionStatus;
  readonly archived?: boolean | undefined;
  readonly conflicted?: boolean | undefined;
  readonly conflictFields?: readonly string[] | undefined;
  readonly title: string;
  readonly options: readonly DecisionOption[];
  readonly mode?: VoteMode | undefined;
  readonly allowOther?: boolean | undefined;
  readonly eligible?: readonly string[] | undefined;
  readonly quorum?: number | undefined;
  readonly closesAt?: string | undefined;
  readonly outcome?: string | undefined;
  readonly outcomeOtherText?: string | undefined;
  readonly rationale?: string | undefined;
  readonly wordings?: readonly WordingRevision[] | undefined;
  readonly wordingPolicy?: WordingPolicy | undefined;
  readonly openedAt?: string | undefined;
  readonly closedAt?: string | undefined;
  readonly closedBy?: Actor | undefined;
  readonly tallyChangedAt?: string | undefined;
  readonly definitionChangedAt?: string | undefined;
  readonly lifecycle?: readonly LifecycleEvent[] | undefined;
  readonly tiebreaks?: readonly TiebreakAct[] | undefined;
  readonly extensions?: readonly ExtensionAct[] | undefined;
}

export interface CountOptions {
  readonly now: number | Date | string;
  readonly tieBreaker?: string | undefined;
  readonly heldBallots?: number | undefined;
  readonly graceMs?: number | undefined;
  readonly extensionDays?: number | undefined;
  readonly maxExtensions?: number | undefined;
  readonly allowExtensions?: boolean | undefined;
  readonly tiebreakAfterGrace?: boolean | undefined;
}

export type DecisionPhase =
  | "draft"
  | "open"
  | "counting"
  | "ended"
  | "closed";

export type WaitingFor =
  | "conflict"
  | "held"
  | "tiebreak"
  | "owner"
  | null;

export type DecidedByKind = "votes" | "tiebreak" | "owner" | null;

export type VoidReason =
  | "agent"
  | "eligibility"
  | "deadline"
  | "conflict"
  | "wording-changed"
  | "option-removed"
  | "other-disabled"
  | "mode"
  | "invalid";

export type NextChangeReason =
  | "deadline"
  | "grace-end"
  | "tiebreak-unlock"
  | null;

export interface LateBallotChange {
  readonly choices: readonly string[];
  readonly otherText: string;
  readonly withdrawn: boolean;
  readonly at: string;
  readonly wordingId?: string | undefined;
  readonly conflicted?: boolean | undefined;
}

export interface CountedBallot {
  readonly voter: string;
  readonly choices: readonly string[];
  readonly otherText: string;
  readonly at: string;
  readonly wordingId?: string | undefined;
  readonly preEdit: boolean;
  readonly late?: LateBallotChange | undefined;
}

export interface VoidBallot {
  readonly voter: string;
  readonly choices: readonly string[];
  readonly otherText: string;
  readonly at: string;
  readonly wordingId?: string | undefined;
  readonly reason: VoidReason;
  readonly late?: LateBallotChange | undefined;
}

export interface TallyResult {
  readonly kind: VoteMode;
  readonly empty: boolean;
  readonly belowQuorum: boolean;
  readonly winner?: string | undefined;
  readonly tied?: readonly string[] | undefined;
  readonly other?: boolean | undefined;
  readonly otherText?: string | undefined;
  readonly incomplete?: boolean | undefined;
}

export interface Tally {
  readonly counts: Readonly<Record<string, number>>;
  readonly voters: number;
  readonly quorumMet: boolean;
  readonly ballots: readonly CountedBallot[];
  readonly void: readonly VoidBallot[];
  readonly excluded: number;
  readonly closed: boolean;
  readonly editedAt: string;
  readonly held: number;
  readonly result: TallyResult;
}

export interface WordingState {
  readonly id: string;
  readonly epochId: string;
  readonly acceptedIds: readonly string[];
  readonly epochAt: string;
  readonly lastEditedAt: string;
  readonly title: string;
  readonly options: readonly DecisionOption[];
  readonly mode: VoteMode;
  readonly allowOther: boolean;
  readonly policy: WordingPolicy;
  readonly conflicted: boolean;
}

export interface CountedDecision {
  readonly id: string;
  readonly phase: DecisionPhase;
  readonly counting: boolean;
  readonly conflicted: boolean;
  readonly archived: boolean;
  readonly wording: WordingState;
  readonly deadline: string;
  readonly deadlineMs: number | null;
  readonly extensions: number;
  readonly unanswered: "" | "empty" | "quorum";
  readonly tally: Tally;
  readonly result: TallyResult;
  readonly outcome: string;
  readonly outcomeOtherText: string;
  readonly decidedBy: DecidedByKind;
  readonly decidedByActor: Actor | null;
  readonly waiting: WaitingFor;
  readonly needsRevote: readonly string[];
  readonly nextChangeAt: number | null;
  readonly nextChangeReason: NextChangeReason;
}

export interface EarlyCloseClockCheck {
  readonly ok: boolean;
  readonly closeAtMs: number;
  readonly closeAt: string;
  readonly aheadByMs: number;
  readonly reason?: string | undefined;
}

export function isHumanActor(by: Actor | null | undefined): boolean {
  return Boolean(by && by.person && by.agent === undefined);
}

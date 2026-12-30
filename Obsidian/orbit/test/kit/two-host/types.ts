export type Side = "here" | "mini";
export type JourneyId = "comment-reply" | "paragraphs" | "same-sentence" | "offline" | "quit-unsent" | "while-asleep" | "day-of-work" | "moves-later";
export type AdapterName = "dev23" | "orbit";
export type Capability = "pause" | "revision" | "note-authorship" | "sync-status" | "conflict-ui" | "comments" | "incoming-notes" | "tasks" | "decisions" | "reviews";
export type CheckWord = "passed" | "failed" | "unproven";

export interface UnprovenGap {
  capability: Capability;
  step?: string;
  reason: string;
}

export interface SyncSnapshot {
  state: string;
  saysSynced: boolean;
  statusText: string;
  statusLabel: string;
  unpushed: number;
  conflicts: number;
  onlyLocal: boolean;
  dirty: boolean;
  dirtyFiles: string[];
  ahead: number;
}

export interface Comment {
  id: string;
  parent: string | null;
  author: string;
  words: string;
}

export interface VisibleComment {
  author: string;
  words: string;
}

export interface CommentThreadRead {
  thread: string;
  initiallyVisible: boolean;
  opened: boolean;
  error?: string;
  missing: string[];
  comments: VisibleComment[];
}

export interface BlameLine {
  line: string;
  author: string;
}

export interface WordingPlace {
  place: string;
  words: string;
  author: string;
  uiShown: boolean;
  press?: string;
}

export interface VaultFileEntry {
  path: string;
  sha256: string;
  size: number;
}

export interface BallotSummary {
  voter: string;
  labels: string[];
}

export interface RecordSummary {
  id: string;
  text: string;
  author: string;
  state?: string;
  finishedBy?: string;
  ballots?: BallotSummary[];
}

export interface ReviewAnswer {
  person: string;
  state: string;
}

export interface ReviewSummary {
  path: string;
  state: string;
  round?: number;
  answers: ReviewAnswer[];
}

export type DayActionKind =
  | "edit-note"
  | "new-note"
  | "rename-note"
  | "move-folder"
  | "delete-note"
  | "task"
  | "comment"
  | "decision";

export interface DayAction {
  id: string;
  side: Side;
  kind: DayActionKind;
  path?: string;
  to?: string;
  expectedFile?: string;
  words?: string;
  phase: "awake-1" | "while-other-asleep" | "awake-2" | "awake-3";
  order: number;
}

export interface ConflictDialogEvidence {
  shown: boolean;
  halves: string[];
}

export interface ConflictChoiceEvidence {
  chosen: string;
  wording: string;
  dialogClosed: boolean;
  afterTotal: number;
}

export interface ConflictLook {
  total: number;
  conflict?: string;
  first?: string;
  second?: string;
  current?: string;
  allowed?: string[];
  dialog?: ConflictDialogEvidence;
  choice?: ConflictChoiceEvidence;
  error?: string;
}

export interface Look {
  threads: number;
  comments: Comment[];
  shown: string[];
  shownComments?: VisibleComment[];
  commentThreads?: CommentThreadRead[];
  note: string;
  noteSha256?: string;
  noteBytes?: number;
  noteShown?: string;
  blame: BlameLine[];
  places: WordingPlace[];
  conflictCards: string[];
  conflict?: ConflictLook;
  sync: SyncSnapshot;
  vaultFiles?: VaultFileEntry[];
  notes?: Record<string, string>;
  tasks?: RecordSummary[];
  decisions?: RecordSummary[];
  reviews?: ReviewSummary[];
}

export interface SideWords {
  note?: string;
  comment?: string;
  task?: string;
  decision?: string;
}

export interface Plan {
  run: string;
  journey: JourneyId;
  seed: string;
  machine: string;
  people: Record<Side, string>;
  words: Record<Side, SideWords>;
  orderSeed?: string;
  dayActions?: DayAction[];
}

export type RightsCheck =
  | "self-promote" | "maintainers" | "appoint-maintainer" | "accept-appointment"
  | "remove-maintainer" | "after-removal" | "observe-removed";

export interface RightsEvidence {
  joinerPerson?: string;
  selfPromoteRefused?: boolean;
  selfPromoteError?: string;
  joinerMaintainsBefore?: boolean | null;
  joinerMaintainersBefore?: string[];
  adminMaintains?: boolean | null;
  adminMaintainers?: string[];
  appointed?: boolean;
  appointedError?: string;
  joinerMaintainsAppointed?: boolean | null;
  joinerMaintainersAppointed?: string[];
  removedMaintainer?: boolean;
  removedMaintainerError?: string;
  joinerMaintainsAfter?: boolean | null;
  joinerMaintainersAfter?: string[];
  removedWriteRefused?: boolean;
  removedWriteError?: string;
  adminMaintainersAfter?: string[];
}

export interface ReportChecks {
  remoteUnchangedBeforeReopen?: boolean;
  cutOffReachedRemote?: boolean;
  hereLidClosed?: boolean;
  miniLidClosed?: boolean;
  rights?: RightsEvidence;
}

export type SharedNotes = { revision: string; blame: Record<string, BlameLine[]> } | { error: string };

export interface Report {
  run: string;
  pair: string;
  journey: JourneyId;
  side: Side;
  seed: string;
  person: string;
  personId?: string;
  machine: string;
  ownApp: boolean;
  adapter?: AdapterName;
  adapters?: AdapterName[];
  orderSeed?: string;
  looks: Record<string, Look>;
  shared?: SharedNotes;
  checks?: ReportChecks;
  unproven?: UnprovenGap[];
  shots?: string[];
}

export interface NamedCheck {
  name: string;
  word: CheckWord;
  reason: string;
}

export interface Verdict {
  word: CheckWord;
  reason: string;
  checks?: NamedCheck[];
  places?: Record<Side, Record<Side, string[]>>;
}

export interface PullGoal {
  comments?: number;
  revisionChanged?: boolean;
  vaultWide?: boolean;
}

export type Step =
  | { do: "say"; cue: string }
  | { do: "hear"; cue: string }
  | { do: "look"; moment: string }
  | { do: "shot"; name: string }
  | { do: "reviewConflict"; moment: string }
  | { do: "chooseConflict" }
  | { do: "closeConflict" }
  | { do: "pause" }
  | { do: "resume" }
  | { do: "sync" }
  | { do: "pull"; goal: PullGoal }
  | { do: "cutoff" }
  | { do: "reconnect" }
  | { do: "edit"; anchor: string }
  | { do: "comment"; anchor: string }
  | { do: "reply" }
  | { do: "rememberRevision" }
  | { do: "rememberRemote" }
  | { do: "quit" }
  | { do: "checkRemoteUnchanged" }
  | { do: "reopen" }
  | { do: "waitAutoSync" }
  | { do: "appendNote"; path: string; text: string }
  | { do: "createNote"; path: string; content: string }
  | { do: "renameNote"; from: string; to: string }
  | { do: "moveFolder"; from: string; to: string }
  | { do: "deleteNote"; path: string }
  | { do: "createTask"; title: string }
  | { do: "createDecision"; question: string; options: string[] }
  | { do: "finishTask"; title: string }
  | { do: "voteDecision"; question: string; option: string }
  | { do: "answerReview"; path: string; verdict: "approved" | "changes-requested" }
  | { do: "upgrade"; adapter: AdapterName; founding?: boolean }
  | { do: "commentText"; note: string; anchor: string; text: string }
  | { do: "markLidClosed"; side: Side }
  | { do: "lookVault"; moment: string; readPaths: string[] }
  | { do: "rights"; check: RightsCheck };

export interface JourneyOrder {
  journey: JourneyId;
  words: SideWords;
  allWords?: Record<Side, SideWords>;
  orderSeed?: string;
  dayActions?: DayAction[];
}

export interface Order {
  side: Side;
  run: string;
  login: string;
  otherLogin?: string;
  adapter: AdapterName;
  journeys: JourneyOrder[];
  seed?: { repository: string; host: string };
  shots?: boolean;
}

export type Side = "here" | "mini";
export type JourneyId = "comment-reply" | "paragraphs" | "same-sentence" | "offline" | "quit-unsent" | "while-asleep";
export type AdapterName = "dev23" | "orbit";
export type Capability = "pause" | "revision" | "note-authorship" | "sync-status" | "conflict-ui" | "comments" | "incoming-notes";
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

export interface Look {
  threads: number;
  comments: Comment[];
  shown: string[];
  shownComments?: VisibleComment[];
  note: string;
  noteShown?: string;
  blame: BlameLine[];
  places: WordingPlace[];
  conflictCards: string[];
  sync: SyncSnapshot;
}

export interface SideWords {
  note?: string;
  comment?: string;
}

export interface Plan {
  run: string;
  journey: JourneyId;
  seed: string;
  machine: string;
  people: Record<Side, string>;
  words: Record<Side, SideWords>;
}

export interface ReportChecks {
  remoteUnchangedBeforeReopen?: boolean;
  cutOffReachedRemote?: boolean;
}

export interface Report {
  run: string;
  pair: string;
  journey: JourneyId;
  side: Side;
  seed: string;
  person: string;
  machine: string;
  ownApp: boolean;
  adapter?: AdapterName;
  looks: Record<string, Look>;
  checks?: ReportChecks;
  unproven?: UnprovenGap[];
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
}

export type Step =
  | { do: "say"; cue: string }
  | { do: "hear"; cue: string }
  | { do: "look"; moment: string }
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
  | { do: "waitAutoSync" };

export interface JourneyOrder {
  journey: JourneyId;
  words: SideWords;
}

export interface Order {
  side: Side;
  run: string;
  login: string;
  adapter: AdapterName;
  journeys: JourneyOrder[];
  seed?: { repository: string; host: string };
}

export type Side = "here" | "mini";
export type JourneyId = "comment-reply" | "paragraphs" | "same-sentence" | "offline" | "quit-unsent";
export type AdapterName = "dev23";

export interface SyncSnapshot {
  state: string;
  saysSynced: boolean;
  statusText: string;
  statusLabel: string;
  unpushed: number;
  conflicts: number;
  onlyLocal: boolean;
  dirty: boolean;
  ahead: number;
}

export interface Comment {
  id: string;
  parent: string | null;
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
}

export interface Look {
  threads: number;
  comments: Comment[];
  shown: string[];
  note: string;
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
  looks: Record<string, Look>;
  checks?: ReportChecks;
}

export interface Verdict {
  word: "passed" | "failed" | "unproven";
  reason: string;
  places?: Record<Side, Record<Side, string[]>>;
}

export interface PullGoal {
  comments?: number;
  headChangesFromMine?: boolean;
  expectConflicts?: boolean;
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
  | { do: "rememberHead" }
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

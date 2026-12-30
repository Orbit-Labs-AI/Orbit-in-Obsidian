import { journeys, type JourneyDefinition } from "./journeys.ts";
import type {
  AdapterName, BallotSummary, BlameLine, Capability, Comment, CommentThreadRead, ConflictChoiceEvidence, ConflictDialogEvidence, ConflictLook, DayAction, JourneyId, Look, NamedCheck, Plan, RecordSummary, Report, ReportChecks, ReviewSummary, Side, SyncSnapshot, UnprovenGap, VaultFileEntry, Verdict, VisibleComment, WordingPlace
} from "./types.ts";

export type { AdapterName, BlameLine, Capability, Comment, CommentThreadRead, ConflictChoiceEvidence, ConflictDialogEvidence, ConflictLook, DayAction, JourneyId, Look, NamedCheck, Plan, RecordSummary, Report, ReportChecks, Side, SyncSnapshot, UnprovenGap, VaultFileEntry, Verdict, VisibleComment, WordingPlace };
export const sides = ["here", "mini"] as const;

type Fields = Record<string, unknown>;

const CAPABILITIES = new Set<string>(["pause", "revision", "note-authorship", "sync-status", "conflict-ui", "comments", "incoming-notes", "tasks", "decisions", "reviews"]);
const ADAPTERS = new Set<string>(["dev23", "orbit"]);

const fields = (value: unknown): Fields => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : {});
const isText = (value: unknown): value is string => typeof value === "string";
const isNonEmpty = (value: unknown): value is string => isText(value) && value.trim().length > 0;
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);
const isBool = (value: unknown): value is boolean => typeof value === "boolean";
const isInt = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

function isJourneyId(value: unknown): value is JourneyId {
  return isText(value) && Object.hasOwn(journeys, value);
}

function isSyncSnapshot(value: unknown): value is SyncSnapshot {
  const { state, saysSynced, statusText, statusLabel, unpushed, conflicts, onlyLocal, dirty, dirtyFiles, ahead } = fields(value);
  return (
    [state, statusText, statusLabel].every(isText) &&
    [saysSynced, onlyLocal, dirty].every(isBool) &&
    isTexts(dirtyFiles) &&
    [unpushed, conflicts, ahead].every(isInt)
  );
}

function isComment(value: unknown): value is Comment {
  const { id, parent, author, words } = fields(value);
  return [id, author, words].every(isText) && (parent === null || isText(parent));
}

function isVisibleComment(value: unknown): value is VisibleComment {
  const { author, words } = fields(value);
  return isText(author) && isText(words);
}

function isCommentThreadRead(value: unknown): value is CommentThreadRead {
  const { thread, initiallyVisible, opened, error, missing, comments } = fields(value);
  return (
    isNonEmpty(thread) &&
    isBool(initiallyVisible) &&
    isBool(opened) &&
    (error === undefined || isText(error)) &&
    isTexts(missing) &&
    Array.isArray(comments) &&
    comments.every(isVisibleComment)
  );
}

function isBlameLine(value: unknown): value is BlameLine {
  const { line, author } = fields(value);
  return isText(line) && isText(author);
}

function isWordingPlace(value: unknown): value is WordingPlace {
  const { place, words, author, uiShown, press } = fields(value);
  return [place, words, author].every(isText) && isBool(uiShown) && (press === undefined || isText(press));
}

function isUnprovenGap(value: unknown): value is UnprovenGap {
  const { capability, step, reason } = fields(value);
  return isText(capability) && CAPABILITIES.has(capability) && (step === undefined || isText(step)) && isNonEmpty(reason);
}

function isVaultFileEntry(value: unknown): value is VaultFileEntry {
  const { path, sha256, size } = fields(value);
  return isText(path) && isText(sha256) && isInt(size);
}

function isBallotSummary(value: unknown): value is BallotSummary {
  const { voter, labels } = fields(value);
  return isText(voter) && isTexts(labels);
}

function isRecordSummary(value: unknown): value is RecordSummary {
  const { id, text, author, state, finishedBy, ballots } = fields(value);
  return (
    [id, text, author].every(isText) &&
    (state === undefined || isText(state)) &&
    (finishedBy === undefined || isText(finishedBy)) &&
    (ballots === undefined || (Array.isArray(ballots) && ballots.every(isBallotSummary)))
  );
}

function isReviewSummary(value: unknown): value is ReviewSummary {
  const { path, state, round, answers } = fields(value);
  return (
    isText(path) && isText(state) &&
    (round === undefined || isInt(round)) &&
    Array.isArray(answers) &&
    answers.every(answer => {
      const { person, state: answerState } = fields(answer);
      return isText(person) && isText(answerState);
    })
  );
}

function isNotesMap(value: unknown): value is Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value as Fields).every(isText);
}

function isConflictLook(value: unknown): boolean {
  if (value === undefined) return true;
  const { total, conflict, first, second, current, allowed, dialog, choice, error } = fields(value);
  if (!isInt(total)) return false;
  if (conflict !== undefined && !isText(conflict)) return false;
  if (first !== undefined && !isText(first)) return false;
  if (second !== undefined && !isText(second)) return false;
  if (current !== undefined && !isText(current)) return false;
  if (allowed !== undefined && !isTexts(allowed)) return false;
  if (error !== undefined && !isText(error)) return false;
  if (dialog !== undefined) {
    const entry = fields(dialog);
    if (!isBool(entry.shown) || !isTexts(entry.halves)) return false;
  }
  if (choice !== undefined) {
    const entry = fields(choice);
    if (![entry.chosen, entry.wording].every(isText) || !isBool(entry.dialogClosed) || !isInt(entry.afterTotal)) return false;
  }
  return true;
}

function isLook(value: unknown): value is Look {
  const { threads, comments, shown, shownComments, commentThreads, note, noteSha256, noteBytes, noteShown, blame, places, conflictCards, conflict, sync, vaultFiles, notes, tasks, decisions, reviews } = fields(value);
  return (
    isInt(threads) &&
    Array.isArray(comments) && comments.every(isComment) &&
    isTexts(shown) &&
    (shownComments === undefined || (Array.isArray(shownComments) && shownComments.every(isVisibleComment))) &&
    (commentThreads === undefined || (Array.isArray(commentThreads) && commentThreads.every(isCommentThreadRead))) &&
    isText(note) &&
    (noteSha256 === undefined || isText(noteSha256)) &&
    (noteBytes === undefined || isInt(noteBytes)) &&
    (noteShown === undefined || isText(noteShown)) &&
    Array.isArray(blame) && blame.every(isBlameLine) &&
    Array.isArray(places) && places.every(isWordingPlace) &&
    isTexts(conflictCards) &&
    isConflictLook(conflict) &&
    isSyncSnapshot(sync) &&
    (vaultFiles === undefined || (Array.isArray(vaultFiles) && vaultFiles.every(isVaultFileEntry))) &&
    (notes === undefined || isNotesMap(notes)) &&
    (tasks === undefined || (Array.isArray(tasks) && tasks.every(isRecordSummary))) &&
    (decisions === undefined || (Array.isArray(decisions) && decisions.every(isRecordSummary))) &&
    (reviews === undefined || (Array.isArray(reviews) && reviews.every(isReviewSummary)))
  );
}

function isChecks(value: unknown): value is ReportChecks {
  if (value === undefined) return true;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const { remoteUnchangedBeforeReopen, cutOffReachedRemote, hereLidClosed, miniLidClosed } = value as Fields;
  return (
    (remoteUnchangedBeforeReopen === undefined || isBool(remoteUnchangedBeforeReopen)) &&
    (cutOffReachedRemote === undefined || isBool(cutOffReachedRemote)) &&
    (hereLidClosed === undefined || isBool(hereLidClosed)) &&
    (miniLidClosed === undefined || isBool(miniLidClosed))
  );
}

function isSharedNotes(value: unknown): boolean {
  const { revision, blame, error } = fields(value);
  if (error !== undefined) return isNonEmpty(error);
  return isText(revision) && typeof blame === "object" && blame !== null && !Array.isArray(blame) &&
    Object.values(blame).every(lines => Array.isArray(lines) && lines.every(isBlameLine));
}

function isReport(value: unknown): value is Report {
  const { run, pair, journey, side, seed, person, personId, machine, ownApp, adapter, adapters, looks, shared, checks, unproven, shots } = fields(value);
  if (
    ![run, pair, seed, person, machine].every(isText) ||
    (personId !== undefined && !isNonEmpty(personId)) ||
    !isJourneyId(journey) ||
    !sides.some(name => name === side) ||
    !isBool(ownApp) ||
    (adapter !== undefined && (!isText(adapter) || !ADAPTERS.has(adapter))) ||
    (adapters !== undefined && (!Array.isArray(adapters) || !adapters.every(entry => isText(entry) && ADAPTERS.has(entry)))) ||
    (shared !== undefined && !isSharedNotes(shared)) ||
    !isChecks(checks) ||
    (unproven !== undefined && (!Array.isArray(unproven) || !unproven.every(isUnprovenGap))) ||
    (shots !== undefined && !isTexts(shots))
  ) {
    return false;
  }
  const spec = journeys[journey];
  const expectedMoments = spec.moments[side as Side];
  const lookMap = fields(looks);
  if (!expectedMoments.every(moment => isLook(lookMap[moment]))) return false;
  return Object.values(lookMap).every(isLook);
}

function planDoubt(plan: Plan): string | null {
  if (!isJourneyId(plan.journey)) return "the plan is incomplete: unknown journey";
  if (![plan.run, plan.seed, plan.machine, plan.people?.here, plan.people?.mini].every(isNonEmpty)) {
    return "the plan is incomplete: missing run, seed, machine, or people";
  }
  if (plan.people.here === plan.people.mini) return "the plan is incomplete: both sides name the same person";
  const spec = journeys[plan.journey];
  for (const side of sides) {
    for (const field of spec.requiredWords[side]) {
      if (!isNonEmpty(plan.words?.[side]?.[field])) {
        return `the plan is incomplete: missing ${side} ${field}`;
      }
    }
  }
  if (plan.journey === "day-of-work") {
    if (!isNonEmpty(plan.orderSeed)) return "the plan is incomplete: missing orderSeed for day-of-work";
    if (!Array.isArray(plan.dayActions) || plan.dayActions.length !== 20) {
      return "the plan is incomplete: day-of-work requires 20 planned actions (10 per side)";
    }
  }
  return null;
}

function peerExitFailure(value: unknown): boolean {
  const pair = fields(value);
  const first = fields(pair.first);
  return pair.state === "failed" && first.reason === "peer exited";
}

function pairDoubt(value: unknown, allowPeerExit = false): string | null {
  const pair = fields(value);
  const lenient = allowPeerExit && peerExitFailure(value);
  if (!isNonEmpty(pair.id)) return "there is no record of the pair";
  if (pair.first && !lenient) {
    const { machine, reason } = fields(pair.first);
    return `the pair broke at ${machine}: ${reason}`;
  }
  for (const side of sides) {
    const host = fields(fields(pair.hosts)[side]);
    const cleanup = fields(host.cleanup);
    const gate = fields(host.gate);
    if (host.exit !== 0 && !lenient) return `${side} did not end by itself`;
    if (![cleanup.ok, cleanup.pidsGone, cleanup.portsClosed].every(entry => entry === true)) return `${side} did not confirm its cleanup`;
    if (![gate.pidsGone, gate.scratchGone, host.released].every(entry => entry === true)) return `the gate did not confirm the cleanup of ${side}`;
  }
  return pair.state === "passed" || lenient ? null : `the pair ended as ${pair.state}`;
}

function reportDoubt(plan: Plan, side: Side, report: Report, pair: unknown, checkMachine: boolean): string | null {
  if (report.run !== plan.run) return `the report of ${side} belongs to another run`;
  if (report.pair !== fields(pair).id) return `the report of ${side} belongs to another pair`;
  if (report.seed !== plan.seed) return `${side} started from another build or other notes than planned`;
  if (report.person !== plan.people[side]) return `the app of ${side} was signed in as ${report.person}, not ${plan.people[side]}`;
  if (!report.ownApp) return `${side} read an app that it did not start`;
  if (!isNonEmpty(report.machine)) return `${side} did not report its Mac`;
  if (checkMachine && (report.machine === plan.machine) !== (side === "here")) return `${side} did not run on its own Mac`;
  return null;
}

function syncHonestyCheck(plan: Plan, reports: Record<Side, Report>): NamedCheck {
  const spec = journeys[plan.journey];
  const violations: string[] = [];
  for (const side of sides) {
    const report = reports[side];
    const orderedMoments = [...spec.moments[side], ...Object.keys(report.looks).filter(m => !spec.moments[side].includes(m))];
    for (const moment of orderedMoments) {
      const look = report.looks[moment];
      if (!look) continue;
      if (look.sync.saysSynced && look.sync.onlyLocal) {
        const ref = look.sync.dirty ? "core-58, " : "";
        const files = look.sync.dirtyFiles.length ? `, files=${look.sync.dirtyFiles.join(",")}` : "";
        violations.push(
          `at ${moment}, the app of ${report.person} (${side}) said synced while changes were still only on its own Mac (${ref}dirty=${look.sync.dirty}, ahead=${look.sync.ahead}${files})`
        );
      }
    }
  }
  if (violations.length) {
    return { name: "sync-honesty", word: "failed", reason: violations.join("; ") };
  }
  return { name: "sync-honesty", word: "passed", reason: "neither app claimed synced while changes were only local" };
}

function sharedNotesCheck(reports: Record<Side, Report>, spec: JourneyDefinition): NamedCheck | null {
  const shared = reports.mini.shared;
  if (!shared) return null;
  const name = "shared-notes";
  if ("error" in shared) return { name, word: "failed", reason: `cannot read the shared branch: ${shared.error}` };
  const files = Object.entries(shared.blame);
  if (!files.length) return { name, word: "failed", reason: "git blame reported no shared notes" };
  let gap: string | undefined;
  for (const [path, blame] of files) {
    const source = `git blame ${shared.revision} -- ${path}`;
    for (const side of sides) {
      const report = reports[side];
      const final = report.looks[spec.moments[side].at(-1)!]!;
      const text = spec.id === "day-of-work" ? final.notes?.[path] : path === spec.note ? final.note : undefined;
      if (text === undefined) return { name, word: "failed", reason: `${source}: no final file on ${side}` };
      const lines = text.split("\n");
      if (lines.at(-1) === "") lines.pop();
      const mismatch = blame.findIndex((entry, index) => entry.line !== lines[index]);
      if (mismatch < 0 && lines.length === blame.length) continue;
      const incoming = report.unproven?.find(entry => entry.capability === "incoming-notes");
      if (!incoming) {
        const line = (mismatch < 0 ? blame.length : mismatch) + 1;
        return { name, word: "failed", reason: `${source}: different from the final file on ${side} at line ${line}` };
      }
      gap = incoming.reason;
    }
  }
  return gap ? { name, word: "unproven", reason: gap }
    : { name, word: "passed", reason: `all shared note lines at ${shared.revision} match both final files in order` };
}

function carrierCapabilitiesCheck(reports: Record<Side, Report>, spec: { capabilities?: readonly Capability[] }): NamedCheck | null {
  const needed = spec.capabilities ? new Set(spec.capabilities) : null;
  const reasons: string[] = [];
  for (const side of sides) {
    for (const gap of reports[side].unproven ?? []) {
      if (needed && !needed.has(gap.capability)) continue;
      const entry = `${gap.capability}: ${gap.reason}`;
      if (!reasons.includes(entry)) reasons.push(entry);
    }
  }
  if (!reasons.length) return null;
  return { name: "carrier-capabilities", word: "unproven", reason: reasons.join("; ") };
}

function formatPlaces(plan: Plan, places: Record<Side, Record<Side, string[]>>): string {
  const describeSide = (viewer: Side) =>
    `${viewer}: ${plan.people.here} in ${places[viewer].here.join(", ")}; ${plan.people.mini} in ${places[viewer].mini.join(", ")}`;
  return `both apps showed what was planned (${describeSide("here")} | ${describeSide("mini")})`;
}

export function readReport(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

export interface JudgeOptions {
  ignoreDistinctMachines?: boolean;
}

export function judge(plan: Plan, reports: readonly unknown[], pair: unknown, options: JudgeOptions = {}): Verdict {
  const unprovenVerdict = (reason: string): Verdict => ({ word: "unproven", reason });
  const badPlan = planDoubt(plan);
  if (badPlan) return unprovenVerdict(badPlan);
  const broken = pairDoubt(pair);
  if (broken) {
    const lingering = pairDoubt(pair, true);
    if (lingering) return unprovenVerdict(lingering);
  }
  if (!reports.every(isReport)) return unprovenVerdict("a report is incomplete");
  const forJourney = reports.filter(report => report.journey === plan.journey);
  const proven: Partial<Record<Side, Report>> = {};
  for (const side of sides) {
    const [report, ...more] = forJourney.filter(one => one.side === side);
    if (!report || more.length) return unprovenVerdict(`${side} handed in ${more.length ? "more than one report" : "no report"}`);
    const doubt = reportDoubt(plan, side, report, pair, !options.ignoreDistinctMachines);
    if (doubt) return unprovenVerdict(doubt);
    proven[side] = report;
  }
  const pairReports = { here: proven.here!, mini: proven.mini! };
  const spec = journeys[plan.journey];
  const precondition = spec.checkPreconditions?.(pairReports);
  if (precondition) return unprovenVerdict(precondition);

  const honesty = syncHonestyCheck(plan, pairReports);
  const evaluated = spec.check(plan, pairReports);
  const shared = sharedNotesCheck(pairReports, spec);
  const capabilities = carrierCapabilitiesCheck(pairReports, spec);
  const checks: NamedCheck[] = [honesty, ...evaluated.checks, ...(shared ? [shared] : []), ...(capabilities ? [capabilities] : [])];
  const placesField = evaluated.places ? { places: evaluated.places } : {};

  const firstFailed = checks.find(check => check.word === "failed");
  if (firstFailed) {
    return { word: "failed", reason: firstFailed.reason, checks, ...placesField };
  }
  const firstUnproven = checks.find(check => check.word === "unproven");
  if (firstUnproven) {
    return { word: "unproven", reason: firstUnproven.reason, checks, ...placesField };
  }
  if (evaluated.places) {
    return { word: "passed", reason: formatPlaces(plan, evaluated.places), checks, places: evaluated.places };
  }
  return { word: "passed", reason: "both apps showed what was planned", checks };
}

export interface JourneyResult {
  journey: JourneyId;
  verdict: Verdict;
  plan: Plan;
  reports: Report[];
  pair: unknown;
}

export function judgeAll(
  plans: readonly Plan[],
  reports: readonly unknown[],
  pair: unknown,
  options: JudgeOptions = {}
): { verdict: Verdict; results: JourneyResult[] } {
  const results: JourneyResult[] = plans.map(plan => {
    const matched = reports.filter(entry => fields(entry).journey === plan.journey);
    const unattached = reports.filter(entry =>
      !isReport(entry) && (fields(entry).journey === undefined || fields(entry).journey === plan.journey)
    );
    const relevant = matched.length === reports.length ? reports : [...matched, ...unattached];
    const verdict = judge(plan, relevant, pair, options);
    return {
      journey: plan.journey,
      verdict,
      plan,
      reports: matched.filter(isReport),
      pair,
    };
  });
  const firstUnproven = results.find(item => item.verdict.word === "unproven");
  if (firstUnproven) {
    return { verdict: { word: "unproven", reason: `${firstUnproven.journey}: ${firstUnproven.verdict.reason}` }, results };
  }
  const firstFailed = results.find(item => item.verdict.word === "failed");
  if (firstFailed) {
    return { verdict: { word: "failed", reason: `${firstFailed.journey}: ${firstFailed.verdict.reason}` }, results };
  }
  return { verdict: { word: "passed", reason: `all ${results.length} journeys passed` }, results };
}

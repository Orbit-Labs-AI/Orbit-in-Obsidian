import { journeys } from "./journeys.ts";
import type { BlameLine, Comment, JourneyId, Look, Plan, Report, ReportChecks, Side, SyncSnapshot, Verdict, WordingPlace } from "./types.ts";

export type { BlameLine, Comment, JourneyId, Look, Plan, Report, ReportChecks, Side, SyncSnapshot, Verdict, WordingPlace };
export const sides = ["here", "mini"] as const;

type Fields = Record<string, unknown>;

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

function isBlameLine(value: unknown): value is BlameLine {
  const { line, author } = fields(value);
  return isText(line) && isText(author);
}

function isWordingPlace(value: unknown): value is WordingPlace {
  const { place, words, author, uiShown } = fields(value);
  return [place, words, author].every(isText) && isBool(uiShown);
}

function isLook(value: unknown): value is Look {
  const { threads, comments, shown, note, blame, places, conflictCards, sync } = fields(value);
  return (
    isInt(threads) &&
    Array.isArray(comments) && comments.every(isComment) &&
    isTexts(shown) &&
    isText(note) &&
    Array.isArray(blame) && blame.every(isBlameLine) &&
    Array.isArray(places) && places.every(isWordingPlace) &&
    isTexts(conflictCards) &&
    isSyncSnapshot(sync)
  );
}

function isChecks(value: unknown): value is ReportChecks {
  if (value === undefined) return true;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const { remoteUnchangedBeforeReopen, cutOffReachedRemote } = value as Fields;
  return (
    (remoteUnchangedBeforeReopen === undefined || isBool(remoteUnchangedBeforeReopen)) &&
    (cutOffReachedRemote === undefined || isBool(cutOffReachedRemote))
  );
}

function isReport(value: unknown): value is Report {
  const { run, pair, journey, side, seed, person, machine, ownApp, looks, checks } = fields(value);
  if (
    ![run, pair, seed, person, machine].every(isText) ||
    !isJourneyId(journey) ||
    !sides.some(name => name === side) ||
    !isBool(ownApp) ||
    !isChecks(checks)
  ) {
    return false;
  }
  const spec = journeys[journey];
  const expectedMoments = spec.moments[side as Side];
  const lookMap = fields(looks);
  return expectedMoments.every(moment => isLook(lookMap[moment]));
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
  return null;
}

function pairDoubt(value: unknown): string | null {
  const pair = fields(value);
  if (!isNonEmpty(pair.id)) return "there is no record of the pair";
  if (pair.first) {
    const { machine, reason } = fields(pair.first);
    return `the pair broke at ${machine}: ${reason}`;
  }
  for (const side of sides) {
    const host = fields(fields(pair.hosts)[side]);
    const cleanup = fields(host.cleanup);
    const gate = fields(host.gate);
    if (host.exit !== 0) return `${side} did not end by itself`;
    if (![cleanup.ok, cleanup.pidsGone, cleanup.portsClosed].every(entry => entry === true)) return `${side} did not confirm its cleanup`;
    if (![gate.pidsGone, gate.scratchGone, host.released].every(entry => entry === true)) return `the gate did not confirm the cleanup of ${side}`;
  }
  return pair.state === "passed" ? null : `the pair ended as ${pair.state}`;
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

function syncHonestyDifference(plan: Plan, reports: Record<Side, Report>): string | null {
  const spec = journeys[plan.journey];
  for (const side of sides) {
    const report = reports[side];
    for (const moment of spec.moments[side]) {
      const look = report.looks[moment]!;
      if (look.sync.saysSynced && look.sync.onlyLocal) {
        const files = look.sync.dirtyFiles.length ? `, files=${look.sync.dirtyFiles.join(",")}` : "";
        return `at ${moment}, the app of ${report.person} (${side}) said synced while changes were still only on its own Mac (dirty=${look.sync.dirty}, ahead=${look.sync.ahead}${files})`;
      }
    }
  }
  return null;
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
  const unproven = (reason: string): Verdict => ({ word: "unproven", reason });
  const badPlan = planDoubt(plan);
  if (badPlan) return unproven(badPlan);
  const broken = pairDoubt(pair);
  if (broken) return unproven(broken);
  if (!reports.every(isReport)) return unproven("a report is incomplete");
  const forJourney = reports.filter(report => report.journey === plan.journey);
  const proven: Partial<Record<Side, Report>> = {};
  for (const side of sides) {
    const [report, ...more] = forJourney.filter(one => one.side === side);
    if (!report || more.length) return unproven(`${side} handed in ${more.length ? "more than one report" : "no report"}`);
    const doubt = reportDoubt(plan, side, report, pair, !options.ignoreDistinctMachines);
    if (doubt) return unproven(doubt);
    proven[side] = report;
  }
  const pairReports = { here: proven.here!, mini: proven.mini! };
  const spec = journeys[plan.journey];
  const precondition = spec.checkPreconditions?.(pairReports);
  if (precondition) return unproven(precondition);
  const dishonesty = syncHonestyDifference(plan, pairReports);
  if (dishonesty) return { word: "failed", reason: dishonesty };
  const checked = spec.check(plan, pairReports);
  if (checked.difference) return { word: "failed", reason: checked.difference };
  if (checked.places) {
    return { word: "passed", reason: formatPlaces(plan, checked.places), places: checked.places };
  }
  return { word: "passed", reason: "both apps showed what was planned" };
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
    const verdict = judge(plan, matched.length === reports.length ? reports : (reports.every(isReport) ? matched : reports), pair, options);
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

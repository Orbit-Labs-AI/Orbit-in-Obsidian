export type Side = "here" | "mini";
export type Moment = "before" | "question" | "answer";

export interface Plan {
  run: string;
  seed: string;
  machine: string;
  people: Record<Side, string>;
  question: string;
  answer: string;
}

export interface Comment {
  id: string;
  parent: string | null;
  author: string;
  words: string;
}

export interface Look {
  threads: number;
  comments: Comment[];
  shown: string[];
}

export interface Report {
  run: string;
  pair: string;
  side: Side;
  seed: string;
  person: string;
  machine: string;
  ownApp: boolean;
  looks: Record<Moment, Look>;
}

export interface Verdict {
  word: "passed" | "failed" | "unproven";
  reason: string;
}

type Fields = Record<string, unknown>;

export const sides = ["here", "mini"] as const;
const moments = ["before", "question", "answer"] as const;

const fields = (value: unknown): Fields => (typeof value === "object" && value !== null ? (value as Fields) : {});
const isText = (value: unknown): value is string => typeof value === "string";
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);

function isComment(value: unknown): value is Comment {
  const { id, parent, author, words } = fields(value);
  return [id, author, words].every(isText) && (parent === null || isText(parent));
}

function isLook(value: unknown): value is Look {
  const { threads, comments, shown } = fields(value);
  return Number.isInteger(threads) && Array.isArray(comments) && comments.every(isComment) && isTexts(shown);
}

function isReport(value: unknown): value is Report {
  const { run, pair, side, seed, person, machine, ownApp, looks } = fields(value);
  return (
    [run, pair, seed, person, machine].every(isText) &&
    sides.some(name => name === side) &&
    typeof ownApp === "boolean" &&
    moments.every(moment => isLook(fields(looks)[moment]))
  );
}

function pairDoubt(value: unknown): string | null {
  const pair = fields(value);
  if (!isText(pair.id)) return "there is no record of the pair";
  if (pair.first) {
    const { machine, reason } = fields(pair.first);
    return `the pair broke at ${machine}: ${reason}`;
  }
  for (const side of sides) {
    const host = fields(fields(pair.hosts)[side]);
    const cleanup = fields(host.cleanup);
    const gate = fields(host.gate);
    if (host.exit !== 0) return `${side} did not end by itself`;
    if (![cleanup.ok, cleanup.pidsGone, cleanup.portsClosed].every(value => value === true)) return `${side} did not confirm its cleanup`;
    if (![gate.pidsGone, gate.scratchGone, host.released].every(value => value === true)) return `the gate did not confirm the cleanup of ${side}`;
  }
  return pair.state === "passed" ? null : `the pair ended as ${pair.state}`;
}

function reportDoubt(plan: Plan, side: Side, report: Report, pair: unknown): string | null {
  if (report.run !== plan.run) return `the report of ${side} belongs to another run`;
  if (report.pair !== fields(pair).id) return `the report of ${side} belongs to another pair`;
  if (report.seed !== plan.seed) return `${side} started from another build or other notes than planned`;
  if (report.person !== plan.people[side]) return `the app of ${side} was signed in as ${report.person}, not ${plan.people[side]}`;
  if (!report.ownApp) return `${side} read an app that it did not start`;
  if ((report.machine === plan.machine) !== (side === "here")) return `${side} did not run on its own Mac`;
  return null;
}

function planned(plan: Plan, moment: Moment): Omit<Comment, "id" | "parent">[] {
  const question = { author: plan.people.here, words: plan.question };
  const answer = { author: plan.people.mini, words: plan.answer };
  return { before: [], question: [question], answer: [question, answer] }[moment];
}

function lookDifference(look: Look, expected: ReturnType<typeof planned>): string | null {
  const threads = Math.min(expected.length, 1);
  if (look.threads !== threads) return `${look.threads} threads instead of ${threads}`;
  if (look.comments.length !== expected.length) return `${look.comments.length} comments instead of ${expected.length}`;
  for (const [index, { author, words }] of expected.entries()) {
    const comment = look.comments[index];
    const parent = index ? look.comments[0]?.id : null;
    const name = index ? "the answer" : "the question";
    if (comment?.words !== words) return `${name} with other words: ${comment?.words}`;
    if (comment.author !== author) return `${name} from ${comment.author} instead of ${author}`;
    if (comment.parent !== parent) return `${name} at another place in the thread`;
  }
  const words = expected.map(comment => comment.words);
  if (JSON.stringify(look.shown) !== JSON.stringify(words)) return `other words in the comments pane: ${JSON.stringify(look.shown)}`;
  return null;
}

export function readReport(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

export function judge(plan: Plan, reports: readonly unknown[], pair: unknown): Verdict {
  const unproven = (reason: string): Verdict => ({ word: "unproven", reason });
  const broken = pairDoubt(pair);
  if (broken) return unproven(broken);
  if (!reports.every(isReport)) return unproven("a report is incomplete");
  const proven = [];
  for (const side of sides) {
    const [report, ...more] = reports.filter(one => one.side === side);
    if (!report || more.length) return unproven(`${side} handed in ${more.length ? "more than one report" : "no report"}`);
    const doubt = reportDoubt(plan, side, report, pair);
    if (doubt) return unproven(doubt);
    proven.push(report);
  }
  for (const moment of moments) {
    for (const { side, person, looks } of proven) {
      const difference = lookDifference(looks[moment], planned(plan, moment));
      const when = { before: "before the question", question: "after the question", answer: "after the answer" }[moment];
      if (difference) return { word: "failed", reason: `${when}, the app of ${person} (${side}) showed ${difference}` };
    }
  }
  return { word: "passed", reason: "both apps showed what was planned" };
}

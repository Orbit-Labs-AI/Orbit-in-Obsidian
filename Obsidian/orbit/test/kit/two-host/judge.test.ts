import assert from "node:assert/strict";
import { test } from "node:test";
import { judge, readReport, type Comment, type Look, type Plan, type Report, type Side } from "./judge.ts";

const plan: Plan = {
  run: "run-1",
  seed: "a".repeat(40),
  machine: "tag-here",
  people: { here: "maint", mini: "bob" },
  question: "周五能完成第 17 步吗？",
  answer: "第 42 步周四就好了。"
};

const question: Comment = { id: "q", parent: null, author: "maint", words: plan.question };
const answer: Comment = { id: "a", parent: "q", author: "bob", words: plan.answer };
const look = (...comments: Comment[]): Look => ({ threads: Math.min(comments.length, 1), comments, shown: comments.map(({ words }) => words) });

const report = (side: Side): Report => ({
  run: plan.run,
  pair: "pair-1",
  side,
  seed: plan.seed,
  person: plan.people[side],
  machine: side === "here" ? "tag-here" : "tag-mini",
  ownApp: true,
  looks: { before: look(), question: look(question), answer: look(question, answer) }
});

const host = () => ({
  exit: 0,
  cleanup: { ok: true, pidsGone: true, portsClosed: true },
  gate: { pidsGone: true, scratchGone: true },
  released: true,
  status: "gone"
});

const good = () => ({
  here: report("here"),
  mini: report("mini"),
  pair: { id: "pair-1", state: "passed", first: null as object | null, hosts: { here: host(), mini: host() } }
});
type Run = ReturnType<typeof good>;

const both = (change: (report: Report) => void) => (run: Run) => [run.here, run.mini].forEach(change);

function verdictOf(change: (run: Run) => unknown[] | void) {
  const run = good();
  const reports = change(run) ?? [run.here, run.mini];
  return judge(plan, reports, run.pair);
}

test("a run whose two reports match the plan and whose pair is clean passes", () => {
  assert.deepEqual(verdictOf(() => {}), { word: "passed", reason: "both apps showed what was planned" });
});

const unproven: Record<string, [RegExp, (run: Run) => unknown[] | void]> = {
  "the relay alone, without reports": [/here handed in no report/, () => []],
  "one report missing": [/mini handed in no report/, run => [run.here]],
  "a side that reports twice": [/mini handed in more than one/, run => [run.here, run.mini, run.mini]],
  "a report without its last look": [/incomplete/, run => [run.here, { ...run.mini, looks: { before: look(), question: look(question) } }]],
  "a report that was cut off on its way": [/incomplete/, run => [run.here, readReport(JSON.stringify(run.mini).slice(0, -9))]],
  "the same wrong build or notes on both sides": [/here started from another build/, both(one => { one.seed = "b".repeat(40); })],
  "a wrong build on one side": [/mini started from another build/, run => { run.mini.seed = "b".repeat(40); }],
  "a wrong person": [/signed in as maint, not bob/, run => { run.mini.person = "maint"; }],
  "this Mac twice": [/mini did not run on its own Mac/, run => { run.mini.machine = plan.machine; }],
  "the other Mac twice": [/here did not run on its own Mac/, run => { run.here.machine = "tag-mini"; }],
  "a foreign profile behind the debugging port": [/mini read an app that it did not start/, run => { run.mini.ownApp = false; }],
  "the report of another run": [/mini belongs to another run/, run => { run.mini.run = "run-0"; }],
  "a report from another pair": [/here belongs to another pair/, run => { run.here.pair = "pair-0"; }],
  "a cleanup that a side did not confirm": [/mini did not confirm its cleanup/, run => { run.pair.hosts.mini.cleanup = null as never; }],
  "a scratch folder that the gate still found": [/did not confirm the cleanup of here/, run => { run.pair.hosts.here.gate.scratchGone = false; }],
  "a place that was not given back": [/did not confirm the cleanup of mini/, run => { run.pair.hosts.mini.released = false; }],
  "a side that was cut off": [/here did not end by itself/, run => { run.pair.hosts.here.exit = 137; }],
  "a lost connection": [/broke at mini: transport/, run => { run.pair.first = { machine: "mini", code: 125, reason: "transport or protocol failure" }; }],
  "a pair that is still running": [/ended as running/, run => { run.pair.state = "running"; }],
  "no record of a pair": [/no record of the pair/, run => { Object.assign(run, { pair: null }); }],
  "a defect in a run that is not clean": [/did not confirm its cleanup/, run => { run.mini.looks.answer = look(question); run.pair.hosts.mini.cleanup.ok = false; }],
  "a side that left processes behind in its cleanup": [/here did not confirm its cleanup/, run => { run.pair.hosts.here.cleanup.pidsGone = false; }],
  "a side that left its debugging port open": [/mini did not confirm its cleanup/, run => { run.pair.hosts.mini.cleanup.portsClosed = false; }],
  "processes that the gate still saw after a side ended": [/did not confirm the cleanup of here/, run => { run.pair.hosts.here.gate.pidsGone = false; }],
  "a report line that holds a JSON primitive instead of a report": [/incomplete/, run => [run.here, readReport("123")]],
  "an extra malformed entry beside two valid reports": [/incomplete/, run => [run.here, run.mini, { junk: true }]]
};

for (const [name, [reason, change]] of Object.entries(unproven)) {
  test(`unproven: ${name}`, () => {
    const verdict = verdictOf(change);
    assert.equal(verdict.word, "unproven");
    assert.match(verdict.reason, reason);
  });
}

const failed: Record<string, [RegExp, (run: Run) => void]> = {
  "a question that never reached bob": [/after the question, the app of bob \(mini\) showed 0 threads instead of 1/, run => { run.mini.looks.question = look(); }],
  "a question that bob had before it was fetched": [/before the question, the app of bob \(mini\) showed 1 threads instead of 0/, run => { run.mini.looks.before = look(question); }],
  "an answer that maint had before it was fetched": [/after the question, the app of maint \(here\) showed 2 comments instead of 1/, run => { run.here.looks.question = look(question, answer); }],
  "an answer that never came back": [/after the answer, the app of maint \(here\) showed 1 comments instead of 2/, run => { run.here.looks.answer = look(question); }],
  "the same wrong words on both sides": [/after the question.* with other words/, both(one => { one.looks.question = look({ ...question, words: "x" }); })],
  "an answer under the wrong name": [/the answer from maint instead of bob/, run => { run.here.looks.answer = look(question, { ...answer, author: "maint" }); }],
  "an answer that hangs on nothing": [/the answer at another place/, run => { run.mini.looks.answer = look(question, { ...answer, parent: null }); }],
  "a thread that is there twice": [/2 threads instead of 1/, run => { run.here.looks.answer = { ...look(question, answer), threads: 2 }; }],
  "words that the comments pane does not show": [/other words in the comments pane/, run => { run.mini.looks.answer = { ...look(question, answer), shown: [plan.question] }; }],
  "an answer whose parent points to itself": [/the answer at another place/, run => { run.here.looks.answer = look(question, { ...answer, parent: answer.id }); }],
  "comments in reversed order after the answer": [/the question with other words/, run => { run.here.looks.answer = look(answer, question); }],
  "an extra third comment after the answer": [/3 comments instead of 2/, run => { run.mini.looks.answer = look(question, answer, { ...answer, id: "a2" }); }]
};

for (const [name, [reason, change]] of Object.entries(failed)) {
  test(`failed: ${name}`, () => {
    const verdict = verdictOf(change);
    assert.equal(verdict.word, "failed");
    assert.match(verdict.reason, reason);
  });
}

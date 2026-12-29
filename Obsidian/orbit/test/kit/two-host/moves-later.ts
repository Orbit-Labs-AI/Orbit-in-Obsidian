import { diffVaultFiles } from "./day-of-work.ts";
import { describeAuthor, peerOf, peersOf, samePeerAuthor } from "./identity.ts";
import type { JourneyEvaluation } from "./journeys.ts";
import type {
  BallotSummary, Capability, JourneyOrder, Look, NamedCheck, Plan, RecordSummary, Report, ReviewSummary, Side, SideWords, Step, UnprovenGap
} from "./types.ts";

export const MOVES_TARGET_NOTE = "产品与研发/协作测试/并发编辑.md";
export const MOVES_COMMENT_ANCHOR = "春天的早晨，团队在讨论第一段的内容。";
export const MOVES_HERE_NOTE = "公司/会议记录/2026-11-01-周会.md";
export const MOVES_MINI_NOTE = "市场与增长/推广计划.md";
export const MOVES_REVIEW_PAGE = "产品与研发/示例项目/迭代记录/2026-11-01-Feature 1.md";
export const MOVES_HERE_OPTIONS = ["方案甲", "方案乙"] as const;
export const MOVES_HERE_VOTE = "方案乙";
export const MOVES_READ_PATHS = [MOVES_TARGET_NOTE, MOVES_HERE_NOTE, MOVES_MINI_NOTE, MOVES_REVIEW_PAGE].sort();

const sides: readonly Side[] = ["here", "mini"];
const MARKERS = /^(<{7}|={7}|>{7})( |$)/m;

const pass = (name: string, reason: string): NamedCheck => ({ name, word: "passed", reason });
const fail = (name: string, reason: string): NamedCheck => ({ name, word: "failed", reason });
const unproven = (name: string, reason: string): NamedCheck => ({ name, word: "unproven", reason });

function findGap(reports: Partial<Record<Side, Report>>, capability: Capability): UnprovenGap | undefined {
  for (const side of sides) {
    const gap = reports[side]?.unproven?.find(entry => entry.capability === capability);
    if (gap) return gap;
  }
  return undefined;
}

function noteText(look: Look, path: string): string | undefined {
  if (look.notes && Object.hasOwn(look.notes, path)) return look.notes[path];
  return path === MOVES_TARGET_NOTE ? look.note : undefined;
}

function countOf(text: string | undefined, word: string): number {
  if (!text || !word) return 0;
  let count = 0, at = 0;
  for (;;) {
    const hit = text.indexOf(word, at);
    if (hit < 0) return count;
    count += 1;
    at = hit + word.length;
  }
}

function commentsWith(look: Look, word: string) {
  return look.comments.filter(comment => comment.words === word);
}

function tasksWith(look: Look, text: string): RecordSummary[] {
  return (look.tasks ?? []).filter(task => task.text === text);
}

function decisionsWith(look: Look, text: string): RecordSummary[] {
  return (look.decisions ?? []).filter(decision => decision.text === text);
}

function reviewsFor(look: Look, path: string): ReviewSummary[] {
  return (look.reviews ?? []).filter(review => review.path === path);
}

function ballotsBy(decision: RecordSummary, peer: { name: string; personId?: string | undefined }): BallotSummary[] {
  return (decision.ballots ?? []).filter(ballot => samePeerAuthor(ballot.voter, peer));
}

function voteLabelsProblem(decision: RecordSummary, peer: { name: string; personId?: string | undefined }, expected: readonly string[]): string | null {
  const all = decision.ballots ?? [];
  const mine = ballotsBy(decision, peer);
  if (all.length !== 1 || mine.length !== 1) return `expected one ballot of ${peer.name} alone, found ${all.length} ballot(s) (${all.map(b => b.voter || "nobody").join(", ") || "none"})`;
  const labels = mine[0]!.labels;
  if (labels.length !== expected.length || labels.some((label, index) => label !== expected[index])) {
    return `${peer.name}'s ballot chose ${JSON.stringify(labels)} instead of ${JSON.stringify(expected)}`;
  }
  return null;
}

function taskFinishedBy(task: RecordSummary, peer: { name: string; personId?: string | undefined }): string | null {
  if (task.state !== "done") return `task "${task.text}" stood as ${task.state || "unknown"} instead of done`;
  if (!task.finishedBy) return `task "${task.text}" did not record who finished it`;
  if (!samePeerAuthor(task.finishedBy, peer)) return `task "${task.text}" was finished by ${task.finishedBy} instead of ${peer.name}`;
  return null;
}

function reviewApprovedBy(look: Look, peer: { name: string; personId?: string | undefined }): string | null {
  const found = reviewsFor(look, MOVES_REVIEW_PAGE);
  if (found.length !== 1) return `${found.length} reviews for ${MOVES_REVIEW_PAGE} instead of one`;
  const review = found[0]!;
  if (review.state !== "approved") return `review of ${MOVES_REVIEW_PAGE} stood as ${review.state || "unknown"} instead of approved`;
  const mine = review.answers.filter(answer => samePeerAuthor(answer.person, peer));
  if (mine.length !== 1 || mine[0]!.state !== "approved") {
    const seen = review.answers.map(answer => `${answer.person}=${answer.state}`).join(", ") || "nobody";
    return `review of ${MOVES_REVIEW_PAGE} did not hold ${peer.name}'s approval (answers: ${seen})`;
  }
  return null;
}

function noteWordProblem(look: Look, path: string, word: string, label: string): string | null {
  const text = noteText(look, path);
  if (text === undefined) return `${label}: note ${path} was not read`;
  const count = countOf(text, word);
  if (count === 0) return `${label}: missing in ${path}`;
  if (count > 1) return `${label}: stood ${count} times in ${path}`;
  return null;
}

function ownDev23Problem(look: Look, plan: Plan, peers: ReturnType<typeof peersOf>): string | null {
  const label = plan.people.here;
  const note = noteWordProblem(look, MOVES_HERE_NOTE, plan.words.here.note ?? "", `${label}'s note change`);
  if (note) return note;
  const comments = commentsWith(look, plan.words.here.comment!);
  if (comments.length !== 1) return `${comments.length} comments with ${label}'s dev.23 words instead of one`;
  if (!samePeerAuthor(comments[0]!.author, peers.find(peer => peer.name === label)!)) {
    return `${label}'s comment attributed to ${describeAuthor(comments[0]!.author, peers)} instead of ${label}`;
  }
  const tasks = tasksWith(look, plan.words.here.task!);
  if (tasks.length !== 1) return `${tasks.length} tasks "${plan.words.here.task}" instead of one`;
  if (tasks[0]!.author && !samePeerAuthor(tasks[0]!.author, peers.find(peer => peer.name === label)!)) {
    return `task attributed to ${describeAuthor(tasks[0]!.author, peers)} instead of ${label}`;
  }
  const decisions = decisionsWith(look, plan.words.here.decision!);
  if (decisions.length !== 1) return `${decisions.length} decisions "${plan.words.here.decision}" instead of one`;
  if (decisions[0]!.author && !samePeerAuthor(decisions[0]!.author, peers.find(peer => peer.name === label)!)) {
    return `decision attributed to ${describeAuthor(decisions[0]!.author, peers)} instead of ${label}`;
  }
  return null;
}

function miniWritesProblem(look: Look, plan: Plan, reports: Record<Side, Report>): string | null {
  const peers = peersOf(plan, reports);
  const miniPeer = peerOf(plan, reports, "mini");
  const note = noteWordProblem(look, MOVES_MINI_NOTE, plan.words.mini.note ?? "", `${plan.people.mini}'s note change`);
  if (note) return note;
  const comments = commentsWith(look, plan.words.mini.comment!);
  if (comments.length !== 1) return `${comments.length} comments with ${plan.people.mini}'s dev.23 words instead of one`;
  if (!samePeerAuthor(comments[0]!.author, miniPeer)) {
    return `${plan.people.mini}'s comment attributed to ${describeAuthor(comments[0]!.author, peers)} instead of ${plan.people.mini}`;
  }
  const tasks = tasksWith(look, plan.words.here.task!);
  if (tasks.length !== 1) return `${tasks.length} tasks "${plan.words.here.task}" instead of one`;
  const finished = taskFinishedBy(tasks[0]!, miniPeer);
  if (finished) return finished;
  const decisions = decisionsWith(look, plan.words.here.decision!);
  if (decisions.length !== 1) return `${decisions.length} decisions "${plan.words.here.decision}" instead of one`;
  const vote = voteLabelsProblem(decisions[0]!, miniPeer, [MOVES_HERE_VOTE]);
  if (vote) return vote;
  return reviewApprovedBy(look, miniPeer);
}

function keptProblem(look: Look, plan: Plan, reports: Record<Side, Report>): string | null {
  const peers = peersOf(plan, reports);
  const herePeer = peerOf(plan, reports, "here");
  const miniPeer = peerOf(plan, reports, "mini");
  for (const [path, word, label] of [
    [MOVES_HERE_NOTE, plan.words.here.note ?? "", `${plan.people.here}'s note change`],
    [MOVES_MINI_NOTE, plan.words.mini.note ?? "", `${plan.people.mini}'s note change`],
  ] as const) {
    const problem = noteWordProblem(look, path, word, label);
    if (problem) return problem;
  }
  for (const [word, expected] of [
    [plan.words.here.comment!, herePeer],
    [plan.words.mini.comment!, miniPeer],
  ] as const) {
    const comments = commentsWith(look, word);
    if (comments.length !== 1) return `${comments.length} comments with "${word}" instead of one`;
    if (!samePeerAuthor(comments[0]!.author, expected)) {
      return `comment "${word}" attributed to ${describeAuthor(comments[0]!.author, peers)} instead of ${expected.name}`;
    }
  }
  const tasks = tasksWith(look, plan.words.here.task!);
  if (tasks.length !== 1) return `${tasks.length} tasks "${plan.words.here.task}" instead of one`;
  if (!samePeerAuthor(tasks[0]!.author, herePeer)) {
    return `task "${plan.words.here.task}" attributed to ${describeAuthor(tasks[0]!.author, peers)} instead of ${herePeer.name}`;
  }
  const finished = taskFinishedBy(tasks[0]!, miniPeer);
  if (finished) return finished;
  const decisions = decisionsWith(look, plan.words.here.decision!);
  if (decisions.length !== 1) return `${decisions.length} decisions "${plan.words.here.decision}" instead of one`;
  if (!samePeerAuthor(decisions[0]!.author, herePeer)) {
    return `decision "${plan.words.here.decision}" attributed to ${describeAuthor(decisions[0]!.author, peers)} instead of ${herePeer.name}`;
  }
  const vote = voteLabelsProblem(decisions[0]!, miniPeer, [MOVES_HERE_VOTE]);
  if (vote) return vote;
  return reviewApprovedBy(look, miniPeer);
}

function adaptersProblem(report: Report, side: Side, plan: Plan): { word: "passed" | "failed" | "unproven"; reason: string } {
  const adapters = report.adapters;
  if (!adapters || adapters.length === 0) {
    return { word: "unproven", reason: `${side} did not report which adapters it ran` };
  }
  if (adapters[0] !== "dev23") return { word: "failed", reason: `${side} started on ${adapters[0]} instead of dev.23` };
  if (adapters[adapters.length - 1] !== "orbit") return { word: "failed", reason: `${side} ended on ${adapters[adapters.length - 1]} instead of Orbit` };
  if (report.person !== plan.people[side]) return { word: "unproven", reason: `${side} reported person ${report.person}` };
  return { word: "passed", reason: "ran dev.23 first and Orbit last" };
}

function markersProblem(look: Look): string | null {
  for (const [path, text] of Object.entries(look.notes ?? {})) {
    if (MARKERS.test(text)) return `conflict markers stood in ${path}`;
  }
  if (MARKERS.test(look.note)) return `conflict markers stood in ${MOVES_TARGET_NOTE}`;
  return null;
}

function settledCheck(reports: Record<Side, Report>): NamedCheck {
  let gapReason: string | null = null;
  for (const side of sides) {
    const report = reports[side];
    const look = report.looks.after!;
    if (look.sync.onlyLocal) {
      return fail("settled", `at the end, ${report.person} (${side}) still had unsent local changes (dirty=${look.sync.dirty}, ahead=${look.sync.ahead})`);
    }
    if (look.sync.conflicts > 0) {
      return fail("settled", `at the end, ${report.person} (${side}) still had ${look.sync.conflicts} held file(s)`);
    }
    if (!look.sync.saysSynced) {
      const gap = report.unproven?.find(entry => entry.capability === "sync-status");
      if (gap) gapReason ||= gap.reason;
      else return fail("settled", `at the end, ${report.person} (${side}) did not settle as synced (state=${look.sync.state})`);
    }
  }
  return gapReason ? unproven("settled", gapReason) : pass("settled", "both apps settled as synced with nothing held or unsent");
}

export function buildMovesLaterSteps(order: JourneyOrder): Record<Side, Step[]> {
  const all = order.allWords ?? { here: order.words, mini: order.words };
  const hereWords = all.here, miniWords = all.mini;
  if (!hereWords.task || !hereWords.decision) throw new Error("moves-later needs the planned task and decision words");
  const readPaths = MOVES_READ_PATHS;
  const here: Step[] = [
    { do: "lookVault", moment: "before", readPaths },
    { do: "appendNote", path: MOVES_HERE_NOTE, text: `\n${hereWords.note ?? ""}\n` },
    { do: "commentText", note: MOVES_TARGET_NOTE, anchor: MOVES_COMMENT_ANCHOR, text: hereWords.comment ?? "" },
    { do: "createTask", title: hereWords.task },
    { do: "createDecision", question: hereWords.decision, options: [...MOVES_HERE_OPTIONS] },
    { do: "pull", goal: { vaultWide: true } },
    { do: "say", cue: "hereWritten" },
    { do: "hear", cue: "miniWritten" },
    { do: "pull", goal: { vaultWide: true } },
    { do: "lookVault", moment: "bothDev23", readPaths },
    { do: "upgrade", adapter: "orbit", founding: true },
    { do: "pull", goal: { vaultWide: true } },
    { do: "lookVault", moment: "upgraded", readPaths },
    { do: "say", cue: "hereUpgraded" },
    { do: "hear", cue: "miniWrote" },
    { do: "pull", goal: { vaultWide: true } },
    { do: "lookVault", moment: "afterMini", readPaths },
    { do: "say", cue: "hereSawMini" },
    { do: "hear", cue: "miniUpgraded" },
    { do: "pull", goal: { vaultWide: true } },
    { do: "say", cue: "finalSync1" },
    { do: "hear", cue: "finalSync2" },
    { do: "pull", goal: { vaultWide: true } },
    { do: "lookVault", moment: "after", readPaths },
    { do: "shot", name: "moves-later-after" },
    { do: "say", cue: "finalDone" },
  ];
  const mini: Step[] = [
    { do: "lookVault", moment: "before", readPaths },
    { do: "appendNote", path: MOVES_MINI_NOTE, text: `\n${miniWords.note ?? ""}\n` },
    { do: "pull", goal: { vaultWide: true } },
    { do: "say", cue: "miniWritten" },
    { do: "hear", cue: "hereWritten" },
    { do: "pull", goal: { vaultWide: true } },
    { do: "lookVault", moment: "bothDev23", readPaths },
    { do: "hear", cue: "hereUpgraded" },
    { do: "commentText", note: MOVES_TARGET_NOTE, anchor: MOVES_COMMENT_ANCHOR, text: miniWords.comment ?? "" },
    { do: "finishTask", title: hereWords.task },
    { do: "voteDecision", question: hereWords.decision, option: MOVES_HERE_VOTE },
    { do: "answerReview", path: MOVES_REVIEW_PAGE, verdict: "approved" },
    { do: "pull", goal: { vaultWide: true } },
    { do: "say", cue: "miniWrote" },
    { do: "hear", cue: "hereSawMini" },
    { do: "upgrade", adapter: "orbit", founding: false },
    { do: "pull", goal: { vaultWide: true } },
    { do: "lookVault", moment: "afterMini", readPaths },
    { do: "say", cue: "miniUpgraded" },
    { do: "hear", cue: "finalSync1" },
    { do: "pull", goal: { vaultWide: true } },
    { do: "say", cue: "finalSync2" },
    { do: "hear", cue: "finalDone" },
    { do: "pull", goal: { vaultWide: true } },
    { do: "lookVault", moment: "after", readPaths },
    { do: "shot", name: "moves-later-after" },
  ];
  return { here, mini };
}

export function evaluateMovesLater(plan: Plan, reports: Record<Side, Report>): JourneyEvaluation {
  const checks: NamedCheck[] = [];

  const adapters = sides.map(side => ({ side, result: adaptersProblem(reports[side], side, plan) }));
  const badAdapter = adapters.find(entry => entry.result.word === "failed");
  const unknownAdapter = adapters.find(entry => entry.result.word === "unproven");
  checks.push(
    badAdapter ? fail("adapters", badAdapter.result.reason)
      : unknownAdapter ? unproven("adapters", unknownAdapter.result.reason)
        : pass("adapters", "both sides ran dev.23 first and Orbit last")
  );

  const gapFor = (capability: Capability) => findGap(reports, capability)?.reason ?? null;
  const gaps = { comments: gapFor("comments"), tasks: gapFor("tasks"), decisions: gapFor("decisions"), reviews: gapFor("reviews") };
  const soften = (problem: string | null): { word: "passed" | "failed" | "unproven"; reason: string } => {
    if (!problem) return { word: "passed", reason: "" };
    const lower = problem.toLowerCase();
    const needed: (keyof typeof gaps)[] =
      lower.includes("review") ? ["reviews"]
        : lower.includes("ballot") || lower.includes("decision") ? ["decisions"]
          : lower.includes("task") ? ["tasks"]
            : lower.includes("comment") ? ["comments"]
              : [];
    const gap = needed.map(key => gaps[key]).find(Boolean);
    return gap ? { word: "unproven", reason: gap } : { word: "failed", reason: problem };
  };

  const peers = peersOf(plan, reports);
  const own = soften(ownDev23Problem(reports.here.looks.upgraded!, plan, peers));
  checks.push(own.word === "failed" ? fail("after-upgrade", own.reason) : own.word === "unproven" ? unproven("after-upgrade", own.reason) : pass("after-upgrade", "this Mac kept its own dev.23 writing after moving to Orbit"));

  const miniWrites = soften(miniWritesProblem(reports.here.looks.afterMini!, plan, reports));
  checks.push(miniWrites.word === "failed" ? fail("mini-writes", miniWrites.reason) : miniWrites.word === "unproven" ? unproven("mini-writes", miniWrites.reason) : pass("mini-writes", "the Orbit Mac read the mini's dev.23 comment, finished task, ballot and review answer once each"));

  let keptResult: { word: "passed" | "failed" | "unproven"; reason: string } = { word: "passed", reason: "" };
  for (const side of sides) {
    const look = reports[side].looks.after!;
    const problem = soften(keptProblem(look, plan, reports));
    if (problem.word === "failed") { keptResult = { word: "failed", reason: `${reports[side].person} (${side}): ${problem.reason}` }; break; }
    if (problem.word === "unproven" && keptResult.word !== "unproven") keptResult = { word: "unproven", reason: problem.reason };
  }
  checks.push(
    keptResult.word === "failed" ? fail("kept", keptResult.reason)
      : keptResult.word === "unproven" ? unproven("kept", keptResult.reason)
        : pass("kept", "every dev.23 note change, comment, task, ballot and review answer stood exactly once with the right author and state on both Macs")
  );

  let markerText: string | null = null;
  for (const side of sides) {
    const problem = markersProblem(reports[side].looks.after!);
    if (problem) { markerText = `${reports[side].person} (${side}): ${problem}`; break; }
  }
  checks.push(markerText ? fail("no-markers", markerText) : pass("no-markers", "no note held conflict markers on either Mac"));

  const hereAfter = reports.here.looks.after!, miniAfter = reports.mini.looks.after!;
  let equalText: string | null = null;
  const hereFiles = hereAfter.vaultFiles, miniFiles = miniAfter.vaultFiles;
  if (!hereFiles || !miniFiles) {
    equalText = "vault file manifests were not captured on both Macs";
  } else {
    const diff = diffVaultFiles(hereFiles, miniFiles);
    if (diff) equalText = diff;
  }
  if (!equalText) {
    for (const path of MOVES_READ_PATHS) {
      const a = noteText(hereAfter, path), b = noteText(miniAfter, path);
      if (a === undefined || b === undefined) { equalText = `note ${path} was not read on both Macs`; break; }
      if (a !== b) { equalText = `note ${path} differed between the two Macs`; break; }
    }
  }
  let bytesUnproven: string | null = null;
  if (!equalText) {
    if (hereAfter.noteSha256 === undefined || miniAfter.noteSha256 === undefined) {
      bytesUnproven = "the byte digests of the open note were not captured on both Macs";
    } else if (hereAfter.noteSha256 !== miniAfter.noteSha256 ||
      (hereAfter.noteBytes !== undefined && miniAfter.noteBytes !== undefined && hereAfter.noteBytes !== miniAfter.noteBytes)) {
      equalText = `the two Macs held different note bytes (${hereAfter.noteBytes ?? "?"} vs ${miniAfter.noteBytes ?? "?"})`;
    }
  }
  checks.push(
    equalText ? fail("vault-equal", equalText)
      : bytesUnproven ? unproven("vault-equal", bytesUnproven)
        : pass("vault-equal", "both vaults matched file by file and the notes were equal byte for byte")
  );

  checks.push(settledCheck(reports));
  return { checks };
}

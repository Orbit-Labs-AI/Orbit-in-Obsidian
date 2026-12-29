import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { judge } from "./judge.ts";
import { journeys, TARGET_NOTE, ANCHOR_P1, ANCHOR_P2 } from "./journeys.ts";
import {
  buildMovesLaterSteps, evaluateMovesLater, MOVES_HERE_NOTE, MOVES_HERE_VOTE, MOVES_MINI_NOTE, MOVES_READ_PATHS, MOVES_REVIEW_PAGE, MOVES_TARGET_NOTE
} from "./moves-later.ts";
import { makeSeed } from "./seed.ts";
import type { Comment, JourneyId, Look, Plan, Report, Side, SideWords, SyncSnapshot } from "./types.ts";

const synced = (overrides: Partial<SyncSnapshot> = {}): SyncSnapshot => ({
  state: "synced",
  saysSynced: true,
  statusText: "07:15",
  statusLabel: "已同步 07:15",
  unpushed: 0,
  conflicts: 0,
  onlyLocal: false,
  dirty: false,
  dirtyFiles: [],
  ahead: 0,
  ...overrides,
});

const notesOf = (words: Record<Side, SideWords>) => ({
  [MOVES_TARGET_NOTE]: `## 第一段\n\n${ANCHOR_P1}\n\n## 第二段\n\n${ANCHOR_P2}\n`,
  [MOVES_HERE_NOTE]: `## 议题\n\n${words.here.note}\n`,
  [MOVES_MINI_NOTE]: `## 渠道\n\n${words.mini.note}\n`,
  [MOVES_REVIEW_PAGE]: `---\norigin: agent\n---\n\n## 变更\n\n- 第一轮迭代记录。\n`,
});

const vaultOf = (notes: Record<string, string>) =>
  Object.entries(notes).map(([path, text]) => ({ path, sha256: `sha-${path}-${text.length}`, size: text.length })).sort((a, b) => (a.path < b.path ? -1 : 1));

const makeLook = ({ comments = [], ...overrides }: Partial<Look> = {}): Look => ({
  threads: comments.length ? 1 : 0,
  comments,
  shown: comments.map(comment => comment.words),
  shownComments: comments.map(comment => ({ author: comment.author, words: comment.words })),
  note: `## 第一段\n\n${ANCHOR_P1}\n\n## 第二段\n\n${ANCHOR_P2}\n`,
  blame: [],
  places: [],
  conflictCards: [],
  sync: synced(),
  ...overrides,
});

const hostRecord = () => ({
  exit: 0,
  cleanup: { ok: true, pidsGone: true, portsClosed: true },
  gate: { pidsGone: true, scratchGone: true },
  released: true,
  status: "gone",
});

const makePair = () => ({
  id: "pair-1",
  state: "passed",
  first: null as object | null,
  hosts: { here: hostRecord(), mini: hostRecord() },
});

const words: Record<Side, SideWords> = {
  here: {
    note: "甲组迁移前补充：t111。",
    comment: "甲组迁移前批注：t222。",
    task: "迁移前任务 t333",
    decision: "迁移前投票 t444？",
  },
  mini: {
    note: "乙组迁移前补充：t555。",
    comment: "乙组迁移后批注：t666。",
  },
};

const plan: Plan = {
  run: "run-1",
  journey: "moves-later",
  seed: "a".repeat(40),
  machine: "tag-here",
  people: { here: "maint", mini: "bob" },
  words,
};

const hereComment: Comment = { id: "c-here", parent: null, author: "maint", words: words.here.comment! };
const miniComment: Comment = { id: "c-mini", parent: null, author: "bob", words: words.mini.comment! };

function beforeLook(): Look {
  return makeLook({ notes: notesOf(words), vaultFiles: vaultOf(notesOf(words)) });
}

function ownLook(): Look {
  const notes = { ...notesOf(words), [MOVES_MINI_NOTE]: "## 渠道\n\n- 社区\n- 公众号\n" };
  return makeLook({
    comments: [hereComment],
    notes,
    vaultFiles: vaultOf(notes),
    tasks: [{ id: "task:old", text: words.here.task!, author: "maint", state: "todo" }],
    decisions: [{ id: "decision:old", text: words.here.decision!, author: "maint", ballots: [] }],
    reviews: [{ path: MOVES_REVIEW_PAGE, state: "waiting", round: 1, answers: [{ person: "p-bob", state: "waiting" }] }],
  });
}

function finalLook(): Look {
  const notes = notesOf(words);
  return makeLook({
    comments: [hereComment, miniComment],
    notes,
    vaultFiles: vaultOf(notes),
    noteSha256: "same-sha",
    noteBytes: 123,
    tasks: [{ id: "task:old", text: words.here.task!, author: "maint", state: "done", finishedBy: "bob" }],
    decisions: [{ id: "decision:old", text: words.here.decision!, author: "maint", ballots: [{ voter: "p-bob", labels: [MOVES_HERE_VOTE] }] }],
    reviews: [{ path: MOVES_REVIEW_PAGE, state: "approved", round: 1, answers: [{ person: "p-bob", state: "approved" }] }],
  });
}

function makeReport(side: Side, looks: Record<string, Look>): Report {
  const report: Report = {
    run: plan.run,
    pair: "pair-1",
    journey: plan.journey,
    side,
    seed: plan.seed,
    person: plan.people[side],
    personId: side === "here" ? "p-maint" : "p-bob",
    machine: side === "here" ? "tag-here" : "tag-mini",
    ownApp: true,
    adapter: "orbit",
    adapters: ["dev23", "orbit"],
    looks,
  };
  return report;
}

function goodRun() {
  const here = makeReport("here", {
    before: beforeLook(),
    bothDev23: ownLook(),
    upgraded: ownLook(),
    afterMini: finalLook(),
    after: finalLook(),
  });
  const mini = makeReport("mini", {
    before: beforeLook(),
    bothDev23: beforeLook(),
    afterMini: finalLook(),
    after: finalLook(),
  });
  return { here, mini };
}

test("moves-later: the journey runs dev.23 on both Macs, then upgrades this Mac and later the mini", () => {
  const spec = journeys["moves-later"];
  assert.ok(spec, "moves-later story is registered");
  assert.equal(spec.id, "moves-later");
  assert.equal(spec.note, TARGET_NOTE);
  const made = spec.makeWords(() => "x1");
  for (const field of spec.requiredWords.here) assert.ok(made.here[field]?.trim(), `here ${field} word`);
  for (const field of spec.requiredWords.mini) assert.ok(made.mini[field]?.trim(), `mini ${field} word`);

  const steps = buildMovesLaterSteps({ journey: "moves-later", words: words.here, allWords: words });
  const hereUpgrade = steps.here.find(step => step.do === "upgrade");
  const miniUpgrade = steps.mini.find(step => step.do === "upgrade");
  assert.deepEqual(hereUpgrade, { do: "upgrade", adapter: "orbit", founding: true });
  assert.deepEqual(miniUpgrade, { do: "upgrade", adapter: "orbit", founding: false });
  assert.ok(steps.here.indexOf(hereUpgrade!) < steps.here.findIndex(step => step.do === "say" && step.cue === "hereUpgraded"));
  assert.ok(steps.mini.indexOf(miniUpgrade!) > steps.mini.findIndex(step => step.do === "answerReview"));

  for (const kind of ["finishTask", "voteDecision", "answerReview", "commentText"] as const) {
    assert.ok(steps.mini.some(step => step.do === kind), `mini does ${kind} while still on dev.23`);
  }
  for (const side of ["here", "mini"] as const) {
    const looked = steps[side].flatMap(step => step.do === "lookVault" ? [step.moment] : []);
    assert.deepEqual([...new Set(looked)].sort(), [...spec.moments[side]].sort(), `${side} looks`);
  }
  assert.ok(MOVES_READ_PATHS.includes(MOVES_TARGET_NOTE));
});

test("moves-later: a complete pair passes with one of each dev.23 record, right authors and equal notes", () => {
  const run = goodRun();
  for (const report of [run.here, run.mini]) report.unproven = [{ capability: "note-authorship", step: "lookVault", reason: "orbit carrier leaves per-line note authorship unproven (quality-30)" }];
  const verdict = judge(plan, [run.here, run.mini], makePair());
  assert.equal(verdict.word, "passed", verdict.reason);
  const names = new Set((verdict.checks ?? []).map(check => check.name));
  for (const name of ["adapters", "after-upgrade", "mini-writes", "kept", "vault-equal", "settled"]) {
    assert.ok(names.has(name), `check ${name} is reported`);
  }
});

test("moves-later: the judge rejects a lost, duplicated, misattributed or wrongly stated dev.23 record", () => {
  const verdictOf = (mutate: (run: ReturnType<typeof goodRun>) => void): string => {
    const run = goodRun();
    mutate(run);
    return judge(plan, [run.here, run.mini], makePair()).word;
  };
  assert.equal(verdictOf(run => { run.mini.adapters = ["dev23"]; }), "failed", "a Mac that never moved");
  assert.equal(verdictOf(run => {
    for (const report of [run.here, run.mini]) report.looks.after!.comments.push({ ...miniComment, id: "c-mini-2" });
  }), "failed", "a comment standing twice");
  assert.equal(verdictOf(run => {
    run.here.looks.afterMini!.comments = [hereComment];
  }), "failed", "the mini's comment missing after its dev.23 write");
  assert.equal(verdictOf(run => {
    for (const report of [run.here, run.mini]) report.looks.after!.tasks![0]!.state = "todo";
  }), "failed", "a finished task read as open");
  assert.equal(verdictOf(run => {
    for (const report of [run.here, run.mini]) report.looks.after!.tasks![0]!.finishedBy = "maint";
  }), "failed", "a task finished under the wrong author");
  assert.equal(verdictOf(run => {
    for (const report of [run.here, run.mini]) report.looks.after!.decisions![0]!.ballots = [];
  }), "failed", "a ballot missing");
  assert.equal(verdictOf(run => {
    for (const report of [run.here, run.mini]) report.looks.after!.decisions![0]!.ballots![0]!.labels = ["方案甲"];
  }), "failed", "a ballot for another option");
  assert.equal(verdictOf(run => {
    for (const report of [run.here, run.mini]) report.looks.after!.decisions![0]!.ballots![0]!.voter = "maint";
  }), "failed", "a ballot under a colleague's name");
  assert.equal(verdictOf(run => {
    for (const report of [run.here, run.mini]) report.looks.after!.reviews![0]!.state = "waiting";
  }), "failed", "a review still waiting after the mini approved it");
  assert.equal(verdictOf(run => {
    for (const report of [run.here, run.mini]) report.looks.after!.reviews![0]!.answers = [{ person: "bob", state: "waiting" }];
  }), "failed", "an approval without its reviewer's answer");
  assert.equal(verdictOf(run => {
    run.mini.looks.after!.noteSha256 = "other-sha";
  }), "failed", "notes differing byte for byte");
  assert.equal(verdictOf(run => {
    run.mini.looks.after!.vaultFiles![0]!.sha256 = "other";
  }), "failed", "vault files differing");
  assert.equal(verdictOf(run => {
    run.mini.looks.after!.notes![MOVES_HERE_NOTE] = `${run.mini.looks.after!.notes![MOVES_HERE_NOTE]}\n${words.here.note}\n`;
  }), "failed", "a note change standing twice");
});

test("moves-later: a missing reader is unproven rather than a false failure", () => {
  const run = goodRun();
  run.here.unproven = [{ capability: "tasks", step: "lookVault", reason: "task collection unavailable" }];
  run.mini.unproven = [{ capability: "tasks", step: "lookVault", reason: "task collection unavailable" }];
  for (const report of [run.here, run.mini]) report.looks.after!.tasks = [];
  run.here.looks.afterMini!.tasks = [];
  const verdict = judge(plan, [run.here, run.mini], makePair());
  assert.equal(verdict.word, "unproven", verdict.reason);
  assert.match(verdict.reason, /task collection unavailable/);
});

test("moves-later: makeSeed installs the Orbit package beside the ten dev.23 plugins without enabling it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-moves-seed-"));
  try {
    const pkg = join(dir, "pkg");
    await mkdir(pkg, { recursive: true });
    await writeFile(join(pkg, "manifest.json"), JSON.stringify({ id: "orbit", version: "0.1.0-dev.24" }));
    await writeFile(join(pkg, "main.js"), "module.exports = { orbit: true };\n");
    await writeFile(join(pkg, "styles.css"), ".orbit-status-item {}\n");
    const seeded = await makeSeed(dir, pkg);
    const enabled = JSON.parse(execFileSync("git", ["-C", seeded.repository, "show", "collab:.obsidian/community-plugins.json"], { encoding: "utf8" })) as string[];
    assert.ok(enabled.includes("orbit-identity") && enabled.includes("orbit-sync"), "dev.23 plugins stay enabled in the seed");
    assert.ok(!enabled.includes("orbit"), "the Orbit package is installed but not enabled before the move");
    const plugins = execFileSync("git", ["-C", seeded.repository, "ls-tree", "-r", "--name-only", "collab", ".obsidian/plugins"], { encoding: "utf8" })
      .trim().split("\n");
    for (const name of ["main.js", "manifest.json", "styles.css"]) {
      assert.ok(plugins.includes(`.obsidian/plugins/orbit/${name}`), `seed holds orbit/${name}`);
    }
    const tree = execFileSync("git", ["-C", seeded.repository, "rev-parse", "collab^{tree}"], { encoding: "utf8" }).trim();
    assert.equal(seeded.tree, tree);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("moves-later: installOrbitSwitch enables the Orbit plugin and refuses when its files are missing", async () => {
  const { installOrbitSwitch } = await import("./app.ts");
  const dir = await mkdtemp(join(tmpdir(), "orbit-switch-"));
  try {
    await assert.rejects(installOrbitSwitch(dir), /ENOENT/);
    const plugin = join(dir, ".obsidian", "plugins", "orbit");
    await mkdir(plugin, { recursive: true });
    for (const name of ["manifest.json", "main.js", "styles.css"]) await writeFile(join(plugin, name), "x\n");
    await writeFile(join(dir, ".obsidian", "community-plugins.json"), JSON.stringify(["orbit-identity", "orbit-sync"], null, 2) + "\n");
    await installOrbitSwitch(dir);
    const enabled = JSON.parse(await readFile(join(dir, ".obsidian", "community-plugins.json"), "utf8")) as string[];
    assert.deepEqual(enabled, ["orbit"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("moves-later: run.ts asks for the Orbit package before touching the gate", () => {
  const runPath = resolve(import.meta.dirname, "run.ts");
  const res = spawnSync(process.execPath, [runPath, "--adapter", "dev23", "--package", "/nonexistent/orbit-pkg", "moves-later"], {
    env: { ...process.env, PATH: "" },
    encoding: "utf8",
  });
  assert.equal(res.status, 2, res.stderr);
  const parsed = JSON.parse(res.stdout) as { verdict?: { word?: string; reason?: string } };
  assert.equal(parsed.verdict?.word, "unproven");
  assert.match(parsed.verdict?.reason ?? "", /missing/i);
});

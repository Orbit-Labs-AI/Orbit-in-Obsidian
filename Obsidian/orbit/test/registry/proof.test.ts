import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { readTests } from "../../scripts/registry/check.ts";
import { loadProof, proofOf, type ProofTree } from "../../scripts/registry/proof.ts";
import type { FeatureId } from "../../scripts/registry/types.ts";
import { isGood, joinShares, type Kept } from "../../scripts/test-round.ts";
import type { CaseVerdict, Verdict } from "../../scripts/test-run.ts";

const own = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const repoRoot = resolve(import.meta.dirname, "../../../..");
const COMMIT = "1".repeat(40);
const OTHER = "2".repeat(40);

const tree = (tests: readonly string[], more: Partial<ProofTree> = {}): ProofTree => ({ commit: COMMIT, clean: true, tests, ...more });

const verdictOf = (file: string, tagged: readonly CaseVerdict[] = [], more: Partial<Verdict> = {}): Verdict => ({
  file, status: "pass", durationMs: 3, cases: 1, skipped: 0, tagged, ...more,
});

const keptOf = (files: readonly Verdict[], more: Partial<Kept> = {}): Kept => ({
  commit: COMMIT, clean: true, at: "2026-12-29T00:00:00.000Z", seconds: 2, jobs: [], files, unjudged: [], ...more,
});

test("a case that carries the id and passed proves it, itself or through its suite, and a skipped case beside it changes nothing", () => {
  const files = [verdictOf("test/a.test.ts", [
    { id: "demo.own", result: "passed" },
    { id: "demo.suite", result: "passed" },
    { id: "demo.mixed-quiet", result: "skipped" },
    { id: "demo.mixed-quiet", result: "passed" },
  ])];
  const proof = proofOf(keptOf(files), tree(["test/a.test.ts"]));
  assert.deepEqual(proof.errors, []);
  assert.equal(proof.prove("demo.own" as FeatureId, ["test/a.test.ts"]), true);
  assert.equal(proof.prove("demo.suite" as FeatureId, ["test/a.test.ts"]), true);
  assert.equal(proof.prove("demo.mixed-quiet" as FeatureId, ["test/a.test.ts"]), true);
  assert.equal(proof.prove("demo.absent" as FeatureId, ["test/a.test.ts"]), false);
  assert.equal(proof.prove("demo.own" as FeatureId, ["test/other.test.ts"]), false);
});

test("one failed case that carries the id blocks proof even when another carrying case passed, in one file or across files", () => {
  const same = proofOf(keptOf([verdictOf("test/a.test.ts", [
    { id: "demo.same", result: "passed" }, { id: "demo.same", result: "failed" },
  ])]), tree(["test/a.test.ts"]));
  assert.deepEqual(same.errors, []);
  assert.equal(same.prove("demo.same" as FeatureId, ["test/a.test.ts"]), false);

  const across = proofOf(keptOf([
    verdictOf("test/a.test.ts", [{ id: "demo.across", result: "passed" }]),
    verdictOf("test/b.test.ts", [{ id: "demo.across", result: "failed" }], { status: "fail" }),
  ]), tree(["test/a.test.ts", "test/b.test.ts"]));
  assert.match(across.errors.join("\n"), /failed.*b\.test\.ts/);
  assert.equal(across.prove("demo.across" as FeatureId, ["test/a.test.ts", "test/b.test.ts"]), false);
});

test("a case that was skipped, marked todo, cancelled or never judged proves nothing", () => {
  const proof = proofOf(keptOf([verdictOf("test/a.test.ts", [
    { id: "demo.skip", result: "skipped" },
    { id: "demo.todo", result: "skipped" },
    { id: "demo.cancel", result: "skipped" },
    { id: "demo.passed", result: "passed" },
    { id: "demo.never", result: "skipped" },
  ])]), tree(["test/a.test.ts"]));
  assert.deepEqual(proof.errors, []);
  for (const id of ["demo.skip", "demo.todo", "demo.cancel", "demo.never"]) assert.equal(proof.prove(id as FeatureId, ["test/a.test.ts"]), false, id);
  assert.equal(proof.prove("demo.not-there" as FeatureId, ["test/a.test.ts"]), false);
  assert.equal(proof.prove("demo.passed" as FeatureId, ["test/a.test.ts"]), true);
});

test("a file that merely names the id, a suite without a case and a case never judged prove nothing", () => {
  const source = [
    'const note = "test(\\"x\\", { tags: [\\"demo.named\\"] }, () => {})";',
    'describe("empty", { tags: ["demo.suite"] }, () => {});',
    'if (process.env.ORBIT_NEVER) test("lazy", { tags: ["demo.lazy"] }, () => {});',
  ].join("\n");
  const proof = proofOf(keptOf([verdictOf("test/a.test.ts", [])]), tree(["test/a.test.ts"]));
  assert.deepEqual(proof.errors, []);
  const { tests } = readTests([{ testFile: "test/a.test.ts", source }], proof.prove);
  assert.deepEqual([...tests.entries()], [["demo.lazy", "named"], ["demo.suite", "named"]]);
  assert.equal(tests.get("demo.named" as FeatureId), undefined);
  assert.equal(proof.prove("demo.suite" as FeatureId, ["test/a.test.ts"]), false);
});

test("a round of another commit, a dirty round or a dirty checked tree is an error that names the mismatch, never unproven", () => {
  const files = [verdictOf("test/a.test.ts", [{ id: "demo.a", result: "passed" }])];
  const other = proofOf(keptOf(files, { commit: OTHER }), tree(["test/a.test.ts"]));
  assert.match(other.errors.join("\n"), new RegExp(`round belongs to commit ${OTHER}, but the checked tree is at ${COMMIT}`));
  assert.equal(other.prove("demo.a" as FeatureId, ["test/a.test.ts"]), false);

  const dirtyRound = proofOf(keptOf(files, { clean: false }), tree(["test/a.test.ts"]));
  assert.match(dirtyRound.errors.join("\n"), /round was made in a dirty tree/);

  const dirtyTree = proofOf(keptOf(files), tree(["test/a.test.ts"], { clean: false, changes: ["Obsidian/orbit/src/module/a.ts"] }));
  assert.match(dirtyTree.errors.join("\n"), /checked tree is not clean: Obsidian\/orbit\/src\/module\/a\.ts/);
});

test("filling a missing share does not clear a failure in an untagged file", () => {
  const files = ["test/red.test.ts", "test/missing.test.ts"];
  const missing = keptOf([verdictOf(files[0]!, [], { status: "fail" })], { unjudged: [files[1]!] });
  const repaired = keptOf([verdictOf(files[1]!)]);
  const round = joinShares([missing, repaired], files);
  assert.deepEqual(round.unjudged, []);
  assert.equal(isGood(round), false);
  assert.match(proofOf(round, tree(files)).errors.join("\n"), /failed.*red\.test\.ts/);
  const allGreen = joinShares([keptOf([verdictOf(files[0]!)]), repaired], files);
  assert.equal(isGood(allGreen), true);
  assert.deepEqual(proofOf(allGreen, tree(files)).errors, []);
});

test("a round missing a share, judging less than every file, carrying an unknown file or lacking tagged results is an error", () => {
  const passed = [{ id: "demo.a", result: "passed" }] as const;
  const files = [verdictOf("test/a.test.ts", passed)];

  const partial = proofOf(keptOf(files), tree(["test/a.test.ts", "test/b.test.ts"]));
  assert.match(partial.errors.join("\n"), /round covers 1 of 2 test files; every share must be joined, missing: test\/b\.test\.ts/);
  assert.equal(partial.prove("demo.a" as FeatureId, ["test/a.test.ts"]), false);

  const notJudged = proofOf(keptOf(files, { unjudged: ["test/b.test.ts"] }), tree(["test/a.test.ts"]));
  assert.match(notJudged.errors.join("\n"), /1 test file\(s\) were not judged: test\/b\.test\.ts/);

  const extra = proofOf(keptOf([verdictOf("test/a.test.ts", passed), verdictOf("test/gone.test.ts")]), tree(["test/a.test.ts"]));
  assert.match(extra.errors.join("\n"), /round includes test\/gone\.test\.ts, which is not a test file of this commit/);

  const twice = proofOf(keptOf([verdictOf("test/a.test.ts", passed), verdictOf("test/a.test.ts", passed)]), tree(["test/a.test.ts"]));
  assert.match(twice.errors.join("\n"), /test\/a\.test\.ts appears more than once/);

  const bare = verdictOf("test/a.test.ts", passed);
  const { tagged: _tagged, ...withoutTags } = bare;
  const missingTagged = proofOf(keptOf([withoutTags as Verdict]), tree(["test/a.test.ts"]));
  assert.match(missingTagged.errors.join("\n"), /carry no tagged case results.*test\/a\.test\.ts/);
});

const gitEnv = (): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name))),
  GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com",
});

function gitTree(t: TestContext, files: Record<string, string>): { root: string; commit: string; dir: string } {
  const root = mkdtempSync(join(tmpdir(), "orbit-proof-git-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "Obsidian", "orbit");
  for (const [name, source] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(resolve(path, ".."), { recursive: true });
    writeFileSync(path, source);
  }
  for (const args of [["init", "-q"], ["add", "Obsidian"], ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "tree"]]) {
    assert.equal(spawnSync("git", args, { cwd: root, env: gitEnv(), encoding: "utf8" }).status, 0, `git ${args.join(" ")}`);
  }
  const commit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, env: gitEnv(), encoding: "utf8" }).stdout.trim();
  return { root, commit, dir };
}

function saveRound(t: TestContext, root: string, files: readonly Verdict[], more: Partial<Kept> = {}): string {
  const folder = join(root, "round");
  mkdirSync(folder, { recursive: true });
  const commit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, env: gitEnv(), encoding: "utf8" }).stdout.trim();
  writeFileSync(join(folder, "round.json"), JSON.stringify(keptOf(files, { commit, ...more })));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

test("loadProof accepts a carried round of this clean Git tree by folder or file, and names a wrong commit, a dirty checkout or a broken round", async t => {
  const { root } = gitTree(t, { "test/a.test.ts": "export const a = 1;\n", "test/b.test.ts": "export const b = 1;\n" });
  const folder = saveRound(t, root, [verdictOf("test/a.test.ts", [{ id: "demo.a", result: "passed" }]), verdictOf("test/b.test.ts")]);
  for (const where of [folder, join(folder, "round.json")]) {
    const proof = loadProof(root, where);
    assert.deepEqual(proof.errors, []);
    assert.equal(proof.prove("demo.a" as FeatureId, ["test/a.test.ts"]), true);
    assert.equal(proof.prove("demo.b" as FeatureId, ["test/b.test.ts"]), false);
  }

  const wrong = saveRound(t, root, [verdictOf("test/a.test.ts"), verdictOf("test/b.test.ts")], { commit: OTHER });
  assert.match(loadProof(root, wrong).errors.join("\n"), new RegExp(`round belongs to commit ${OTHER}`));

  writeFileSync(join(root, "Obsidian", "orbit", "test", "a.test.ts"), "export const a = 2;\n");
  assert.match(loadProof(root, folder).errors.join("\n"), /checked tree is not clean: Obsidian\/orbit\/test\/a\.test\.ts/);

  const broken = join(root, "broken");
  mkdirSync(broken);
  writeFileSync(join(broken, "round.json"), "{}");
  assert.match(loadProof(root, broken).errors.join("\n"), /is not a kept round: commit must be a non-empty string/);
  assert.match(loadProof(root, join(root, "missing", "round.json")).errors.join("\n"), /cannot read kept round/);
});

test("--release without --proof says in one sentence which command makes the round", () => {
  const script = join(repoRoot, "Obsidian", "orbit", "scripts", "registry.ts");
  const run = spawnSync(process.execPath, [script, "--release"], { cwd: repoRoot, encoding: "utf8", timeout: 45_000 });
  assert.equal(run.status, 1, `error=${run.error?.message ?? ""} signal=${run.signal ?? ""} stderr=${run.stderr}`);
  assert.equal(run.stdout, "");
  const [first] = run.stderr.trim().split("\n");
  assert.match(first!, /--release needs a kept round/);
  assert.match(first!, /scripts\/test\.ts --out/);
  assert.match(first!, /--proof/);
  assert.doesNotMatch(run.stderr, /: (?:open|tested); no passing test proves it/);
  assert.ok(run.stderr.trim().split("\n").length <= 22, run.stderr);
});

const NODE_ENV = (() => {
  const { NODE_OPTIONS: _options, NODE_TEST_CONTEXT: _context, ...env } = process.env;
  return env;
})();

async function keptByRunner(t: TestContext, source: string): Promise<{ root: string; dir: string; kept: Kept }> {
  const root = mkdtempSync(join(tmpdir(), "orbit-proof-run-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "Obsidian", "orbit");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, "package.json"), '{"type":"module"}\n');
  cpSync(own("scripts"), join(dir, "scripts"), { recursive: true });
  for (const file of ["src/shared/match/pinyin-data.ts", "src/shared/match/t2s-data.ts", "src/shared/model/routes.ts", "src/shared/guide/book.ts", "src/shared/compressed-bytes.ts", "src/kernel/brand.ts"]) {
    mkdirSync(resolve(join(dir, file), ".."), { recursive: true });
    cpSync(own(file), join(dir, file));
  }
  cpSync(own("../orbit-testkit/process-guard.mjs"), join(root, "Obsidian", "orbit-testkit", "process-guard.mjs"));
  symlinkSync(resolve(own("../../node_modules")), join(root, "node_modules"), "junction");
  mkdirSync(join(dir, "test"), { recursive: true });
  writeFileSync(join(dir, "test", "tagged.test.ts"), source);
  for (const args of [["init", "-q"], ["add", "Obsidian"], ["-c", "user.name=Orbit", "-c", "user.email=orbit@example.invalid", "commit", "-qm", "x"]]) {
    assert.equal(spawnSync("git", args, { cwd: root, env: gitEnv(), encoding: "utf8" }).status, 0);
  }
  const child = spawn(process.execPath, ["scripts/test.ts", "--at-once", "1", "--out", join(root, "out")], {
    cwd: dir, env: { ...NODE_ENV, ORBIT_TEST_STILL_MS: "3000" }, timeout: 60_000,
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", part => { output += part; });
  const code = await new Promise(done => child.once("close", done));
  assert.equal(code, 1, output);
  const roundFile = join(root, "out", "round.json");
  assert.ok(existsSync(roundFile), `missing ${roundFile}; child output:\n${output}`);
  const kept = JSON.parse(readFileSync(roundFile, "utf8")) as Kept;
  return { root, dir, kept };
}

test("the runner keeps for each file which tagged cases passed, failed or were skipped, through suites, modifiers and cancellation", async t => {
  const source = [
    'import assert from "node:assert/strict";',
    'import { describe, test } from "node:test";',
    'test("passed", { tags: ["demo.pass"] }, () => {});',
    'test("failed", { tags: ["demo.fail"] }, () => assert.fail("boom"));',
    'test.skip("skipped", { tags: ["demo.skip"] }, () => {});',
    'test.todo("todo", { tags: ["demo.todo"] });',
    'test("passes before the conflict", { tags: ["demo.conflict"] }, () => {});',
    'test("fails in the conflict", { tags: ["demo.conflict"] }, () => assert.fail("boom"));',
    'describe("suite", { tags: ["demo.suite"] }, () => { test("inner passes", { tags: ["demo.inner"] }, () => {}); });',
    'describe("empty suite", { tags: ["demo.empty"] }, () => {});',
    'if (process.env.ORBIT_NEVER_SET) test("never", { tags: ["demo.never"] }, () => {});',
    'const stop = new AbortController();',
    'stop.abort(new Error("stop"));',
    'test("cancelled", { signal: stop.signal, tags: ["demo.cancelled"] }, () => {});',
  ].join("\n");
  const { root, kept } = await keptByRunner(t, source);
  const verdict = kept.files.find(({ file }) => file === "test/tagged.test.ts")!;
  assert.deepEqual(verdict.tagged, [
    { id: "demo.cancelled", result: "skipped" },
    { id: "demo.conflict", result: "failed" },
    { id: "demo.fail", result: "failed" },
    { id: "demo.inner", result: "passed" },
    { id: "demo.pass", result: "passed" },
    { id: "demo.skip", result: "skipped" },
    { id: "demo.suite", result: "passed" },
    { id: "demo.todo", result: "skipped" },
  ]);
  const proof = loadProof(root, join(root, "out"));
  assert.match(proof.errors.join("\n"), /failed.*tagged\.test\.ts/);
  const { tests } = readTests([{ testFile: "test/tagged.test.ts", source }], proof.prove);
  assert.deepEqual(Object.fromEntries(tests), {
    "demo.cancelled": "named",
    "demo.conflict": "named",
    "demo.empty": "named",
    "demo.fail": "named",
    "demo.inner": "passed",
    "demo.never": "named",
    "demo.pass": "passed",
    "demo.skip": "named",
    "demo.suite": "passed",
    "demo.todo": "named",
  });
});

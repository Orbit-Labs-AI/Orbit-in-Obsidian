import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { handOut, isGood, joinShares, report, shares, type Kept, type Round } from "../../scripts/test-round.ts";
import { judge, type Answer, type Fault, type Verdict } from "../../scripts/test-run.ts";
import { fixture } from "./fixture.ts";

const own = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const { NODE_TEST_CONTEXT: _context, NODE_OPTIONS: _options, ...env } = process.env;
const HEAD = 'import { test } from "node:test"; import assert from "node:assert/strict";\n';

async function round(t: TestContext, files: Record<string, string>, ...args: string[]) {
  const root = fixture(t, Object.fromEntries([["package.json", '{"type":"module"}'] as const, ...Object.entries(files)]
    .map(([name, source]) => [`Obsidian/orbit/${name.includes("/") || name.endsWith(".json") ? name : `test/${name}`}`, source])));
  const dir = join(root, "Obsidian/orbit");
  cpSync(own("scripts"), join(dir, "scripts"), { recursive: true });
  if (args.includes("--all")) {
    symlinkSync(own("../orbit-collab-core"), join(root, "Obsidian/orbit-collab-core"), "junction");
    cpSync(own("test/e2e/cleanup.ts"), join(dir, "test/e2e/cleanup.ts"));
    writeFileSync(join(dir, "scripts/registry.ts"), 'import {readFileSync} from "node:fs"; const round = JSON.parse(readFileSync(process.argv.at(-1))); if (!round.files[0].tagged.length) throw Error("missing tags"); console.log("read the tagged round")');
    writeFileSync(join(dir, "scripts/build.ts"), 'import {mkdirSync} from "node:fs"; export const bundleInputs = () => []; if (import.meta.main) mkdirSync(process.argv.at(-1), {recursive:true})');
  }
  for (const file of ["src/shared/guide/book.ts", "src/shared/model/routes.ts", "src/kernel/brand.ts"]) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    cpSync(own(file), join(dir, file));
  }
  cpSync(own("../orbit-testkit/process-guard.mjs"), join(root, "Obsidian/orbit-testkit/process-guard.mjs"));
  symlinkSync(resolve(own("../../node_modules")), join(root, "node_modules"), "junction");
  for (const git of [["init", "-q"], ["add", "Obsidian"], ["-c", "user.name=Orbit", "-c", "user.email=orbit@example.invalid", "commit", "-qm", "x"]]) assert.equal(spawnSync("git", git, { cwd: root }).status, 0);
  const child = spawn(process.execPath, ["scripts/test.ts", "--limit", "1", "--out", join(root, "out"), ...args], { cwd: dir, env: { ...env, ORBIT_TEST_STILL_MS: "3000" }, timeout: 45_000 });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", part => { output += part; });
  const code = await new Promise(done => child.once("close", done));
  const kept = JSON.parse(readFileSync(join(root, "out/round.json"), "utf8")) as Round & { commit: string; clean: boolean };
  const of = (name: string) => kept.files.find(({ file }) => file === `test/${name}.test.ts`)!;
  return { code, output, kept, of };
}

describe("a round of real files", { concurrency: true }, () => {
  test("says what is good, wrong, left out or broken, each red case with its place and its words", async t => {
    const { code, output, kept, of } = await round(t, {
      "good.test.ts": HEAD + 'test("adds", () => assert.equal(1 + 1, 2)); test.skip("later", () => {});',
      "wrong.test.ts": HEAD + 'test("adds", () => {}); test("adds up", () => assert.equal(1 + 1, 3, "one and one"));',
      "left.test.ts": HEAD + 'test.skip("later", () => {});',
      "broken.test.ts": 'throw new Error("nothing is here")',
      "cases.ts": HEAD + 'export const both = (name: string) => test(name, () => assert.fail("both"));',
      "borrowed.test.ts": 'import { both } from "./cases.ts";\nboth("declared elsewhere");',
    });
    assert.equal(code, 1, output);
    assert.match(kept.commit, /^[0-9a-f]{40}$/);
    assert.equal(kept.clean, true);
    assert.ok((of("good").peakMiB ?? 0) > 0, "keep the child’s peak for the next run");
    assert.deepEqual(kept.files.map(({ file, status, cases }) => [file.slice(5, -8), status, cases]), [["borrowed", "fail", 1], ["broken", "fail", 0], ["good", "pass", 2], ["left", "skip", 1], ["wrong", "fail", 2]]);
    const [{ at, name, cause, text }] = of("wrong").red as [{ at: string; name: string; cause: string; text: string }];
    assert.deepEqual([at, name, cause], ["test/wrong.test.ts:2:25", "adds up", "wrong"]);
    assert.match(text, /^one and one/);
    assert.match(of("broken").red![0]!.text, /nothing is here/);
    assert.match(of("borrowed").red![0]!.at, /^test\/cases\.ts:2:\d+$/);
    assert.match(output, /test at test\/borrowed\.test\.ts: test\/cases\.ts:2:\d+\n✖ declared elsewhere/);
    assert.match(output, /test at test\/wrong\.test\.ts:2:25\n✖ adds up\n {2}one and one/);
    assert.match(output, /ℹ 5 files in \d+ s: 3 red, 0 slow, 0 not judged/);
  });

  test("a case that only ran out of time, by the runner's limit or by one of its own, is asked again alone and is slow, not red", async t => {
    const { code, output, of } = await round(t, {
      "patient.test.ts": HEAD + 'import { existsSync, writeFileSync } from "node:fs";\nclass TooLate extends Error { code = "ERR_TOO_LATE"; }\n'
        + 'test("waits for a window", () => { if (existsSync("test/came")) return; writeFileSync("test/came", ""); throw new TooLate("no window within 20 s"); });',
      "slow.test.ts": HEAD + 'import { existsSync, writeFileSync } from "node:fs";\nlet busy = false;\n'
        + 'test("begins", async () => { if (existsSync("test/seen")) return; writeFileSync("test/seen", ""); busy = true; await new Promise(done => setTimeout(done, 60_000).unref()); });\n'
        + 'test("comes after it", () => assert.equal(busy, false));',
    });
    assert.equal(code, 0, output);
    assert.deepEqual([of("slow").status, of("slow").slow], ["slow", ["begins", "comes after it"]]);
    assert.deepEqual([of("patient").status, of("patient").slow], ["slow", ["waits for a window"]]);
    assert.match(output, /ℹ slow, good alone: test\/slow\.test\.ts: begins; comes after it/);
  });

  test("a case that hangs is red by its name, and its neighbours are asked without it", async t => {
    const { code, output, of } = await round(t, {
      "hangs.test.ts": HEAD + 'let busy = false;\ntest("waits for an answer (that never comes)", async () => { busy = true; await new Promise(() => {}); });\n'
        + 'test("comes after it", () => assert.equal(busy, false));',
    });
    assert.equal(code, 1, output);
    assert.deepEqual(of("hangs").red!.map(({ name, cause }) => [name, cause]), [["waits for an answer (that never comes)", "hung"]]);
  });

  test("a case that blocks its process is named all the same", async t => {
    const { of } = await round(t, { "circles.test.ts": HEAD + 'test("is quick", () => {}); test("turns in circles", () => { for (;;); }); test("comes after it", () => {});' });
    assert.deepEqual(of("circles").red!.map(({ name, cause }) => [name, cause]), [["turns in circles", "hung"]]);
    assert.equal(of("circles").cases, 2);
  });

  test("a file that never ends says what it still holds", async t => {
    const { of } = await round(t, { "stays.test.ts": HEAD + 'import { createServer } from "node:net"; createServer().listen(0, "127.0.0.1"); test("is quick", () => {});' });
    assert.deepEqual(of("stays").red!.map(({ name, cause }) => [name, cause]), [["the end of the file", "hung"]]);
    assert.match(of("stays").red![0]!.text, /still open: .*TCPServerWrap/);
  });
});

test("no file runs the registry on this round and a failed Obsidian case stops the command", async t => {
  const { code, output } = await round(t, {
    "tag.test.ts": HEAD + 'test("tagged", { tags: ["test.feature"] }, () => {});',
    "test/crash.app.check.ts": 'throw Error("never starts")',
  }, "--all");
  assert.equal(code, 1, output);
  assert.match(output, /registry.*pass/i);
  assert.match(output, /crash\.app\.check\.ts/);
});

const fault = (name: string, late = false): Fault => ({ at: "test/a.test.ts:1:1", name, late, text: name });
const answer = (...faults: Fault[]): Answer => ({ file: "test/a.test.ts", ms: 5, cases: 4, skipped: 0, faults });

test("a wrong answer counts at once; only what time has touched is asked again, and alone it may still turn out wrong", async () => {
  const never = () => Promise.reject(new Error("asked again"));
  assert.equal((await judge(answer(), never)).status, "pass");
  assert.deepEqual((await judge(answer(fault("adds")), never)).red!.map(({ cause }) => cause), ["wrong"]);
  const alone = await judge(answer(fault("waits", true)), () => Promise.resolve(answer(fault("adds"))));
  assert.deepEqual([alone.status, alone.red!.map(({ name, cause }) => [name, cause])], ["fail", [["adds", "wrong"]]]);
});

test("shares are of equal length by the times of the last round, the longest file first, and an unknown file counts like most", () => {
  const times = new Map([["page", 90], ["store", 60], ["board", 40], ["day", 10], ["due", 10]]);
  const parts = shares(["day", "due", "page", "new", "store", "board"], times, 2);
  assert.deepEqual(parts, [["page", "new"], ["store", "board", "day", "due"]]);
  assert.deepEqual(shares(["b", "a"], new Map(), 1), [["a", "b"]]);
  assert.deepEqual(parts.flat().sort(), ["board", "day", "due", "new", "page", "store"]);
});

test("shares make one round only of one commit, with each file once, and name what none of them has judged", () => {
  const share = (commit: string, ...names: string[]): Kept => ({
    commit, clean: true, at: "2026-12-29", seconds: 3, jobs: [], unjudged: [], files: names.map(name => ({ file: `test/${name}.test.ts`, status: "pass", durationMs: 1, cases: 1, skipped: 0 })),
  });
  const files = ["a", "b", "c"].map(name => `test/${name}.test.ts`);
  assert.ok(isGood(joinShares([share("1", "a", "c"), share("1", "b")], files)));
  const lost = joinShares([share("1", "a"), { ...share("1", "b"), unjudged: ["test/b.test.ts"] }], files);
  assert.deepEqual([lost.files.length, lost.unjudged, isGood(lost)], [1, ["test/b.test.ts", "test/c.test.ts"], false]);
  assert.throws(() => joinShares([share("1", "a"), share("2", "b", "c")], files), /one commit are needed, not of 1, 2/);
  assert.throws(() => joinShares([share("1", "a", "b"), share("1", "b", "c")], files), /test\/b\.test\.ts is in two shares/);
  assert.throws(() => joinShares([share("1", "z")], files), /test\/z\.test\.ts is no test of this commit/);
  assert.throws(() => joinShares([], files), /not of none/);
});

describe("machines", { concurrency: true }, () => {
  const files = ["test/a.test.ts", "test/b.test.ts", "test/c.test.ts", "test/d.test.ts"];
  const place = 'const [most, code, ...rest] = process.argv.slice(2); console.log("gate: waiting"); console.log("@@ {}");\n'
    + 'for (const file of rest.filter(one => one.endsWith(".test.ts")).slice(0, Number(most))) console.log("@@ " + JSON.stringify({ file, status: "pass", durationMs: 1, cases: 1, skipped: 0 }));\n'
    + 'console.error("gate: stopped: memory"); process.exitCode = Number(code);';
  const hand = async (t: TestContext, ...on: string[]) => {
    const dir = fixture(t, { "place.mjs": place }), judged: Verdict[] = [];
    const { jobs, unjudged } = await handOut(dir, files, { on, times: new Map(), args: ["--limit", "60"], signal: new AbortController().signal, told: verdict => { judged.push(verdict); } });
    return { round: { at: "", seconds: 1, jobs, files: judged, unjudged }, names: judged.map(({ file }) => file).sort() };
  };

  test("what one leaves open is judged by the other, once", async t => {
    const { round, names } = await hand(t, "node place.mjs 1 137", "node place.mjs 9 0");
    assert.deepEqual(names, files);
    assert.ok(isGood(round));
    assert.match(report(round), /ℹ cut short: node place\.mjs 1 137: 137: gate: stopped: memory/);
  });

  test("what none has judged is said by its name and never called good", async t => {
    const { round, names } = await hand(t, "node place.mjs 1 137", "node place.mjs 0 1");
    assert.equal(names.length, 2);
    assert.equal(isGood(round), false);
    for (const file of round.unjudged) assert.ok(report(round).includes(`ℹ not judged: ${file}`));
    assert.match(report(round), /ℹ 4 files in 1 s: 0 red, 0 slow, 2 not judged/);
  });
});

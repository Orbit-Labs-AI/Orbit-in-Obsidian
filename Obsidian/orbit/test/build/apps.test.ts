import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { fixture } from "./fixture.ts";
import { TooLate } from "../kit/timing.ts";

const commit = "a".repeat(40);
const runner = new URL("../../scripts/apps.ts", import.meta.url).href;
const build = `import { mkdirSync, writeFileSync } from "node:fs";
  writeFileSync("built", "once", { flag: "wx" });
  const dir = process.argv.at(-1);
  mkdirSync(dir);
  writeFileSync(dir + "/main.js", "production");`;
const begin = `import * as fs from "node:fs";
  const root = process.env.ORBIT_E2E_TMP;
  const part = process.argv[2] || "person";
  const report = JSON.parse(fs.readFileSync("results/run.json", "utf8"));
  if (report.state !== "broken" || fs.readFileSync(process.env.ORBIT_APP_BUILD + "/main.js", "utf8") !== "production") throw Error("missing input");
  fs.appendFileSync("events", part + " " + root + "\\n");
  fs.writeFileSync(root + "/owned", part, { flag: "wx" });
  console.log("running", part);`;

test("Android runs the phone walk once in its own host, without starting the desktop or tablet checks", t => {
  const { report, exit, output } = run(t, {
    "test/e2e/person.app.check.ts": "throw Error('desktop')",
    "test/e2e/touch.app.check.ts": `const appParts = ["phone", "tablet", "split"] as const;
      ${begin}
      if (part !== "phone" || process.env.ORBIT_APP_HOST !== "android") throw Error("wrong host");`,
  }, "", build, 'on: "android"');
  assert.equal(exit, 0, output);
  assert.deepEqual(report.checks.map((c: { part: string; state: string }) => [c.part, c.state]), [["phone", "passed"]]);
});

function run(t: TestContext, files: Record<string, string>, before = "", buildSource = build, options = "") {
  const root = fixture(t, { "scripts/build.ts": buildSource, "package.json": '{"type":"module"}', ...files });
  const command = `import { runApps } from ${JSON.stringify(runner)};
    ${before}
    process.exitCode = await runApps(process.cwd(), { json: "results/run.json", atOnce: 2, ${options} });`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", command], {
    cwd: root, env: { ...process.env, ORBIT_COMMIT: commit, ORBIT_GATE_MACHINE: "mini" }, encoding: "utf8", timeout: 15_000,
  });
  assert.ifError(result.error);
  const json = join(root, "results/run.json");
  assert.ok(existsSync(json), result.stderr);
  const report = JSON.parse(readFileSync(json, "utf8"));
  assert.equal(report.commit, commit);
  assert.equal(report.machine, "mini");
  assert.equal(report.schema, 1);
  assert.ok(Number.isFinite(Date.parse(report.startedAt)) && report.seconds >= 0);
  return { root, report, exit: result.status, output: result.stdout + result.stderr };
}

test("discover parts, walk first, retry reds serially after the last check, keep evidence outside the profiles", { tags: ["system.test-runners"] }, t => {
  const { root, report, exit, output } = run(t, {
    "test/e2e/person.app.check.ts": begin,
    "test/modules/a/example.app.check.ts": `export const appParts = ["once", "twice", "fine"];
      ${begin}
      if (part === "twice" || (part === "once" && !fs.existsSync("once"))) {
        fs.writeFileSync(part, "");
        fs.writeFileSync(process.env.ORBIT_APP_PICTURES + "/fault.png", part);
        console.error("FAIL bad", part);
        console.log("body line\\n".repeat(75), "last line");
        process.exitCode = 1;
      }`,
    "test/modules/a/ignored.test.ts": "throw Error()",
  });
  assert.equal(exit, 1, output);
  assert.equal(report.state, "failed");
  const [walk, once, twice, fine] = report.checks;
  assert.equal(report.checks.length, 4);
  assert.equal(walk.part, null);
  assert.equal(walk.state, "passed");
  assert.equal(walk.why, null);
  assert.equal(once.file, "Obsidian/orbit/test/modules/a/example.app.check.ts");
  assert.equal(once.state, "moody");
  assert.equal(once.tries[1].exit, 0);
  assert.equal(twice.state, "failed");
  assert.match(twice.why, /bad twice/);
  assert.equal(twice.tries.length, 2);
  assert.equal(fine.state, "passed");
  const events = readFileSync(join(root, "events"), "utf8").trim().split("\n");
  assert.equal(events.length, 6);
  assert.match(events[0]!, /^person /);
  assert.match(events[4]!, /^once /);
  assert.match(events[5]!, /^twice /);
  for (const line of events) assert.ok(!existsSync(line.slice(line.indexOf(" ") + 1)));
  for (const check of [once, twice]) {
    const attempt = check.tries[0];
    assert.equal(attempt.signal, null);
    assert.equal(attempt.timedOut, false);
    assert.match(attempt.log, /^logs\//);
    assert.match(attempt.pictures[0], /^pictures\//);
    assert.equal(readFileSync(join(root, "results", attempt.pictures[0]), "utf8"), check.part);
    const excerpt = readFileSync(join(root, "results", attempt.log), "utf8");
    assert.match(excerpt, /bad /);
    assert.match(excerpt, /last line/);
  }
});

test("a package run uses those bytes without building and runs just its ordered parts", t => {
    const { root, report, exit, output } = run(t, {
        "supplied/main.js": "production",
        "test/e2e/person.app.check.ts": "throw Error('not selected')",
        "test/changed.app.check.ts": begin,
        "test/update.ts": begin + 'console.log(fs.readFileSync(process.env.ORBIT_PREVIOUS_BUILD + "/main.js", "utf8"));',
        "old/main.js": "previous",
    }, "", "throw Error('must not build')", `packageDir: "supplied", previousDir: "old", selection: [
        {file: "test/changed.app.check.ts", part: "changed"},
        {file: "test/update.ts", part: null}
    ]`);
    assert.equal(exit, 0, output);
    assert.deepEqual(report.checks.map((item: { file: string }) => item.file), [
        "Obsidian/orbit/test/changed.app.check.ts", "Obsidian/orbit/test/update.ts",
    ]);
    assert.match(readFileSync(join(root, "results", report.checks[1].tries[0].log), "utf8"), /previous/);
});

test("a shard runs every check once when person is not the first check", t => {
  const script = (marker: string) => `import * as fs from "node:fs";
    const report = JSON.parse(fs.readFileSync("results/run.json", "utf8"));
    if (report.state !== "broken") throw Error("missing input");
    fs.appendFileSync("events", ${JSON.stringify(marker)} + "\\n");
    console.log("ok");`;
  const { root, report, exit, output } = run(t, {
    "supplied/main.js": "production",
    "test/e2e/crash-reopen.app.check.ts": script("crash"),
    "test/e2e/person.app.check.ts": script("person"),
  }, "", "throw Error('must not build')", 'packageDir: "supplied", shard: "1/1"');
  assert.equal(exit, 0, output);
  assert.equal(report.checks.length, 2);
  assert.match(report.checks[0].file, /crash-reopen/);
  assert.match(report.checks[1].file, /person\.app\.check\.ts$/);
  const events = readFileSync(join(root, "events"), "utf8").trim().split("\n").sort();
  assert.deepEqual(events, ["crash", "person"]);
});

test("hosted shards partition the staged app by measured time without rebuilding", t => {
  const parts = ["1/2", "2/2"].map(shard => {
    const { exit, output, report } = run(t, {
      "supplied/main.js": "production",
      "test/e2e/person.app.check.ts": begin,
      "test/modules/a.app.check.ts": `export const appParts = ["a", "b", "c"]; ${begin}`,
      "test/z.app.check.ts": begin,
    }, "", "throw Error('must not build')", `packageDir: "supplied", shard: "${shard}"`);
    assert.equal(exit, 0, output);
    return report.checks.map(({ part, file }: { part: string | null; file: string }) => part ?? file);
  });
  assert.deepEqual(parts, [["Obsidian/orbit/test/e2e/person.app.check.ts"], ["a", "b", "c", "Obsidian/orbit/test/z.app.check.ts"]]);
});

test("an out-of-range app shard cannot silently run all checks", t => {
  const { exit, output } = run(t, { "test/a.app.check.ts": begin }, "", build, 'shard: "2/1"');
  assert.equal(exit, 2, output);
  assert.match(output, /--shard/);
});

test("measured-time shares keep every discovered case exactly once for five to thirteen counts", async () => {
  const { discoverApps, planShares, shareCounts, rehearsalShare, timingOf, windowsCases, stepMinutes, workflowSettings } =
    await import(new URL("../../scripts/apps.ts", import.meta.url).href);
  const dir = fileURLToPath(new URL("../..", import.meta.url));
  const cases = discoverApps(dir);
  const key = (one: { file: string; part: string | null }) => one.part ? one.file + "#" + one.part : one.file;
  const keys = (list: readonly { file: string; part: string | null }[]) => list.map(key).sort();
  const all = keys(cases);
  const apple = "test/ui/apple/mobile.app.check.ts#";
  assert.deepEqual(all.filter(name => name.startsWith(apple)), [apple + "ipad", apple + "iphone"], "each Apple device needs a separate walk");
  for (let count = 5; count <= 13; count += 1) {
    const shares = planShares(cases, count);
    assert.equal(shares.length, count);
    assert.deepEqual(keys(shares.flatMap((share: { cases: readonly { file: string; part: string | null }[] }) => share.cases)), all);
    assert.ok(shares.every((share: { cases: readonly unknown[] }) => share.cases.length > 0));
  }
  assert.deepEqual(shareCounts, { linux: 13, windows: 8 });
  const allShares = planShares(cases, shareCounts.linux);
  for (const share of allShares) assert.ok(stepMinutes(share, "linux") <= workflowSettings("ci/package-all").app_step_timeout, "share " + share.index);
  const rehearsal = cases.filter((one: { file: string; part: string | null }) => timingOf(one).rehearsal);
  assert.equal(rehearsal.length, 11);
  const chosen = new Set(keys(allShares[rehearsalShare - 1]!.cases));
  for (const one of rehearsal) assert.ok(chosen.has(key(one)), key(one));
  const person = cases.find((one: { file: string; part: string | null }) => one.file === "test/e2e/person.app.check.ts");
  assert.ok(person && timingOf(person).seconds === 125.3);
  const marked = windowsCases(cases);
  assert.ok(marked.length >= 45 && marked.length <= 60, String(marked.length));
  for (const wanted of [
    "test/modules/metrics/writing.app.check.ts",
    "test/modules/model/page.app.check.ts#first",
    "test/modules/lifecycle/menu.app.check.ts",
    "test/modules/system/build/version.app.check.ts",
    "test/modules/agent/seen.app.check.ts#stop",
    "test/e2e/person.app.check.ts",
    "test/modules/alphaino/passage.app.check.ts",
    "test/modules/editor/editor-notes.app.check.ts",
    "test/modules/notify/tell.app.check.ts",
    "test/ui/shell/places.app.check.ts#real",
    "test/ui/shell/margin.app.check.ts#editor",
    "test/ui/shell/obsidian.app.check.ts#states",
    "test/ui/shell/obsidian.app.check.ts#restart",
  ]) assert.ok(keys(marked).includes(wanted), wanted);
  assert.ok(!keys(marked).some(one => one.startsWith("test/modules/transfer/")), "transfer is not a hosted gate");
  const subset = planShares(marked, shareCounts.windows);
  assert.deepEqual(keys(subset.flatMap((share: { cases: readonly { file: string; part: string | null }[] }) => share.cases)), keys(marked));
  const pkg = workflowSettings("ci/package");
  for (const share of subset) {
    assert.ok(stepMinutes(share, "windows") <= pkg.app_step_timeout, "windows share " + share.index);
    assert.ok(stepMinutes(share, "windows") + 1 <= pkg.app_job_timeout, "windows job " + share.index);
  }
  const rehearsalJob = subset[rehearsalShare - 1]!;
  assert.deepEqual(keys(rehearsalJob.cases), keys(rehearsal));
  const trying = workflowSettings("ci/package-try");
  for (const job of [...trying.app_jobs, ...trying.rest_jobs]) {
    const share = subset[job.index - 1]!;
    assert.ok(stepMinutes(share, "windows") <= trying.app_step_timeout, "try share " + job.index);
    assert.ok(stepMinutes(share, "windows") + 1 <= trying.app_job_timeout, "try job " + job.index);
  }
  for (const job of trying.rest_jobs) {
    const share = subset[job.index - 1]!;
    const modeled = Math.ceil(stepMinutes(share, "windows") + 1) * 2;
    assert.ok(modeled <= job.reserve, "try wave 2 reserve " + job.index + ": modeled " + modeled + " > reserve " + job.reserve);
  }
});

test("shares split by measured seconds, not by position in the list", async () => {
  const { planShares } = await import(new URL("../../scripts/apps.ts", import.meta.url).href);
  const heavy = { file: "test/ui/rich-field/field.app.check.ts", part: "clicks" };
  const light = Array.from({ length: 8 }, (_, at) => ({ file: "test/light/" + at + ".app.check.ts", part: null }));
  const shares = planShares([light[0]!, heavy, ...light.slice(1)], 2);
  assert.equal(shares[0]!.cases[0], heavy);
  assert.ok(shares[0]!.cases.length < shares[1]!.cases.length);
  assert.ok(Math.abs(shares[0]!.seconds - shares[1]!.seconds) <= 12.8);
});

test("workflow settings choose shares and limits for try, package and package-all", async () => {
  const { workflowSettings, parseShard, shareCounts, rehearsalShare } = await import(new URL("../../scripts/apps.ts", import.meta.url).href);
  assert.equal(rehearsalShare, 4);
  const trying = workflowSettings("ci/package-try");
  assert.deepEqual(trying.app_jobs, [
    { os: "windows-latest", index: 4, of: 8 },
    { os: "windows-latest", index: 5, of: 8 },
    { os: "windows-latest", index: 8, of: 8 },
  ]);
  assert.deepEqual(trying.rest_jobs, [
    { os: "windows-latest", index: 3, of: 8, reserve: 12 },
    { os: "windows-latest", index: 6, of: 8, reserve: 12 },
    { os: "windows-latest", index: 1, of: 8, reserve: 28 },
  ]);
  assert.deepEqual(trying.installer_os, ["windows-latest"]);
  assert.equal(trying.installer_job_timeout, 4);
  assert.equal(trying.installer_step_timeout, 3);
  assert.equal(trying.app_job_timeout, 15);
  assert.equal(trying.app_step_timeout, 13);
  assert.equal(trying.budget_minutes, 68);
  const pkg = workflowSettings("ci/package");
  assert.equal(pkg.app_jobs.filter((job: { os: string }) => job.os === "ubuntu-latest").length, 0);
  assert.equal(pkg.app_jobs.filter((job: { os: string }) => job.os === "windows-latest").length, shareCounts.windows);
  assert.deepEqual(pkg.rest_jobs, []);
  assert.deepEqual(pkg.installer_os, ["windows-latest", "ubuntu-latest"]);
  assert.equal(pkg.app_job_timeout, 15);
  assert.equal(pkg.app_step_timeout, 13);
  assert.equal(pkg.budget_minutes, 0);
  const all = workflowSettings("ci/package-all");
  assert.equal(all.app_jobs.filter((job: { os: string }) => job.os === "ubuntu-latest").length, 13);
  assert.equal(all.app_jobs.filter((job: { os: string }) => job.os === "windows-latest").length, 13);
  assert.deepEqual(all.rest_jobs, []);
  assert.equal(all.app_job_timeout, 19);
  assert.equal(all.app_step_timeout, 17);
  assert.equal(all.budget_minutes, 0);
  assert.throws(() => parseShard("0/10"), /--shard/);
  assert.throws(() => parseShard("11/10"), /--shard/);
});

test("a dry run prints each package plan from the discovered cases, with every case in one share and the billed minutes added up", async () => {
  const result = spawnSync(process.execPath, [new URL("../../scripts/apps.ts", import.meta.url).pathname, "--plan"], {
    encoding: "utf8", timeout: 30_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const { discoverApps, planShares, shareCounts, stepMinutes, windowsCases, workflowSettings } =
    await import(new URL("../../scripts/apps.ts", import.meta.url).href);
  const dir = fileURLToPath(new URL("../..", import.meta.url));
  const cases = discoverApps(dir);
  const key = (one: { file: string; part: string | null }) => one.part ? one.file + "#" + one.part : one.file;
  const keys = (list: readonly { file: string; part: string | null }[]) => list.map(key).sort();
  const all = keys(cases), marked = keys(windowsCases(cases));
  const lines = result.stdout.split("\n").map(line => line.trimEnd()).filter(line => line.trim());
  for (const mode of ["package-try", "package", "package-all"] as const) {
    const ref = "ci/" + mode, settings = workflowSettings(ref);
    const start = lines.indexOf("=== " + ref + " ===");
    assert.ok(start >= 0, "missing plan " + ref);
    const next = lines.findIndex((line, at) => at > start && /^=== ci\//.test(line));
    const body = lines.slice(start + 1, next < 0 ? undefined : next);
    const expected: string[] = [];
    let shareBilled = 0;
    const covered = new Set<string>();
    const planFor = (job: { os: string; index: number; of: number }) => {
      const windows = job.os === "windows-latest";
      const selected = windows && job.of === shareCounts.windows ? windowsCases(cases) : cases;
      const shares = planShares(selected, job.of);
      const group = job.os + " " + job.of;
      if (!covered.has(group)) {
        covered.add(group);
        const union = shares.flatMap((share: { cases: readonly { file: string; part: string | null }[] }) => keys(share.cases)).sort();
        assert.deepEqual(union, windows && job.of === shareCounts.windows ? marked : all, ref + " " + group + " cases");
      }
      return { share: shares[job.index - 1]!, system: windows ? "windows" as const : "linux" as const };
    };
    const wave1 = settings.rest_jobs.length > 0;
    for (const job of settings.app_jobs) {
      const { share, system } = planFor(job);
      const step = stepMinutes(share, system), jobMinutes = step + 1, billed = Math.ceil(jobMinutes) * (system === "windows" ? 2 : 1);
      shareBilled += billed;
      if (mode !== "package-all" || system === "linux") {
        assert.ok(step <= settings.app_step_timeout, `${ref} ${job.os} ${job.index}/${job.of} step ${step.toFixed(2)} over ${settings.app_step_timeout}`);
        assert.ok(jobMinutes <= settings.app_job_timeout, `${ref} ${job.os} ${job.index}/${job.of} job ${jobMinutes.toFixed(2)} over ${settings.app_job_timeout}`);
      }
      expected.push("  " + (wave1 ? "wave 1 " : "") + `${job.os} ${job.index}/${job.of}: ${share.cases.length} cases, ${share.seconds.toFixed(1)} s, step ${step.toFixed(2)} min, job ${jobMinutes.toFixed(2)} min, billed ${billed}`);
    }
    const installer = settings.installer_os.reduce((sum: number, os: string) => sum + (os === "windows-latest" ? 4 : 2), 0);
    expected.push(`  total expected billed: ${1 + shareBilled + installer} (build 1 + shares ${shareBilled} + installer ${installer})`);
    if (wave1) {
      expected.push(`  budget cap ${settings.budget_minutes} billed min; wave 2 runs in order while spent + reserve fits:`);
      for (const job of settings.rest_jobs) {
        const { share } = planFor(job);
        expected.push(`  wave 2 ${job.os} ${job.index}/${job.of}: ${share.cases.length} cases, ${share.seconds.toFixed(1)} s, reserve ${job.reserve} billed min`);
      }
    }
    assert.deepEqual(body, expected, ref);
    const text = body.join("\n");
    const billed = [...text.matchAll(/ billed (\d+)$/gm)].reduce((sum, match) => sum + Number(match[1]), 0);
    const total = /total expected billed: (\d+) \(build 1 \+ shares (\d+) \+ installer (\d+)\)$/m.exec(text);
    assert.ok(total, ref);
    assert.equal(Number(total[2]), billed, ref + " shares billed");
    assert.equal(Number(total[1]), 1 + billed + Number(total[3]), ref + " total billed");
  }
});

test("an empty package selection cannot be green", t => {
    const { exit } = run(t, { "test/a.app.check.ts": begin }, "", build, "selection: []");
    assert.equal(exit, 2);
});

test("a retry that passes does not block a train", t => {
  const { report, exit, output } = run(t, { "test/a.app.check.ts": `${begin}
    if (!fs.existsSync("first")) { fs.writeFileSync("first", ""); process.exitCode = 1; }` });
  assert.equal(exit, 0, output);
  assert.equal(report.state, "passed");
  assert.equal(report.checks[0].state, "moody");
});

test("no checks, a build error, death by signal and silence cannot pass", t => {
  for (const result of [
    run(t, {}),
    run(t, { "test/a.app.check.ts": begin }, "", "throw Error('no build')"),
    run(t, { "test/a.app.check.ts": 'process.kill(process.pid, "SIGKILL")', "test/b.app.check.ts": "" }),
  ]) {
    assert.equal(result.exit, 2, result.output);
    assert.equal(result.report.state, "broken");
    for (const check of result.report.checks) assert.equal(check.state, "missing");
  }
});

for (const [state, member, code] of [["", "no member", 0], ["Z", "a member that has ended", 0], ["SE", "a member that is ending", 0], ["S", "a live member", 2]] as const) {
  test(`macOS reports EPERM for a process group with ${member}: ${code ? "the run stops" : "the run goes on"}`, t => {
    const { exit, output } = run(t, { "test/done.app.check.ts": begin }, `
      const { default: processes } = await import("node:child_process"), { syncBuiltinESMExports } = await import("node:module");
      const { kill } = process, { execFileSync } = processes;
      let group = 0;
      process.kill = (pid, signal) => {
        if (pid < 0 && signal === "SIGKILL") { group = -pid; throw Object.assign(Error("no permission"), { code: "EPERM" }); }
        return kill(pid, signal);
      };
      processes.execFileSync = (file, ...rest) => file === "ps" ? ${JSON.stringify(state)} && group + " " + group + " " + ${JSON.stringify(state)} : execFileSync(file, ...rest);
      syncBuiltinESMExports();`);
    assert.equal(exit, code, output);
  });
}

test("a hung check reaches its own deadline and is cut off, not counted as a red assertion", t => {
  const { report, exit, output } = run(t, {
    "test/hang.app.check.ts": `${begin} fs.writeFileSync("tick", ""); setInterval(() => {}, 1000);`,
  }, `import { mock } from "node:test";
    import { watch } from "node:fs";
    mock.timers.enable({ apis: ["setTimeout"] });
    watch(".", { persistent: false }, (_, name) => { if (name === "tick") mock.timers.tick(600_000); });`);
  assert.equal(exit, 2, output);
  assert.equal(report.state, "broken");
  assert.equal(report.checks[0].tries[0].timedOut, true);
});

test("SIGTERM stops the running process group and leaves later checks missing", t => {
  const { root, report, exit, output } = run(t, {
    "test/e2e/person.app.check.ts": `${begin}
      import { spawn } from "node:child_process";
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
      fs.writeFileSync("pid", String(child.pid));
      process.kill(process.ppid, "SIGTERM");
      setInterval(() => {}, 1000);`,
    "test/later.app.check.ts": begin,
  });
  assert.equal(exit, 2, output);
  assert.equal(report.state, "broken");
  assert.equal(report.checks[1].tries.length, 0);
  const pid = Number(readFileSync(join(root, "pid"), "utf8"));
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});

test("empty or duplicate appParts, whitespace-only output, fake passed text, and unstartable checks cannot pass", t => {
  for (const files of [
    { "test/empty.app.check.ts": 'export const appParts = []; console.log("ok");' },
    { "test/dup.app.check.ts": 'export const appParts = ["a", "a"] as const; console.log("ok");' },
    { "test/space.app.check.ts": "process.stdout.write(String.fromCharCode(32, 10, 9, 13));" },
  ]) {
    const result = run(t, files);
    assert.equal(result.exit, 2, result.output);
    assert.equal(result.report.state, "broken");
  }
  for (const files of [
    { "test/fake.app.check.ts": 'console.log("passed"); process.exit(1);' },
    { "test/syntax.app.check.ts": "const x = ;" },
    { "test/missing-import.app.check.ts": 'import "./no-such-helper.ts"; console.log("ok");' },
  ]) {
    const result = run(t, files);
    assert.equal(result.exit, 1, result.output);
    assert.equal(result.report.state, "failed");
    assert.equal(result.report.checks[0].state, "failed");
    assert.equal(result.report.checks[0].tries.length, 2);
  }
});

const gone = async (pid: number) => {
  for (let turn = 0; turn < 250; turn += 1) {
    try { process.kill(pid, 0); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") return; throw error; }
    await new Promise(done => setTimeout(done, 20));
  }
  throw new TooLate(`process ${pid} did not end within 5 s`);
};

test("passing checks with Error text or Chinese pass while leftover group, profile and detached plain children are ended", async t => {
  const { root, report, exit, output } = run(t, {
    "test/fine.app.check.ts": `import { spawn } from "node:child_process";
      import { writeFileSync } from "node:fs";
      const group = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      group.unref();
      const profile = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "--", "--user-data-dir=" + process.env.ORBIT_E2E_TMP + "/userdata"], { detached: true, stdio: "ignore" });
      profile.unref();
      const plain = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" });
      plain.unref();
      writeFileSync("pids.json", JSON.stringify([group.pid, profile.pid, plain.pid]));
      console.log("✔ 拒绝无效密钥 Error: refused");
      console.log("FAIL word inside passing summary");`,
  });
  assert.equal(exit, 0, output);
  assert.equal(report.state, "passed");
  assert.equal(report.checks[0].why, null);
  for (const pid of JSON.parse(readFileSync(join(root, "pids.json"), "utf8")) as number[]) await gone(pid);
});

test("a passed check stays passed when a lingering lock holds its profile folder", { skip: process.platform === "win32" }, t => {
  const unlock = `const fs = require("node:fs");
    setTimeout(() => { try { fs.chmodSync(process.argv[1], 0o700); } catch {} }, 1200);`;
  const { report, exit, output } = run(t, {
    "test/e2e/person.app.check.ts": `import { spawn } from "node:child_process";
      import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      ${begin}
      const locked = join(process.env.ORBIT_E2E_TMP, "locked");
      mkdirSync(locked, { recursive: true });
      writeFileSync(join(locked, "held.txt"), "held");
      chmodSync(locked, 0o500);
      const helper = spawn(process.execPath, ["-e", ${JSON.stringify(unlock)}, locked], { detached: true, stdio: "ignore", env: { PATH: process.env.PATH ?? "" } });
      helper.unref();`,
  });
  assert.equal(exit, 0, output);
  assert.equal(report.state, "passed");
  assert.equal(report.checks[0].state, "passed");
});

test("an already-aborted stop signal prevents launch from spawning or opening its log", async t => {
  const root = fixture(t, { "never.ts": 'import { writeFileSync } from "node:fs"; writeFileSync("spawned", "");' });
  const { launch } = await import("../../scripts/apps.ts");
  const controller = new AbortController();
  const reason = new Error("Stopped by SIGTERM.");
  controller.abort(reason);
  await assert.rejects(
    launch(root, ["never.ts"], process.env, 10_000, controller.signal, join(root, "out.log")),
    error => error === reason,
  );
  assert.equal(existsSync(join(root, "out.log")), false);
  assert.equal(existsSync(join(root, "spawned")), false);
});

test("SIGTERM during the build records Stopped by SIGTERM and never runs checks", async t => {
  const root = fixture(t, {
    "scripts/build.ts": `import { writeFileSync } from "node:fs";
      writeFileSync("building", "");
      process.on("SIGTERM", () => {});
      setInterval(() => {}, 1000);`,
    "test/a.app.check.ts": `import { writeFileSync } from "node:fs"; writeFileSync("ran-a", ""); console.log("ok");`,
  });
  const command = `import { runApps } from ${JSON.stringify(runner)};
    process.exitCode = await runApps(process.cwd(), { json: "results/run.json", atOnce: 1 });`;
  const proc = spawn(process.execPath, ["--input-type=module", "-e", command], {
    cwd: root, env: { ...process.env, ORBIT_COMMIT: commit, ORBIT_GATE_MACHINE: "mini" }, stdio: "ignore",
  });
  for (const end = Date.now() + 5000; !existsSync(join(root, "building")); await new Promise(done => setTimeout(done, 30))) {
    if (Date.now() > end) { proc.kill("SIGKILL"); throw new Error("build did not start"); }
  }
  proc.kill("SIGTERM");
  const exit = await new Promise<number | null>(done => proc.once("exit", done));
  assert.equal(exit, 2);
  const report = JSON.parse(readFileSync(join(root, "results/run.json"), "utf8"));
  assert.equal(report.state, "broken");
  assert.equal(report.checks[0].state, "missing");
  assert.equal(report.checks[0].why, "Stopped by SIGTERM.");
  assert.equal(existsSync(join(root, "ran-a")), false);
});

test("SIGTERM during retries after a twice-failed check keeps broken state with complete failed attempts", async t => {
  const root = fixture(t, {
    "package.json": '{"type":"module"}',
    "test/a.app.check.ts": 'console.error("FAIL a"); process.exitCode = 1;',
    "test/b.app.check.ts": `import { existsSync, writeFileSync } from "node:fs";
      if (!existsSync("b-once")) { writeFileSync("b-once", ""); console.error("FAIL b once"); process.exitCode = 1; }
      else { writeFileSync("b-retrying", ""); setInterval(() => {}, 1000); }`,
  });
  const command = `import { runApps } from ${JSON.stringify(runner)};
    process.exitCode = await runApps(process.cwd(), { json: "results/run.json", atOnce: 1, packageDir: "supplied",
      selection: [{ file: "test/a.app.check.ts", part: null }, { file: "test/b.app.check.ts", part: null }] });`;
  mkdirSync(join(root, "supplied"));
  writeFileSync(join(root, "supplied/main.js"), "production");
  const proc = spawn(process.execPath, ["--input-type=module", "-e", command], {
    cwd: root, env: { ...process.env, ORBIT_COMMIT: commit, ORBIT_GATE_MACHINE: "mini" }, stdio: "ignore",
  });
  for (const end = Date.now() + 8000; !existsSync(join(root, "b-retrying")); await new Promise(done => setTimeout(done, 30))) {
    if (Date.now() > end) { proc.kill("SIGKILL"); throw new Error("retry did not start"); }
  }
  proc.kill("SIGTERM");
  const exit = await new Promise<number | null>(done => proc.once("exit", done));
  assert.equal(exit, 2);
  const report = JSON.parse(readFileSync(join(root, "results/run.json"), "utf8"));
  assert.equal(report.state, "broken");
  assert.deepEqual(report.checks.map((check: { state: string }) => check.state), ["failed", "missing"]);
  const tries = report.checks[0].tries;
  assert.equal(tries.length, 2);
  for (const attempt of tries) {
    assert.equal(Number.isInteger(attempt.exit) && attempt.exit !== 0, true);
    assert.equal(attempt.signal, null);
    assert.equal(attempt.timedOut, false);
  }
});

test("real-timer SIGTERM kills checks that ignore SIGTERM or try to exit 0 within ten seconds and ORBIT_COMMIT is required outside Git", async t => {
  const root = fixture(t, {
    "scripts/build.ts": build,
    "package.json": '{"type":"module"}',
    "test/a.app.check.ts": `import { writeFileSync } from "node:fs";
      process.on("SIGTERM", () => {});
      writeFileSync("a.pid", String(process.pid));
      setInterval(() => {}, 1000);`,
    "test/b.app.check.ts": `import { writeFileSync } from "node:fs";
      process.on("SIGTERM", () => { console.log("passed"); process.exit(0); });
      writeFileSync("b.pid", String(process.pid));
      setInterval(() => {}, 1000);`,
  });
  const command = `import { runApps } from ${JSON.stringify(runner)};
    process.exitCode = await runApps(process.cwd(), { json: "results/run.json", atOnce: 2 });`;
  const proc = spawn(process.execPath, ["--input-type=module", "-e", command], {
    cwd: root,
    env: { ...process.env, ORBIT_COMMIT: commit, ORBIT_GATE_MACHINE: "mini" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const waitPid = async (name: string) => {
    for (const end = Date.now() + 5000; Date.now() < end; await new Promise(done => setTimeout(done, 40))) {
      if (existsSync(join(root, name))) return Number(readFileSync(join(root, name), "utf8"));
    }
    throw new Error("Timed out waiting for " + name);
  };
  const [pidA, pidB] = await Promise.all([waitPid("a.pid"), waitPid("b.pid")]);
  proc.kill("SIGTERM");
  const exit = await new Promise<number | null>((done, fail) => {
    const timer = setTimeout(() => { proc.kill("SIGKILL"); fail(new Error("runApps did not exit within 10s")); }, 10_000);
    proc.once("exit", code => { clearTimeout(timer); done(code); });
  });
  assert.equal(exit, 2);
  const report = JSON.parse(readFileSync(join(root, "results/run.json"), "utf8"));
  assert.equal(report.state, "broken");
  for (const check of report.checks) assert.equal(check.state, "missing");
  for (const pid of [pidA, pidB]) assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });

  const noGit = fixture(t, { "scripts/build.ts": build, "package.json": '{"type":"module"}', "test/ok.app.check.ts": 'console.log("ok");' });
  const env = { ...process.env };
  delete env.ORBIT_COMMIT;
  const missing = spawnSync(process.execPath, ["--input-type=module", "-e", `import { runApps } from ${JSON.stringify(runner)};
    try { process.exitCode = await runApps(process.cwd(), { atOnce: 1 }); } catch { process.exitCode = 2; }`], {
    cwd: noGit, env, encoding: "utf8", timeout: 10_000, killSignal: "SIGKILL",
  });
  assert.equal(missing.status, 2);
});

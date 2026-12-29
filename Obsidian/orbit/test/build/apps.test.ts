import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fixture } from "./fixture.ts";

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

function run(t: TestContext, files: Record<string, string>, before = "", buildSource = build) {
  const root = fixture(t, { "scripts/build.ts": buildSource, "package.json": '{"type":"module"}', ...files });
  const command = `import { runApps } from ${JSON.stringify(runner)};
    ${before}
    process.exitCode = await runApps(process.cwd(), { json: "results/run.json", atOnce: 2 });`;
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

test("discover parts, walk first, retry reds serially after the last check, keep evidence outside the profiles", t => {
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

test("macOS can report EPERM for an exited process group with no live members", t => {
  const { exit, output } = run(t, { "test/done.app.check.ts": begin }, `
    const kill = process.kill;
    process.kill = (pid, signal) => {
      if (pid < 0 && signal === "SIGKILL") throw Object.assign(Error("empty group"), { code: "EPERM" });
      return kill(pid, signal);
    };`);
  assert.equal(exit, 0, output);
});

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

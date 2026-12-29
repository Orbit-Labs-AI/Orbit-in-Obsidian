import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { readdirSync, statSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import "../e2e/harness.test.mjs";
import "../e2e/guide/keys.test.mjs";
import "../e2e/guide/ui.test.mjs";
import "../e2e/guide/vault.test.mjs";

import { Aborted, createScope, assertActive, scopedSleep, whileActive } from "../e2e/scope.mjs";
import {
  chooseScenarios, createInterruptHandler, exitCodeOf, loadScenarios, parseArguments, argumentProblems, pruneResults,
  runScenario, runScenarios, scenarioProblems, settleAll, devicesOf, launchesOf, LaunchFailure, pluginFailures, startProblems,
} from "../e2e/runner.mjs";
import { Cdp, cpuSecondsOf, createProcessSampler, Host, launchArgs, mainProcessOf, ownsProcess, parseProcessTable, parseWindowsProcessTable, prepareAttachedTarget, recorderProblems, stopProcess, taskkillArgs, WINDOWS_PS_ARGS } from "../e2e/host.mjs";
import { createEnv, destroyEnv, gitEnv, isolationProblem, PREFIX, ROOT_MARKER } from "../e2e/env.mjs";
import { startMockGitHub, sampleState, matchesEtag, LOOPBACK_HOST } from "../e2e/mock-github.mjs";
import { comparePerf, createPerfRecorder, perfTable, summarize } from "../e2e/perf.mjs";
import { PROBE_SCRIPT, devStartupDurations, interactionPaint, orbitLongFrames, pluginOfScript, startupMetrics, totalBlockingTime } from "../e2e/probe.mjs";
import { pollUntil } from "../e2e/lib.mjs";
import startup, { interactionTimes, keystrokeTimes, layoutMatches, startupParts, STARTUP_PARTS, propagationTrials, PROPAGATION_TRIALS, phaseOffset, PHASE_SPREAD_MS,
  trialComplete, propagationSamples, stateHeld, PROPAGATION_EXPECT, RECEIVER_STATES, PROPAGATION_KINDS } from "../e2e/scenarios/33-startup.mjs";

const checkSyntax = promisify(execFile);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const e2eDir = path.resolve(testDir, "../e2e");

function fakeTimers() {
  const pending = new Set();
  return {
    set(fn, ms) { const timer = { fn, ms }; pending.add(timer); return timer; },
    clear(timer) { pending.delete(timer); },
    fire(ms) { for (const timer of [...pending]) if (timer.ms === ms) { pending.delete(timer); timer.fn(); } },
    pending: () => [...pending].map(timer => timer.ms),
  };
}

const turns = async (count = 5) => { for (let index = 0; index < count; index++) await new Promise(resolve => setImmediate(resolve)); };
const fakeHost = (name, errors = []) => ({ name, consoleErrors: [...errors], screenshot: async () => null });
const scenario = (name, run, extra = {}) => ({ name, title: name, devices: ["maint"], run, ...extra });

describe("e2e runner: one scenario at a time", () => {
  it("a scenario that times out is told to stop, and the next one starts only after it settled", async () => {
    const timers = fakeTimers(), order = [];
    const slow = scenario("slow", ctx => new Promise((_, reject) => ctx.signal.addEventListener("abort", () => { order.push("slow stopped"); reject(ctx.signal.reason); })), { timeout: 1000 });
    const next = scenario("next", ctx => { order.push("next started"); ctx.check("ran", true); });
    const running = runScenarios([slow, next], { hosts: { maint: fakeHost("maint") }, timers, graceMs: 2000 });
    await turns();
    assert.deepEqual(timers.pending(), [1000]);
    timers.fire(1000);
    const { entries, notRun } = await running;
    assert.deepEqual(order, ["slow stopped", "next started"]);
    assert.equal(entries[0].status, "FAIL");
    assert.match(entries[0].error, /timed out after 1000 ms/);
    assert.equal(entries[1].status, "PASS");
    assert.deepEqual(notRun, []);
  });

  it("a scenario that keeps running after the grace stops the run, and its late checks are refused", async () => {
    const timers = fakeTimers();
    let wake, late = null;
    const stuck = scenario("stuck", async ctx => {
      await new Promise(resolve => { wake = resolve; });
      try { ctx.check("late", true); } catch (error) { late = error; }
    }, { timeout: 1000 });
    const never = scenario("never", ctx => ctx.check("ran", true));
    const running = runScenarios([stuck, never], { hosts: { maint: fakeHost("maint") }, timers, graceMs: 2000 });
    await turns();
    timers.fire(1000);
    await turns();
    timers.fire(2000);
    const { entries, notRun } = await running;
    assert.equal(entries.length, 1);
    assert.match(entries[0].error, /still ran 2000 ms after it was told to stop/);
    assert.deepEqual(notRun, ["never"]);
    wake();
    await turns();
    assert.ok(late instanceof Aborted);
    assert.deepEqual(entries[0].checks, []);
  });

  it("an interrupt stops the current scenario quickly and leaves the rest unrun", async () => {
    const timers = fakeTimers(), controller = new AbortController();
    const waiting = scenario("waiting", ctx => new Promise((_, reject) => ctx.signal.addEventListener("abort", () => reject(ctx.signal.reason))));
    const after = scenario("after", ctx => ctx.check("ran", true));
    const running = runScenarios([waiting, after], { hosts: { maint: fakeHost("maint") }, timers, runSignal: controller.signal });
    await turns();
    controller.abort("SIGTERM");
    const { entries, notRun } = await running;
    assert.match(entries[0].error, /stopped by SIGTERM/);
    assert.deepEqual(notRun, ["after"]);
  });

  it("runs the cleanups a failed scenario registered, newest first, then resets its devices before the next scenario", async () => {
    const order = [], hosts = { maint: fakeHost("maint") };
    const failing = scenario("failing", ctx => {
      ctx.defer(() => { order.push("first cleanup"); });
      ctx.defer(async () => { order.push("second cleanup"); });
      ctx.check("before the failure", true);
      throw new Error("broken step");
    });
    const next = scenario("next", ctx => { order.push("next"); ctx.check("ran", true); });
    const reset = async host => { order.push(`reset ${host.name}`); return ["theme light"]; };
    const { entries } = await runScenarios([failing, next], { hosts, reset });
    assert.deepEqual(order, ["second cleanup", "first cleanup", "reset maint", "next", "reset maint"]);
    assert.equal(entries[0].status, "FAIL");
    assert.deepEqual(entries[0].cleanups, [{ ok: true }, { ok: true }]);
    assert.deepEqual(entries[0].reset, { maint: ["theme light"] });
  });

  it("reports a cleanup that fails without stopping the others", async () => {
    const ran = [];
    const failing = scenario("failing", ctx => {
      ctx.defer(() => { ran.push("kept"); });
      ctx.defer(() => { throw new Error("cleanup broke"); });
      ctx.check("ok", true);
    });
    const { entries } = await runScenarios([failing], { hosts: { maint: fakeHost("maint") } });
    assert.deepEqual(ran, ["kept"]);
    assert.deepEqual(entries[0].cleanups, [{ ok: false, error: "cleanup broke" }, { ok: true }]);
  });

  it("counts only the console errors that a scenario's own time produced", async () => {
    const host = fakeHost("maint", ["orbit-board: an error of an earlier scenario"]);
    let seen = null;
    const reader = scenario("reader", ctx => {
      host.consoleErrors.push("orbit-board: this scenario's error", "unrelated");
      seen = ctx.consoleErrors(host, /orbit-board/);
      ctx.check("read", true);
    });
    await runScenario(reader, { hosts: { maint: host } });
    assert.deepEqual(seen, ["orbit-board: this scenario's error"]);
  });

  it("records each step's title and outcome", async () => {
    const stepped = scenario("stepped", async ctx => {
      await ctx.step("first", () => ctx.check("one", true));
      await ctx.step("second", () => { throw new Error("step failed"); });
    });
    const { entry } = await runScenario(stepped, { hosts: { maint: fakeHost("maint") } });
    assert.deepEqual(entry.steps.map(step => [step.title, step.ok]), [["first", true], ["second", false]]);
    assert.equal(entry.status, "FAIL");
  });

  it("keeps the status rules: no check is a failure, a blocked scenario without failed checks is BLOCKED", async () => {
    const { Blocked } = await import("../e2e/lib.mjs");
    const hosts = { maint: fakeHost("maint") };
    assert.equal((await runScenario(scenario("empty", () => {}), { hosts })).entry.error, "no checks recorded");
    assert.equal((await runScenario(scenario("blocked", () => { throw new Blocked("no API"); }), { hosts })).entry.status, "BLOCKED");
    assert.equal((await runScenario(scenario("both", ctx => { ctx.check("x", false); throw new Blocked("no API"); }), { hosts })).entry.status, "FAIL");
  });
});

describe("e2e runner: choosing, loading and exiting", () => {
  const all = [
    { name: "smoke", devices: ["maint", "bob1"] },
    { name: "classic-one", devices: ["maint"] },
    { name: "team", fixture: "teamhub", devices: ["bob1", "maint"] },
    { name: "upgrade", fixture: "teamhub", upgrade: true, devices: ["maint"] },
    { name: "startup", fixture: "teamhub", perf: true, alone: true, devices: ["maint", "bob1"] },
  ];

  it("a scenario runs only in the environment it was written for; naming another is an error", () => {
    assert.equal(chooseScenarios(all, { names: ["team"], fixture: "classic" }).code, 2);
    assert.equal(chooseScenarios(all, { names: ["nothing"] }).code, 2);
    assert.deepEqual(chooseScenarios(all, { fixture: "classic" }).chosen.map(item => item.name), ["classic-one"]);
    assert.deepEqual(chooseScenarios(all, { fixture: "teamhub" }).chosen.map(item => item.name), ["team"]);
    assert.deepEqual(chooseScenarios(all, { fixture: "teamhub", from: "v1" }).chosen.map(item => item.name), ["upgrade"]);
  });

  it("the perf scenarios run only by name or with --compare, and alone", () => {
    assert.deepEqual(chooseScenarios(all, { fixture: "teamhub", compare: "v1" }).chosen.map(item => item.name), ["startup"]);
    assert.deepEqual(chooseScenarios(all, { names: ["startup"], fixture: "teamhub" }).chosen.map(item => item.name), ["startup"]);
    assert.match(chooseScenarios(all, { names: ["startup", "team"], fixture: "teamhub" }).error, /must run alone/);
    assert.equal(chooseScenarios(all, { names: ["team"], fixture: "teamhub", compare: "v1" }).code, 2);
    assert.equal(chooseScenarios(all, { fixture: "teamhub", from: "v1", compare: "v1" }).code, 2);
  });

  it("orders the devices maint, bob1, bob2, then the others", () => {
    assert.deepEqual(devicesOf([{ devices: ["carol", "bob2"] }, { devices: ["bob1", "maint"] }]), ["maint", "bob1", "bob2", "carol"]);
  });

  it("an upgrade launch gives every scenario an environment of its own on the previous build; a compare launch runs both sides; a plain launch shares one", () => {
    const upgrades = [{ name: "upgrade", fixture: "teamhub", upgrade: true, devices: ["maint", "bob1"] }, { name: "lifecycle-upgrade", fixture: "teamhub", upgrade: true, devices: ["maint", "bob1"] }];
    const fromLaunches = launchesOf(upgrades, { from: "v1" });
    assert.deepEqual(fromLaunches.map(launch => launch.scenarios.map(item => item.name)), [["upgrade"], ["lifecycle-upgrade"]]);
    assert.ok(fromLaunches.every(launch => launch.side === null && launch.ref === null));
    assert.deepEqual(launchesOf(upgrades).map(launch => launch.scenarios.map(item => item.name)), [["upgrade", "lifecycle-upgrade"]]);
    assert.deepEqual(launchesOf([all[4]], { compare: "v1" }).map(launch => [launch.side, launch.ref, launch.scenarios.length]), [["before", "v1", 1], ["after", null, 1]]);
  });

  it("parses the options and refuses wrong ones", () => {
    const parsed = parseArguments(["--compare", "HEAD~3", "--keep", "startup"]);
    assert.equal(parsed.fixture, "teamhub");
    assert.equal(parsed.keep, true);
    assert.deepEqual(parsed.names, ["startup"]);
    assert.deepEqual(argumentProblems(parsed), []);
    assert.match(argumentProblems(parseArguments(["--bogus"])).join(" "), /Unknown option/);
    assert.match(argumentProblems(parseArguments(["--keep-results", "0"])).join(" "), /--keep-results/);
    assert.match(argumentProblems(parseArguments(["--fixture", "other"])).join(" "), /Unknown fixture/);
  });

  it("exit codes: 0 passed, 1 a failure or an unverified teardown, 2 only blocked, 128 + n after a signal", () => {
    assert.equal(exitCodeOf({ statuses: ["PASS"] }), 0);
    assert.equal(exitCodeOf({ statuses: ["PASS", "BLOCKED"] }), 2);
    assert.equal(exitCodeOf({ statuses: ["BLOCKED", "FAIL"] }), 1);
    assert.equal(exitCodeOf({ statuses: ["PASS"], teardownVerified: false }), 1);
    assert.equal(exitCodeOf({ statuses: ["PASS"], harnessError: true }), 1);
    assert.equal(exitCodeOf({ statuses: ["PASS"], signal: "SIGTERM" }), 143);
    assert.equal(exitCodeOf({ statuses: [], signal: "SIGINT" }), 130);
  });

  it("one broken scenario module is reported and does not stop the others from loading", async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "orbit-e2e-scenarios-"));
    try {
      await writeFile(path.join(folder, "01-good.mjs"), "export default { name: 'good', title: 'Good', devices: ['maint'], run() {} };\n");
      await writeFile(path.join(folder, "02-broken.mjs"), "export default { name: 'broken', run( };\n");
      await writeFile(path.join(folder, "03-shapeless.mjs"), "export default { name: 'shapeless', title: 'No run', devices: ['maint'] };\n");
      await writeFile(path.join(folder, "04-twin.mjs"), "export default { name: 'good', title: 'Twin', devices: ['maint'], run() {} };\n");
      const { scenarios, broken } = await loadScenarios(folder);
      assert.deepEqual(scenarios.map(item => item.name), ["good"]);
      assert.deepEqual(broken.map(item => item.file), ["02-broken.mjs", "03-shapeless.mjs", "04-twin.mjs"]);
      assert.match(broken[1].error, /run/);
      assert.match(broken[2].error, /a second scenario named good/);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("every scenario module of the harness loads and has a valid shape and a unique name", async () => {
    const { scenarios, broken } = await loadScenarios(path.join(e2eDir, "scenarios"));
    assert.deepEqual(broken, []);
    assert.ok(scenarios.length >= 20);
    for (const item of scenarios) assert.deepEqual(scenarioProblems(item), [], item.name);
    assert.deepEqual(chooseScenarios(scenarios, { fixture: "teamhub" }).chosen.filter(item => item.perf), []);
  });

  it("the harness modules that this test does not import parse: the runner's entry and the guide", async () => {
    const files = [path.join(e2eDir, "run.mjs"), path.join(e2eDir, "guide.mjs")];
    const walk = folder => { for (const name of readdirSync(folder)) { const file = path.join(folder, name); if (statSync(file).isDirectory()) walk(file); else if (name.endsWith(".mjs")) files.push(file); } };
    walk(path.join(e2eDir, "guide"));
    const failures = (await Promise.all(files.map(file => checkSyntax(process.execPath, ["--check", file]).then(() => null, error => `${path.relative(e2eDir, file)}: ${error.stderr || error.message}`)))).filter(Boolean);
    assert.deepEqual(failures, []);
  });

  it("settles every launch before teardown, also when one fails at once", async () => {
    const order = [];
    let finishSlow;
    const tasks = { fast: () => Promise.reject(new Error("port busy")), slow: () => new Promise(resolve => { finishSlow = () => { order.push("slow settled"); resolve(); }; }) };
    const settling = settleAll(["fast", "slow"], name => tasks[name]()).catch(error => { order.push(`rejected: ${error.message}`); });
    await turns();
    assert.deepEqual(order, []);
    finishSlow();
    await settling;
    assert.deepEqual(order, ["slow settled", "rejected: port busy"]);
  });

  it("a signal stops the run and gives teardown a deadline; a second signal kills at once", () => {
    const timers = fakeTimers(), events = [];
    const handler = createInterruptHandler({ abort: signal => events.push(`abort ${signal}`), emergencyKill: () => events.push("kill"), exit: code => events.push(`exit ${code}`), setTimer: timers.set, clearTimer: timers.clear, deadlineMs: 20000 });
    handler("SIGTERM");
    assert.deepEqual(events, ["abort SIGTERM"]);
    assert.equal(handler.received(), "SIGTERM");
    timers.fire(20000);
    assert.deepEqual(events, ["abort SIGTERM", "kill", "exit 143"]);
    const calm = createInterruptHandler({ abort: () => {}, emergencyKill: () => events.push("kill too early"), exit: () => {}, setTimer: timers.set, clearTimer: timers.clear });
    calm("SIGINT");
    calm.finished();
    assert.deepEqual(timers.pending(), []);
    const twice = createInterruptHandler({ abort: () => {}, emergencyKill: () => events.push("second kill"), exit: code => events.push(`second exit ${code}`), setTimer: timers.set, clearTimer: timers.clear });
    twice("SIGINT");
    twice("SIGINT");
    assert.deepEqual(events.slice(-2), ["second kill", "second exit 130"]);
  });

  it("--keep-results keeps the newest result folders and touches nothing else", async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "orbit-e2e-results-test-"));
    try {
      const stamps = ["2026-11-20T01-00-00-000Z", "2026-11-21T01-00-00-000Z", "2026-11-22T01-00-00-000Z"];
      for (const stamp of stamps) await mkdir(path.join(folder, stamp));
      await mkdir(path.join(folder, "notes"));
      const removed = await pruneResults(folder, 1, { current: stamps[2] });
      assert.deepEqual(removed, stamps.slice(0, 2));
      assert.deepEqual((await readdir(folder)).sort(), [stamps[2], "notes"]);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe("e2e launches", () => {
  const failure = 'Plugin failure: orbit-notify Error: Attempting to register an existing view type "orbit-notify-inbox"\n    at py.registerView (app://obsidian.md/app.js:505:84819)';

  it("a Plugin failure in a device's console during the start fails the launch with the plugin's id and its message", () => {
    assert.deepEqual(pluginFailures([failure, "Uncaught TypeError: not a plugin"]), [{ id: "orbit-notify", message: 'Error: Attempting to register an existing view type "orbit-notify-inbox"' }]);
    assert.deepEqual(startProblems("bob1", { errors: [failure] }), ['bob1: Plugin failure in orbit-notify: Error: Attempting to register an existing view type "orbit-notify-inbox"']);
  });

  it("Notify that has not cycled after the wait fails the launch, and a clean start has no problem", () => {
    assert.deepEqual(startProblems("bob1", { notify: "not cycled", waitedMs: 90000 }), ["bob1: Notify not cycled 90 s after the start"]);
    assert.deepEqual(startProblems("maint", { errors: ["Uncaught TypeError: not a plugin"], notify: "cycled", waitedMs: 90000 }), []);
    assert.deepEqual(startProblems("maint", { notify: "absent" }), []);
  });

  it("a launch failure carries every problem", () => {
    const launch = new LaunchFailure(["bob1: one", "maint: two"]);
    assert.ok(launch instanceof Error);
    assert.equal(launch.message, "bob1: one; maint: two");
    assert.deepEqual(launch.problems, ["bob1: one", "maint: two"]);
  });
});

describe("e2e scopes", () => {
  it("refuses actions of a stopped scenario and wakes its sleeps", async () => {
    const scope = createScope("test");
    let slept = null;
    const sleeping = scope.run(() => scopedSleep(60000).then(() => "woke", error => error));
    scope.run(() => assertActive());
    scope.stop("the time is up");
    slept = await sleeping;
    assert.ok(slept instanceof Aborted);
    assert.match(slept.message, /the time is up/);
    assert.throws(() => scope.run(() => assertActive()), Aborted);
    await assert.rejects(scope.run(() => whileActive(Promise.resolve(1))), Aborted);
    assert.equal(await whileActive(Promise.resolve(2)), 2);
    assertActive();
  });
});

describe("e2e hosts", () => {
  it("only processes that carry the device's profile path belong to it", () => {
    const userdata = "/tmp/orbit-e2e-ab12/devices/maint/userdata";
    assert.equal(ownsProcess(`/Applications/Obsidian.app/Contents/MacOS/Obsidian --user-data-dir=${userdata} --remote-debugging-port=9350`, userdata), true);
    assert.equal(ownsProcess(`/Applications/Obsidian.app/Contents/MacOS/Obsidian --user-data-dir=${userdata}`, userdata), true);
    assert.equal(ownsProcess(`/Applications/Obsidian.app/Contents/MacOS/Obsidian --user-data-dir=${userdata}-old --remote-debugging-port=9351`, userdata), false);
    assert.equal(ownsProcess(`Obsidian Helper --type=renderer --user-data-dir=${userdata}/sub`, userdata), false);
    const spaced = "/tmp/Orbit Tools e2e/userdata";
    assert.equal(ownsProcess(`Obsidian --user-data-dir=${spaced} --type=gpu-process`, spaced), true);
  });

  it("reads the process table of macOS and Linux and finds the main process", () => {
    const binary = "/Applications/Obsidian.app/Contents/MacOS/Obsidian", userdata = "/tmp/e2e/userdata";
    const rows = parseProcessTable([
      `  101     1   0:01.50  20480 ${binary} --user-data-dir=${userdata} --remote-debugging-port=9350`,
      `  102   101   1:02.25  40960 ${binary} Helper --type=renderer --user-data-dir=${userdata}`,
      `  103   102 01:00:00   1024 git status`,
      "garbage line",
    ].join("\n"));
    assert.deepEqual(rows.map(row => [row.pid, row.ppid, row.rssBytes]), [[101, 1, 20971520], [102, 101, 41943040], [103, 102, 1048576]]);
    assert.equal(rows[0].cpuSeconds, 1.5);
    assert.equal(rows[1].cpuSeconds, 62.25);
    assert.equal(cpuSecondsOf("1-00:00:01"), 86401);
    assert.equal(mainProcessOf(rows, userdata, binary).pid, 101);
  });

  it("reads Windows process JSON, matches quoted case-insensitive paths, and separates launch flags and stop signals by platform", async () => {
    const userdata = "C:\\Users\\runneradmin\\AppData\\Local\\Temp\\orbit app\\userdata";
    const binary = "D:\\a\\_temp\\obsidian\\Obsidian.exe";
    assert.equal(ownsProcess(`"${binary}" "--user-data-dir=${userdata}" --remote-debugging-port=9350`, userdata, "win32"), true);
    assert.equal(ownsProcess(`"${binary}" --user-data-dir="${userdata}" --type=gpu-process`, userdata, "win32"), true);
    assert.equal(ownsProcess(`${binary} --user-data-dir=c:/users/runneradmin/appdata/local/temp/orbit app/userdata`, userdata, "win32"), true);
    assert.equal(ownsProcess(`"${binary}" "--user-data-dir=${userdata}-old"`, userdata, "win32"), false);
    assert.equal(ownsProcess(`"${binary}" --user-data-dir="${userdata}\\sub"`, userdata, "win32"), false);

    const rows = parseWindowsProcessTable(JSON.stringify([
      { pid: 401, ppid: 100, cpuSeconds: 1.25, rssBytes: 52428800, command: `"d:\\a\\_temp\\obsidian\\obsidian.exe" "--user-data-dir=${userdata}" --remote-debugging-port=9350` },
      { pid: 402, ppid: 401, cpuSeconds: 2.5, rssBytes: 83886080, command: `"D:\\a\\_temp\\obsidian\\Obsidian.exe" --type=renderer "--user-data-dir=${userdata}"` },
      { pid: 0, ppid: 0, cpuSeconds: 0, rssBytes: 0, command: "invalid" },
    ]));
    assert.equal(rows.length, 2);
    assert.equal(mainProcessOf(rows, userdata, binary, "win32")?.pid, 401);
    assert.equal(parseWindowsProcessTable(JSON.stringify({ pid: 9, ppid: 1, cpuSeconds: 0.5, rssBytes: 1024, command: "Obsidian.exe" })).length, 1);
    assert.deepEqual(parseWindowsProcessTable("   "), []);
    assert.equal(WINDOWS_PS_ARGS[2], "-EncodedCommand");
    const decodedPs = Buffer.from(WINDOWS_PS_ARGS[3], "base64").toString("utf16le");
    assert.ok(decodedPs.includes("[pscustomobject]@{\n"));
    assert.ok(!decodedPs.includes("@{;"));

    const winArgs = launchArgs({ userdata, port: 9350, platform: "win32" });
    assert.ok(!winArgs.includes("-ApplePersistence"));
    assert.ok(!winArgs.includes("--use-mock-keychain"));
    assert.ok(winArgs.includes(`--user-data-dir=${userdata}`));
    const macArgs = launchArgs({ userdata: "/tmp/u", port: 9350, platform: "darwin" });
    assert.ok(macArgs.includes("-ApplePersistence"));
    assert.ok(macArgs.includes("--use-mock-keychain"));
    assert.ok(!macArgs.includes("--no-sandbox"));
    assert.ok(!winArgs.includes("--no-sandbox"));
    const linuxArgs = launchArgs({ userdata: "/tmp/u", port: 9350, platform: "linux" });
    assert.ok(linuxArgs.includes("--no-sandbox"));
    assert.ok(linuxArgs.includes("--use-mock-keychain"));

    assert.deepEqual(taskkillArgs(401, { force: false, tree: true }), ["/PID", "401", "/T"]);
    assert.deepEqual(taskkillArgs(401, { force: true, tree: true }), ["/PID", "401", "/T", "/F"]);
    const calls = [];
    await stopProcess(401, { force: false, tree: true, platform: "win32", exec: async (cmd, args) => { calls.push([cmd, args]); } });
    await stopProcess(401, { force: true, tree: true, platform: "win32", exec: async (cmd, args) => { calls.push([cmd, args]); } });
    await stopProcess(401, { force: false, platform: "linux", kill: (pid, sig) => { calls.push([pid, sig]); } });
    await stopProcess(401, { force: true, platform: "darwin", kill: (pid, sig) => { calls.push([pid, sig]); } });
    assert.deepEqual(calls, [
      ["taskkill.exe", ["/PID", "401", "/T"]],
      ["taskkill.exe", ["/PID", "401", "/T", "/F"]],
      [401, "SIGTERM"],
      [401, "SIGKILL"],
    ]);
    assert.equal(gitEnv("C:\\temp\\home").USERPROFILE, "C:\\temp\\home");
  });

  it("one process listing serves every host that asks at the same time", async () => {
    let listings = 0, finish;
    const sampler = createProcessSampler(() => { listings += 1; return new Promise(resolve => { finish = resolve; }); });
    const asked = [sampler.sample(), sampler.sample(), sampler.sample()];
    await turns();
    finish([{ pid: 1 }]);
    assert.deepEqual((await Promise.all(asked)).map(rows => rows.length), [1, 1, 1]);
    assert.equal(listings, 1);
    const again = sampler.sample();
    await turns();
    finish([]);
    await again;
    assert.equal(listings, 2);
  });

  it("a DevTools timeout names the Electron log tail so a launch failure shows its OS error", async () => {
    const server = net.createServer();
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    await new Promise(resolve => server.close(resolve));
    const dir = await mkdtemp(path.join(os.tmpdir(), "orbit-devtools-log-"));
    const log = path.join(dir, "obsidian.log");
    const reason = "FATAL: Running as root without --no-sandbox is not supported. See https://crbug.com/638180.";
    await writeFile(log, reason + "\n");
    try {
      const host = new Host({ name: "obsidian", port, log });
      await assert.rejects(host.devtoolsVersion(80), error => {
        assert.match(error.message, /did not answer within 80 ms/);
        assert.ok(error.message.includes(log));
        assert.ok(error.message.includes(reason));
        return true;
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a DevTools socket that never opens fails within its timeout instead of hanging", async () => {
    const server = net.createServer(() => {});
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      await assert.rejects(Cdp.connect(`ws://127.0.0.1:${server.address().port}/devtools/page/x`, { timeoutMs: 100 }), /did not open within 100 ms/);
    } finally {
      server.close();
    }
  });

  it("a window that starts after the early attach gets the recorder before its first script, and always runs on", async () => {
    const sent = [], pages = new Map();
    const send = async (method, params, sessionId) => { sent.push([method, sessionId]); if (method === "Page.addScriptToEvaluateOnNewDocument" && params.source === "broken") throw new Error("detached"); };
    await prepareAttachedTarget(send, { sessionId: "s1", targetInfo: { type: "page", targetId: "t1", url: "app://obsidian.md/index.html" }, waitingForDebugger: true }, "recorder", pages);
    assert.deepEqual(sent, [["Page.enable", "s1"], ["Page.addScriptToEvaluateOnNewDocument", "s1"], ["Runtime.runIfWaitingForDebugger", "s1"]]);
    assert.deepEqual(pages.get("t1"), { paused: true, url: "app://obsidian.md/index.html" });
    sent.length = 0;
    await prepareAttachedTarget(send, { sessionId: "s2", targetInfo: { type: "service_worker", targetId: "t2" }, waitingForDebugger: true }, "recorder", pages);
    assert.deepEqual(sent, [["Runtime.runIfWaitingForDebugger", "s2"]]);
    sent.length = 0;
    await assert.rejects(prepareAttachedTarget(send, { sessionId: "s3", targetInfo: { type: "page", targetId: "t3" }, waitingForDebugger: true }, "broken", pages), /detached/);
    assert.equal(sent.at(-1)[0], "Runtime.runIfWaitingForDebugger");
    await prepareAttachedTarget(send, { sessionId: "s4", targetInfo: { type: "page", targetId: "t4" }, waitingForDebugger: false }, "recorder", pages);
    assert.equal(pages.get("t4").paused, false);
  });

  it("stops the run when banners could reach the screen: no recorder, a recorder after the plugins, or a lost probe banner", () => {
    assert.deepEqual(recorderProblems({ stub: true, recorder: true, pluginsAtInstall: 0, banner: true }), []);
    assert.deepEqual(recorderProblems({ stub: true, recorder: true, pluginsAtInstall: 0, banner: "no test banner in this build" }), []);
    assert.match(recorderProblems({ stub: false, recorder: false }).join(), /not the recorder/);
    assert.match(recorderProblems({ stub: true, recorder: true, pluginsAtInstall: 4 }).join(), /after 4 plugins/);
    assert.match(recorderProblems({ stub: true, recorder: true, pluginsAtInstall: 0, banner: false }).join(), /probe banner/);
  });

  it("routes session commands and events, and refuses commands of a stopped scenario", async () => {
    const sent = [];
    const socket = { send: text => sent.push(JSON.parse(text)), close() {} };
    const cdp = new Cdp(socket);
    const events = [];
    cdp.on("Target.attachedToTarget", (params, sessionId) => events.push([params.targetInfo.type, sessionId]));
    socket.onmessage({ data: JSON.stringify({ method: "Target.attachedToTarget", params: { targetInfo: { type: "page" } }, sessionId: "s1" }) });
    assert.deepEqual(events, [["page", "s1"]]);
    const answered = cdp.send("Runtime.runIfWaitingForDebugger", {}, 1000, { sessionId: "s1" });
    assert.deepEqual(sent[0], { id: 1, method: "Runtime.runIfWaitingForDebugger", params: {}, sessionId: "s1" });
    socket.onmessage({ data: JSON.stringify({ id: 1, result: { ok: true } }) });
    assert.deepEqual(await answered, { ok: true });
    const scope = createScope("cdp");
    const pending = scope.run(() => cdp.send("Runtime.evaluate", { expression: "1" }, 1000));
    scope.stop("stopped");
    await assert.rejects(pending, Aborted);
    await assert.rejects(scope.run(() => cdp.send("Runtime.evaluate", { expression: "2" }, 1000)), Aborted);
    assert.equal(sent.length, 2);
    socket.onmessage({ data: JSON.stringify({ id: 2, result: {} }) });
  });
});

describe("e2e environments", () => {
  it("refuses a root inside a vault or the Orbit Labs workspace before creating anything", async () => {
    const outer = await mkdtemp(path.join(os.tmpdir(), "orbit-e2e-isolation-"));
    try {
      const vault = path.join(outer, "vault"), inside = path.join(vault, "notes", "tmp");
      await mkdir(path.join(vault, ".obsidian"), { recursive: true });
      await mkdir(inside, { recursive: true });
      await assert.rejects(createEnv({ tmp: inside }), /inside the vault/);
      assert.deepEqual(await readdir(inside), []);
      const workspace = path.join(outer, "workspace"), project = path.join(workspace, "Orbit Tools e2e");
      await mkdir(path.join(workspace, "TeamHub"), { recursive: true });
      await writeFile(path.join(workspace, "AGENTS.md"), "# synthetic\n");
      await mkdir(project, { recursive: true });
      await assert.rejects(createEnv({ tmp: project }), /inside the Orbit Labs workspace/);
      assert.deepEqual(await readdir(project), []);
      assert.equal(await isolationProblem(path.join(outer)), null);
      assert.match(await isolationProblem(path.join(vault, "not", "made", "yet")), /inside the vault/);
      assert.deepEqual(await readdir(vault), [".obsidian", "notes"]);
    } finally {
      await rm(outer, { recursive: true, force: true });
    }
  });

  it("a failed environment removes its own root, and destroyEnv removes only what createEnv made", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "orbit-e2e-cleanup-"));
    try {
      await assert.rejects(createEnv({ tmp, syncJsonFile: path.join(tmp, "missing-sync.json") }), /ENOENT/);
      assert.deepEqual((await readdir(tmp)).filter(name => name.startsWith(PREFIX)), []);
      const marked = await mkdtemp(path.join(tmp, PREFIX));
      await writeFile(path.join(marked, ROOT_MARKER), "");
      await destroyEnv(marked, { tmp });
      assert.deepEqual(await readdir(tmp), []);
      const unmarked = await mkdtemp(path.join(tmp, PREFIX));
      await assert.rejects(destroyEnv(unmarked, { tmp }), /Not an e2e environment/);
      const foreign = path.join(tmp, "something-else");
      await mkdir(foreign);
      await writeFile(path.join(foreign, ROOT_MARKER), "");
      await assert.rejects(destroyEnv(foreign, { tmp }), /Not an e2e environment/);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("the GitHub stand-in", () => {
  const TOKEN = "stand-in-token";
  const call = async (mock, route, { method = "GET", body, headers = {}, auth = true } = {}) => {
    const answer = await fetch(`${mock.url}${route}`, { method, headers: { ...(auth ? { authorization: `Bearer ${TOKEN}` } : {}), ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const text = await answer.text();
    return { status: answer.status, headers: answer.headers, body: text ? JSON.parse(text) : null };
  };

  it("listens on the loopback address only and survives a malformed path", async () => {
    const mock = await startMockGitHub({ token: TOKEN });
    try {
      assert.equal(mock.address, LOOPBACK_HOST);
      assert.equal((await call(mock, "/repos/acme/widgets/contents/%E0%A4%A")).status, 500);
      assert.equal((await call(mock, "/repos/acme/widgets")).status, 200);
      assert.match(mock.requests[0].error, /URI malformed/);
      assert.ok(mock.requests.every(request => Number.isFinite(request.at)));
    } finally {
      await mock.close();
    }
  });

  it("pages lists with Link like GitHub, and answers a matching weak or strong validator with 304 and no Link", async () => {
    const mock = await startMockGitHub({ token: TOKEN });
    try {
      const first = await call(mock, "/repos/acme/widgets/issues?state=all&per_page=3");
      assert.deepEqual(first.body.map(item => item.number), [1, 2, 3]);
      const next = /<([^>]+)>; rel="next"/.exec(first.headers.get("link"))[1];
      assert.match(next, /\/repositories\/1\/issues\?.*page=2/);
      const second = await fetch(next, { headers: { authorization: `Bearer ${TOKEN}` } }).then(answer => answer.json());
      assert.deepEqual(second.map(item => item.number), [4]);
      const etag = first.headers.get("etag");
      assert.match(etag, /^W\//);
      for (const validator of [etag, etag.slice(2)]) {
        const again = await call(mock, "/repos/acme/widgets/issues?state=all&per_page=3", { headers: { "if-none-match": validator } });
        assert.equal(again.status, 304);
        assert.equal(again.headers.get("link"), null);
      }
      assert.equal(matchesEtag('"a", W/"b"', '"b"'), true);
      assert.equal(matchesEtag('"a"', 'W/"b"'), false);
    } finally {
      await mock.close();
    }
  });

  it("pages check runs past 30 with a total count", async () => {
    const state = sampleState();
    state.checks["a".repeat(40)].runs = Array.from({ length: 31 }, (_, index) => ({ name: `job ${index}`, status: "completed", conclusion: index ? "success" : "failure" }));
    const mock = await startMockGitHub({ state, token: TOKEN });
    try {
      const first = await call(mock, `/repos/acme/widgets/commits/${"a".repeat(40)}/check-runs`);
      assert.equal(first.body.total_count, 31);
      assert.equal(first.body.check_runs.length, 30);
      assert.match(first.headers.get("link"), /rel="next"/);
    } finally {
      await mock.close();
    }
  });

  it("answers the pull-state query of Orbit Projects through GraphQL, and its fallbacks", async () => {
    const mock = await startMockGitHub({ token: TOKEN });
    const query = "query OrbitProjectsPullStates($owner: String!, $name: String!) { rateLimit { cost remaining resetAt } repository(owner: $owner, name: $name) { p3: pullRequest(number: 3) { ...OrbitPullState } p2: pullRequest(number: 2) { ...OrbitPullState } } } fragment OrbitPullState on PullRequest { number commits(last: 1) { nodes { commit { oid statusCheckRollup { state contexts(first: 1) { checkRunCountsByState { state count } } } } } } }";
    try {
      const answer = await call(mock, "/graphql", { method: "POST", body: { query, variables: { owner: "acme", name: "widgets" } } });
      const pull = answer.body.data.repository.p3;
      assert.equal(answer.headers.get("x-ratelimit-resource"), "graphql");
      assert.equal(pull.reviewDecision, "REVIEW_REQUIRED");
      assert.deepEqual(pull.reviewRequests.nodes.map(node => node.requestedReviewer.login), ["bob"]);
      assert.deepEqual(pull.commits.nodes[0].commit.statusCheckRollup.contexts.checkRunCountsByState, [{ state: "SUCCESS", count: 1 }]);
      assert.equal(answer.body.data.repository.p2, null);
      mock.state.graphql = "no-counts";
      const schema = await call(mock, "/graphql", { method: "POST", body: { query, variables: { owner: "acme", name: "widgets" } } });
      assert.equal(schema.body.errors[0].extensions.code, "undefinedField");
      mock.state.graphql = "missing";
      assert.equal((await call(mock, "/graphql", { method: "POST", body: { query, variables: { owner: "acme", name: "widgets" } } })).status, 404);
      assert.equal((await call(mock, "/graphql", { method: "POST", body: { query }, auth: false })).status, 401);
    } finally {
      await mock.close();
    }
  });

  it("searches the pull requests that ask the viewer for a review, with the search rate", async () => {
    const mock = await startMockGitHub({ token: TOKEN });
    try {
      const route = `/search/issues?q=${encodeURIComponent("is:open is:pr review-requested:@me archived:false repo:acme/widgets")}&sort=updated&order=desc`;
      const found = await call(mock, route);
      assert.deepEqual(found.body.items.map(item => item.number), [3]);
      assert.match(found.body.items[0].repository_url, /\/repos\/acme\/widgets$/);
      assert.equal(found.headers.get("x-ratelimit-resource"), "search");
      assert.equal(found.headers.get("x-ratelimit-limit"), "30");
      assert.equal((await call(mock, route, { auth: false })).status, 401);
      assert.deepEqual((await call(mock, `/search/issues?q=${encodeURIComponent("is:pr repo:other/repo")}`)).body.items, []);
    } finally {
      await mock.close();
    }
  });

  it("keeps review comments, requested reviewers and an events feed with a poll interval", async () => {
    const mock = await startMockGitHub({ token: TOKEN });
    try {
      const comment = await call(mock, "/repos/acme/widgets/pulls/3/comments", { method: "POST", body: { body: "Use one heading.", path: "docs/protocol.md", line: 1 } });
      assert.equal(comment.status, 201);
      const reply = await call(mock, "/repos/acme/widgets/pulls/3/comments", { method: "POST", body: { body: "Done.", in_reply_to: comment.body.id } });
      assert.equal(reply.body.in_reply_to_id, comment.body.id);
      assert.equal((await call(mock, "/repos/acme/widgets/pulls/3/comments", { method: "POST", body: { body: "No place." } })).status, 422);
      assert.equal((await call(mock, `/repos/acme/widgets/pulls/comments/${reply.body.id}`, { method: "PATCH", body: { body: "Done now." } })).body.body, "Done now.");
      assert.equal((await call(mock, `/repos/acme/widgets/pulls/comments/${reply.body.id}`, { method: "DELETE" })).status, 204);
      assert.equal((await call(mock, "/repos/acme/widgets/pulls/3/comments")).body.length, 1);
      assert.equal((await call(mock, "/repos/acme/widgets/pulls/3/requested_reviewers", { method: "POST", body: { reviewers: ["carol"] } })).status, 201);
      await call(mock, "/repos/acme/widgets/pulls/3/requested_reviewers", { method: "DELETE", body: { reviewers: ["bob"] } });
      assert.deepEqual((await call(mock, "/repos/acme/widgets/pulls/3/requested_reviewers")).body.users.map(user => user.login), ["carol"]);
      const events = await call(mock, "/repos/acme/widgets/events");
      assert.equal(events.headers.get("x-poll-interval"), "60");
      assert.deepEqual(events.body.map(event => event.type).slice(0, 3), ["PullRequestEvent", "PullRequestEvent", "PullRequestReviewCommentEvent"]);
    } finally {
      await mock.close();
    }
  });

  it("asks for the sha before replacing a file, and deletes a branch it has", async () => {
    const mock = await startMockGitHub({ token: TOKEN });
    const put = (sha, text) => call(mock, "/repos/acme/widgets/contents/docs/a.md", { method: "PUT", body: { message: "m", branch: "main", content: Buffer.from(text).toString("base64"), ...(sha ? { sha } : {}) } });
    try {
      const created = await put(null, "one");
      assert.equal(created.status, 201);
      assert.equal((await put(null, "two")).status, 422);
      assert.equal((await put("0".repeat(40), "two")).status, 409);
      assert.equal((await put(created.body.content.sha, "two")).status, 200);
      assert.equal((await call(mock, "/repos/acme/widgets/git/refs/heads/main", { method: "DELETE" })).status, 204);
      assert.equal((await call(mock, "/repos/acme/widgets/git/refs/heads/main", { method: "DELETE" })).status, 422);
    } finally {
      await mock.close();
    }
  });

  it("follows rules for latency, holds, rate limits, single sign-on and an offline network", async () => {
    const mock = await startMockGitHub({ token: TOKEN, rules: [{ path: "/repos/acme/widgets/pulls", hold: true, times: 1 }] });
    try {
      const held = call(mock, "/repos/acme/widgets/pulls");
      await pollUntil(() => mock.held().length, { tries: 50, waitMs: 10 });
      assert.deepEqual(mock.held(), ["/repos/acme/widgets/pulls"]);
      assert.equal(mock.release(/pulls/), 1);
      assert.equal((await held).status, 200);
      mock.rule({ path: "/repos/acme/widgets", rateLimit: "primary", times: 1 });
      const primary = await call(mock, "/repos/acme/widgets");
      assert.equal(primary.status, 403);
      assert.equal(primary.headers.get("x-ratelimit-remaining"), "0");
      mock.rule({ path: "/repos/acme/widgets", rateLimit: "secondary", times: 1 });
      assert.equal((await call(mock, "/repos/acme/widgets")).headers.get("retry-after"), "60");
      mock.rule({ path: "/user", sso: true, times: 1 });
      assert.match((await call(mock, "/user")).headers.get("x-github-sso"), /^required; url=/);
      mock.rule({ path: /^\/repos\//, offline: true, times: 1 });
      await assert.rejects(call(mock, "/repos/acme/widgets"));
      assert.equal((await call(mock, "/repos/acme/widgets")).status, 200);
      const removeDelay = mock.rule({ method: "GET", path: "/user", delayMs: 1 });
      assert.equal((await call(mock, "/user")).status, 200);
      assert.equal(Number.isInteger(mock.requests.at(-1).rule), true);
      removeDelay();
      await call(mock, "/user");
      assert.equal(mock.requests.at(-1).rule, undefined);
    } finally {
      await mock.close();
    }
  });
});

describe("perf records and comparisons", () => {
  it("summarizes samples with the median and the upper quantiles", () => {
    assert.deepEqual(summarize([5, 1, 3, 2, 4]), { n: 5, median: 3, p90: 5, p95: 5, min: 1, max: 5, mean: 3 });
    assert.equal(summarize([null, Number.NaN]), null);
  });

  it("records every repetition of a sample", async () => {
    const recorder = createPerfRecorder({ side: "after" });
    let call = 0;
    const summary = await recorder.sample("view.open.board.paint", async () => [40, 60, 50][call++], { repeat: 3 });
    assert.equal(summary.median, 50);
    assert.deepEqual(recorder.toJSON().metrics["view.open.board.paint"].values, [40, 60, 50]);
  });

  it("fails a metric over its budget, a regression beyond its floor, and a budgeted metric missing on this checkout", () => {
    const side = metrics => ({ metrics: Object.fromEntries(Object.entries(metrics).map(([name, [unit, values]]) => [name, { unit, values, summary: summarize(values) }])) });
    const before = side({ "view.open.board.paint": ["ms", [40]], "startup.reload.board.interactive": ["ms", [900]], "sync.propagation.task.board": ["ms", [5000]], "idle.maint.heap-used": ["bytes", [100e6]] });
    const after = side({ "view.open.board.paint": ["ms", [120]], "startup.reload.board.interactive": ["ms", [950]], "sync.propagation.task.board": ["ms", [5900]], "idle.maint.heap-used": ["bytes", [130e6]], "edit.typing.keydown": ["ms", [10, 12, 14, 60]] });
    const budgets = { metrics: { "view.open.board.paint": { max: 100 }, "edit.typing.keydown": { max: 50, stat: "p95" }, "view.open.inbox.paint": { max: 100 } } };
    const rows = Object.fromEntries(comparePerf({ before, after, budgets }).map(row => [row.metric, row]));
    assert.equal(rows["view.open.board.paint"].verdict, "fail");
    assert.equal(rows["startup.reload.board.interactive"].verdict, "pass");
    assert.equal(rows["sync.propagation.task.board"].verdict, "pass");
    assert.equal(rows["idle.maint.heap-used"].verdict, "fail");
    assert.equal(rows["edit.typing.keydown"].verdict, "fail");
    assert.equal(rows["edit.typing.keydown"].stat, "p95");
    assert.equal(rows["view.open.inbox.paint"].verdict, "fail");
    assert.equal(comparePerf({ before: null, after: side({ x: ["ms", [5]] }) })[0].verdict, "n/a");
    assert.ok(perfTable(Object.values(rows)).some(line => line.includes("over its budget")));
  });
});

describe("the page probe", () => {
  it("is one script that parses", () => {
    assert.doesNotThrow(() => new Function(PROBE_SCRIPT));
  });

  it("attributes long frames to Orbit plugins by their script address", () => {
    const loaf = [
      { t: 100, ms: 120, scripts: [["app://obsidian.md/_plugin/a1b2/orbit-board", "render", 80], ["app://obsidian.md/app.js", "", 30]] },
      { t: 400, ms: 70, scripts: [["app://obsidian.md/_plugin/a1b2/orbit-notify", "cycle", 30], ["app://obsidian.md/_plugin/a1b2/orbit-sync", "", 25]] },
      { t: 6000, ms: 200, scripts: [["app://obsidian.md/_plugin/a1b2/orbit-identity", "", 190]] },
      { t: 700, ms: 90, scripts: [["app://obsidian.md/_plugin/a1b2/templater", "", 85]] },
    ];
    assert.deepEqual(orbitLongFrames(loaf), { count: 2, maxMs: 80 });
    assert.equal(pluginOfScript("app://obsidian.md/_plugin/a1b2/orbit-board"), "orbit-board");
    assert.equal(totalBlockingTime([[10, 120], [20, 40], [9000, 300]], { untilMs: 5000 }), 70);
    assert.equal(interactionPaint([{ name: "pointerdown", t: 100, ms: 24 }, { name: "click", t: 101, ms: 40 }, { name: "keydown", t: 900, ms: 200 }], 100), 40);
    assert.equal(interactionPaint([], 100), null);
  });

  it("turns raw start data into metrics, with the idle milestone or the fallback window", () => {
    const probe = { observed: { loaf: true, longtask: true }, loaf: [], long: [[50, 80]], paints: [["first-contentful-paint", 300]], plugins: { "orbit-board": [10, 25] }, postProcessorChanges: [100, 900, 50000], layoutReadyAt: 800, interactiveAt: 950 };
    const metrics = startupMetrics({ probe, idleAt: 2000 });
    assert.equal(metrics.postProcessorChanges, 1);
    assert.equal(metrics.idleWindow, "milestone");
    assert.equal(metrics.totalBlockingTime, 30);
    assert.equal(metrics.interactive, 950);
    assert.equal(startupMetrics({ probe, idleAt: null }).idleWindow, "fallback");
    assert.deepEqual(devStartupDurations({ total: 900, durations: { "communityPlugins.orbit-board": 40, "workspace.layout.load": 300, other: 1 } }), { total: 900, layoutLoad: 300, plugins: { "orbit-board": 40 } });
    assert.equal(devStartupDurations({ error: "no CLI" }), null);
  });
});

describe("the startup scenario", () => {
  it("is a perf scenario that runs alone on the TeamHub fixture", () => {
    assert.deepEqual(scenarioProblems(startup), []);
    assert.equal(startup.perf, true);
    assert.equal(startup.alone, true);
    assert.equal(startup.fixture, "teamhub");
  });

  it("recognizes the three restored layouts in workspace.json", () => {
    const leaf = (id, type) => ({ id, type: "leaf", state: { type } });
    const layout = (main, right, active, collapsed = false) => ({ main: { type: "split", children: [{ type: "tabs", currentTab: 0, children: main }] }, right: { type: "split", collapsed, children: [{ type: "tabs", currentTab: 0, children: right }] }, active });
    assert.equal(layoutMatches(layout([leaf("b", "orbit-board")], [], "b"), "board"), true);
    assert.equal(layoutMatches(layout([leaf("m", "markdown")], [leaf("i", "orbit-notify-inbox")], "m"), "inbox"), true);
    assert.equal(layoutMatches(layout([leaf("m", "markdown")], [leaf("i", "orbit-notify-inbox")], "m", true), "inbox"), false);
    assert.equal(layoutMatches(layout([leaf("a", "orbit-notify-bulletin")], [], "a"), "activity"), true);
    assert.equal(layoutMatches(layout([leaf("a", "orbit-notify-bulletin")], [], "a"), "board"), false);
  });

  it("times an interaction from its input to the next paint, the first state and the settled content", () => {
    const times = interactionTimes({ inputAt: 100, frameAt: 112, stateAt: 130, readyAt: 180, timedOut: false, events: [{ name: "pointerdown", t: 100, ms: 32 }] });
    assert.deepEqual(times, { paint: 32, firstState: 30, content: 80, timedOut: false });
    assert.equal(interactionTimes({ inputAt: 100, frameAt: 109, events: [] }).paint, 9);
    assert.equal(interactionTimes({ inputAt: null }), null);
    assert.deepEqual(keystrokeTimes({ keys: [[10, 18], [70, 75]], events: [{ name: "keydown", t: 70, ms: 48 }] }), [8, 48]);
  });

  it("runs every part unless ORBIT_E2E_STARTUP_PARTS names some, and refuses a part it does not know", () => {
    assert.deepEqual([...startupParts(undefined)], STARTUP_PARTS);
    assert.deepEqual([...startupParts(" ")], STARTUP_PARTS);
    assert.deepEqual([...startupParts("propagation, idle")], ["propagation", "idle"]);
    assert.throws(() => startupParts("propagation,warmup"), /unknown parts: warmup/);
    assert.equal(propagationTrials(undefined), PROPAGATION_TRIALS);
    assert.equal(propagationTrials("5"), 5);
    assert.equal(propagationTrials("0"), PROPAGATION_TRIALS);
  });

  it("measures propagation in each state a member's device can be in, the trials of a state spread evenly over its poll period", () => {
    assert.deepEqual(RECEIVER_STATES, ["idle", "using", "background"]);
    assert.deepEqual(PROPAGATION_KINDS, ["record", "task", "note", "typing"]);
    assert.deepEqual([1, 2, 3].map(trial => phaseOffset("idle", trial, 3)), [0, PHASE_SPREAD_MS.idle / 3, 2 * PHASE_SPREAD_MS.idle / 3]);
    assert.deepEqual([1, 2].map(trial => phaseOffset("using", trial, 2)), [0, PHASE_SPREAD_MS.using / 2]);
  });

  it("does not wait for a view of a window in the background, and names every metric after the receiving state", () => {
    assert.deepEqual(PROPAGATION_EXPECT.idle.task, ["received", "board"]);
    assert.deepEqual(PROPAGATION_EXPECT.background.task, ["received"]);
    assert.equal(Object.values(PROPAGATION_EXPECT.background).flat().some(key => key !== "received"), false);
    assert.equal(trialComplete("using", "task", { receivedAt: 1500 }), false);
    assert.equal(trialComplete("using", "task", { receivedAt: 1500, boardAt: 1700 }), true);
    assert.equal(trialComplete("background", "task", { receivedAt: 1500 }), true);
    assert.deepEqual(propagationSamples("using", "record", 1000, { pushedAt: 1600, receivedAt: 4000, journalAt: 4300, boardAt: null }),
      [["sync.propagation.using.record.pushed", 600], ["sync.propagation.using.record.received", 3000], ["sync.propagation.using.record.journal", 3300]]);
    assert.deepEqual(propagationSamples("idle", "note", null, { receivedAt: 4000 }), []);
  });

  it("accepts a receiving state only as the receiver's Orbit Sync reads it", () => {
    const reading = (active, visibility, focus) => ({ active, visibility, focus });
    assert.equal(stateHeld("using", reading(true, "visible", true)), true);
    assert.equal(stateHeld("using", reading(false, "visible", true)), false);
    assert.equal(stateHeld("idle", reading(false, "visible", true)), true);
    assert.equal(stateHeld("idle", reading(true, "visible", true)), false);
    assert.equal(stateHeld("idle", reading(false, "hidden", false)), false);
    assert.equal(stateHeld("background", reading(false, "hidden", false)), true);
    assert.equal(stateHeld("background", reading(false, "visible", false)), true);
    assert.equal(stateHeld("background", reading(false, "hidden", true)), true);
    assert.equal(stateHeld("background", reading(false, "visible", true)), false);
    assert.equal(stateHeld("background", reading(null, "hidden", false)), false);
  });
});

describe("shared steps", () => {
  it("polls until a value appears, treating a failed try as no value", async () => {
    let tries = 0;
    assert.equal(await pollUntil(() => { tries += 1; if (tries === 1) throw new Error("not yet"); return tries === 3 ? "ready" : null; }, { tries: 5, waitMs: 0 }), "ready");
    assert.equal(tries, 3);
    tries = 0;
    assert.equal(await pollUntil(() => { tries += 1; return null; }, { tries: 4, waitMs: 0 }), null);
    assert.equal(tries, 4);
  });
});

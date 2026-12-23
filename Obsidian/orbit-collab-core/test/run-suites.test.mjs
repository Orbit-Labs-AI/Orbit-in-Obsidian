import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, globSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";

import {
  FOLDERS_OUTSIDE_THE_SUITE,
  LEAK_GUARD_PATH,
  OBSIDIAN_ROOT,
  SUITE_FOLDERS,
  TEST_TIMEOUT_MS,
  nodeTestArguments,
  parseRunnerArguments,
  suiteTestFiles,
} from "./run-suites.mjs";
import {
  LINGERING_BUDGET_VARIABLE,
  LINGERING_TIMER_MIN_DELAY_MS,
  compareLingering,
  formatLingeringBudget,
  lingeringCounts,
  lingeringTimers,
  lowerLingering,
  resourceCounts,
  testFileKey,
} from "./helpers/lingering.mjs";
import { RATCHET_LOWER_MODE, RATCHET_MODE_VARIABLE } from "./helpers/ratchet.mjs";

const execFileAsync = promisify(execFile);
const PLANTED_RUN_LIMIT_MS = 60_000;
const ARMED_FOR_AN_HOUR_MS = 3_600_000;

function plantedFolder(t) {
  const folder = mkdtempSync(path.join(os.tmpdir(), "orbit-leak-guard-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

function plant(folder, name, body) {
  const file = path.join(folder, name);
  writeFileSync(file, `import { test } from "node:test";\n${body}\n`);
  return file;
}

function plantedEnvironment(env) {
  const { NODE_TEST_CONTEXT: _nodeTestContext, ...inherited } = process.env;
  return { ...inherited, [RATCHET_MODE_VARIABLE]: "", ...env };
}

async function runPlanted(file, env = {}) {
  try {
    const { stdout } = await execFileAsync(process.execPath, nodeTestArguments([file]), {
      cwd: path.dirname(file),
      env: plantedEnvironment(env),
      timeout: PLANTED_RUN_LIMIT_MS,
    });
    return { code: 0, stdout };
  } catch (error) {
    if (error.killed) throw new Error(`${path.basename(file)} did not end within ${PLANTED_RUN_LIMIT_MS} ms: a leaked timer kept its process alive`);
    return { code: error.code, stdout: error.stdout };
  }
}

describe("one runner for every Collab test folder", () => {
  it("runs every test file that any Collab folder holds in its test folder, once", () => {
    const found = globSync("*/test/**/*.test.{js,cjs,mjs}", { cwd: OBSIDIAN_ROOT })
      .map(file => file.split(path.sep).join("/"))
      .filter(file => !file.split("/").includes("node_modules"));
    const outside = [...new Set(found.map(file => file.split("/")[0]))].filter(folder => !SUITE_FOLDERS.includes(folder) && !FOLDERS_OUTSIDE_THE_SUITE.includes(folder));
    assert.deepEqual(outside, [], "a folder with tests that the runner does not know; add it to SUITE_FOLDERS in run-suites.mjs");
    const expected = found.filter(file => SUITE_FOLDERS.includes(file.split("/")[0])).sort();
    const run = suiteTestFiles().map(file => testFileKey(file));
    assert.equal(new Set(run).size, run.length);
    assert.deepEqual([...run].sort(), expected);
    for (const folder of SUITE_FOLDERS) assert.ok(run.some(file => file.startsWith(`${folder}/test/`)), `${folder} holds no test the runner finds`);
  });

  it("gives every test a timeout and loads the leak guard into every test process", () => {
    const args = nodeTestArguments(["a.test.mjs"], ["--test-name-pattern=x"]);
    assert.deepEqual(args, ["--test", `--test-timeout=${TEST_TIMEOUT_MS}`, "--import", pathToFileURL(LEAK_GUARD_PATH).href, "--test-name-pattern=x", "a.test.mjs"]);
    assert.ok(Number.isFinite(TEST_TIMEOUT_MS) && TEST_TIMEOUT_MS > 0);
  });

  it("takes folder names to run a part of the suite, refuses an unknown folder and passes node options through", () => {
    assert.deepEqual(parseRunnerArguments([]).folders, SUITE_FOLDERS);
    assert.deepEqual(parseRunnerArguments(["orbit-board", "--lower-ratchets", "--test-only"]), {
      folders: ["orbit-board"], list: false, lowerRatchets: true, passThrough: ["--test-only"],
    });
    assert.throws(() => parseRunnerArguments(["orbit-personal"]), /Unknown test folder orbit-personal/);
  });

  it("keeps optional selector values distinct from folders and never passes suite flags to Node", () => {
    const options = parseRunnerArguments(["--changed", "main", "--module", "a folder", "--alone", "--shuffle", "0", "--slowest", "2", "orbit-board", "--test-reporter=tap"]);
    assert.deepEqual(options, {
      folders: ["orbit-board"], list: false, lowerRatchets: false, passThrough: ["--test-reporter=tap"],
      changed: "main", modules: ["a folder"], alone: true, shuffle: 0, slowest: 2,
    });
    const defaults = parseRunnerArguments(["--changed", "orbit-sync", "--slowest", "--shuffle"]);
    assert.deepEqual(defaults.folders, ["orbit-sync"]);
    assert.equal(defaults.changed, "HEAD");
    assert.ok(defaults.slowest > 0 && Number.isInteger(defaults.shuffle));
    assert.throws(() => parseRunnerArguments(["--module", "--alone"]), /--module/);
    assert.throws(() => parseRunnerArguments(["--slowest", "0"]), /--slowest/);
    assert.throws(() => parseRunnerArguments(["--shuffle", "-1"]), /--shuffle/);
  });

  it("runs the longest test files first, so the slowest file starts at once", () => {
    const sizes = suiteTestFiles().map(file => readFileSync(file).length);
    assert.deepEqual(sizes, [...sizes].sort((left, right) => right - left));
  });
});

describe("the leak guard of the test runner", () => {
  it("fails a test file that leaves a long timer armed, names the timer, and lets the process end without waiting for it", async t => {
    const folder = plantedFolder(t);
    const file = plant(folder, "leaks.test.mjs", `test("arms a timer and forgets it", () => { setTimeout(function saveLater() {}, ${ARMED_FOR_AN_HOUR_MS}); });`);
    const result = await runPlanted(file, { [LINGERING_BUDGET_VARIABLE]: path.join(folder, "budget.json") });
    assert.equal(result.code, 1);
    assert.match(result.stdout, /leaks\.test\.mjs leaves handles armed after its last test/);
    assert.match(result.stdout, /Timeout: 1, budget 0/);
    assert.match(result.stdout, new RegExp(`timeout of ${ARMED_FOR_AN_HOUR_MS} ms: function saveLater`));
  });

  it("passes a test file that clears its long timers, and lets a short timer finish on its own", async t => {
    const folder = plantedFolder(t);
    const file = plant(folder, "clean.test.mjs", [
      `test("clears what it armed", t => { const timer = setTimeout(() => {}, ${ARMED_FOR_AN_HOUR_MS}); t.after(() => clearTimeout(timer)); });`,
      `test("leaves a short timer", () => { setTimeout(() => {}, ${LINGERING_TIMER_MIN_DELAY_MS - 1}); });`,
      `test("unrefs a timer", () => { setTimeout(() => {}, ${ARMED_FOR_AN_HOUR_MS}).unref(); });`,
    ].join("\n"));
    const result = await runPlanted(file, { [LINGERING_BUDGET_VARIABLE]: path.join(folder, "budget.json") });
    assert.equal(result.code, 0, result.stdout);
  });

  it("counts the long timers still armed once the work the last test queued for the next turn has run, as a frame that fires clears its fallback timer", async t => {
    const folder = plantedFolder(t);
    const file = plant(folder, "frame.test.mjs", `test("requests a frame with a fallback", () => { const fallback = setTimeout(() => {}, ${ARMED_FOR_AN_HOUR_MS}); setTimeout(() => clearTimeout(fallback), 0); });`);
    const result = await runPlanted(file, { [LINGERING_BUDGET_VARIABLE]: path.join(folder, "budget.json") });
    assert.equal(result.code, 0, result.stdout);
  });

  it("counts no server that the last test closed, even when a busy machine makes the guard's first wait end before the event loop has let go of it", async t => {
    const folder = plantedFolder(t);
    const file = plant(folder, "server.test.mjs", [
      `import { once } from "node:events";`,
      `import net from "node:net";`,
      `async function keepBusy(turns) { for (; turns; turns--) { await null; for (const end = performance.now() + 0.02; performance.now() < end;); } }`,
      `test("closes its server from the close event of a connection", async () => {`,
      `  const server = net.createServer(connection => connection.on("error", () => {})).listen(0, "127.0.0.1");`,
      `  await once(server, "listening");`,
      `  const socket = net.connect(server.address().port, "127.0.0.1");`,
      `  const [connection] = await once(server, "connection");`,
      `  connection.destroy();`,
      `  socket.destroy();`,
      `  await Promise.all([once(connection, "close"), once(socket, "close")]);`,
      `  await new Promise(resolve => server.close(resolve));`,
      `  void keepBusy(1000);`,
      `});`,
    ].join("\n"));
    const result = await runPlanted(file, { [LINGERING_BUDGET_VARIABLE]: path.join(folder, "budget.json") });
    assert.equal(result.code, 0, result.stdout);
  });

  it("lets a file keep the handles its budget names, and the lower mode removes what the file no longer keeps", async t => {
    const folder = plantedFolder(t);
    const budget = path.join(folder, "budget.json");
    const leaking = plant(folder, "budgeted.test.mjs", `test("arms a timer", () => { setTimeout(() => {}, ${ARMED_FOR_AN_HOUR_MS}); });`);
    const fixed = plant(folder, "fixed.test.mjs", `test("arms nothing", () => {});`);
    writeFileSync(budget, formatLingeringBudget({ [testFileKey(leaking)]: { Timeout: 1 }, [testFileKey(fixed)]: { Timeout: 2 } }));
    assert.equal((await runPlanted(leaking, { [LINGERING_BUDGET_VARIABLE]: budget })).code, 0);
    assert.equal((await runPlanted(fixed, { [LINGERING_BUDGET_VARIABLE]: budget })).code, 0);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(budget, "utf8"))).sort(), [testFileKey(fixed), testFileKey(leaking)].sort());
    assert.equal((await runPlanted(fixed, { [LINGERING_BUDGET_VARIABLE]: budget, [RATCHET_MODE_VARIABLE]: RATCHET_LOWER_MODE })).code, 0);
    assert.deepEqual(JSON.parse(readFileSync(budget, "utf8")), { [testFileKey(leaking)]: { Timeout: 1 } });
    assert.equal(readdirSync(folder).some(name => name.endsWith(".lock") || name.endsWith(".tmp")), false);
  });

  it("counts long timers that are still armed and other handles beyond those the process started with", () => {
    const timer = (delayMs, { destroyed = false, ref = true } = {}) => ({ delayMs, timer: { _destroyed: destroyed, hasRef: () => ref } });
    const entries = [timer(10_000), timer(LINGERING_TIMER_MIN_DELAY_MS - 1), timer(10_000, { destroyed: true }), timer(10_000, { ref: false })];
    const timers = lingeringTimers(entries);
    assert.deepEqual(timers, [entries[0]]);
    const baseline = resourceCounts(["PipeWrap", "ProcessWrap"]);
    assert.deepEqual(lingeringCounts({ baseline, resources: ["PipeWrap", "ProcessWrap", "ProcessWrap", "TCPServerWrap", "Timeout"], timers }), {
      Timeout: 1, ProcessWrap: 1, TCPServerWrap: 1,
    });
  });

  it("compares with the budget both ways and lowers an entry only downward", () => {
    assert.deepEqual(compareLingering({ Timeout: 2 }, { Timeout: 1, ProcessWrap: 1 }), {
      over: [{ kind: "Timeout", measured: 2, allowed: 1 }],
      under: [{ kind: "ProcessWrap", measured: 0, allowed: 1 }],
    });
    assert.deepEqual(lowerLingering({ "a.test.mjs": { Timeout: 3, ProcessWrap: 1 }, "b.test.mjs": { Timeout: 1 } }, "a.test.mjs", { Timeout: 1, ProcessWrap: 4 }), {
      "a.test.mjs": { Timeout: 1, ProcessWrap: 1 }, "b.test.mjs": { Timeout: 1 },
    });
    assert.deepEqual(lowerLingering({ "a.test.mjs": { Timeout: 3 } }, "a.test.mjs", {}), {});
  });

  it("the lingering budget names only test files of the suite that exist, sorted, two-space JSON", () => {
    const file = path.join(OBSIDIAN_ROOT, "orbit-collab-core/test/budgets/lingering-handles.json");
    const text = readFileSync(file, "utf8");
    const budget = JSON.parse(text);
    assert.equal(text, formatLingeringBudget(budget));
    const known = new Set(suiteTestFiles().map(test => testFileKey(test)));
    assert.deepEqual(Object.keys(budget).filter(test => !known.has(test)), []);
    for (const [test, kinds] of Object.entries(budget)) {
      assert.ok(Object.keys(kinds).length && Object.values(kinds).every(count => Number.isInteger(count) && count > 0), `${test} needs positive counts`);
    }
    assert.equal(existsSync(`${file}.lock`), false);
  });
});

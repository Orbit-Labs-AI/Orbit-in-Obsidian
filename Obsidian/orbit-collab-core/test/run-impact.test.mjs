import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { createGitLab } from "../../orbit-testkit/git.mjs";

const exec = promisify(execFile);
const runner = new URL("./run-suites.mjs", import.meta.url).href;
const prefix = "Obsidian/orbit-board/test/";
const quiet = 'import { test } from "node:test"; test("quiet", () => {});';

function suite(t, files) {
  const lab = createGitLab(t, { files: { ".gitignore": "/.orbit-test-impact/\n", ...files } });
  const cwd = lab.clone("tester", "Small suite");
  const script = `import { runSuite } from ${JSON.stringify(runner)}; process.exitCode = await runSuite(process.argv.slice(1), process.cwd() + "/Obsidian");`;
  const run = async (...args) => {
    const { stdout, stderr } = await exec(process.execPath, ["--input-type=module", "-e", script, "--", ...args], { cwd, env: lab.env, timeout: 30000 });
    return stdout + stderr;
  };
  const list = async (...args) => (await run("--list", ...args)).split(/\r?\n/).filter(Boolean).map(name => path.basename(name)).sort();
  const at = name => path.join(cwd, name);
  const git = (...args) => lab.git(cwd, ...args);
  return { run, list, git, at };
}

test("a cold or damaged index cannot hide tests, and only a complete passing run replaces it", async t => {
  const { run, list, at } = suite(t, { [prefix + "a.test.mjs"]: quiet, [prefix + "b.test.mjs"]: quiet });
  assert.deepEqual(await list("--changed"), ["a.test.mjs", "b.test.mjs"]);
  await run("--test-name-pattern=not-present");
  assert.deepEqual(await list("--module", "unrelated"), ["a.test.mjs", "b.test.mjs"]);
  await run();
  assert.deepEqual(await list("--changed"), []);
  assert.doesNotMatch(await run("--changed"), /quiet/);
  const cache = at(".orbit-test-impact");
  const [one, two] = readdirSync(cache);
  rmSync(path.join(cache, one));
  writeFileSync(path.join(cache, two), "{");
  assert.deepEqual(await list("--changed"), ["a.test.mjs", "b.test.mjs"]);
  await run("--changed");
  assert.deepEqual(await list("--changed"), []);
  writeFileSync(at(prefix + "a.test.mjs"), 'import { test } from "node:test"; test("broken", () => { throw new Error("broken"); });');
  await assert.rejects(run("--changed"), error => error.code === 1 && error.stdout.includes("broken"));
  assert.deepEqual(await list("--module", "unrelated"), ["a.test.mjs"]);
});

test("a change reaches importers, file readers, children and directory listings, including both sides of a rename", async t => {
  const { run, list, git, at } = suite(t, {
    [prefix + "imports.test.mjs"]: 'import "../helper.cjs"; ' + quiet,
    "Obsidian/orbit-board/helper.cjs": 'require("./nested.cjs");',
    "Obsidian/orbit-board/nested.cjs": "module.exports = 1;",
    [prefix + "reads.test.mjs"]: 'import { readFile } from "node:fs/promises"; await readFile(new URL("shared data/中文.txt", import.meta.url)); ' + quiet,
    [prefix + "shared data/中文.txt"]: "before",
    [prefix + "lists.test.mjs"]: 'import { readdirSync } from "node:fs"; readdirSync(new URL("items", import.meta.url)); ' + quiet,
    [prefix + "items/item"]: "x",
    [prefix + "child.test.cjs"]: 'require("node:child_process").execFileSync(process.execPath, [require.resolve("./child.cjs")]);',
    [prefix + "child.cjs"]: 'require("node:fs").readFileSync(__dirname + "/data");',
    [prefix + "data"]: "a",
    [prefix + "tool.test.cjs"]: 'require("node:child_process").execFileSync(process.execPath, [__dirname + "/tool.cjs"], { env: {} });',
    [prefix + "tool.cjs"]: "",
    [prefix + "all.test.cjs"]: 'require("node:fs").globSync("**/*", { cwd: __dirname + "/all" });',
    [prefix + "all/dir/item"]: "",
    [prefix + "unrelated.test.mjs"]: quiet,
  });
  await run();
  assert.deepEqual(await list("--module", "Obsidian/orbit-board/nested.cjs"), ["imports.test.mjs"]);
  assert.deepEqual(await list("--module", prefix + "shared data"), ["reads.test.mjs"]);
  assert.deepEqual(await list("--module", prefix + "data"), ["child.test.cjs"]);
  assert.deepEqual(await list("--module", prefix + "items"), ["lists.test.mjs"]);
  assert.deepEqual(await list("--module", prefix + "tool.cjs"), ["tool.test.cjs"]);
  assert.deepEqual(await list("--module", prefix + "all/dir"), ["all.test.cjs"]);
  writeFileSync(at("Obsidian/orbit-board/nested.cjs"), "module.exports = 2;");
  git("add", "-A");
  git("commit", "-qm", "change a transitive dependency");
  assert.deepEqual(await list("--changed"), ["imports.test.mjs"]);
  await run("--changed");
  assert.deepEqual(await list("--changed"), []);
  renameSync(at(prefix + "shared data/中文.txt"), at(prefix + "items/renamed"));
  git("add", "-A");
  writeFileSync(at(prefix + "new.test.mjs"), quiet);
  writeFileSync(at(prefix + "data"), "b");
  assert.deepEqual(await list("--changed", "HEAD~1"), ["child.test.cjs", "imports.test.mjs", "lists.test.mjs", "new.test.mjs", "reads.test.mjs"]);
  await assert.rejects(run("--changed", "no-such-revision"));
});

test("clean budget probe environments still record bundle and render inputs on a warm run", async t => {
  const helper = new URL("./helpers/budgets.mjs", import.meta.url).href;
  const setup = `import { test } from "node:test";
    import assert from "node:assert/strict";
    import { probeCounters, probeRender } from ${JSON.stringify(helper)};
    process.env.NODE_OPTIONS = "--not-a-probe-option";
    const options = { obsidianRoot: process.cwd() };`;
  const plugin = "Obsidian/orbit-board/src/plugin.js";
  const fixture = prefix + "helpers/board-test-env.cjs";
  const { run, list, at } = suite(t, {
    [prefix + "counters.test.mjs"]: setup + 'test("load", async () => assert.equal((await probeCounters("orbit-board", options)).onload.state, "resolved"));',
    [prefix + "render.test.mjs"]: setup + 'test("render", () => assert.rejects(probeRender("board", options), /board fixture reached/));',
    [prefix + "unrelated.test.mjs"]: quiet,
    "Obsidian/orbit-board/manifest.json": '{"id":"orbit-board","name":"test"}',
    "Obsidian/orbit-board/main.js": "module.exports = class { load() {} unload() {} };",
    [plugin]: "module.exports = 1;",
    [fixture]: 'exports.createBoardFixture = () => { throw new Error("board fixture reached"); };',
  });
  await run();
  assert.deepEqual(await list("--changed"), []);
  writeFileSync(at(plugin), "module.exports = 2;");
  assert.deepEqual(await list("--changed"), ["counters.test.mjs"]);
  writeFileSync(at(fixture), "");
  assert.deepEqual(await list("--changed"), ["counters.test.mjs", "render.test.mjs"]);
});

test("alone gives each file an empty working and temporary folder, removes both, and reports the slowest files", async t => {
  const file = `import { test } from "node:test";
    import { writeFileSync } from "node:fs";
    import { tmpdir } from "node:os";
    test("own folder", () => {
      writeFileSync("mine", "mine", { flag: "wx" });
      writeFileSync(new URL(import.meta.url + ".result"), JSON.stringify([process.pid, process.cwd(), tmpdir()]));
    });`;
  const names = ["a.test.mjs", "b.test.mjs"];
  const { run, at } = suite(t, Object.fromEntries(names.map(name => [prefix + name, file])));
  const output = await run("--alone", "--slowest", "1");
  const results = names.map(name => JSON.parse(readFileSync(at(prefix + name + ".result"), "utf8")));
  for (const i of [0, 1, 2]) assert.notEqual(results[0][i], results[1][i]);
  for (const [, cwd, tmp] of results) assert.ok(!existsSync(cwd) && !existsSync(tmp));
  assert.equal(output.match(/\d+ ms\s+orbit-board\/test\//g)?.length, 1);
});

test("the same shuffle seed replays the order of files and of tests inside them", { skip: !process.allowedNodeEnvironmentFlags.has("--test-random-seed") }, async t => {
  const file = `import { test } from "node:test";
    import { appendFileSync } from "node:fs";
    for (let i = 0; i < 8; i++) test(String(i), () => appendFileSync(new URL("order", import.meta.url), import.meta.url.split("/").at(-1)[0] + i + " "));`;
  const { run, at } = suite(t, Object.fromEntries([..."abcdef"].map(name => [prefix + name + ".test.mjs", file])));
  const order = async seed => {
    const log = at(prefix + "order");
    writeFileSync(log, "");
    const output = await run("--shuffle", seed, "--test-concurrency=1");
    assert.match(output, new RegExp("--shuffle " + seed));
    return readFileSync(log, "utf8").trim().split(" ");
  };
  const a = await order("42"), b = await order("73");
  assert.deepEqual(await order("42"), a);
  assert.equal(new Set(a).size, 48);
  assert.notDeepEqual(a.map(entry => entry[0]), b.map(entry => entry[0]));
  assert.notDeepEqual(a.map(entry => entry[1]), b.map(entry => entry[1]));
});

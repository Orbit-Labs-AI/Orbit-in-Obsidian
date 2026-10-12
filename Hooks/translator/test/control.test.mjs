import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { configure } from "../control.mjs";
import { appendRecord, CONTRACT, createHistory, readRecords } from "../shared/history.mjs";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "translation-controls-"));
  const old = process.env.TRANSLATOR_CONFIG, disabled = process.env.TRANSLATOR_DISABLE;
  const path = join(dir, "config.json");
  process.env.TRANSLATOR_CONFIG = path;
  delete process.env.TRANSLATOR_DISABLE;
  t.after(() => {
    if (old === undefined) delete process.env.TRANSLATOR_CONFIG; else process.env.TRANSLATOR_CONFIG = old;
    if (disabled === undefined) delete process.env.TRANSLATOR_DISABLE; else process.env.TRANSLATOR_DISABLE = disabled;
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, path };
}

test("global command changes every feature independently, preserves permissions/unknown fields, and makes status read-only", (t) => {
  const { path } = fixture(t);
  writeFileSync(path, '{"custom":"preserve","provider":"test","model":"fast"}\n', { mode: 0o640 });
  for (const [feature, field] of Object.entries({ input: "enabled", instruction: "appendLanguageInstruction", output: "outputEnabled", cache: "cacheEnabled" })) {
    configure([feature, "on"]);
    assert.equal(JSON.parse(readFileSync(path))[field], true);
    configure([feature, "off"]);
    assert.equal(JSON.parse(readFileSync(path))[field], false);
    configure([feature]);
    assert.equal(JSON.parse(readFileSync(path))[field], true);
    configure([feature, "toggle"]);
    assert.equal(JSON.parse(readFileSync(path))[field], false);
    const before = readFileSync(path, "utf8");
    configure([feature, "status"]); configure(["status"]); configure([]);
    assert.equal(readFileSync(path, "utf8"), before);
  }
  assert.equal(JSON.parse(readFileSync(path)).custom, "preserve");
  assert.equal(statSync(path).mode & 0o777, 0o640);
});

test("global command rejects malformed arguments without modifying config", (t) => {
  const { path } = fixture(t);
  writeFileSync(path, '{}\n');
  for (const args of [["unknown"], ["status", "on"], ["input", "bad"], ["input", "on", "extra"]]) assert.throws(() => configure(args));
  assert.equal(readFileSync(path, "utf8"), '{}\n');
});

test("global command refuses invalid config without changing bytes or leaking a lock", (t) => {
  const { dir, path } = fixture(t);
  for (const bytes of ["{broken", "[]", "null", '{"enabled":"yes"}', '{"provider":"unpaired"}']) {
    writeFileSync(path, bytes, { mode: 0o640 });
    assert.throws(() => configure(["instruction", "on"]));
    assert.equal(readFileSync(path, "utf8"), bytes);
    assert.equal(statSync(path).mode & 0o777, 0o640);
    assert.deepEqual(readdirSync(dir), ["config.json"]);
  }
});

test("global command preserves relative config symlinks and shared directory aliases", (t) => {
  const { dir, path } = fixture(t);
  mkdirSync(join(dir, "dotfiles"));
  const target = join(dir, "dotfiles/translation.json");
  writeFileSync(target, '{"custom":"keep"}\n', { mode: 0o640 });
  symlinkSync("dotfiles/translation.json", path);
  symlinkSync("dotfiles", join(dir, "shared"));
  configure(["instruction", "on"]);
  process.env.TRANSLATOR_CONFIG = join(dir, "shared/translation.json");
  configure(["output", "on"]);
  assert.equal(lstatSync(path).isSymbolicLink(), true);
  assert.equal(readlinkSync(path), "dotfiles/translation.json");
  assert.deepEqual(JSON.parse(readFileSync(target)), { custom: "keep", appendLanguageInstruction: true, outputEnabled: true });
  assert.equal(statSync(target).mode & 0o777, 0o640);
});

for (const aliases of [false, true]) for (const actions of [[["instruction", "on"], ["output", "on"]], [["instruction", "toggle"], ["instruction", "toggle"]]]) {
  test(`overlapping processes serialize ${JSON.stringify(actions)} via ${aliases ? "config aliases" : "the same path"}`, { timeout: 15000 }, async (t) => {
    const { dir, path } = fixture(t);
    const alias = join(dir, "alias.json"), ready = join(dir, "ready"), gate = join(dir, "gate"), contender = join(dir, "contender");
    writeFileSync(path, '{"custom":"keep","appendLanguageInstruction":false}\n', { mode: 0o640 });
    symlinkSync("config.json", alias);
    // Pause A after its read/temporary write. B must either encounter the lock
    // or reach its own write before A is released: no timing-based race lottery.
    const script = `
      import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      import { fileURLToPath } from "node:url";
      const write = fs.writeFileSync, mkdir = fs.mkdirSync;
      const pause = new Int32Array(new SharedArrayBuffer(4));
      fs.writeFileSync = (path, ...args) => {
        const result = write(path, ...args);
        if (String(path).endsWith(".tmp")) {
          if (process.env.ROLE === "A") {
            write(process.env.READY, "ready");
            const deadline = Date.now() + 10000;
            while (!fs.existsSync(process.env.GATE)) {
              if (Date.now() > deadline) throw new Error("Barrier timed out");
              Atomics.wait(pause, 0, 0, 10);
            }
          } else if (!fs.existsSync(process.env.CONTENDER)) write(process.env.CONTENDER, "writing");
        }
        return result;
      };
      fs.mkdirSync = (path, ...args) => {
        try { return mkdir(path, ...args); }
        catch (error) {
          if (error.code === "EEXIST" && process.env.ROLE === "B" && String(path).endsWith(".lock")) write(process.env.CONTENDER, "waiting");
          throw error;
        }
      };
      syncBuiltinESMExports();
      const entry = ${JSON.stringify(new URL("../control.mjs", import.meta.url).href)};
      process.argv = [process.execPath, fileURLToPath(entry), ...JSON.parse(process.env.ACTION)];
      await import(entry);
    `;
    const launch = (role, config, action) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
        env: { ...process.env, TRANSLATOR_CONFIG: config, ROLE: role, ACTION: JSON.stringify(action), READY: ready, GATE: gate, CONTENDER: contender },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stderr = "";
      child.stderr.on("data", (data) => { stderr += data; });
      t.after(() => { if (child.exitCode === null) child.kill("SIGKILL"); });
      return new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (status, signal) => resolve({ status, signal, stderr }));
      });
    };
    const waitFor = async (marker) => {
      const deadline = Date.now() + 10000;
      while (!existsSync(marker)) {
        assert.ok(Date.now() < deadline, `Timed out waiting for ${marker}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    const first = launch("A", aliases ? alias : path, actions[0]);
    await waitFor(ready);
    const second = launch("B", path, actions[1]);
    try { await waitFor(contender); } finally { writeFileSync(gate, "release"); }
    for (const result of await Promise.all([first, second])) assert.equal(result.status, 0, result.stderr);
    const config = JSON.parse(readFileSync(path));
    assert.equal(config.custom, "keep");
    assert.equal(config.appendLanguageInstruction, actions[1][0] === "instruction" ? false : true);
    if (actions[1][0] === "output") assert.equal(config.outputEnabled, true);
    assert.equal(lstatSync(alias).isSymbolicLink(), true);
    assert.equal(statSync(path).mode & 0o777, 0o640);
    assert.equal(readFileSync(contender, "utf8"), "waiting", "The contender observed the interprocess lock");
  });
}

test("control module can be imported from stdin without running its main", (t) => {
  const { path } = fixture(t);
  const result = spawnSync(process.execPath, ["--input-type=module", "-"], {
    input: `await import(${JSON.stringify(new URL("../control.mjs", import.meta.url).href)});`,
    encoding: "utf8", timeout: 10000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
  assert.equal(existsSync(path), false);
});

test("cache keeps the first literal-safe translation even with residual Chinese, but replaces lost literals", (t) => {
  const { dir } = fixture(t), path = join(dir, "history/input.jsonl");
  const store = createHistory(path);
  const original = "请检查 报告.md 和 ./资料/说明.md，再比较 报告.md";
  const first = "Please 检查 报告.md and ./资料/说明.md, then compare 报告.md";
  store.put({ status: "translated", original, translated: first });
  store.put({ status: "translated", original, translated: first.replace("Please 检查", "Please inspect") });
  assert.equal(createHistory(path).get(original).translated, first, "Language differences alone do not replace a reusable entry");
  assert.equal(readRecords(path).length, 1);

  const other = "请再检查 报告.md 和 报告.md";
  store.put({ status: "translated", original: other, translated: "Inspect 报告.md" });
  store.put({ status: "translated", original: other, translated: "再检查 报告.md and 报告.md" });
  assert.equal(createHistory(path).get(other).translated, "再检查 报告.md and 报告.md", "Literal occurrence loss does require replacement");
  assert.equal(readRecords(path).length, 3, "Old records are retained rather than rewritten");
});

test("cache rejects incompatible, failed and empty entries but never language-reviews unchanged completions", (t) => {
  const { dir } = fixture(t), path = join(dir, "history/input.jsonl");
  const store = createHistory(path);
  for (const data of [
    { original: "输入", translated: "Input", status: "failed" },
    { original: "输入", translated: "", status: "translated" },
    { original: "输入", translated: "Input", status: "translated", contract: "obsolete" },
  ]) store.put(data);
  assert.equal(store.get("输入"), undefined);
  appendRecord(path, { status: "translated", original: "有效", translated: "Valid", contract: CONTRACT });
  writeFileSync(path, '\n{"torn"', { flag: "a" });
  appendRecord(path, { status: "translated", original: "后来", translated: "Later", contract: CONTRACT });
  assert.equal(readRecords(path).length, 2);
  assert.equal(store.get("有效").translated, "Valid");
  assert.equal(store.get("后来").translated, "Later");
  store.put({ original: "输入", translated: "输入", status: "translated" });
  assert.equal(createHistory(path).get("输入").translated, "输入", "A completed echo is cached without a semantic review");
});

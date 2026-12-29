import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { DEFAULT_MEMORY_LIMIT_MB, GUARD_EXIT_SIGNAL, MEMORY_LIMIT_VARIABLE, WATCH_EVERY_MS, memoryLimitMb } from "../process-guard.mjs";

const GUARD = pathToFileURL(path.resolve(import.meta.dirname, "../process-guard.mjs")).href;
const PLANTED_LIMIT_MB = 260;
const PLANTED_CEILING_MB = 900;
const STARTS_WITHIN_MS = 30_000;
const ENDS_WITHIN_MS = 15_000;
const STILL_MS = 400;
const STANDS_STILL = `guardProcess({ stillMs: ${STILL_MS} });`;

function planted(t, body, setup = "guardProcess();") {
  const folder = mkdtempSync(path.join(os.tmpdir(), "orbit-process-guard-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, "planted.test.mjs");
  writeFileSync(file, `import { describe, it } from "node:test";\nimport { guardProcess } from ${JSON.stringify(GUARD)};\n${setup}\n${body}\n`);
  return file;
}

const environment = extra => {
  const { NODE_TEST_CONTEXT: _context, NODE_OPTIONS: _options, ...inherited } = process.env;
  return { ...inherited, ...extra };
};

async function run(file, env = {}) {
  const child = spawn(process.execPath, [file], { env: environment(env), stdio: ["ignore", "pipe", "pipe"], timeout: ENDS_WITHIN_MS, killSignal: "SIGKILL" });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { output += chunk; });
  const [code, signal] = await new Promise(resolve => child.on("close", (...ending) => resolve(ending)));
  return { code, signal, output };
}

const alive = pid => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("the guard of a test process", () => {
  it("ends a process that grows without end inside one synchronous step, and names the file and the test", async t => {
    const file = planted(t, `describe("the inbox", () => { it("compares two documents", () => {
      const kept = [];
      const pause = new Int32Array(new SharedArrayBuffer(4));
      while (kept.length * 4 < ${PLANTED_CEILING_MB}) {
        kept.push(new Int32Array(1024 * 1024).fill(kept.length + 1));
        Atomics.wait(pause, 0, 0, 3);
      }
      console.log("nobody stopped it at", kept.length * 4, "MB");
    }); });`);
    const { signal, output } = await run(file, { [MEMORY_LIMIT_VARIABLE]: String(PLANTED_LIMIT_MB) });
    assert.equal(signal, GUARD_EXIT_SIGNAL, output);
    assert.match(output, /The process guard ended .*planted\.test\.mjs: it used \d+ MB, more than the 260 MB a test process may use, while the test "the inbox > compares two documents" ran\./);
    assert.doesNotMatch(output, /nobody stopped it/);
  });

  it("lets an ordinary file end by itself and does not keep it waiting", async t => {
    const file = planted(t, "it(\"is quick\", () => {});", `
      import { mock } from "node:test";
      import { Worker } from "node:worker_threads";
      const unref = mock.method(Worker.prototype, "unref");
      const watcher = guardProcess();
      if (!unref.mock.calls.some(call => call.this === watcher)) {
        watcher.unref();
        throw new Error("the watcher keeps the process running");
      }
    `);
    const { code, signal, output } = await run(file);
    assert.deepEqual([code, signal], [0, null], output);
    assert.doesNotMatch(output, /process guard/);
  });

  it("ends a process whose parent is gone, as after an alarm that killed only the outer one", { skip: process.platform === "win32" }, async t => {
    const file = planted(t, "it(\"waits for an hour\", async () => { (await import(\"node:fs\")).writeFileSync(import.meta.filename + \".runs\", \"\"); await new Promise(resolve => setTimeout(resolve, 3_600_000)); });");
    const outer = spawn(process.execPath, ["-e", `
      const child = require("node:child_process").spawn(process.execPath, [${JSON.stringify(file)}], { stdio: "ignore" });
      console.log(child.pid);
      setInterval(() => {}, 1000);
    `], { env: environment(), stdio: ["ignore", "pipe", "inherit"] });
    const inner = Number(await new Promise(resolve => outer.stdout.once("data", chunk => resolve(String(chunk).trim()))));
    t.after(() => { for (const pid of [outer.pid, inner]) if (alive(pid)) process.kill(pid, "SIGKILL"); });
    for (let waited = 0; !existsSync(`${file}.runs`) && waited < STARTS_WITHIN_MS; waited += 50) await delay(50);
    await delay(3 * WATCH_EVERY_MS);
    assert.ok(alive(inner), "it runs while its parent lives");
    outer.kill("SIGKILL");
    for (let waited = 0; alive(inner) && waited < ENDS_WITHIN_MS; waited += 100) await delay(100);
    assert.ok(!alive(inner), "the inner process went on after its parent was gone");
  });

  it("ends a process that one step blocks, and names the test although nothing else could speak any more", async t => {
    const file = planted(t, 'describe("the graph", () => { it("is quick", () => {}); it("turns in circles", () => { for (;;); }); });', STANDS_STILL);
    const { signal, output } = await run(file);
    assert.equal(signal, GUARD_EXIT_SIGNAL, output);
    assert.match(output, /The process guard ended .*planted\.test\.mjs: nothing has moved for 0\.4 s while the test "the graph > turns in circles" ran\./);
  });

  it("ends a process that something keeps alive after its last test, and says what", async t => {
    const file = planted(t, 'import { createServer } from "node:net"; createServer().listen(0, "127.0.0.1"); it("is quick", () => {});', STANDS_STILL);
    const { signal, output } = await run(file);
    assert.equal(signal, GUARD_EXIT_SIGNAL, output);
    assert.match(output, /The process guard ended .*planted\.test\.mjs: nothing has moved for 0\.4 s, still open: .*TCPServerWrap.* outside every test\./);
  });

  it("leaves a file alone in which one short test follows another for longer than the limit", async t => {
    const file = planted(t, `for (let n = 0; n < 8; n++) it("part " + n, () => new Promise(done => setTimeout(done, ${STILL_MS / 4})));`, STANDS_STILL);
    const { code, signal, output } = await run(file);
    assert.deepEqual([code, signal], [0, null], output);
  });

  it("allows 1.5 GB unless the environment says otherwise", () => {
    assert.equal(memoryLimitMb({}), DEFAULT_MEMORY_LIMIT_MB);
    assert.equal(memoryLimitMb({ [MEMORY_LIMIT_VARIABLE]: "300" }), 300);
    assert.equal(memoryLimitMb({ [MEMORY_LIMIT_VARIABLE]: "none" }), DEFAULT_MEMORY_LIMIT_MB);
    assert.equal(DEFAULT_MEMORY_LIMIT_MB, 1536);
  });
});

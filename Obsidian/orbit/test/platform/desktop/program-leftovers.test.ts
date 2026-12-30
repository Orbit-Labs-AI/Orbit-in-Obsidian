import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createDesktopProcesses } from "../../../src/platform/desktop/processes.ts";

const script = join(import.meta.dirname, "program.mjs"), skip = process.platform === "win32";
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
async function gone(pid: number): Promise<boolean> {
  for (const end = Date.now() + 5000; alive(pid) && Date.now() < end;) await wait(10);
  return !alive(pid);
}
const temporary = (t: TestContext): string => {
  const state = realpathSync(mkdtempSync(join(tmpdir(), "orbit-leftovers-")));
  t.after(() => rmSync(state, { recursive: true, force: true }));
  return state;
};

test("a program left behind by a crash is ended at the next start by the number and start time Orbit wrote down, and its folder goes", { skip, tags: ["agent.programs"] }, async t => {
  const state = temporary(t), life = new AbortController(), first = createDesktopProcesses({ signal: life.signal, state });
  t.after(() => first.dispose());
  const fixture = join(state, "hang.mjs");
  writeFileSync(fixture, "process.stdout.write(String(process.pid)); setInterval(() => {}, 1000);\n");
  const handle = first.service.open({ program: process.execPath, args: [fixture] }, life.signal);
  const it = handle.out[Symbol.asyncIterator]();
  const pid = Number(new TextDecoder().decode((await it.next()).value));
  assert.ok(Number.isInteger(pid) && pid > 0 && alive(pid));
  const folder = await handle.folder;
  assert.ok(folder && existsSync(folder));
  const recorded = JSON.parse(readFileSync(join(state, "processes.json"), "utf8")) as { pid: number; start?: string; folder?: string }[];
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0]!.pid, pid);
  assert.match(recorded[0]!.start ?? "", /\d{4}/);
  assert.equal(recorded[0]!.folder, folder);

  const secondLife = new AbortController(), second = createDesktopProcesses({ signal: secondLife.signal, state });
  t.after(() => second.dispose());
  await second.reaped;
  assert.ok(await gone(pid), "the program of the crashed session is ended at the next start");
  assert.equal(existsSync(folder), false, "its own folder goes with it");
  assert.equal(existsSync(join(state, "processes.json")), false, "the record of a reaped program is gone");

  const clean = first.service.open({ program: process.execPath, args: [script, "pipe"] }, life.signal);
  await clean.closeInput?.();
  assert.equal(await clean.ended, 0);
  assert.equal(existsSync(join(state, "processes.json")), false, "a program that ends cleanly leaves no record");
});

test("a process whose record cannot be tied to it is left running and Orbit says so", { skip, tags: ["agent.programs"] }, async t => {
  const state = temporary(t);
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  t.after(() => { try { other.kill("SIGKILL"); } catch { return; } });
  const pid = other.pid!;
  writeFileSync(join(state, "processes.json"), JSON.stringify([{ pid, start: "Thu Jan 1 00:00:00 1970" }]));
  const told: { en: string; zh: string }[] = [], life = new AbortController();
  const host = createDesktopProcesses({ signal: life.signal, state, told: words => told.push(words) });
  t.after(() => host.dispose());
  await host.reaped;
  assert.equal(alive(pid), true, "another process that took the number is left alone");
  assert.equal(told.length, 1);
  assert.match(told[0]!.en, new RegExp(String(pid)));
  assert.match(told[0]!.zh, new RegExp(String(pid)));
  assert.equal(existsSync(join(state, "processes.json")), false);
});

test("its own folder in the command line identifies a recorded program when no start time was written", { skip, tags: ["agent.programs"] }, async t => {
  const state = temporary(t), folder = "/var/tmp/orbit-program-unique-1234";
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", folder], { stdio: "ignore" });
  t.after(() => { try { other.kill("SIGKILL"); } catch { /* already gone */ } });
  const pid = other.pid!;
  writeFileSync(join(state, "processes.json"), JSON.stringify([{ pid, folder }]));
  const told: { en: string; zh: string }[] = [], life = new AbortController();
  const host = createDesktopProcesses({ signal: life.signal, state, told: words => told.push(words) });
  t.after(() => host.dispose());
  await host.reaped;
  assert.ok(await gone(pid));
  assert.equal(told.length, 0);
});

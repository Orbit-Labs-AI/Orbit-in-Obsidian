import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createDesktopProcesses } from "../../../src/platform/desktop/processes.ts";

const skip = process.platform === "win32", env = { ...process.env, LC_ALL: "C", LANG: "C", TZ: "UTC" };
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
async function gone(pid: number): Promise<boolean> {
  for (const end = Date.now() + 5000; alive(pid) && Date.now() < end;) await wait(10);
  return !alive(pid);
}
const startOf = (pid: number): string => execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env }).trim().replace(/\s+/g, " ");
const temp = (t: TestContext): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "orbit-leftovers-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const folder = (t: TestContext): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "orbit-program-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
async function deadOwner(): Promise<{ pid: number; start: string }> {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  const pid = child.pid!, start = startOf(pid);
  child.kill("SIGKILL");
  await new Promise(done => child.once("exit", done));
  return { pid, start };
}
function hang(cwd: string): { pid: number; child: ReturnType<typeof spawn> } {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { cwd, stdio: "ignore", detached: true });
  return { pid: child.pid!, child };
}

test("a program left behind by a crash is ended at the next start only when its owner is dead, its start time and its folder both match, and its folder goes", { skip, tags: ["agent.programs"] }, async t => {
  const state = temp(t), dir = folder(t), { pid, child } = hang(dir);
  t.after(() => { try { child.kill("SIGKILL"); } catch { return; } });
  const owner = await deadOwner();
  writeFileSync(join(state, "processes.json"), JSON.stringify([{ pid, start: startOf(pid), folder: dir, owner }]));
  const life = new AbortController(), host = createDesktopProcesses({ signal: life.signal, state });
  t.after(() => host.dispose());
  await host.reap();
  assert.ok(await gone(pid), "the program of the crashed session is ended at the next start");
  assert.equal(alive(pid), false);
  assert.equal(existsSync(join(state, "processes.json")), false, "the record of a reaped program is gone");
});

test("a process whose Obsidian is still alive is left running and Orbit says so, and one that ends cleanly leaves no record", { skip, tags: ["agent.programs"] }, async t => {
  const state = temp(t), dir = folder(t), { pid, child } = hang(dir);
  t.after(() => { try { child.kill("SIGKILL"); } catch { return; } });
  writeFileSync(join(state, "processes.json"), JSON.stringify([{ pid, start: startOf(pid), folder: dir, owner: { pid: process.pid, start: startOf(process.pid) } }]));
  const told: { en: string; zh: string }[] = [], life = new AbortController();
  const host = createDesktopProcesses({ signal: life.signal, state, told: words => told.push(words) });
  t.after(() => host.dispose());
  await host.reap();
  assert.equal(alive(pid), true, "a living Obsidian's child is not touched");
  assert.equal(told.length, 1);
  assert.match(told[0]!.en, new RegExp(String(pid)));
  assert.match(told[0]!.zh, new RegExp(String(pid)));
});

test("a record whose start time or folder does not match is left alone and said so, and an improper folder is thrown away", { skip, tags: ["agent.programs"] }, async t => {
  const state = temp(t), dir = folder(t), { pid, child } = hang(dir);
  t.after(() => { try { child.kill("SIGKILL"); } catch { return; } });
  const owner = await deadOwner();
  writeFileSync(join(state, "processes.json"), JSON.stringify([{ pid, start: "Thu Jan 1 00:00:00 1970", folder: dir, owner }]));
  const told: { en: string; zh: string }[] = [], life = new AbortController();
  const host = createDesktopProcesses({ signal: life.signal, state, told: words => told.push(words) });
  t.after(() => host.dispose());
  await host.reap();
  assert.equal(alive(pid), true, "a different start time is not taken for the same process");
  assert.equal(told.length, 1);
  writeFileSync(join(state, "processes.json"), JSON.stringify([{ pid, start: startOf(pid), folder: "/tmp", owner }]));
  const second = createDesktopProcesses({ signal: new AbortController().signal, state, told: words => told.push(words) });
  t.after(() => second.dispose());
  await second.reap();
  assert.equal(alive(pid), true, "a folder that is not Orbit's own is never used");
  assert.equal(told.length, 1, "an improper record is thrown away without a word");
});

test("a clean end removes the record of a program", { skip, tags: ["agent.programs"] }, async t => {
  const state = temp(t), script = join(import.meta.dirname, "program.mjs"), life = new AbortController();
  const host = createDesktopProcesses({ signal: life.signal, state });
  t.after(() => host.dispose());
  const handle = host.service.open({ program: process.execPath, args: [script, "pipe"] }, life.signal);
  for (const end = Date.now() + 2000; !existsSync(join(state, "processes.json")) && Date.now() < end;) await wait(10);
  assert.equal(JSON.parse(readFileSync(join(state, "processes.json"), "utf8")).length, 1);
  await handle.closeInput?.();
  assert.equal(await handle.ended, 0);
  await wait(50);
  assert.equal(existsSync(join(state, "processes.json")), false);
});

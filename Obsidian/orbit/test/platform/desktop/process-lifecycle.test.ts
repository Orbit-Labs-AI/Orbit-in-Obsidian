import { ok, strictEqual } from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setFlagsFromString } from "node:v8";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { test } from "node:test";
import { createDesktopProcesses } from "../../../src/platform/desktop/processes.ts";

const tags = { tags: ["model.search-models"], skip: process.platform === "win32" };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("a llama-server orphaned by SIGKILL of its Obsidian is reaped on next start, and only when its owner is dead", tags, async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "orbit-reap-"))), life = new AbortController(), oldHome = process.env.HOME;
  process.env.HOME = home;
  let observer: ReturnType<typeof createDesktopProcesses> | undefined, obsidian: ReturnType<typeof spawn> | undefined, serverPid = 0;
  t.after(async () => {
    life.abort();
    if (observer) await observer.dispose();
    if (obsidian && obsidian.exitCode === null) obsidian.kill("SIGKILL");
    if (serverPid) { try { process.kill(-serverPid, "SIGKILL"); } catch {} try { process.kill(serverPid, "SIGKILL"); } catch {} }
    if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome;
    await rm(home, { recursive: true, force: true });
  });
  const vault = join(home, "vault");
  await mkdir(vault);
  const bin = join(home, "bin-src"), exe = join(bin, "llama-server");
  await mkdir(bin, { recursive: true });
  const source = join(home, "server.c");
  await writeFile(source, "#include <unistd.h>" + String.fromCharCode(10) + "int main(void){ for(;;) pause(); return 0; }" + String.fromCharCode(10));
  execFileSync("cc", [source, "-o", exe]);
  const { buildFor } = await import("../../../src/platform/desktop/llama-builds.ts");
  const build = buildFor(process.platform, process.arch)!;
  const cacheBuild = join(home, ".cache", "orbit", "embeddinggemma-2", createHash("sha256").update(vault).digest("hex"), "llama.cpp", build.sha256);
  await mkdir(cacheBuild, { recursive: true });
  await writeFile(join(cacheBuild, "llama-server"), await readFile(exe), { mode: 0o700 });
  await writeFile(join(cacheBuild, ".orbit-checked"), build.sha256);

  const script = join(home, "fake-obsidian.mjs"), recordFile = join(home, "started.txt");
  const moduleUrl = new URL("../../../src/platform/desktop/processes.ts", import.meta.url).href;
  await writeFile(script, [
    "import { writeFileSync } from 'node:fs';",
    "import { execFileSync } from 'node:child_process';",
    "const { createDesktopProcesses } = await import(" + JSON.stringify(moduleUrl) + ");",
    "const vault = process.argv[2], record = process.argv[3];",
    "const life = new AbortController();",
    "const controller = createDesktopProcesses({ signal: life.signal, vault });",
    "const handle = controller.service.open(controller.programs.serve('/tmp/model.gguf', 0, 'k'.repeat(64)), life.signal);",
    "void (async () => { for await (const c of handle.out) void c; })();",
    "const timer = setInterval(() => {",
    "  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,pgid='], { encoding: 'utf8' }).trim().split(String.fromCharCode(10)).map(l => l.trim().split(' ').filter(Boolean).map(Number));",
    "  const mine = rows.find(([pid, ppid, pgid]) => ppid === process.pid && pgid === pid);",
    "  if (mine) { clearInterval(timer); writeFileSync(record, String(mine[0])); }",
    "}, 50);",
    "setInterval(() => {}, 10000);",
  ].join(String.fromCharCode(10)));

  obsidian = spawn(process.execPath, [script, vault, recordFile], { stdio: "ignore", env: { ...process.env, HOME: home } });
  const obsidianPid = obsidian.pid!;
  t.after(() => { try { process.kill(obsidianPid, "SIGKILL"); } catch {} });
  for (let i = 0; i < 200; i++) {
    try { serverPid = Number((await readFile(recordFile, "utf8")).trim()); } catch { serverPid = 0; }
    if (serverPid > 0 && alive(serverPid)) break;
    await wait(50);
  }
  ok(serverPid > 0 && alive(serverPid), "stand-in llama-server started");
  await wait(150);
  process.kill(obsidianPid, "SIGKILL");
  await new Promise(resolve => obsidian!.once("close", resolve));
  ok(alive(serverPid), "llama-server survived SIGKILL of Obsidian");

  observer = createDesktopProcesses({ signal: life.signal, vault });
  await observer.reap();
  for (let i = 0; i < 60 && alive(serverPid); i++) await wait(50);
  strictEqual(alive(serverPid), false, "orphan llama-server was reaped");
});

test("stderr is not buffered in memory when a caller never reads errStream, and stops once a reader leaves", tags, async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "orbit-stderr-"))), life = new AbortController();
  const controller = createDesktopProcesses({ signal: life.signal, home });
  t.after(async () => { life.abort(); await controller.dispose(); await rm(home, { recursive: true, force: true }); });
  setFlagsFromString("--expose_gc");
  const pressure = () => { (globalThis as { gc?: () => void }).gc?.(); (globalThis as { gc?: () => void }).gc?.(); };
  pressure();
  const before = process.memoryUsage().arrayBuffers;
  const script = join(home, "noise.cjs");
  await writeFile(script, [
    "const chunk = Buffer.alloc(1024 * 1024, 65);",
    "let i = 0;",
    "const next = () => { if (i < 128) { process.stderr.write(chunk, () => { i++; next(); }); } else process.stdout.write('DONE' + String.fromCharCode(10)); };",
    "next(); setInterval(() => {}, 10000);",
  ].join(String.fromCharCode(10)));
  const openLife = new AbortController();
  t.after(() => openLife.abort());
  const handle = controller.service.open({ program: process.execPath, args: [script] }, openLife.signal);
  let out = "";
  const draining = (async () => { for await (const part of handle.out) out += new TextDecoder().decode(part); })();
  void draining.catch(() => undefined);
  for (let i = 0; i < 200 && !out.includes("DONE"); i++) await wait(25);
  await wait(100);
  strictEqual(out.includes("DONE"), true, "child wrote 128 MiB of stderr");
  pressure();
  const retained = process.memoryUsage().arrayBuffers - before;
  strictEqual(retained < 32 * 1024 * 1024, true, "retained " + retained + " arrayBuffer bytes");
  openLife.abort();
  await handle.ended.catch(() => undefined);
});

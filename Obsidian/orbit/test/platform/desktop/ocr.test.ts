import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ProcessOpenCommand, Processes } from "../../../src/contracts/services.ts";
import { Refusal } from "../../../src/kernel/index.ts";
import * as programModule from "../../../src/platform/desktop/program.ts";
import { entry } from "../../../src/platform/desktop/program.ts";

const loadDesktopOcr = () => import("../../../src/platform/desktop/ocr.ts");
const forbidden = (error: unknown) => error instanceof Refusal && error.code === "forbidden";

const pngBytes = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 0, 255, 128, 1);

test("program.ts admits only the exact macOS OCR call with its fixed script and our file of bytes", async t => {
  const OcrPrograms = programModule.OcrPrograms;
  assert.equal(typeof OcrPrograms, "function", "OcrPrograms is provided");
  const life = new AbortController(), vault = await mkdtemp(join(tmpdir(), "orbit-ocr-vault-"));
  t.after(async () => { life.abort(); await rm(vault, { recursive: true, force: true }); });
  const vaultReal = await realpath(vault);
  const ocr = new OcrPrograms(life.signal, "darwin");
  const cmd = ocr.command(pngBytes);

  assert.equal(cmd.program, "osascript");
  assert.equal(cmd.args.length, 5);
  assert.deepEqual(cmd.args.slice(0, 3), ["-l", "JavaScript", "-e"]);
  assert.equal(cmd.args[4], "input.png");
  assert.ok(!cmd.args[3]!.includes(vaultReal) && !cmd.args[3]!.includes("input.png"), "script text embeds no path at all");
  assert.deepEqual(Object.keys(cmd.files ?? {}), ["input.png"]);
  assert.deepEqual((cmd.files as Record<string, Uint8Array>)["input.png"], pngBytes);

  const start = await entry(cmd, vaultReal, "open", undefined, undefined, ocr);
  assert.equal(start.at, "/usr/bin/osascript");
  assert.deepEqual(start.args, cmd.args);
  assert.equal(start.env.PATH, process.env.PATH);
  assert.equal(start.env["LD_PRELOAD"], undefined);

  await assert.rejects(entry(cmd, vaultReal, "open", undefined, undefined, ocr), forbidden, "one command handle cannot be replayed");

  for (const change of [
    (c: ProcessOpenCommand): ProcessOpenCommand => ({ ...c, args: [...c.args.slice(0, 4), "/etc/passwd"] }),
    (c: ProcessOpenCommand): ProcessOpenCommand => ({ ...c, args: [c.args[0]!, c.args[1]!, c.args[2]!, c.args[3]! + " ", c.args[4]!] }),
    (c: ProcessOpenCommand): ProcessOpenCommand => ({ ...c, args: [...c.args, "--extra"] }),
    (c: ProcessOpenCommand): ProcessOpenCommand => ({ ...c, program: "sh" }),
    (c: ProcessOpenCommand): ProcessOpenCommand => ({ ...c, program: "/usr/bin/osascript" }),
    (c: ProcessOpenCommand): ProcessOpenCommand => ({ ...c, cwd: vaultReal }),
    (c: ProcessOpenCommand): ProcessOpenCommand => ({ ...c, env: {} }),
  ]) {
    const fresh = ocr.command(pngBytes);
    await assert.rejects(entry(change(fresh), vaultReal, "open", undefined, undefined, ocr), forbidden);
  }
  const forRun = ocr.command(pngBytes);
  await assert.rejects(entry(forRun, vaultReal, "run", undefined, undefined, ocr), forbidden);

  const mutated = ocr.command(pngBytes);
  (mutated.files as Record<string, string | Uint8Array>)["extra.txt"] = "extra";
  await assert.rejects(entry(mutated, vaultReal, "open", undefined, undefined, ocr), forbidden);

  await assert.rejects(entry({ program: "osascript", args: cmd.args, files: { "input.png": pngBytes } }, vaultReal, "open"), forbidden);
  await assert.rejects(entry({ program: "echo", args: ["hi"], files: { "extra.txt": "hi" } }, vaultReal, "open"), forbidden);

  const dying = new AbortController(), scoped = new OcrPrograms(dying.signal, "darwin");
  const dyingCmd = scoped.command(pngBytes);
  dying.abort();
  await assert.rejects(entry(dyingCmd, vaultReal, "open", undefined, undefined, scoped), forbidden);
  assert.throws(() => scoped.command(pngBytes), forbidden);
});

test("Windows OCR command is one fixed PowerShell script reading our fixed picture file", () => {
  const OcrPrograms = programModule.OcrPrograms;
  assert.equal(typeof OcrPrograms, "function");
  const life = new AbortController(), ocr = new OcrPrograms(life.signal, "win32", "C:\\Windows");
  const cmd = ocr.command(pngBytes);
  assert.equal(cmd.program, "powershell.exe");
  assert.equal(cmd.args.length, 5);
  assert.deepEqual(cmd.args.slice(0, 4), ["-NoProfile", "-NonInteractive", "-STA", "-Command"]);
  const script = cmd.args[4]!;
  for (const piece of ["Windows.Media.Ocr", "OcrEngine", "BitmapDecoder", "Bgra8", "input.png"]) assert.ok(script.includes(piece), piece);
  assert.ok(!script.includes("C:") && !script.includes("$env:"), "script never embeds a path from outside");
  assert.deepEqual(Object.keys(cmd.files ?? {}), ["input.png"]);
  assert.deepEqual((cmd.files as Record<string, Uint8Array>)["input.png"], pngBytes);
  const linux = new OcrPrograms(life.signal, "linux");
  assert.throws(() => linux.command(pngBytes), forbidden);
  life.abort();
});

function fakeProcesses(script: (command: ProcessOpenCommand, signal: AbortSignal) => { chunks?: readonly Uint8Array[]; code?: number; hold?: boolean; err?: string }) {
  const opened: ProcessOpenCommand[] = [], signals: AbortSignal[] = [];
  let active = 0, peak = 0;
  const pending: { finish(code: number): void; fail(error: unknown): void }[] = [];
  const processes: Processes = {
    async run() { throw new Error("OCR must use processes.open"); },
    open(command, signal) {
      opened.push(command);
      signals.push(signal);
      const spec = script(command, signal);
      active++;
      peak = Math.max(peak, active);
      let settle!: (code: number) => void, fail!: (error: unknown) => void;
      const ended = new Promise<number>((resolve, reject) => { settle = resolve; fail = reject; });
      const entryRow = { finish(code: number) { active--; settle(code); }, fail(error: unknown) { active--; fail(error); } };
      pending.push(entryRow);
      signal.addEventListener("abort", () => { active--; fail(new Refusal("stopped", { en: "stopped", zh: "stopped" })); }, { once: true });
      const bytes = (spec.chunks ?? []).map(chunk => new Uint8Array(chunk));
      if (!spec.hold) queueMicrotask(() => { if (!signal.aborted) entryRow.finish(spec.code ?? 0); });
      const out = (async function* () {
        for (const chunk of bytes) yield chunk;
        await ended.catch(() => undefined);
      })();
      return {
        ended,
        out,
        async write() {},
        async closeInput() {},
      };
    },
  };
  return { processes, opened, signals, pending, get peak() { return peak; }, get active() { return active; } };
}

test("desktop OCR serializes subprocesses one at a time, decodes split UTF-8, never runs for queued aborted calls, and maps failures", async () => {
  const { createDesktopOcr } = await loadDesktopOcr();
  const text = "季度报告 Beacons";
  const full = new TextEncoder().encode(text);
  const mid = Math.floor(full.length / 2) - 2;
  const proc = fakeProcesses((_command, signal) => signal.aborted ? { hold: true } : { chunks: [full.slice(0, mid), full.slice(mid), new TextEncoder().encode("\n")], code: 0 });
  const ocr = createDesktopOcr({
    processes: proc.processes, binary: "/usr/bin/osascript", platform: "darwin",
    exists: async () => true,
    command: image => ({ program: "osascript", files: { "input.png": image }, args: ["-l", "JavaScript", "-e", "fixed", "input.png"] }),
  });

  assert.equal(ocr.kind.length > 0, true);
  assert.equal(await ocr.supported(), true);
  const a = ocr.recognize(Uint8Array.of(1), new AbortController().signal);
  const dropLife = new AbortController();
  const b = ocr.recognize(Uint8Array.of(2), dropLife.signal);
  dropLife.abort();
  const c = ocr.recognize(Uint8Array.of(3), new AbortController().signal);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(proc.opened.length, 1, "only one OCR process starts at once");

  const [ra, rb, rc] = await Promise.allSettled([a, b, c]);
  assert.equal(ra.status, "fulfilled");
  assert.equal(ra.status === "fulfilled" ? ra.value : "", text);
  assert.equal(rb.status, "rejected");
  assert.equal(rb.status === "rejected" && rb.reason instanceof Refusal ? rb.reason.code : "", "stopped");
  assert.equal(rc.status, "fulfilled");
  assert.equal(proc.opened.length, 2, "an aborted queued call never starts a process");
  assert.equal(proc.peak, 1);
  assert.ok(proc.opened.every(cmd => Object.hasOwn(cmd.files ?? {}, "input.png") && !(cmd.args.some(arg => arg.includes("Pics/")))));

  const failing = fakeProcesses((_c, signal) => signal.aborted ? { hold: true } : { code: 3 });
  const missing = createDesktopOcr({
    processes: failing.processes, binary: "/usr/bin/osascript", platform: "darwin", exists: async () => true,
    command: image => ({ program: "osascript", files: { "input.png": image }, args: [] }),
  });
  await assert.rejects(missing.recognize(Uint8Array.of(1), new AbortController().signal), (e: unknown) => e instanceof Refusal && e.code === "no-reader");

  const badCode = fakeProcesses(() => ({ code: 1 }));
  const broken = createDesktopOcr({
    processes: badCode.processes, binary: "/usr/bin/osascript", platform: "darwin", exists: async () => true,
    command: image => ({ program: "osascript", files: { "input.png": image }, args: [] }),
  });
  await assert.rejects(broken.recognize(Uint8Array.of(1), new AbortController().signal), (e: unknown) => !(e instanceof Refusal && e.code === "stopped"));
});

test("desktop OCR support is local-only: false on Linux, cached once, and false when the system binary is missing", async () => {
  const { createDesktopOcr } = await loadDesktopOcr();
  const noopCommand = (image: Uint8Array): ProcessOpenCommand => ({ program: "osascript", files: { "input.png": image }, args: [] });
  const proc = fakeProcesses(() => ({ chunks: [] }));
  const linux = createDesktopOcr({ processes: proc.processes, binary: "/usr/bin/osascript", platform: "linux", command: noopCommand, exists: async () => true });
  assert.equal(await linux.supported(), false);

  let checks = 0;
  const mac = createDesktopOcr({
    processes: proc.processes, binary: "/usr/bin/osascript", platform: "darwin", command: noopCommand,
    exists: async path => { checks++; return path === "/usr/bin/osascript"; },
  });
  assert.equal(await mac.supported(), true);
  assert.equal(await mac.supported(), true);
  assert.equal(checks, 1);

  const missing = createDesktopOcr({ processes: proc.processes, binary: "/usr/bin/osascript", platform: "darwin", command: noopCommand, exists: async () => false });
  assert.equal(await missing.supported(), false);
  await assert.rejects(missing.recognize(pngBytes, new AbortController().signal), (e: unknown) => e instanceof Refusal && e.code === "no-reader");
  assert.equal(proc.opened.length, 0, "unsupported host never launches a process");

  const win = createDesktopOcr({ processes: proc.processes, binary: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", platform: "win32", command: noopCommand, exists: async () => true });
  assert.equal(await win.supported(), true);
  assert.equal(win.kind, "winrt-ocr-1");
});

import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
  assert.equal(ocr.binary, "/usr/bin/osascript");
  let executable = ocr.binary;
  if (process.platform !== "darwin") {
    const bin = await mkdtemp(join(tmpdir(), "orbit-ocr-bin-"));
    t.after(() => rm(bin, { recursive: true, force: true }));
    const windows = process.platform === "win32";
    executable = join(bin, windows ? "powershell.exe" : "osascript");
    await writeFile(executable, windows ? "MZ\0\0" : "\x7fELF");
    const take = ocr.take.bind(ocr);
    t.mock.method(ocr, "take", (files: object) => {
      const handle = take(files);
      if (!handle) return;
      assert.equal(handle.at, "/usr/bin/osascript");
      return { ...handle, at: executable };
    });
  }
  const cmd = ocr.command(pngBytes);

  assert.equal(cmd.program, "osascript");
  assert.equal(cmd.args.length, 5);
  assert.deepEqual(cmd.args.slice(0, 3), ["-l", "JavaScript", "-e"]);
  assert.equal(cmd.args[4], "input.png");
  assert.ok(!cmd.args[3]!.includes(vaultReal) && !cmd.args[3]!.includes("input.png"), "script text embeds no path at all");
  assert.deepEqual(Object.keys(cmd.files ?? {}), ["input.png"]);
  assert.deepEqual((cmd.files as Record<string, Uint8Array>)["input.png"], pngBytes);

  const start = await entry(cmd, vaultReal, "open", undefined, undefined, ocr);
  assert.equal(start.at, executable);
  assert.equal(start.path, await realpath(executable));
  assert.deepEqual(start.args, cmd.args);
  assert.equal(start.env.PATH, process.env.PATH);
  assert.equal(start.env["LD_PRELOAD"], undefined);

  await assert.rejects(entry(cmd, vaultReal, "open", undefined, undefined, ocr), forbidden, "one command handle cannot be replayed");
  await assert.rejects(entry(ocr.command(pngBytes), dirname(start.path), "open", undefined, undefined, ocr), forbidden,
    "the OCR binary must be outside the vault");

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
  assert.ok(Object.isFrozen(mutated.files), "the files of an OCR command cannot be added to or replaced");
  assert.throws(() => { (mutated.files as Record<string, string | Uint8Array>)["extra.txt"] = "extra"; }, TypeError);

  await assert.rejects(entry({ program: "osascript", args: cmd.args, files: { "input.png": pngBytes } }, vaultReal, "open"), forbidden);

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
  for (const piece of ["Windows.Media.Ocr", "OcrEngine", "BitmapDecoder", "Bgra8", "input.png", "Windows.Globalization.Language", "OcrEngine]::MaxImageDimension"]) assert.ok(script.includes(piece), piece);
  assert.ok(!script.includes("C:") && !script.includes("$env:"), "script never embeds a path from outside");
  assert.deepEqual(Object.keys(cmd.files ?? {}), ["input.png"]);
  assert.deepEqual((cmd.files as Record<string, Uint8Array>)["input.png"], pngBytes);
  const linux = new OcrPrograms(life.signal, "linux");
  assert.throws(() => linux.command(pngBytes), forbidden);
  life.abort();
});

function fakeProcesses(script: (command: ProcessOpenCommand, signal: AbortSignal) => { chunks?: readonly Uint8Array[]; code?: number; manual?: boolean }) {
  const opened: ProcessOpenCommand[] = [];
  let active = 0, peak = 0;
  const pending: { finish(): void }[] = [];
  const processes: Processes = {
    async run() { throw new Error("OCR must use processes.open"); },
    open(command, signal) {
      opened.push(command);
      const spec = script(command, signal);
      active++;
      peak = Math.max(peak, active);
      let settled = false;
      let settle!: (code: number) => void, fail!: (error: unknown) => void;
      const ended = new Promise<number>((resolve, reject) => { settle = resolve; fail = reject; });
      const finish = (code: number) => {
        if (settled) return;
        settled = true;
        active--;
        settle(code);
      };
      pending.push({ finish: () => finish(spec.code ?? 0) });
      signal.addEventListener("abort", () => {
        if (settled) return;
        settled = true;
        active--;
        fail(new Refusal("stopped", { en: "stopped", zh: "stopped" }));
      }, { once: true });
      const bytes = spec.chunks ?? [];
      if (!spec.manual) queueMicrotask(() => finish(spec.code ?? 0));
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
  return { processes, opened, pending, get peak() { return peak; }, get active() { return active; } };
}

test("desktop OCR serializes subprocesses one at a time, decodes split UTF-8, never runs for queued aborted calls, and maps failures", async () => {
  const { createDesktopOcr } = await loadDesktopOcr();
  const text = "季度报告 Beacons";
  const full = new TextEncoder().encode(text);
  const mid = Math.floor(full.length / 2) - 2;
  const proc = fakeProcesses(() => ({ chunks: [full.slice(0, mid), full.slice(mid), new TextEncoder().encode("\n")], code: 0, manual: true }));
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
  assert.equal(proc.active, 1);

  proc.pending[0]!.finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(proc.opened.length, 2, "the aborted queued call never starts a process and the next one starts after the first ends");
  assert.equal(proc.active, 1);
  proc.pending[1]!.finish();

  const [ra, rb, rc] = await Promise.allSettled([a, b, c]);
  assert.equal(ra.status, "fulfilled");
  assert.equal(ra.status === "fulfilled" ? ra.value : "", text);
  assert.equal(rb.status, "rejected");
  assert.equal(rb.status === "rejected" && rb.reason instanceof Refusal ? rb.reason.code : "", "stopped");
  assert.equal(rc.status, "fulfilled");
  assert.equal(proc.peak, 1);
  assert.ok(proc.opened.every(cmd => Object.hasOwn(cmd.files ?? {}, "input.png") && !cmd.args.some(arg => arg.includes("Pics/"))));

  const failing = fakeProcesses(() => ({ code: 3 }));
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
  await assert.rejects(broken.recognize(Uint8Array.of(1), new AbortController().signal), (e: unknown) => e instanceof Refusal && e.code === "damaged" && !e.message.includes("not available"));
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

test("desktop OCR times out a stalled recognizer and advances chain only after process ended and temp folder gone", async () => {
  const { createDesktopOcr } = await loadDesktopOcr();
  let opened = 0, active = 0, peak = 0;
  const processes: Processes = {
    async run() { throw new Error("no run"); },
    open(_command, signal) {
      opened++; active++; peak = Math.max(peak, active);
      let done = false;
      const ended = new Promise<number>(resolve => {
        signal.addEventListener("abort", () => {
          setTimeout(() => { if (!done) { done = true; active--; resolve(1); } }, 30);
        }, { once: true });
      });
      const out = (async function* () { await new Promise(() => {}); })();
      return { ended, out, async write() {}, async closeInput() {} };
    },
  };
  const ocr = createDesktopOcr({
    processes, binary: "/usr/bin/osascript", platform: "darwin", exists: async () => true, timeoutMs: 50,
    command: image => ({ program: "osascript", files: { "input.png": image }, args: [] }),
  });
  const one = ocr.recognize(Uint8Array.of(1), new AbortController().signal).then(() => "resolved", () => "rejected");
  const two = ocr.recognize(Uint8Array.of(2), new AbortController().signal).then(() => "resolved", () => "rejected");
  const outcomes = await Promise.race([Promise.all([one, two]), new Promise<string>(r => setTimeout(() => r("HUNG"), 1500))]);
  assert.notEqual(outcomes, "HUNG", "stalled OCR process timed out and both queued calls settled");
  assert.equal(opened, 2);
  assert.equal(active, 0, "all child processes ended before their recognize() calls settled");
  assert.equal(peak, 1, "queued process never overlapped the previous one");
});

test("desktop OCR rejects oversize output only after the child has ended and its temp folder is gone", async () => {
  const { createDesktopOcr } = await loadDesktopOcr();
  let active = 0, peak = 0, folderGone = false;
  const processes: Processes = {
    async run() { throw new Error("no run"); },
    open(_command, signal) {
      active++; peak = Math.max(peak, active);
      folderGone = false;
      const ended = new Promise<number>(resolve => {
        signal.addEventListener("abort", () => {
          setTimeout(() => { folderGone = true; active--; resolve(1); }, 40);
        }, { once: true });
      });
      const out = (async function* () { yield new TextEncoder().encode("x".repeat(600_000)); await new Promise(() => {}); })();
      return { ended, out, async write() {}, async closeInput() {} };
    },
  };
  const ocr = createDesktopOcr({
    processes, binary: "/usr/bin/osascript", platform: "darwin", exists: async () => true,
    command: image => ({ program: "osascript", files: { "input.png": image }, args: [] }),
  });
  let folderGoneAtReject = false, activeAtReject = -1;
  const outcome = ocr.recognize(Uint8Array.of(1), new AbortController().signal).catch((error: unknown) => {
    folderGoneAtReject = folderGone;
    activeAtReject = active;
    return error;
  });
  const res = await Promise.race([outcome, new Promise<string>(r => setTimeout(() => r("HUNG"), 1500))]);
  assert.notEqual(res, "HUNG");
  assert.equal(folderGoneAtReject, true, "temp folder already gone when recognize() rejected");
  assert.equal(activeAtReject, 0, "child already ended when recognize() rejected");
  assert.equal(peak, 1);
});

import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

type Run = (file: string, args: readonly string[], options: { encoding: "utf8"; maxBuffer: number }) => string;

type WinProcess = { ProcessId?: number | null; CommandLine?: string | null };

export function processesMatching(word: string, platform: string = process.platform, run: Run = execFileSync): string[] {
  if (platform === "win32") {
    const out = run("powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"], { encoding: "utf8", maxBuffer: 1 << 26 }).trim();
    const parsed: WinProcess | WinProcess[] | null = out ? JSON.parse(out) : null;
    const list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    return list.filter(one => one.CommandLine && one.CommandLine.includes(word)).map(one => `${one.ProcessId} ${one.CommandLine}`);
  }
  return run("ps", ["-Ao", "pid=,command="], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\n").filter(line => line.includes(word) && !line.includes("ps -Ao"));
}

export function assertForcedKill(code: number | null, signal: string | null, platform: string = process.platform): void {
  if (platform === "win32") {
    assert.equal(signal, null);
    assert.ok(code !== null && code !== 0, `expected non-zero exit code from forced termination, got ${code}`);
    return;
  }
  assert.equal(code, null);
  assert.equal(signal, "SIGKILL");
}

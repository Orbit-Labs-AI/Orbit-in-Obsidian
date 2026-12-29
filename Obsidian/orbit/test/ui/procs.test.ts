import assert from "node:assert/strict";
import { test } from "node:test";
import { assertForcedKill, processesMatching } from "./kit/procs.ts";

test("process listing asks PowerShell on Windows and ps elsewhere, and matches only the folder", () => {
  const calls: string[] = [];
  const winRun = (file: string) => {
    calls.push(file);
    return JSON.stringify([{ ProcessId: 101, CommandLine: "C:\\chrome\\chrome.exe --user-data-dir=C:\\Temp\\orbit-kit-a\\p" }, { ProcessId: 102, CommandLine: "C:\\other.exe --user-data-dir=D:\\other" }]);
  };
  const win = processesMatching("orbit-kit-a", "win32", winRun);
  assert.match(calls[0]!, /powershell/i);
  assert.deepEqual(win, ["101 C:\\chrome\\chrome.exe --user-data-dir=C:\\Temp\\orbit-kit-a\\p"]);

  const posixRun = (file: string) => {
    calls.push(file);
    return " 11 ps -Ao pid=,command=\n 12 /usr/bin/chrome --user-data-dir=/tmp/orbit-kit-a/p\n 13 other\n";
  };
  calls.length = 0;
  assert.deepEqual(processesMatching("orbit-kit-a", "linux", posixRun), [" 12 /usr/bin/chrome --user-data-dir=/tmp/orbit-kit-a/p"]);
  assert.equal(calls[0], "ps");
});

test("forced termination is checked by SIGKILL on POSIX and by non-zero exit code on Windows", () => {
  assertForcedKill(null, "SIGKILL", "linux");
  assertForcedKill(1, null, "win32");
  assert.throws(() => assertForcedKill(0, null, "win32"));
  assert.throws(() => assertForcedKill(1, null, "linux"));
});

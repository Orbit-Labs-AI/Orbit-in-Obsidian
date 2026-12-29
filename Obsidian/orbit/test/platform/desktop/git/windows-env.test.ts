import assert from "node:assert/strict";
import { test } from "node:test";
import { GitError, failure, gitEnvironment, gitNull, gitPrefix } from "../../../../src/platform/desktop/git/process.ts";
import { explained } from "../../../../src/platform/desktop/git-carrier/trouble.ts";
import { jobFailed, jobFailureReason } from "../../../../src/platform/desktop/windows-job.ts";

test("Windows Git gets NUL, never os.devNull's device path, for its global config and hooks", { tags: ["git.program"] }, () => {
  assert.equal(gitNull("win32"), "NUL");
  assert.equal(gitNull("darwin"), "/dev/null");
  assert.ok(!gitNull("win32").includes("\\"));
  const env = gitEnvironment(false, "win32", { SystemRoot: "C:\\Windows" });
  assert.equal(env.GIT_CONFIG_GLOBAL, "NUL");
  assert.equal(gitEnvironment(true, "win32", { SystemRoot: "C:\\Windows" }).GIT_CONFIG_GLOBAL, undefined);
  const prefix = gitPrefix("win32");
  assert.ok(prefix.includes("core.hooksPath=NUL"));
  assert.ok(!prefix.some(arg => arg.includes("\\\\.\\nul")));
  assert.ok(gitPrefix("darwin").includes("core.hooksPath=/dev/null"));
});

test("a failed helper names its step and a failed Git call carries kind and words into the status without remote addresses or secrets", { tags: ["git.program"] }, () => {
  assert.match(jobFailureReason(jobFailed)!, /private job/);
  assert.match(jobFailureReason(0x70010000 | 2)!, /error 2/);
  assert.equal(jobFailureReason(0), null);
  const failed = failure("fatal: unable to access 'https://user:secret@example.test/repo.git': denied", ["fetch"], 128);
  assert.equal(failed.kind, "failed");
  assert.ok(!failed.message.includes("secret"));
  assert.ok(!failed.message.includes("https://"));
  const [phase, says] = explained(failed);
  assert.equal(phase, "failed");
  assert.match(says.en, /failed/);
  assert.ok(!says.en.includes("secret"));
  assert.ok(!says.en.includes("https://"));
  const [helperPhase, helperSays] = explained(new GitError("failed", " (Windows could not start the program (error 2))"));
  assert.equal(helperPhase, "failed");
  assert.match(helperSays.en, /error 2/);
});

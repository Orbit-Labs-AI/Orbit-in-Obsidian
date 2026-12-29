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

test("failure words never carry private paths, file names, SCP remotes or tokens into the sync status", { tags: ["git.program"] }, () => {
  const unlink = failure("error: unable to unlink 'Notes/SecretDiary.md': Permission denied", ["add"], 128);
  assert.ok(!unlink.message.includes("SecretDiary"));
  assert.ok(!explained(unlink)[1].en.includes("SecretDiary"));
  const pathspec = failure("fatal: pathspec 'Personal/SecretDiary.md' did not match any files", ["add"], 128);
  assert.ok(!explained(pathspec)[1].en.includes("SecretDiary"));
  const token = failure("fatal: unable to access 'https://ghp_abc123secret@github.com/x/y.git'", ["fetch"], 128);
  assert.ok(!JSON.stringify(explained(token)).includes("ghp_"));
  const scp = failure("fatal: could not read from remote repository alice@host.example:priv/repo.git", ["fetch"], 128);
  assert.ok(!JSON.stringify(explained(scp)).includes("host.example"));
  const raw = explained(new Error("ENOENT: no such file or directory, open 'C:\\Users\\Alice\\SecretVault\\Diary.md'"));
  assert.ok(!raw[1].en.includes("Alice"));
  assert.ok(!raw[1].en.includes("Diary.md"));
  const custom = explained(new GitError("failed", " (github_pat_11ABCDEF_secret Bearer abc.def Notes/Private.md C:\\Users\\Bob\\Vault)"));
  assert.ok(!custom[1].en.includes("github_pat_"));
  assert.ok(!custom[1].en.includes("Bearer"));
  assert.ok(!custom[1].en.includes("Private"));
  assert.ok(!custom[1].en.includes("Bob"));
});

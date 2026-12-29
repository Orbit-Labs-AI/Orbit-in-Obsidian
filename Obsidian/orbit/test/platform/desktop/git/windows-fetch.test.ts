import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join, win32 } from "node:path";
import { test } from "node:test";
import { explained } from "../../../../src/platform/desktop/git-carrier/trouble.ts";
import { failure, gitPrefix } from "../../../../src/platform/desktop/git/process.ts";
import { lab, openLocalGit as openGit } from "./lab.ts";

const ciDevices = ["C:\\Users\\RUNNER~1\\AppData\\Local\\Temp", "C:\\Users\\runneradmin\\AppData\\Local\\Temp"].flatMap(base =>
  ["orbit-two-", "orbit-git-backup-", "orbit-attachments-"].map(prefix =>
    win32.join(base, "orbit-apps-abc123", "check-def456", prefix + "ghi789", "orbit-app-jkl012", "userdata", "orbit")));

test("a Windows runner path leaves room for the private Git folder, fetched ref and lock file", { tags: ["git.program"] }, async t => {
  const { root, home, at, write, commit } = await lab(t);
  await write("base", "a");
  await commit();
  const peer = join(home, "peer");
  await at(home, "clone", "-q", "--no-local", root, peer);
  await at(peer, "commit", "--allow-empty", "-qm", "peer");
  const tip = await at(peer, "rev-parse", "HEAD");
  const repo = await openGit(root);
  try {
    assert.equal(await repo.fetch(peer, "main"), tip);
  } finally { await repo.dispose(); }
  const folders = (await readdir(home)).filter(name => name.startsWith("orbit-git-"));
  assert.equal(folders.length, 1);
  const refs = await readdir(join(home, folders[0]!, "refs/remotes/orbit"));
  assert.equal(refs.length, 1);
  for (const device of ciDevices) {
    const lock = win32.join(device, folders[0]!, "refs", "remotes", "orbit", refs[0]! + ".lock");
    assert.ok(win32.dirname(lock).length <= 247, `the ref folder is ${win32.dirname(lock).length} characters deep below ${device}`);
    assert.ok(lock.length <= 240, `the ref lock path is ${lock.length} characters deep below ${device}`);
  }
});

const leakCases: readonly (readonly [string, string, string, string])[] = [
  ["fatal: Unable to create 'C:/Users/alice/my secret vault/diary.lock': Permission denied", "failed", "Git: failed (fetch, exit 255: reference not locked)", "Sync didn't finish. Orbit tries again later (failed (fetch, exit 255: reference not locked))"],
  ["error: unable to unlink 'Notes/my cancer diagnosis report.md': Permission denied", "failed", "Git: failed (fetch, exit 255: permission denied)", "Sync didn't finish. Orbit tries again later (failed (fetch, exit 255: permission denied))"],
  ["fatal: pathspec 'diary' did not match any files", "failed", "Git: failed (fetch, exit 255)", "Sync didn't finish. Orbit tries again later (failed (fetch, exit 255))"],
  ["fatal: pathspec '医疗secret计划.md' did not match any files", "failed", "Git: failed (fetch, exit 255)", "Sync didn't finish. Orbit tries again later (failed (fetch, exit 255))"],
  ["fatal: pathspec 'payroll[2026].md' did not match any files", "failed", "Git: failed (fetch, exit 255)", "Sync didn't finish. Orbit tries again later (failed (fetch, exit 255))"],
  ["git@example.invalid: Permission denied (publickey).", "authentication", "Git: authentication (fetch, exit 255)", "The server asks you to sign in; do that in a terminal or your Git program"],
  ["fatal: 'secretpartner' is not a valid remote", "failed", "Git: failed (fetch, exit 255)", "Sync didn't finish. Orbit tries again later (failed (fetch, exit 255))"],
  ["fatal: couldn't find remote ref acquisition", "failed", "Git: failed (fetch, exit 255)", "Sync didn't finish. Orbit tries again later (failed (fetch, exit 255))"],
  ["fatal: unable to access 'https://alice@company.example/repo.git': The requested URL returned error: 418", "failed", "Git: failed (fetch, exit 255)", "Sync didn't finish. Orbit tries again later (failed (fetch, exit 255))"],
  ["remote: user alice exceeded quota for repo payroll", "failed", "Git: failed (fetch, exit 255)", "Sync didn't finish. Orbit tries again later (failed (fetch, exit 255))"],
  ["fatal: Unable to create 'C:/Users/alice/vault/refs/heads/main.lock': File exists", "locked", "Git: locked (fetch, exit 255)", "Another program is using this repository"],
  ["error: cannot lock ref 'refs/remotes/orbit/0123': unable to create directory for D:/a/_temp/userdata/orbit/orbit-git-0123/refs/remotes/orbit/0123", "failed", "Git: failed (fetch, exit 255: folder not created)", "Sync didn't finish. Orbit tries again later (failed (fetch, exit 255: folder not created))"],
  ["fatal: destination path 'diary' already exists and is not an empty directory", "failed", "Git: failed (fetch, exit 255)", "Sync didn't finish. Orbit tries again later (failed (fetch, exit 255))"],
  ["fatal: unable to create file Notes/my long note.md: File name too long", "failed", "Git: failed (fetch, exit 255: path too long)", "Sync didn't finish. Orbit tries again later (failed (fetch, exit 255: path too long))"],
];

test("a failed fetch shows only the command, exit code and at most one fixed cause word", { tags: ["git.program"] }, () => {
  assert.ok(gitPrefix("win32").includes("core.longpaths=true"));
  assert.ok(!gitPrefix("darwin").includes("core.longpaths=true"));
  for (const [message, kind, expected, status] of leakCases) {
    const err = failure(message, ["fetch"], 255);
    assert.equal(err.kind, kind, message);
    assert.equal(err.message, expected, message);
    const [phase, says] = explained(err);
    assert.equal(says.en, status, message);
    assert.equal(phase === "stopped" || phase === "paused" || phase === "failed", true, message);
  }
});

import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join, win32 } from "node:path";
import { test } from "node:test";
import { failure, gitPrefix } from "../../../../src/platform/desktop/git/process.ts";
import { lab, openLocalGit as openGit } from "./lab.ts";

const ciDevices = [
  "D:\\a\\_temp\\orbit-apps-abc123\\check-def456\\orbit-two-ghi789\\orbit-app-jkl012\\userdata\\orbit",
  "D:\\a\\_temp\\orbit-apps-abc123\\check-def456\\orbit-git-backup-ghi789\\orbit-app-jkl012\\userdata\\orbit",
  "C:\\Users\\someone\\AppData\\Roaming\\obsidian\\orbit",
];

test("a Windows device path leaves room for the private Git folder, fetched ref and lock file", { tags: ["git.program"] }, async t => {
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

test("Windows Git enables long paths and a failed fetch names its step without paths, ref names or secrets", { tags: ["git.program"] }, () => {
  assert.ok(gitPrefix("win32").includes("core.longpaths=true"));
  assert.ok(!gitPrefix("darwin").includes("core.longpaths=true"));
  const lock = failure("error: cannot lock ref 'refs/remotes/orbit/0123456789abcdef': unable to create directory for D:/a/_temp/userdata/orbit/orbit-git-0123456789abcdef/refs/remotes/orbit/0123456789abcdef\nfatal: Unable to create 'C:/Users/alice/secret.lock': Permission denied", ["fetch"], 255);
  assert.equal(lock.kind, "failed");
  assert.match(lock.message, /\(fetch, exit 255: error cannot lock ref.*unable to create directory/s);
  assert.ok(!lock.message.includes("D:/a"));
  assert.ok(!lock.message.includes("alice"));
  assert.ok(!lock.message.includes("0123456789abcdef"));
  assert.ok(!lock.message.includes("secret"));
});

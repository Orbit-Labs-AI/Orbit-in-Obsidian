import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { SignerLedger, SigningCommit } from "../../../src/contracts/guard-team.ts";
import { preCommitHook } from "../../../src/modules/guard/git-hook.ts";
import { inspectTeam, type TrustInput } from "../../../src/modules/guard/signers.ts";
import { binds } from "../../../src/platform/desktop/git/signing.ts";
import { DesktopGuard } from "../../../src/platform/desktop/guard-git.ts";
import { lab } from "../../platform/desktop/git/lab.ts";

const ada = "1+ada@users.noreply.github.com";
const before = "1".repeat(40), handover = "2".repeat(40), after = "3".repeat(40);
const record = ada + " ssh-ed25519 " + Buffer.concat([
  Buffer.from([0, 0, 0, 11]), Buffer.from("ssh-ed25519"), Buffer.from([0, 0, 0, 32]), Buffer.alloc(32, 42),
]).toString("base64") + "\n";
const device: TrustInput = { verified: true, genesis: null, maintainers: ["ada"], pin: null, keys: record };

function timeline(order: SigningCommit[], signers: Map<string, string> = new Map()): SignerLedger {
  return {
    order, head: order.at(-1)!.id, signers,
    rosters: new Map(order.filter(c => c.id !== after).map(c => [
      c.id, JSON.stringify({ schema: 1, maintainers: [c.id === handover ? "ben" : "ada"] }),
    ])),
    async verify(ids) {
      return new Map(ids.map(id => [id, { principal: ada, fingerprint: "SHA256:fixture" }]));
    },
  };
}
const first = { id: before, email: ada, at: new Date(3000).toISOString(), parents: [] };

test("a verified author loses authority on handover even when the later commit has an earlier timestamp", async () => {
  const initial = await inspectTeam(timeline([first]), device);
  assert.equal(initial.allows(before), true);
  const ledger = timeline([first,
    { id: handover, email: ada, at: new Date(4000).toISOString(), parents: [before] },
    { id: after, email: ada, at: new Date(1000).toISOString(), parents: [handover] },
  ]);
  const next = await inspectTeam(ledger, { ...device, maintainers: ["ben"], genesis: before, legacy: true });
  assert.equal(next.allows(after), false);
  assert.deepEqual(next.roster.maintainers, ["ben"]);
});

test("a named principal matches the author, and a new unsigned version is not accepted", async t => {
  assert.equal(binds("ada", ada), true);
  assert.equal(binds("ben", ada), false);
  const { root, write, git } = await lab(t);
  const path = ".gitattributes";
  const guard = new DesktopGuard(root, { now: Date.now }, () => undefined);
  guard.bind({ revision: 1, covers: () => true, inspect: ledger => inspectTeam(ledger, device) }, t.signal);
  await write(path, "*.pdf -text\n");
  await git("add", "--", path);
  await git("commit", "-qm", "record", "--author", "Ada <" + ada + ">");
  const result = await guard.verifyTeamFile(path, t.signal);
  assert.equal(result.author, ada);
  assert.equal(result.trusted, false);
  assert.equal(result.reason, "untrusted");
});

test("incoming files alone do not choose the first pin; verified team records suffice on a second device", async () => {
  const history = timeline([first], new Map([[before, record]]));
  const incoming = await inspectTeam(history, { ...device, keys: "" });
  assert.equal(incoming.status.pinned, null);
  assert.equal(incoming.allows(before), null);
  const second = await inspectTeam(history, device);
  assert.equal(second.status.state, "pinned");
  assert.equal(second.status.pinned?.commit, before);
});

test("a missing pinned revision cannot be silently replaced by another root", async () => {
  const current = await inspectTeam(timeline([first], new Map([[before, record]])), device);
  const pin = current.status.pinned;
  assert.ok(pin);
  const replacement = timeline([{ ...first, id: after }], new Map([[after, record]]));
  const paused = await inspectTeam(replacement, { ...device, pin });
  assert.equal(paused.status.state, "missing");
  assert.equal(paused.allows(after), null);
  assert.deepEqual(paused.status.pinned, pin);
});

const hook = preCommitHook({ paths: ["Team/"], allow: [], topLevel: false }, { person: "ada", login: "ada" });

async function scratch(t: TestContext) {
  const r = await lab(t);
  await r.write(".gitignore", "Ignored/\nPrivate/\n");
  await r.commit("baseline");
  const restart = () => new DesktopGuard(r.root, { now: Date.now }, () => undefined);
  return { ...r, guard: restart(), restart };
}

test("a person's custom pre-commit hook survives installation and removal", async t => {
  const { root, guard } = await scratch(t);
  const path = join(root, ".git", "hooks", "pre-commit");
  const text = "#!/bin/sh\nexit 0\n";
  await writeFile(path, text, { flag: "wx" });
  await guard.syncPreCommitHook(hook, t.signal);
  assert.equal(await readFile(path, "utf8"), text);
  await guard.syncPreCommitHook(null, t.signal);
  assert.equal(await readFile(path, "utf8"), text);
});

test("a manual commit in a Chinese vault path with spaces honors the managed hook without Orbit running", async t => {
  const { root, guard, write, commit, git } = await scratch(t);
  assert.equal((await guard.syncPreCommitHook(hook, t.signal)).status, "installed");
  await write("Notes/工作.md", "allowed");
  const normal = await commit("ordinary edit");
  await write("Team/规则.md", "held");
  await assert.rejects(commit("protected edit"), /Ask a maintainer/);
  assert.equal(await git("rev-parse", "HEAD"), normal);
  assert.equal(await readFile(join(root, "Team/规则.md"), "utf8"), "held");
});

test("a member's attributes edit is held and conversion leaves both the picture and PDF intact", async t => {
  const { root, guard, write, commit } = await scratch(t);
  assert.equal((await guard.syncPreCommitHook(hook, t.signal)).status, "installed");
  await write(".gitattributes", "*.png text eol=lf\n*.pdf text eol=lf\n");
  await assert.rejects(commit("member attributes"), /Ask a maintainer/);
  const files = ["Pictures/样本.png", "Papers/file.pdf"];
  const data = Buffer.from([0, 13, 10, 128]);
  for (const path of files) await write(path, data);
  const held = await guard.checkBinaryAttributes(files, t.signal);
  assert.deepEqual([...held].sort(), [...files].sort());
  for (const path of files) assert.deepEqual(await readFile(join(root, path)), data);
});

test("resuming private sorting before recording a move leaves the open file alone and only one closed copy", async t => {
  const { root, write, git, guard, restart } = await scratch(t);
  const open = "Ignored/live.md", closed = "Ignored/closed.md";
  await write(open, "disk");
  await write(closed, "keep me");
  const plan = { dryRun: false, openPaths: [open] };
  const pass = await guard.sortPrivate("Private", plan, t.signal);
  assert.deepEqual(pass.moved, [{ from: closed, to: "Private/" + closed }]);
  const second = await restart().sortPrivate("Private", plan, t.signal);
  assert.equal(second.moved.length, 0);
  assert.equal(await readFile(join(root, open), "utf8"), "disk");
  assert.equal(await readFile(join(root, "Private", closed), "utf8"), "keep me");
  await assert.rejects(readFile(join(root, closed)), { code: "ENOENT" });
  assert.equal(await git("status", "--porcelain", "--untracked-files=all"), "");
});

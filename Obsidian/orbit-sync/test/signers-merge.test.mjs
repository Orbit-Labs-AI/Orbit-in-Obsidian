import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createTeam, syncFile, SYNC, APP } from "./held-device.mjs";

const SIGNERS = "Tools/obsidian/allowed_signers", members = ["maint", "bob"].map(id => ({ id, label: id }));

function signingTeam(t) {
  const team = createTeam({ [SYNC]: syncFile(["maint"]), [APP]: "{\"a\":1}" }), { s } = team;
  t.after(() => team.cleanup());
  const key = name => {
    const file = path.join(s.root, `${name}_key`);
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", file], { stdio: "pipe" });
    return { file, line: `maint@users.noreply.github.com ${fs.readFileSync(`${file}.pub`, "utf8").trim()}\n` };
  };
  const signs = (dir, { file }) => { for (const [option, value] of [["gpg.format", "ssh"], ["user.signingkey", file]]) s.git(dir, "config", option, value); };
  const push = (dir, message, text, ...options) => {
    s.git(dir, "pull", "-q", "--ff-only", "origin", "collab");
    s.write(dir, SIGNERS, text);
    s.git(dir, "add", "-A");
    s.git(dir, "commit", "-q", "-m", message, ...options);
    s.git(dir, "push", "-q", "origin", "HEAD:collab");
  };
  const old = key("old");
  signs(s.maint, old);
  push(s.maint, "signatures from now on", `# the team's keys\n${old.line}\n# spare keys\n`, "-S");
  return { team, key, signs, push, old };
}
const keysAt = async device => (await device.config.signersStatus()).fingerprints.length;
const conflicts = ({ s }) => s.git(s.remote, "ls-tree", "-r", "--name-only", "collab").split("\n").filter(p => p.includes("conflicts/")).map(p => JSON.parse(s.git(s.remote, "show", `collab:${p}`)));

for (const [who, leaked] of [["a member writes into the signers file", false], ["somebody adds with the old key", true]]) {
  test(`a key that ${who} while a maintainer ${leaked ? "replaces that key" : "adds one"} is not admitted by the merge that the maintainer's device signs, and waits for his decision`, async t => {
    const { team, key, signs, push, old } = signingTeam(t), next = key("next"), foreign = key("foreign"), { s } = team;
    const maint = team.device("maintainer", { login: "maint", members }), login = leaked ? "maint" : "mallory";
    signs(maint.dir, old);
    await maint.start();
    const bob = await team.device("bob", { members }).start();
    maint.write(SIGNERS, `# the team's keys\n${leaked ? "" : old.line}${next.line}\n# spare keys\n`);
    s.git(maint.dir, "commit", "-q", "-S", "-am", "another key, offline");
    signs(maint.dir, next);
    const hers = s.clone("mallory");
    signs(hers, old);
    push(hers, "a key of her own", `# the team's keys\n${old.line}\n# spare keys\n${foreign.line}`, "--author", `${login} <${login}@users.noreply.github.com>`, ...(leaked ? ["-S"] : []));
    for (let round = 0; round < 2; round++) for (const device of [maint, bob]) await device.cycle();
    assert.deepEqual([await keysAt(maint), await keysAt(bob)], leaked ? [1, 1] : [2, 2]);
    assert.equal(team.remote(SIGNERS), maint.read(SIGNERS));
    assert.ok(!team.remote(SIGNERS).includes(foreign.line.trim()) && team.remote(SIGNERS).includes(next.line.trim()), "the file holds the maintainer's version");
    assert.deepEqual(conflicts(team).map(({ path: p, kind, theirs, theirsLogin }) => [p, kind, theirs.includes(foreign.line.trim()), theirsLogin]), [[SIGNERS, "text", true, login]]);
  });
}

test("two devices of a maintainer that each add a key are still joined by themselves", async t => {
  const { team, key, signs, push, old } = signingTeam(t), next = key("next"), spare = key("spare"), { s } = team;
  const maint = team.device("maintainer", { login: "maint", members });
  signs(maint.dir, old);
  await maint.start();
  const bob = await team.device("bob", { members }).start();
  maint.write(SIGNERS, `# the team's keys\n${old.line}${next.line}\n# spare keys\n`);
  s.git(maint.dir, "commit", "-q", "-S", "-am", "a second key, offline");
  push(s.maint, "a third key, on the other device", `# the team's keys\n${old.line}\n# spare keys\n${spare.line}`, "-S");
  for (let round = 0; round < 2; round++) for (const device of [maint, bob]) await device.cycle();
  assert.deepEqual([await keysAt(maint), await keysAt(bob), conflicts(team).length], [3, 3, 0]);
});

test("a signers file that both devices of a maintainer changed is not joined without a signature: while the key cannot be used his own version stays and the notes go out", async t => {
  const { team, key, signs, push, old } = signingTeam(t), next = key("next"), spare = key("spare"), { s } = team;
  const maint = team.device("maintainer", { login: "maint", members });
  signs(maint.dir, old);
  await maint.start();
  const bob = await team.device("bob", { members }).start();
  maint.write(SIGNERS, `# the team's keys\n${old.line}${next.line}\n# spare keys\n`);
  s.git(maint.dir, "commit", "-q", "-S", "-am", "a second key, offline");
  signs(maint.dir, { file: path.join(s.root, "no-such-key") });
  push(s.maint, "a third key, on the other device", `# the team's keys\n${old.line}\n# spare keys\n${spare.line}`, "-S");
  maint.write("Notes/plan.md", "his words\n");
  for (let round = 0; round < 2; round++) for (const device of [maint, bob]) await device.cycle();
  assert.deepEqual([team.remote("Notes/plan.md"), team.remote(SIGNERS)], ["his words\n", maint.read(SIGNERS)]);
  assert.ok(team.remote(SIGNERS).includes(next.line.trim()) && !team.remote(SIGNERS).includes(spare.line.trim()));
  assert.deepEqual([await keysAt(maint), await keysAt(bob)], [2, 2]);
  assert.deepEqual(conflicts(team).map(({ path: p, theirs }) => [p, theirs.includes(spare.line.trim())]), [[SIGNERS, true]]);
});

test("a key that fails for the first time at the merge itself leaves his version of the signers file, one conflict record and both members' words in a note", async t => {
  const { team, key, signs, push, old } = signingTeam(t), next = key("next"), spare = key("spare"), { s } = team, note = "Notes/plan.md";
  const maint = team.device("maintainer", { login: "maint", members });
  signs(maint.dir, old);
  await maint.start();
  maint.write(SIGNERS, `# the team's keys\n${old.line}${next.line}\n# spare keys\n`);
  maint.write(note, "his words\n");
  s.git(maint.dir, "add", "-A");
  s.git(maint.dir, "commit", "-q", "-S", "-m", "a second key and a page, offline");
  s.write(s.maint, note, "her words\n");
  push(s.maint, "a third key, on the other device", `# the team's keys\n${old.line}\n# spare keys\n${spare.line}`, "-S");
  fs.renameSync(old.file, `${old.file}.away`);
  await maint.cycle();
  assert.ok(maint.engine.signing.failure);
  assert.deepEqual([team.remote(SIGNERS), team.remote(note)], [`# the team's keys\n${old.line}${next.line}\n# spare keys\n`, "his words\nher words\n"]);
  assert.deepEqual(conflicts(team).map(({ path: p, theirs }) => [p, theirs.includes(spare.line.trim())]), [[SIGNERS, true]]);
});

for (const [way, keysAfter] of [["removes its line", 2], ["confirms it in the settings", 3]]) {
  test(`a key that a member wrote into the signers file is named to the maintainer, and his next change of the file waits until he ${way}`, async t => {
    const { team, key, signs, push, old } = signingTeam(t), next = key("next"), foreign = key("foreign"), { s } = team;
    const maint = team.device("maintainer", { login: "maint", members }), told = device => device.config.problems.get("signers-foreign") ?? "";
    signs(maint.dir, old);
    await maint.start();
    const bob = await team.device("bob", { members }).start(), cycles = async () => { for (let round = 0; round < 2; round++) for (const device of [maint, bob]) await device.cycle(); };
    push(s.clone("mallory"), "a key of her own", `${old.line}${foreign.line}`, "--author", "mallory <mallory@users.noreply.github.com>");
    const hers = team.remote(SIGNERS), commit = s.git(s.remote, "rev-parse", "collab").trim();
    await cycles();
    const print = execFileSync("ssh-keygen", ["-lf", `${foreign.file}.pub`], { encoding: "utf8" }).split(" ")[1];
    assert.ok(told(maint).includes(print) && told(maint).includes("@mallory"), told(maint));
    assert.equal(told(bob), "");
    maint.write(SIGNERS, `${hers}${next.line}`);
    await cycles();
    assert.deepEqual([await keysAt(maint), await keysAt(bob), team.remote(SIGNERS)], [1, 1, hers]);
    assert.deepEqual(maint.engine.status().skipped.map(item => item.path), [SIGNERS]);
    if (keysAfter === 2) maint.write(SIGNERS, `${old.line}${next.line}`);
    else await maint.config.pinSigners({ commit });
    await cycles();
    assert.deepEqual([await keysAt(maint), await keysAt(bob), told(maint), team.remote(SIGNERS)], [keysAfter, keysAfter, "", maint.read(SIGNERS)]);
  });
}

test("the key that a maintainer writes into the signers file on his second computer counts for everybody once the first one trusts it and saves the file", async t => {
  const { team, key, signs, old } = signingTeam(t), second = key("second"), { s } = team;
  const first = team.device("first", { login: "maint", members }), other = team.device("other", { login: "maint", members });
  signs(first.dir, old);
  signs(other.dir, second);
  await first.start();
  await other.start();
  const bob = await team.device("bob", { members }).start(), all = [other, first, bob], inForce = async () => Promise.all(all.map(keysAt));
  other.write(SIGNERS, `${old.line}${second.line}`);
  for (const device of all) await device.cycle();
  assert.equal(team.remote(SIGNERS), other.read(SIGNERS));
  assert.deepEqual(await inForce(), [1, 1, 1]);
  await first.config.pinSigners({ commit: s.git(s.remote, "log", "-1", "--format=%H", "collab", "--", SIGNERS).trim() });
  first.write(SIGNERS, `${old.line}${second.line}# both computers\n`);
  for (let round = 0; round < 2; round++) for (const device of [first, other, bob]) await device.cycle();
  assert.equal(team.remote(SIGNERS), first.read(SIGNERS));
  assert.deepEqual([await inForce(), all.map(device => device.config.problems.get("signers-foreign"))], [[2, 2, 2], [undefined, undefined, undefined]]);
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createTeam, notices, release, syncFile, LIST, SYNC } from "./held-device.mjs";

const SPLIT = "orbit-split-explorer", SHARED = `Tools/obsidian/plugins/${SPLIT}.json`, DATA = `.obsidian/plugins/${SPLIT}/data.json`, ACCESS = "Tools/obsidian/access.json";
const PEOPLE = ["maint", "carol"], members = [...PEOPLE, "bob", "dave"].map(id => ({ id, label: id })), json = value => `${JSON.stringify(value, null, 2)}\n`;
const OWN = { showHidden: true, width: 200, order: ["a", "b"] }, RULES = { schema: 1, enforce: false, rules: { "Start/": "maint" } };
const people = (list, plugins = {}) => syncFile(list, { [SPLIT]: { policy: "shared" }, ...plugins });

function signedTeam(t) {
  const team = createTeam({ [SYNC]: people(PEOPLE), [LIST]: JSON.stringify([SPLIT]), ...release({ [SPLIT]: "v1" }), [SHARED]: json(OWN), [ACCESS]: json(RULES) }), { s } = team, keys = {};
  t.after(() => team.cleanup());
  const push = (name, files) => {
    s.git(s.maint, "pull", "-q", "--ff-only", "origin", "collab");
    for (const [file, text] of Object.entries(files)) s.write(s.maint, file, text);
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "-c", `user.name=${name}`, "-c", `user.email=${name}@users.noreply.github.com`, ...(keys[name] ? ["-c", "gpg.format=ssh", "-c", `user.signingkey=${keys[name]}`] : []), "commit", "-q", ...(keys[name] ? ["-S"] : []), "-m", `by ${name}`);
    s.git(s.maint, "push", "-q", "origin", "collab");
  };
  for (const name of PEOPLE) {
    keys[name] = path.join(s.root, `${name}_key`);
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", keys[name]], { stdio: "pipe" });
  }
  push("maint", { "Tools/obsidian/allowed_signers": PEOPLE.map(name => `${name}@users.noreply.github.com ${fs.readFileSync(`${keys[name]}.pub`, "utf8").trim()}\n`).join("") });
  const device = login => {
    const made = team.device(`${login}-device`, { login, enabled: [SPLIT], members });
    if (keys[login]) for (const [option, value] of [["gpg.format", "ssh"], ["user.signingkey", keys[login]], ["commit.gpgsign", "true"]]) s.git(made.dir, "config", option, value);
    made.write(DATA, json(OWN));
    return made;
  };
  return { team, push, device };
}
const read = (device, file) => JSON.parse(device.read(file));
async function change(device, more) {
  device.write(DATA, json({ ...read(device, DATA), ...more }));
  await device.config.serial(() => device.config.applySettings(SPLIT));
}
const lockKey = (device, isLocked) => { device.engine.signing.failure = isLocked ? { at: Date.now() + 3600000, message: "the key is locked" } : null; };

test("an option that a maintainer changes while another maintainer's version of the same settings lands goes out together with it", async t => {
  const { team, push, device } = signedTeam(t), maint = device("maint"), { engine } = maint, { moveBranch } = engine;
  await maint.start();
  push("carol", { [SHARED]: json({ ...OWN, hers: true }) });
  let landed = 0;
  engine.moveBranch = async (...args) => {
    if (!landed && "hers" in read(maint, SHARED)) { landed += 1; await change(maint, { width: 300 }); }
    return moveBranch.apply(engine, args);
  };
  for (let round = 0; round < 2; round++) await maint.cycle();
  assert.equal(landed, 1);
  for (const text of [team.remote(SHARED), maint.read(SHARED), maint.read(DATA)]) assert.deepEqual(JSON.parse(text), { ...OWN, hers: true, width: 300 });
});

test("a change of sync.json that waits for the key goes out together with the maintainer whom somebody else took on meanwhile", async t => {
  const { team, push, device } = signedTeam(t), maint = device("maint"), more = { "tweet-card": { policy: "shared" } };
  await maint.start();
  lockKey(maint, true);
  maint.write(SYNC, people(PEOPLE, more));
  await maint.cycle();
  push("carol", { [SYNC]: people([...PEOPLE, "dave"]) });
  await maint.cycle();
  lockKey(maint, false);
  for (let round = 0; round < 2; round++) await maint.cycle();
  assert.deepEqual(JSON.parse(team.remote(SYNC)), JSON.parse(people([...PEOPLE, "dave"], more)));
  assert.deepEqual(maint.config.trustedMaintainers(), [...PEOPLE, "dave"]);
});

const recordsAt = ({ s: { git, remote } }) => git(remote, "ls-tree", "-r", "--name-only", "collab").split("\n").filter(p => p.includes("conflicts/")).map(p => JSON.parse(git(remote, "show", `collab:${p}`)))
  .map(({ path: p, pointer, base, ours, theirs, oursLogin, theirsLogin }) => [p, pointer.join("/"), base, ours, theirs, oursLogin, theirsLogin].join(" ")).sort();

test("a setting that a colleague changes again and again while the maintainer's own value waits goes out with one conflict record, from the value both started with to the ones that count now", async t => {
  const { team, push, device } = signedTeam(t), maint = device("maint");
  await maint.start();
  lockKey(maint, true);
  await change(maint, { width: 300, showHidden: "his" });
  await maint.cycle();
  for (const hers of [{ width: 101, showHidden: "hers" }, { width: 102, showHidden: "hers" }, { width: 103, showHidden: "hers", more: true }]) {
    push("carol", { [SHARED]: json({ ...OWN, ...hers }) });
    await maint.cycle();
    if (hers.width === 102) await change(maint, { width: 400 });
  }
  lockKey(maint, false);
  for (let round = 0; round < 2; round++) await maint.cycle();
  assert.deepEqual(JSON.parse(team.remote(SHARED)), { ...OWN, width: 400, showHidden: "his", more: true });
  assert.deepEqual(recordsAt(team), [`${SHARED} showHidden true "his" "hers" maint carol`, `${SHARED} width 200 400 103 maint carol`]);
});

for (const [what, last] of [["writes something else over it", { width: 5, foreign: true }], ["writes something else over it and then puts it back", { width: 100 }]]) {
  test(`the conflict record of a waiting setting names the maintainer whose value counts, not somebody without the right who ${what}`, async t => {
    const { team, push, device } = signedTeam(t), maint = device("maint");
    await maint.start();
    lockKey(maint, true);
    await change(maint, { width: 300 });
    await maint.cycle();
    push("carol", { [SHARED]: json({ ...OWN, width: 100 }) });
    for (const theirs of [{ width: 5, foreign: true }, last]) if (JSON.parse(team.remote(SHARED)).width !== theirs.width) push("bob", { [SHARED]: json({ ...OWN, ...theirs }) });
    await maint.cycle();
    lockKey(maint, false);
    for (let round = 0; round < 2; round++) await maint.cycle();
    assert.deepEqual(JSON.parse(team.remote(SHARED)), { ...OWN, width: 300 });
    assert.deepEqual(recordsAt(team), [`${SHARED} width 200 300 100 maint carol`]);
  });
}

test("changes that wait on two computers of one maintainer both go out, and nothing of a refused version that came in between", async t => {
  const { team, push, device } = signedTeam(t), first = device("maint");
  await first.start();
  const second = await team.copyOf(first, "second-device"), both = [first, second];
  await second.start();
  for (const [computer, more] of [[first, { width: 300 }], [second, { order: ["z"] }]]) { lockKey(computer, true); await change(computer, more); await computer.cycle(); }
  push("bob", { [SHARED]: json({ showHidden: false, foreign: true }) });
  for (const computer of both) await computer.cycle();
  lockKey(second, false);
  for (const computer of [second, first]) await computer.cycle();
  lockKey(first, false);
  for (const computer of both) await computer.cycle();
  for (const text of [team.remote(SHARED), ...both.flatMap(computer => [computer.read(SHARED), computer.read(DATA)])]) assert.deepEqual(JSON.parse(text), { ...OWN, width: 300, order: ["z"] });
});

for (const [who, next] of [["a maintainer", { ...RULES, hers: true }], ["somebody without the right", { ...RULES, foreign: true }]]) {
  test(`what a member wrote into a team file before the account was known is undone as soon as it is, and nothing of it is sent, when ${who} changed the file meanwhile`, async t => {
    const { team, push, device } = signedTeam(t), bob = device("bob");
    await bob.start();
    await bob.quit();
    bob.write(ACCESS, json({ ...RULES, mine: true }));
    push(who === "a maintainer" ? "carol" : "dave", { [ACCESS]: json(next) });
    bob.open();
    const { api } = bob.plugins.plugins["orbit-identity"], { getActor } = api;
    api.getActor = () => null;
    await bob.engine.cycle("startup");
    assert.deepEqual([bob.config.role, read(bob, ACCESS).mine, read(bob, ACCESS).foreign], ["unknown", true, undefined]);
    api.getActor = getActor;
    await bob.start();
    await bob.cycle();
    assert.deepEqual([bob.config.role, read(bob, ACCESS), JSON.parse(team.remote(ACCESS))], ["member", next, next]);
    assert.deepEqual(bob.status(), []);
  });
}

function lockable(team, maint) {
  const key = path.join(team.s.root, "maint_key"), lock = `${key}.locked`, signer = path.join(team.s.root, "signer.sh");
  fs.writeFileSync(signer, `#!/bin/sh\nif [ "$2" = sign ] && [ -e '${lock}' ]; then echo 'Load key "${key}": incorrect passphrase supplied to decrypt private key' >&2; exit 1; fi\nexec ssh-keygen "$@"\n`, { mode: 0o755 });
  team.s.git(maint.dir, "config", "gpg.ssh.program", signer);
  return { key, lock, async tryAgain() { if (maint.engine.signing.failure) maint.engine.signing.failure.at -= 61000; await maint.cycle(); } };
}

test("a setting that waits because its key is locked goes out with one conflict record, also when signing was tried again between the colleague's changes", async t => {
  const { team, push, device } = signedTeam(t), maint = device("maint"), { key, lock, tryAgain } = lockable(team, maint);
  await maint.start();
  fs.writeFileSync(lock, "");
  await change(maint, { width: 300 });
  await maint.cycle();
  assert.ok(maint.engine.signing.failure, "the commit was tried and could not be signed");
  for (const width of [101, 102, 103]) {
    push("carol", { [SHARED]: json({ ...OWN, width }) });
    await maint.cycle();
    await tryAgain();
    assert.equal(JSON.parse(team.remote(SHARED)).width, width);
  }
  const early = recordsAt(team);
  fs.unlinkSync(lock);
  for (let round = 0; round < 2; round++) await tryAgain();
  assert.equal(JSON.parse(team.remote(SHARED)).width, 300);
  assert.deepEqual([early, recordsAt(team)], [[], [`${SHARED} width 200 300 103 maint carol`]]);
});

test("a conflict record that was on its way when the key turned out to be locked waits on the device again with its setting, and the member reads once which key it is", async t => {
  const { team, push, device } = signedTeam(t), maint = device("maint"), { key, lock, tryAgain } = lockable(team, maint);
  const told = () => maint.config.problems.get("signing-key") || "", onTheWay = () => team.s.git(maint.dir, "ls-files", "-co", "--exclude-standard").split("\n").filter(p => p.includes("conflicts/"));
  await maint.start();
  fs.writeFileSync(lock, "");
  await change(maint, { width: 300 });
  await maint.cycle();
  push("carol", { [SHARED]: json({ ...OWN, width: 101 }) });
  await maint.cycle();
  maint.write("Notes/plan.md", "his words\n");
  await maint.restart();
  await maint.cycle();
  assert.ok(maint.engine.signing.failure, "signing was tried again after the restart");
  assert.deepEqual([team.remote("Notes/plan.md"), JSON.parse(team.remote(SHARED)).width, recordsAt(team), onTheWay()], ["his words\n", 101, [], []]);
  assert.ok(told().includes(key), told());
  push("carol", { [SHARED]: json({ ...OWN, width: 102 }) });
  await maint.cycle();
  fs.unlinkSync(lock);
  await tryAgain();
  assert.deepEqual([JSON.parse(team.remote(SHARED)).width, recordsAt(team), told()], [300, [`${SHARED} width 200 300 102 maint carol`], ""]);
  assert.equal(notices.filter(text => String(text).includes(key)).length, 1);
});

test("the sentence about a key that cannot sign stays no longer than the failure when Orbit Sync starts a new engine, as after another fetch interval", async t => {
  const { team, device } = signedTeam(t), maint = device("maint"), { key, lock } = lockable(team, maint);
  const names = () => (maint.config.problems.get("signing-key") || "").includes(key);
  const syncAnew = async text => {
    const { plugin, git } = maint, old = plugin.engine;
    await old.retire();
    const engine = (maint.engine = plugin.engine = plugin.createEngine(maint.dir, "git"));
    Object.assign(engine, { git, stopped: false, armCommit() {} });
    maint.write("Notes/plan.md", text);
    await maint.cycle();
    assert.equal(team.remote("Notes/plan.md"), text);
  };
  await maint.start();
  fs.writeFileSync(lock, "");
  await change(maint, { width: 300 });
  await maint.cycle();
  assert.ok(names(), "the key is named");
  await syncAnew("his words\n");
  assert.ok(names(), "the key still cannot sign");
  assert.equal(notices.filter(text => String(text).includes(key)).length, 1);
  fs.unlinkSync(lock);
  await syncAnew("his next words\n");
  assert.deepEqual([names(), JSON.parse(team.remote(SHARED)).width], [false, 300]);
});

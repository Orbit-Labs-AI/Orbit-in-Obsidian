import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createTeam, never, release, syncFile, APP, LIST, SYNC } from "./held-device.mjs";

const SPLIT = "orbit-split-explorer", SHARED = `Tools/obsidian/plugins/${SPLIT}.json`, DATA = `.obsidian/plugins/${SPLIT}/data.json`, ACCESS = "Tools/obsidian/access.json", SIGNERS = "Tools/obsidian/allowed_signers";
const PEOPLE = ["maint", "carol"], members = [...PEOPLE, "bob"].map(id => ({ id, label: id })), json = value => `${JSON.stringify(value, null, 2)}\n`, shared = { [SPLIT]: { policy: "shared" } };
const START = { [SHARED]: { showHidden: true, width: 200, order: ["a", "b"] }, [ACCESS]: { schema: 1, enforce: false, rules: { "Start/": "maint" } }, [APP]: { alwaysUpdateLinks: true, width: 200 } }, ALL = Object.keys(START);
const refused = (file, n) => ({ ...(file === SHARED ? { showHidden: false } : START[file]), foreign: `value ${n}` });

function open(t, { signed = true, by = signed ? "maint" : "bob", login = "maint" } = {}) {
  const team = createTeam({ [SYNC]: syncFile(PEOPLE, shared), [LIST]: JSON.stringify([SPLIT]), ...release({ [SPLIT]: "v1" }), ...Object.fromEntries(ALL.map(file => [file, json(START[file])])) }), { s } = team, keys = {};
  t.after(() => team.cleanup());
  const as = (name, isSigned) => ["-c", `user.name=${name}`, "-c", `user.email=${name}@users.noreply.github.com`, ...(isSigned ? ["-c", "gpg.format=ssh", "-c", `user.signingkey=${keys[name]}`] : [])];
  const push = (name, files, isSigned = false) => {
    s.git(s.maint, "pull", "-q", "--ff-only", "origin", "collab");
    for (const [file, text] of Object.entries(files)) s.write(s.maint, file, text);
    s.git(s.maint, "add", "-A");
    s.git(s.maint, ...as(name, isSigned), "commit", "-q", ...(isSigned ? ["-S"] : []), "-m", `by ${name}`);
    s.git(s.maint, "push", "-q", "origin", "collab");
  };
  if (signed) {
    for (const name of PEOPLE) {
      keys[name] = path.join(s.root, `${name}_key`);
      execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", keys[name]], { stdio: "pipe" });
    }
    push("maint", { [SIGNERS]: PEOPLE.map(name => `${name}@users.noreply.github.com ${fs.readFileSync(`${keys[name]}.pub`, "utf8").trim()}\n`).join("") }, true);
  }
  const device = team.device("own-device", { login, enabled: [SPLIT], members });
  if (signed) for (const [option, value] of [["gpg.format", "ssh"], ["user.signingkey", keys[login]], ["commit.gpgsign", "true"]]) s.git(device.dir, "config", option, value);
  device.write(DATA, json(START[SHARED]));
  const at = file => JSON.parse(device.read(file)), capture = () => device.config.serial(() => device.config.applySettings(SPLIT));
  const world = {
    team, device, at, push, capture,
    refuse: (n, files = [SHARED]) => push(by, Object.fromEntries(files.map(file => [file, json(refused(file, n))]))),
    async change(more, files = [SHARED]) {
      for (const file of files) device.write(file === SHARED ? DATA : file, json({ ...at(file === SHARED ? DATA : file), ...more }));
      if (files.includes(SHARED)) await capture();
    },
    lockKey(isLocked) { device.engine.signing.failure = isLocked ? { at: Date.now() + 3600000, message: "the key is locked" } : null; },
    onlyHis(more, when, files = [SHARED]) {
      for (const file of files) assert.deepEqual(at(file), { ...START[file], ...more }, `${file} on his disk ${when}`);
      if (files.includes(SHARED)) assert.deepEqual(at(DATA), at(SHARED), `the plugin's own settings ${when}`);
    },
    async wentOut(more, files = [SHARED]) {
      await device.cycle();
      for (const file of files) {
        assert.deepEqual(JSON.parse(team.remote(file)), { ...START[file], ...more }, `what the team gets of ${file}`);
        assert.deepEqual([(await device.config.authorship(file)).trusted, team.lastAuthor(file).split(":")[0]], [true, login]);
      }
      world.onlyHis(more, "at the end", files);
      assert.deepEqual(s.git(s.remote, "ls-tree", "-r", "--name-only", "collab").split("\n").filter(p => p.includes("(conflict ")), [], "no copy of a settings file goes to the team");
      assert.deepEqual([...device.config.problems.values()], [], "nothing is left to say");
    },
  };
  return world;
}

for (const [who, signed, files] of [["somebody writes in the maintainer's name without a signature", true, ALL], ["a member writes after his device has put it right three times", false, [SHARED]]]) {
  test(`a value that ${who} is off his disk after every pull that brings another one, and his next change goes out without it`, async t => {
    const { device, refuse, change, onlyHis, wentOut } = open(t, { signed });
    await device.start();
    if (!signed) device.config.heldFiles.publishes.set(SHARED, 3);
    for (const n of [1, 2, 3]) {
      refuse(n, files);
      await device.cycle();
      onlyHis({}, `after pull ${n}`, files);
    }
    await change({ width: 300 }, files);
    await wentOut({ width: 300 }, files);
  });
}

test("refused settings that came while Obsidian was closed are replaced at the start, and the maintainer's next change goes out without them", async t => {
  const { device, refuse, change, onlyHis, wentOut } = open(t);
  await device.start();
  await device.quit();
  refuse(1, ALL);
  device.pullOnly();
  await device.open().start();
  onlyHis({}, "after the start", ALL);
  await device.restart();
  refuse(2, ALL);
  await device.cycle();
  onlyHis({}, "after the next pull", ALL);
  await change({ width: 300 }, ALL);
  await wentOut({ width: 300 }, ALL);
});

for (const [on, before] of [["", 0], [", made on top of a version that the device had put back,", 1]]) {
  test(`a maintainer's change${on} that Git cannot sign yet stays in use while somebody else changes the same settings, and goes out alone as soon as it can`, async t => {
    const { device, refuse, change, lockKey, onlyHis, wentOut } = open(t);
    await device.start();
    if (before) { refuse(before, ALL); await device.cycle(); }
    lockKey(true);
    await change({ width: 300 }, ALL);
    await device.cycle();
    for (const n of [1, 2]) {
      refuse(before + n, ALL);
      await device.cycle();
      onlyHis({ width: 300 }, `after pull ${n}`, ALL);
    }
    await change({ height: 40 }, ALL);
    lockKey(false);
    await wentOut({ width: 300, height: 40 }, ALL);
  });
}

test("what another maintainer changed is joined into a change that waits, setting by setting, also when somebody else has written over it since, and a setting that both changed goes out with a conflict record", async t => {
  const { team, device, push, change, lockKey, onlyHis, wentOut } = open(t), hers = { order: ["b"], hers: true };
  await device.start();
  lockKey(true);
  await change({ width: 300 });
  await device.cycle();
  push("carol", { [SHARED]: json({ ...START[SHARED], ...hers, width: 100 }) }, true);
  push("maint", { [SHARED]: json({ order: [], foreign: "value" }) });
  for (let round = 0; round < 2; round++) await device.cycle();
  onlyHis({ ...hers, width: 300 }, "after the pull");
  lockKey(false);
  await wentOut({ ...hers, width: 300 });
  const { git, remote } = team.s, records = git(remote, "ls-tree", "-r", "--name-only", "collab").split("\n").filter(p => p.includes("conflicts/")).map(p => JSON.parse(git(remote, "show", `collab:${p}`)));
  assert.deepEqual(records.map(({ path: p, pointer, ours, theirs, oursLogin }) => [p, pointer, ours, theirs, oursLogin]), [[SHARED, ["width"], "300", "100", "maint"]]);
});

test("a change made while Obsidian was closed stays when the first pull comes before the account is known", async t => {
  const { device, refuse, change, onlyHis, wentOut } = open(t, { signed: false }), files = [ACCESS, APP];
  await device.start();
  await device.quit();
  await change({ width: 300 }, files);
  refuse(1, files);
  device.open();
  const { api } = device.plugins.plugins["orbit-identity"], { getActor } = api;
  api.getActor = () => null;
  await device.engine.cycle("startup");
  assert.equal(device.config.role, "unknown");
  onlyHis({ width: 300 }, "after the pull", files);
  api.getActor = getActor;
  await device.start();
  await wentOut({ width: 300 }, files);
});

for (const [moment, cut] of [["the setting is changed at the moment in which the refused version lands", false], ["Obsidian quits at that moment and reads the settings at the next start before the pull is finished", true]]) {
  test(`the maintainer's change goes out without the refused value when ${moment}`, async t => {
    const { device, at, refuse, change, capture, onlyHis, wentOut } = open(t), { engine } = device, { moveBranch } = engine;
    await device.start();
    refuse(1);
    const landed = new Promise(resolve => {
      engine.moveBranch = async (...args) => {
        if (!("foreign" in at(SHARED))) return moveBranch.apply(engine, args);
        if (!cut) await change({ width: 300 });
        resolve();
        return cut ? never() : moveBranch.apply(engine, args);
      };
    });
    await Promise.race([device.cycle(), cut ? landed : never()]);
    if (cut) {
      await device.quit({ clean: false });
      device.write(DATA, json({ ...START[SHARED], width: 300 }));
      await device.open().start("settings first");
    } else engine.moveBranch = moveBranch;
    await capture();
    await device.cycle();
    onlyHis({ width: 300 }, "after the pull");
    await wentOut({ width: 300 });
  });
}

test("where several versions of the maintainers count together, a refused one brings nothing into them, pull after pull", async t => {
  const { team: { s }, device, refuse, change, onlyHis, wentOut } = open(t, { signed: false }), git = (...args) => s.git(s.maint, ...args);
  await device.start();
  await device.cycle();
  git("pull", "-q", "--ff-only", "origin", "collab");
  git("checkout", "-qb", "one");
  s.commit(s.maint, "one", { [SHARED]: json({ ...START[SHARED], one: true }) });
  git("checkout", "-qb", "other", "collab");
  s.commit(s.maint, "other", { [SHARED]: json({ ...START[SHARED], other: true }) }, "carol");
  git("checkout", "-q", "collab");
  s.commit(s.maint, "hers", { [SHARED]: json(refused(SHARED, 0)) }, "bob");
  git("-c", "user.name=bob", "-c", "user.email=bob@users.noreply.github.com", "merge", "-q", "-s", "ours", "-m", "merge", "one", "other");
  git("push", "-q", "origin", "collab");
  device.config.heldFiles.publishes.set(SHARED, 3);
  await device.cycle();
  onlyHis({ one: true, other: true }, "after the pull that brings them");
  for (const n of [1, 2]) {
    refuse(n);
    await device.cycle();
    onlyHis({ one: true, other: true }, `after pull ${n}`);
  }
  await change({ width: 300 });
  await wentOut({ one: true, other: true, width: 300 });
});

test("somebody who becomes a maintainer finds the version that counts on their disk, not the refused one that stood there before", async t => {
  const { device, at, push, refuse, change, wentOut } = open(t, { signed: false, by: "carol", login: "bob" });
  push("carol", { [SYNC]: syncFile(["maint"], shared) });
  await device.start();
  refuse(1, [ACCESS]);
  await device.cycle();
  assert.deepEqual(at(ACCESS), refused(ACCESS, 1), "a member has the file as the team has it, without effect");
  push("maint", { [SYNC]: syncFile(["maint", "bob"], shared) });
  for (let round = 0; round < 2; round++) await device.cycle();
  assert.deepEqual(at(ACCESS), START[ACCESS]);
  await change({ width: 300 }, [ACCESS]);
  await wentOut({ width: 300 }, [ACCESS]);
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { countingGit, notices, require, scratch, syncFile, trust } from "./config-fixtures.mjs";
import { createTeam, release, LIST, APP } from "./held-device.mjs";

const { mergeFile } = require("../src/merge"), { t: said } = require("../../orbit-core/runtime/i18n");
const SYNC = "Tools/obsidian/sync.json", ACCESS = "Tools/obsidian/access.json", options = { configDir: ".obsidian", syncPaths: [SYNC, "tools/obsidian/sync.json"] };
const CONTRADICTS = "Two changes by maintainers contradict each other in {path} ({settings}); one of them is in use. Save the file again if the other one should count.";
const printed = value => `${JSON.stringify(value, null, 2)}\n`, local = { policy: "local" }, shared = { policy: "shared" };
const rules = more => printed({ schema: 1, enforce: true, rules: { "Product/": "maint", ...more } }), settings = (maintainers, plugins = {}) => printed({ schema: 1, maintainers, plugins });

function historyOf(t, p) {
  const s = scratch(), { git } = countingGit(s.maint, s.env), shas = new Map(), run = (...args) => s.git(s.maint, ...args).trim();
  t.after(() => s.cleanup());
  const at = (sha, file = p) => s.git(s.maint, "show", `${sha}:${file}`);
  const commit = (name, author, from, text) => {
    s.env.GIT_COMMITTER_DATE = s.env.GIT_AUTHOR_DATE = `2026-01-01T10:${String(shas.size).padStart(2, "0")}:00Z`;
    for (const [file, content] of Object.entries({ [SYNC]: settings(["maint", "carol"]), [p]: text, "note.md": name })) s.write(s.maint, file, content);
    run("add", "-A");
    shas.set(name, run("-c", `user.name=${author}`, "-c", `user.email=${author}@users.noreply.github.com`, "commit-tree", run("write-tree"), ...from.flatMap(parent => ["-p", shas.get(parent)]), "-m", name));
    run("reset", "-q", "--hard", shas.get(name));
  };
  const merge = (name, author, from) => {
    const [ours, theirs] = from.map(parent => shas.get(parent)), [base, a, b] = [run("merge-base", ours, theirs), ours, theirs].map(sha => Buffer.from(at(sha)));
    commit(name, author, from, mergeFile({ path: p, base, ours: a, theirs: b }).content.toString("utf8"));
  };
  const inUse = async () => {
    trust.clearTrustCaches();
    const context = { signatures: new Map() }, chain = await trust.maintainerAuthority(git, { ...options, context }), who = await trust.authorship(git, p, chain, [], null, { ...options, context });
    return { who, chain, name: [...shas].find(([, sha]) => sha === who.sha)?.[0], value: JSON.parse(await trust.textAtCommit(git, who.sha, p)) };
  };
  return { s, git, commit, merge, inUse };
}

const older = {}, newer = { "Plans/": "maint" }, latest = { ...newer, "Own/": "maint" };
for (const [what, steps, expected] of [
  ["joins two older versions and is then put on top of the last one", [
    ["first", "maint", [], older], ["open", "maint", ["first"], { "Product/": "everyone" }], ["last", "maint", ["open"], newer], ["joined", "bob", ["first", "open"], { "Product/": "everyone" }, " \n"], ["top", "bob", ["last", "joined"], { "Product/": "everyone" }, " \n"],
  ], newer],
  ["keeps the older side, and a maintainer's device merges it by itself", [
    ["first", "maint", [], older], ["last", "maint", ["first"], newer], ["note", "bob", ["first"], older], ["hers", "bob", ["note", "last"], older], ["busy", "maint", ["last"], newer], ["automatic", "maint", ["busy", "hers"]],
  ], newer],
  ["keeps the older side, and a maintainer had changed another rule meanwhile", [
    ["first", "maint", [], older], ["before", "maint", ["first"], newer], ["note", "bob", ["first"], older], ["hers", "bob", ["note", "before"], older], ["last", "maint", ["before"], latest], ["automatic", "maint", ["last", "hers"]],
  ], latest],
  ["joins once more what a maintainer had joined and then taken back", [
    ["first", "maint", [], { "A/": "maint", "B/": "maint" }], ["one", "maint", ["first"], { "A/": "everyone", "B/": "maint" }], ["other", "carol", ["first"], { "A/": "maint", "B/": "everyone" }], ["both", "maint", ["one", "other"]],
    ["last", "maint", ["both"], { "A/": "maint", "B/": "maint", "C/": "maint" }], ["again", "bob", ["one", "other"]], ["top", "bob", ["last", "again"]],
  ], { "A/": "maint", "B/": "maint", "C/": "maint" }],
]) test(`the maintainers' last version stays in use when a member's merge ${what}`, async t => {
  const { commit, merge, inUse } = historyOf(t, ACCESS);
  for (const [name, author, from, more, end = ""] of steps) if (more) commit(name, author, from, rules(more) + end); else merge(name, author, from);
  const { who, name, value } = await inUse();
  assert.deepEqual([who.trusted, name, value], [false, "last", JSON.parse(rules(expected))]);
});

test("what two devices of the maintainers had changed is in use together when the merge that joined it does not count, also after Git has cleaned up", async t => {
  const { s, git, commit, merge, inUse } = historyOf(t, ACCESS);
  commit("first", "maint", [], rules());
  commit("one", "maint", ["first"], rules({ "One/": "maint" }));
  commit("other", "carol", ["first"], rules({ "Other/": "carol" }));
  commit("hers", "bob", ["first"], rules({ "Hers/": "bob" }));
  merge("mixed", "maint", ["one", "hers"]);
  merge("top", "carol", ["other", "mixed"]);
  const { who, chain, value } = await inUse(), { apart } = who;
  assert.deepEqual([who.trusted, who.login, value, apart], [false, "bob", JSON.parse(rules({ "Other/": "carol", "One/": "maint" })), undefined]);
  const kept = JSON.parse(JSON.stringify(trust.serializeMemo({ ...trust.emptyMemo(), who: new Map([[ACCESS, who]]) }, "")));
  assert.deepEqual(kept.who, [], "no record names a version that Git may remove");
  fs.rmSync(path.join(s.maint, ".git", "objects", who.sha.slice(0, 2), who.sha.slice(2)));
  assert.deepEqual((await inUse()).value, value);
  const context = { signatures: new Map() }, use = text => { if (JSON.parse(text).rules["One/"]) throw new Error("unusable"); return JSON.parse(text); };
  assert.deepEqual(await trust.newestUsable(git, ACCESS, chain, [], { ...options, context }, use), JSON.parse(rules()), "a joined version that cannot be used gives way to an older one");
});

test("three versions beside each other are in use together, whichever of them a member's merges had kept", async t => {
  const { commit, inUse } = historyOf(t, ACCESS);
  commit("first", "maint", [], rules({ "Old/": "maint" }));
  commit("one", "maint", ["first"], rules({ "Old/": "maint", "One/": "maint" }));
  commit("two", "carol", ["first"], rules({ "Two/": "carol" }));
  commit("three", "maint", ["first"], rules({ "Old/": "maint", "Three/": "maint" }));
  commit("hers", "bob", ["one", "two"], rules({ "Old/": "maint", "One/": "maint" }));
  commit("top", "bob", ["hers", "three"], rules({ "Old/": "maint" }));
  const { who, value } = await inUse();
  assert.deepEqual([who.trusted, who.apart, value], [false, undefined, JSON.parse(rules({ "One/": "maint", "Two/": "carol", "Three/": "maint" }))]);
});

test("a member's merge of what maintainers wrote counts when it holds exactly what is in use, with the names in charge", async t => {
  const { commit, merge, inUse } = historyOf(t, SYNC);
  commit("start", "maint", [], settings(["maint", "carol", "dave"]));
  commit("theirs", "maint", ["start"], settings(["maint", "carol"], { theirs: local }));
  commit("leaves", "maint", ["start"], settings(["carol"]));
  merge("joined", "maint", ["leaves", "theirs"]);
  const { who, chain, name, value } = await inUse();
  assert.deepEqual([chain.maintainers, who.trusted, who.reason, name, value], [["carol"], true, undefined, "joined", JSON.parse(settings(["carol"], { theirs: local }))]);
});

test("of two changes that contradict each other the newer one is in use as a whole, everything else stays, and the setting is named", async t => {
  const { commit, inUse } = historyOf(t, SYNC), start = { alpha: local };
  commit("start", "maint", [], settings(["maint", "carol"], start));
  commit("one", "maint", ["start"], settings(["maint", "carol"], { alpha: { policy: "keys", keys: ["a"] }, one: local }));
  commit("other", "carol", ["start"], settings(["maint", "carol"], { alpha: shared, other: local }));
  commit("top", "bob", ["one", "other"], settings(["maint", "carol", "bob"], start));
  const { who, value } = await inUse();
  assert.deepEqual([who.trusted, who.apart, value.maintainers, value.plugins], [false, ["alpha"], ["maint", "carol"], { alpha: shared, other: local, one: local }]);
});

test("a version that a maintainer left out in a merge stays out when a member changes the file afterwards", async t => {
  const { commit, inUse } = historyOf(t, ACCESS);
  commit("first", "maint", [], rules());
  commit("kept", "maint", ["first"], rules({ "Kept/": "maint" }));
  commit("dropped", "carol", ["first"], rules({ "Dropped/": "carol" }));
  commit("chosen", "maint", ["kept", "dropped"], rules({ "Kept/": "maint" }));
  assert.deepEqual([(await inUse()).who.trusted, (await inUse()).name], [true, "chosen"]);
  commit("top", "bob", ["chosen"], rules({ "Hers/": "bob" }));
  const { who, name, value } = await inUse();
  assert.deepEqual([who.trusted, name, value], [false, "chosen", JSON.parse(rules({ "Kept/": "maint" }))]);
});

test("when a member's merge sets aside what two maintainers had changed, every device goes on with both changes, the maintainer's device brings them back, and each says which contradicting one it uses", async t => {
  const members = ["maint", "carol", "bob"].map(id => ({ id, label: id })), people = ["maint", "carol"], start = { alpha: local };
  const team = createTeam({ [SYNC]: syncFile(people, start), [LIST]: JSON.stringify(["tasks"]), ...release({ tasks: "v1" }), [APP]: "{\"a\":1}" }), { s } = team, git = (...args) => s.git(s.maint, ...args);
  t.after(() => team.cleanup());
  const [maint, bob] = [team.device("maintainer", { login: "maint", enabled: ["tasks"], members }), team.device("member", { login: "bob", enabled: ["tasks"], members })];
  for (const device of [maint, bob]) await device.start();
  git("pull", "-q", "--ff-only", "origin", "collab");
  git("checkout", "-qb", "one");
  s.commit(s.maint, "one", { [SYNC]: syncFile(people, { alpha: { policy: "keys", keys: ["a"] }, one: local }) });
  git("checkout", "-qb", "other", "collab");
  s.env.GIT_COMMITTER_DATE = new Date(Date.now() + 60000).toISOString();
  s.commit(s.maint, "other", { [SYNC]: syncFile(people, { alpha: shared, other: local }) }, "carol");
  delete s.env.GIT_COMMITTER_DATE;
  git("checkout", "-q", "collab");
  s.commit(s.maint, "hers", { [SYNC]: syncFile([...people, "bob"], { ...start, hers: local }) }, "bob");
  git("-c", "user.name=bob", "-c", "user.email=bob@users.noreply.github.com", "merge", "-q", "-s", "ours", "-m", "merge", "one", "other");
  git("push", "-q", "origin", "collab");
  const text = said(CONTRADICTS, { path: SYNC, settings: "alpha" }), inUse = { alpha: shared, one: local, other: local }, sorted = plugins => Object.fromEntries(Object.entries(plugins).sort()), policies = device => Object.keys(sorted(device.config.sync.plugins));
  const problems = device => [...device.config.problems.values()].join("\n");
  await bob.cycle();
  assert.deepEqual(policies(bob), Object.keys(inUse));
  assert.ok(problems(bob).includes(text), problems(bob));
  notices.length = 0;
  await maint.cycle();
  assert.ok(notices.some(line => line.includes(text)), notices.join("\n"));
  for (let round = 0; round < 3; round++) for (const device of [maint, bob]) await device.cycle();
  const { maintainers, plugins } = JSON.parse(team.remote(SYNC));
  assert.deepEqual([maintainers, sorted(plugins)], [people, inUse]);
  for (const device of [maint, bob]) assert.deepEqual([policies(device), problems(device)], [Object.keys(inUse), ""]);
});

test("a member's device keeps both maintainers' changes in use after a restart while no maintainer is online, and two maintainers' devices that come back together put them back once", async t => {
  const members = ["maint", "carol", "bob"].map(id => ({ id, label: id }));
  const team = createTeam({ [SYNC]: syncFile(["maint", "carol"]), [LIST]: JSON.stringify(["tasks"]), ...release({ tasks: "v1" }), [ACCESS]: rules() }), { s } = team, git = (...args) => s.git(s.maint, ...args);
  t.after(() => team.cleanup());
  const [maint, carol, bob] = ["maint", "carol", "bob"].map(login => team.device(`${login}-device`, { login, enabled: ["tasks"], members }));
  for (const device of [maint, carol, bob]) await device.start();
  git("pull", "-q", "--ff-only", "origin", "collab");
  git("checkout", "-qb", "one");
  s.commit(s.maint, "one", { [ACCESS]: rules({ "One/": "maint" }) });
  git("checkout", "-qb", "other", "collab");
  s.commit(s.maint, "other", { [ACCESS]: rules({ "Other/": "carol" }) }, "carol");
  git("checkout", "-q", "collab");
  s.commit(s.maint, "hers", { [ACCESS]: rules({ "Hers/": "bob" }) }, "bob");
  git("-c", "user.name=bob", "-c", "user.email=bob@users.noreply.github.com", "merge", "-q", "-s", "ours", "-m", "merge", "one", "other");
  git("push", "-q", "origin", "collab");
  const both = ["One/", "Other/", "Product/"], named = text => Object.keys(JSON.parse(text).rules).sort();
  await bob.cycle();
  await bob.quit();
  s.git(bob.dir, "gc", "-q", "--prune=now");
  await bob.open().start();
  assert.deepEqual(named(await bob.config.trustedText(ACCESS)), both);
  await Promise.all([maint.cycle(), carol.cycle()]);
  for (const device of [maint, carol, bob]) await device.cycle();
  assert.deepEqual(named(team.remote(ACCESS)), both);
  for (const device of [maint, carol, bob]) assert.deepEqual([named(await device.config.trustedText(ACCESS)), [...device.config.problems.values()], device.status()], [both, [], []]);
  assert.equal(s.git(s.remote, "log", "--format=%s", "collab", "--", ACCESS).trim().split("\n").length, 3, "the team, the member's change, and one commit that puts both back");
});

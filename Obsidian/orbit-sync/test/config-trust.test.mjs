import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { scratch, countingGit, trust, notices, installWindow, configSyncFor, pluginManager, deviceEngine, syncFile, sha256 } from "./config-fixtures.mjs";

const SYNC = "Tools/obsidian/sync.json";
const FORGED_AUTHOR = "maint <maint@users.noreply.github.com>";
const chainOptions = { syncPaths: [SYNC, "tools/obsidian/sync.json"], configDir: ".obsidian", signersPaths: ["Tools/obsidian/allowed_signers"], manifestPaths: ["Tools/obsidian/collaboration-plugins.json", "Tools/obsidian/team-plugins.json"] };

async function authority(s, dir, extra = {}) {
  const { git } = countingGit(dir, s.env);
  return trust.maintainerAuthority(git, { ...chainOptions, context: { signatures: new Map() }, ...extra });
}

test("a hand-over keeps every file the former maintainer wrote trusted, and judges later commits by the new list", async () => {
  const s = scratch();
  try {
    const app = s.commit(s.maint, "maint sets up the team", { [SYNC]: syncFile(["maint"]), ".obsidian/app.json": "{\"a\":1}" });
    const handover = s.commit(s.maint, "hand over", { [SYNC]: syncFile(["newmaint"]) });
    const late = s.commit(s.maint, "the former maintainer edits after the hand-over", { ".obsidian/app.json": "{\"a\":2}" });
    const chain = await authority(s, s.maint);
    assert.deepEqual(chain.maintainers, ["newmaint"]);
    assert.deepEqual(chain.versions.map(version => version.maintainers), [["maint"], ["newmaint"]]);
    assert.equal(chain.allows({ sha: app, login: "maint" }), true, "made while maint maintained the team");
    assert.equal(chain.allows({ sha: handover, login: "maint" }), true, "the hand-over itself is maint's");
    assert.equal(chain.allows({ sha: late, login: "maint" }), false, "after the hand-over maint is a member");
    const { git } = countingGit(s.maint, s.env);
    const who = await trust.authorship(git, ".obsidian/app.json", chain, [], null, chainOptions);
    assert.equal(who.trusted, false);
    assert.equal(who.sha, app, "the last trusted version is the one maint wrote while maintaining");
  } finally { s.cleanup(); }
});

test("a shallow clone names the missing history instead of asking a maintainer to commit again", async t => {
  const s = scratch(), restore = installWindow();
  t.after(() => { restore(); s.cleanup(); });
  s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]) });
  s.commit(s.maint, "member note", { "note.md": "note" }, "bob");
  const dir = s.root + "/shallow";
  s.git(s.root, "clone", "-q", "--depth", "1", pathToFileURL(s.maint).href, dir);
  const { git } = countingGit(dir, s.env);
  const engine = deviceEngine(dir, git);
  const { config } = configSyncFor(dir, { git, login: "carol", engine });
  await config.readSync();
  const problems = [...config.problems];
  await config.saveTrustMemo();
  config.stop();
  assert.equal(config.sync, null);
  assert.equal(config.syncError?.error, "unreadable");
  assert.deepEqual(problems.map(([key, text]) => [key, /git fetch --unshallow/.test(text)]), [["maintainer-history", true]]);
  s.git(dir, "fetch", "-q", "--unshallow");
  trust.clearTrustCaches();
  const reopened = configSyncFor(dir, { git, login: "carol", engine }).config;
  await reopened.readSync();
  await reopened.saveTrustMemo();
  reopened.stop();
  assert.deepEqual(reopened.sync?.maintainers, ["maint"]);
});

test("a member's commit of sync.json never becomes the list, whatever it names", async () => {
  const s = scratch();
  try {
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]) });
    s.commit(s.maint, "mallory names herself", { [SYNC]: syncFile(["mallory"]) }, "mallory");
    const chain = await authority(s, s.maint);
    assert.deepEqual(chain.maintainers, ["maint"]);
    assert.equal(chain.headTrusted, false, "HEAD holds mallory's version, which is not the team's");
    assert.equal(chain.versions.length, 1);
  } finally { s.cleanup(); }
});

test("a merge that brings back a superseded sync.json is a change the merge's author must be allowed to make", async () => {
  const s = scratch();
  try {
    const v1 = s.commit(s.maint, "team", { [SYNC]: syncFile(["maint", "carol"]) });
    s.commit(s.maint, "carol leaves", { [SYNC]: syncFile(["maint"]) });
    s.git(s.maint, "checkout", "-q", "-b", "old", v1);
    s.commit(s.maint, "carol works on an old branch", { "notes/x.md": "x\n" }, "carol");
    s.git(s.maint, "-c", "user.name=carol", "-c", "user.email=carol@users.noreply.github.com", "merge", "-q", "-s", "ours", "--no-edit", "collab", "-m", "carol merges back her list");
    const chain = await authority(s, s.maint);
    assert.deepEqual(chain.maintainers, ["maint"], "the rollback does not restore carol");
    assert.equal(chain.headTrusted, false);
    s.git(s.maint, "reset", "-q", "--hard", "HEAD^");
    s.git(s.maint, "merge", "-q", "-s", "ours", "--no-edit", "collab", "-m", "maint restores the old list on purpose");
    const restored = await authority(s, s.maint);
    assert.deepEqual(restored.maintainers, ["maint", "carol"], "a maintainer may bring an old list back");
    const { git } = countingGit(s.maint, s.env);
    assert.equal((await trust.authorship(git, SYNC, restored, [], null, chainOptions)).trusted, true, "and the rest of that file counts with it");
  } finally { s.cleanup(); }
});

const listWith = (people, plugins = {}) => `${JSON.stringify({ schema: 1, maintainers: people, plugins }, null, 2)}\n`;
function mergeByMaintainer(s, { start, side, sideAuthor, main, mainAuthor = null, merged }) {
  s.commit(s.maint, "team", { [SYNC]: listWith(["maint"]) });
  if (start.length > 1) s.commit(s.maint, "the team grows", { [SYNC]: listWith(start) });
  s.git(s.maint, "checkout", "-q", "-b", "side");
  s.commit(s.maint, "on the side", { [SYNC]: side }, sideAuthor);
  s.git(s.maint, "checkout", "-q", "collab");
  s.commit(s.maint, "meanwhile", main ? { [SYNC]: main } : { "note.md": "text\n" }, mainAuthor);
  try { s.git(s.maint, "merge", "-q", "--no-commit", "--no-ff", "side"); } catch {}
  return s.commit(s.maint, "merge", { [SYNC]: merged });
}
const own = { a: { policy: "local" } };

for (const [what, start, mallorys] of [["writes herself into the list", ["maint", "dave"], ["maint", "dave", "mallory"]], ["takes a maintainer off the list", ["maint", "dave"], ["maint"]]]) {
  for (const [how, main, merged] of [["takes her text as it is", null, listWith(mallorys)], ["joins it with the maintainer's own change", listWith(start, own), listWith(mallorys, own)]]) {
    test(`a member who ${what} changes nothing about who maintains the team when a maintainer's device merges it (the merge ${how})`, async t => {
      const s = scratch();
      t.after(() => s.cleanup());
      const merge = mergeByMaintainer(s, { start, side: listWith(mallorys), sideAuthor: "mallory", main, merged });
      assert.equal(s.git(s.maint, "log", "-1", "--format=%P", merge).trim().split(" ").length, 2);
      assert.deepEqual((await authority(s, s.maint)).maintainers, start);
      s.commit(s.maint, "the maintainer's own commit", { [SYNC]: listWith(["maint", "mallory"], { b: { policy: "local" } }) });
      assert.deepEqual((await authority(s, s.maint)).maintainers, ["maint", "mallory"], "what a maintainer writes in a commit of his own still counts");
    });
  }
}

test("a maintainer's merge approves a team file only as far as every side of it was approved", async t => {
  const s = scratch(), p = "Tools/obsidian/access.json", { git } = countingGit(s.maint, s.env);
  t.after(() => s.cleanup());
  const text = (product, design) => `${JSON.stringify({ schema: 1, enforce: true, rules: { "Product/": product, "Notes/": "open", "Design/": design } }, null, 2)}\n`;
  const judge = async () => { trust.clearTrustCaches(); return trust.authorship(git, p, await authority(s, s.maint), [], null, chainOptions); };
  const join = (author, theirs, mine, merged) => {
    s.git(s.maint, "checkout", "-q", "-B", "side");
    s.commit(s.maint, "on the side", { [p]: theirs }, author);
    s.git(s.maint, "checkout", "-q", "collab");
    const own = s.commit(s.maint, "maint works meanwhile", { [p]: mine });
    try { s.git(s.maint, "merge", "-q", "--no-commit", "--no-ff", "side"); } catch {}
    return { own, merge: s.commit(s.maint, "merge", { [p]: merged }) };
  };
  s.commit(s.maint, "team", { [SYNC]: syncFile(["maint", "dave"]), [p]: text("maint", "maint") });
  const agreed = join("dave", text("dave", "maint"), text("maint", "erin"), text("dave", "erin"));
  assert.deepEqual([(await judge()).trusted, (await judge()).sha], [true, agreed.merge], "what two maintainers changed is joined");
  const mixed = join("mallory", text("mallory", "erin"), text("dave", "frank"), text("mallory", "frank"));
  let who = await judge();
  assert.deepEqual([who.trusted, who.login, who.sha], [false, "mallory", mixed.own], "the maintainer's own change stays, the member's waits");
  s.commit(s.maint, "a note", { "note.md": "text\n" });
  assert.equal((await judge()).trusted, false);
  const written = s.commit(s.maint, "the maintainer writes it himself", { [p]: text("mallory", "maint") });
  who = await judge();
  assert.deepEqual([who.trusted, who.sha], [true, written]);
  s.commit(s.maint, "the member again", { [p]: text("mallory", "mallory") }, "mallory");
  who = await judge();
  assert.deepEqual([who.trusted, who.sha], [false, written]);
});

test("what a maintainer approved by writing the file in a merge stays approved when another of his devices is joined afterwards, and what comes later does not", async t => {
  const s = scratch(), p = "Tools/obsidian/access.json", { git } = countingGit(s.maint, s.env);
  t.after(() => s.cleanup());
  const text = (product, design) => `${JSON.stringify({ schema: 1, enforce: true, rules: { "Product/": product, "Notes/": "open", "Design/": design } }, null, 2)}\n`;
  const judge = async () => { trust.clearTrustCaches(); const who = await trust.authorship(git, p, await authority(s, s.maint), [], null, chainOptions); return [who.trusted, who.sha]; };
  const joined = (branch, merged) => {
    s.git(s.maint, "checkout", "-q", "collab");
    try { s.git(s.maint, "merge", "-q", "--no-commit", "--no-ff", branch); } catch {}
    return s.commit(s.maint, "merge", { [p]: merged });
  };
  s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]), [p]: text("maint", "maint") });
  s.git(s.maint, "branch", "other-device");
  s.git(s.maint, "checkout", "-q", "-b", "feature");
  s.commit(s.maint, "a member proposes", { [p]: text("carol", "maint") }, "carol");
  const approved = joined("feature", text("carol, maint", "maint"));
  assert.deepEqual(await judge(), [true, approved]);
  s.git(s.maint, "checkout", "-q", "other-device");
  s.commit(s.maint, "maint on his other device", { [p]: text("maint", "dave") });
  const both = joined("other-device", text("carol, maint", "dave"));
  assert.deepEqual(await judge(), [true, both]);
  s.git(s.maint, "checkout", "-q", "feature");
  s.commit(s.maint, "the member goes on", { [p]: text("carol", "carol") }, "carol");
  joined("feature", text("carol, maint", "carol"));
  assert.deepEqual(await judge(), [false, both], "a change that no maintainer has seen is not approved with it");
});

test("a merge keeps what the maintainers on both sides decided about the list", async t => {
  for (const [side, main, merged, expected] of [
    [["maint", "dave", "erin"], ["maint", "dave", "frank"], ["maint", "dave", "frank", "erin"], ["maint", "dave", "frank", "erin"]],
    [["maint", "dave", "erin"], ["maint"], ["maint", "erin"], ["maint", "erin"]],
  ]) {
    const s = scratch();
    t.after(() => s.cleanup());
    mergeByMaintainer(s, { start: ["maint", "dave"], side: listWith(side), sideAuthor: "dave", main: listWith(main), merged: listWith(merged) });
    assert.deepEqual((await authority(s, s.maint)).maintainers, expected);
  }
});

function joinLists(s, { start, team, late, merge }) {
  let minute = 0;
  const at = (author, list, message) => {
    s.env.GIT_COMMITTER_DATE = s.env.GIT_AUTHOR_DATE = `2026-01-01T10:${String(minute++).padStart(2, "0")}:00Z`;
    return s.commit(s.maint, message, { [SYNC]: listWith(...list) }, author);
  };
  at("maint", [["maint"]], "the team starts");
  if (start.length > 1) at("maint", [start], "the team grows");
  s.git(s.maint, "branch", "late");
  const shared = team.map(([author, ...list]) => at(author, list, "on the team's branch"));
  s.git(s.maint, "checkout", "-q", "late");
  const own = at(late[0], late.slice(1), "on a device that was offline");
  try { s.git(s.maint, "merge", "-q", "--no-commit", "--no-ff", "collab"); } catch {}
  const joined = at(merge[0], merge.slice(1), "merge");
  const passOn = author => {
    s.git(s.maint, "checkout", "-q", "-B", "busy", shared.at(-1));
    s.commit(s.maint, "a note", { "note.md": `${author}\n` }, author);
    try { s.git(s.maint, "merge", "-q", "--no-commit", "--no-ff", joined); } catch {}
    return at(author, merge.slice(1), "the next automatic merge");
  };
  return { team: shared.at(-1), late: own, merge: joined, passOn, commit: (author, ...list) => at(author, list, "afterwards") };
}
const contradictions = {
  "a hand-over meets another change by the same maintainer": {
    start: ["maint"], team: [["maint", ["dave"]]], late: ["maint", ["maint"], own], merge: ["maint", ["dave"], own], inCharge: ["dave"], text: "merge",
  },
  "the former maintainer's change arrives after the new one has worked on the file": {
    start: ["maint"], team: [["maint", ["dave"]], ["dave", ["dave", "erin"]]], late: ["maint", ["maint"], own], merge: ["maint", ["dave", "erin"], own], inCharge: ["dave", "erin"], text: "team",
  },
  "the former maintainer's list wins the merge of the text": {
    start: ["maint"], team: [["maint", ["dave"]], ["dave", ["dave"], own]], late: ["maint", ["maint", "erin"]], merge: ["maint", ["maint", "erin"], own], inCharge: ["dave"], text: "team",
  },
  "one maintainer names two successors on two devices": {
    start: ["maint"], team: [["maint", ["dave"]]], late: ["maint", ["erin"]], merge: ["maint", ["erin"]], inCharge: ["dave", "erin"], text: "open",
  },
  "a maintainer hands over on one device and takes somebody on on the other": {
    start: ["maint"], team: [["maint", ["dave"]]], late: ["maint", ["maint", "erin"]], merge: ["maint", ["maint", "erin"]], inCharge: ["dave", "erin", "maint"], text: "open",
  },
  "two maintainers take each other off": {
    start: ["maint", "carol"], team: [["maint", ["maint"]]], late: ["carol", ["carol"]], merge: ["carol", ["carol"]], inCharge: ["carol", "maint"], text: "open",
  },
  "both maintainers step down at the same time": {
    start: ["maint", "carol"], team: [["maint", ["carol"]]], late: ["carol", ["maint"]], merge: ["carol", ["maint"]], inCharge: ["maint"], text: "merge",
  },
  "a maintainer who was taken off names somebody else": {
    start: ["maint", "carol"], team: [["maint", ["maint"]]], late: ["carol", ["erin"]], merge: ["carol", ["erin"]], inCharge: ["erin", "maint"], text: "open",
  },
  "a maintainer who was taken off names herself, after the team got a new one": {
    start: ["maint", "carol"], team: [["maint", ["maint", "dave"]], ["dave", ["dave"]]], late: ["carol", ["carol"]], merge: ["carol", ["carol"]], inCharge: ["dave"], text: "team",
  },
  "a member joins a hand-over with the former maintainer's change": {
    start: ["maint"], team: [["maint", ["dave"]]], late: ["maint", ["maint"], own], merge: ["mallory", ["mallory"], own], inCharge: ["dave", "maint"], text: "open",
  },
  "the merge names somebody who is on neither list": {
    start: ["maint"], team: [["maint", ["dave"]]], late: ["maint", ["maint"], own], merge: ["maint", ["mallory"], own], inCharge: ["dave", "maint"], text: "open",
  },
  "a maintainer who was taken off changes something else": {
    start: ["maint", "carol"], team: [["maint", ["maint"]]], late: ["carol", ["maint", "carol"], own], merge: ["carol", ["maint"], own], inCharge: ["maint"], text: "team",
  },
  "a maintainer who was taken off takes somebody on": {
    start: ["maint", "carol"], team: [["maint", ["maint"]]], late: ["carol", ["maint", "carol", "erin"]], merge: ["carol", ["maint", "carol", "erin"]], inCharge: ["maint"], text: "team",
  },
};
for (const [what, { inCharge, text, ...history }] of Object.entries(contradictions)) {
  test(`two versions of the maintainer list that contradict each other leave somebody in charge whom a maintainer named: ${what}`, async t => {
    const s = scratch(), { git } = countingGit(s.maint, s.env);
    t.after(() => s.cleanup());
    const made = joinLists(s, history), judge = async p => trust.authorship(git, p, await authority(s, s.maint), [], null, chainOptions);
    const chain = await authority(s, s.maint), who = await judge(SYNC);
    assert.deepEqual([...chain.maintainers].sort(), inCharge);
    assert.equal(who.trusted, text === "merge");
    if (text === "open") assert.equal(who.reason, "contested", "no version is put back for the team by itself");
    else assert.deepEqual([who.sha, who.reason], [made[text], undefined]);
    for (const author of inCharge) {
      made.passOn(author);
      const after = await judge(SYNC);
      assert.deepEqual([...(await authority(s, s.maint)).maintainers].sort(), inCharge, `an automatic merge on a busy device of ${author} decides nothing`);
      assert.deepEqual([after.trusted, after.reason, after.sha], [who.trusted, who.reason, who.sha]);
    }
    const next = inCharge[0], settled = made.commit(next, [next, "frank"]);
    assert.deepEqual([...(await authority(s, s.maint)).maintainers], [next, "frank"], "whoever is in charge settles it in a commit");
    assert.deepEqual([(await judge(SYNC)).trusted, (await judge(SYNC)).sha], [true, settled]);
  });
}

test("a list without a name, or no file at all, leaves the maintainers in charge who were there before", async t => {
  const s = scratch();
  t.after(() => s.cleanup());
  s.commit(s.maint, "team", { [SYNC]: listWith(["maint", "carol"]) });
  s.commit(s.maint, "the list is emptied", { [SYNC]: listWith([]) }, "carol");
  assert.deepEqual((await authority(s, s.maint)).maintainers, ["maint", "carol"]);
  s.commit(s.maint, "the file is deleted", { [SYNC]: null });
  assert.deepEqual((await authority(s, s.maint)).maintainers, ["maint", "carol"]);
  s.commit(s.maint, "a new list", { [SYNC]: listWith(["carol"]) });
  assert.deepEqual((await authority(s, s.maint)).maintainers, ["carol"]);
});

test("configuration committed before the team had a sync.json is judged by the first sync.json's list", async () => {
  const s = scratch();
  try {
    const before = s.commit(s.maint, "early settings", { ".obsidian/core-plugins.json": "{\"graph\":true}" });
    const early = s.commit(s.maint, "a member's early settings", { ".obsidian/app.json": "{}" }, "bob");
    s.commit(s.maint, "the team starts", { [SYNC]: syncFile(["maint"]) });
    const chain = await authority(s, s.maint);
    assert.equal(chain.allows({ sha: before, login: "maint" }), true);
    assert.equal(chain.allows({ sha: early, login: "bob" }), false);
  } finally { s.cleanup(); }
});

test("two unrelated first versions of sync.json give no maintainers unless this device knew one of their authors", async () => {
  const s = scratch();
  try {
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]) });
    s.git(s.maint, "checkout", "-q", "--orphan", "other");
    s.git(s.maint, "rm", "-q", "-r", "--cached", ".");
    s.commit(s.maint, "a second team", { [SYNC]: syncFile(["mallory"]) }, "mallory");
    s.git(s.maint, "checkout", "-q", "collab");
    s.git(s.maint, "merge", "-q", "--allow-unrelated-histories", "-s", "ours", "--no-edit", "other");
    const blind = await authority(s, s.maint);
    assert.equal(blind.ambiguous, true);
    assert.deepEqual(blind.maintainers, []);
    const anchored = await authority(s, s.maint, { anchor: ["maint"] });
    assert.deepEqual(anchored.maintainers, ["maint"]);
  } finally { s.cleanup(); }
});

test("B-sync-b-01: a maintainer hand-over leaves app.json and community-plugins.json on every device and disables nothing", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    const main = "console.log('demo');\n";
    s.commit(s.maint, "team", {
      [SYNC]: syncFile(["maint"]),
      ".obsidian/app.json": "{\"vimMode\":false}",
      ".obsidian/community-plugins.json": "[\"demo\"]",
      ".obsidian/plugins/demo/main.js": main,
      ".obsidian/plugins/demo/manifest.json": "{\"id\":\"demo\",\"version\":\"1.0.0\"}",
      "Tools/obsidian/collaboration-plugins.json": JSON.stringify({ plugins: { demo: { assets: { "main.js": sha256(main) } } } }),
    });
    s.commit(s.maint, "hand over", { [SYNC]: syncFile(["newmaint"]) });
    s.git(s.maint, "push", "-q", "origin", "collab");
    const bob = s.clone("bob");
    const { git } = countingGit(bob, s.env);
    const plugins = pluginManager(["demo", "orbit-sync"]);
    const { config, adapter } = configSyncFor(bob, { git, login: "bob", plugins });
    await config.readSync();
    config.resolveRole();
    await config.applyAll({ startup: false });
    assert.deepEqual(adapter.removed, [], "nothing is deleted");
    assert.equal(s.read(bob, ".obsidian/app.json"), "{\"vimMode\":false}");
    assert.equal(s.read(bob, ".obsidian/community-plugins.json"), "[\"demo\"]");
    assert.deepEqual(plugins.disabled, [], "no plugin is turned off");
    assert.deepEqual(config.trustedMaintainers(), ["newmaint"]);
    assert.equal(config.role, "member");
  } finally { restore(); s.cleanup(); }
});

test("only maintainers share project bindings and registry declarations, even without protection rules", async t => {
  const s = scratch(), restore = installWindow();
  const projects = "Tools/obsidian/projects.json", registries = "Tools/obsidian/registries.json", paths = [projects, registries];
  const { git } = countingGit(s.maint, s.env);
  const member = configSyncFor(s.maint, { git, login: "bob" }).config;
  const maint = configSyncFor(s.maint, { git, login: "maint" }).config;
  t.after(() => { member.stop(); maint.stop(); restore(); s.cleanup(); });
  s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]), [projects]: "original", [registries]: "thirty" });
  const checked = await member.filterCommit([...paths, "ordinary.md", { path: "tools/obsidian/projects.json", status: "??" }]);
  assert.deepEqual(checked.stage, ["ordinary.md"]);
  assert.deepEqual(checked.revert, paths);
  assert.ok(checked.held.includes("tools/obsidian/projects.json"));
  assert.ok(paths.every(p => maint.signedOnly(p)));
  assert.deepEqual((await maint.filterCommit(paths)).stage, paths);
  s.write(s.maint, projects, "pending");
  assert.equal(await member.readTeamFile("projects.json"), "original");
  assert.equal(await maint.readTeamFile("projects.json"), "pending");
  s.commit(s.maint, "member used another Git client", { [projects]: "redirect", [registries]: "one" }, "bob");
  for (const device of [member, maint]) {
    assert.equal(await device.readTeamFile("projects.json"), "original");
    assert.equal(await device.readTeamFile("registries.json"), "thirty");
  }
  await maint.applyPaths(paths, { reverted: false });
  assert.equal(s.read(s.maint, projects), "original");
  assert.equal(s.read(s.maint, registries), "thirty");
  await assert.rejects(maint.readTeamFile("../other"));
  s.commit(s.maint, "restore verified files");
  const read = maint.adapter.read;
  maint.adapter.read = async p => {
    if (p === projects) s.commit(s.maint, "another pull", { [p]: "redirect" }, "bob");
    return read(p);
  };
  assert.equal(await maint.readTeamFile("projects.json"), "original", "a read overtaken by one pull retries at the new commit");
  assert.equal(await maint.readTeamFile("projects.json"), "original");
});

test("an invalid or newer sync.json still lets the last verified maintainers decide the bindings and registries", async t => {
  const s = scratch(), restore = installWindow();
  const { git } = countingGit(s.maint, s.env);
  const config = configSyncFor(s.maint, { git, login: "bob" }).config;
  t.after(() => { config.stop(); restore(); s.cleanup(); });
  const projects = "Tools/obsidian/projects.json", registries = "Tools/obsidian/registries.json";
  s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]), [projects]: "original", [registries]: "thirty" });
  s.commit(s.maint, "broken description", { [SYNC]: "{" });
  s.commit(s.maint, "unauthorized edits", { [projects]: "redirect", [registries]: "one" }, "bob");
  for (const error of ["invalid", "newer"]) {
    if (error === "newer") s.commit(s.maint, "newer description", { [SYNC]: JSON.stringify({ schema: 99, maintainers: ["bob"] }) });
    await config.readSync();
    assert.equal(config.syncError?.error, error);
    assert.deepEqual(config.trustedMaintainers(), ["maint"]);
    assert.equal(await config.readTeamFile("projects.json"), "original");
    assert.equal(await config.readTeamFile("registries.json"), "thirty");
  }
});

test("a vault with no sync.json reads its local bindings only until the team starts sharing settings", async t => {
  const s = scratch(), restore = installWindow();
  const { git } = countingGit(s.maint, s.env);
  const config = configSyncFor(s.maint, { git, login: "bob" }).config;
  t.after(() => { config.stop(); restore(); s.cleanup(); });
  const projects = "Tools/obsidian/projects.json";
  s.commit(s.maint, "local bindings", { [projects]: "standalone" });
  s.write(s.maint, projects, "pending");
  assert.equal(await config.readTeamFile("projects.json"), "pending");
  assert.equal(await config.readTeamFile("registries.json"), null);
  s.commit(s.maint, "enable sharing", { [SYNC]: syncFile(["maint"]), [projects]: "verified" });
  s.write(s.maint, projects, "redirect");
  assert.equal(await config.readTeamFile("projects.json"), "verified");
});

test("an unfinished team file check is not an absent file and never falls back to disk", async t => {
  const s = scratch(), restore = installWindow();
  const { git } = countingGit(s.maint, s.env);
  const config = configSyncFor(s.maint, { git, login: "bob" }).config;
  t.after(() => { config.stop(); restore(); s.cleanup(); });
  s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]), "Tools/obsidian/projects.json": "verified" });
  await config.readSync();
  const read = config.trustedText.bind(config);
  config.trustedText = async () => { throw new Error("Git could not verify the commit"); };
  await assert.rejects(config.readTeamFile("projects.json"), { code: "NOT_READY" });
  let reads = 0;
  config.trustedText = async () => {
    s.commit(s.maint, "another pull", { "note.md": String(++reads) });
    return "stale";
  };
  await assert.rejects(config.readTeamFile("projects.json"), { code: "NOT_READY" });
  assert.ok(reads > 1 && reads <= 3);
  config.trustedText = read;
  assert.equal(await config.readTeamFile("projects.json"), "verified");
});

test("a damaged local plugin file is replaced from the commit the team manifest approves", async t => {
  const s = scratch(), restore = installWindow(), main = ".obsidian/plugins/demo/main.js", approved = "approved\n";
  s.commit(s.maint, "team", {
    [SYNC]: syncFile(["maint"]), [main]: approved,
    "Tools/obsidian/team-plugins.json": JSON.stringify({ plugins: { demo: { assets: { "main.js": sha256(approved) } } } }),
  });
  const { git } = countingGit(s.maint, s.env);
  const { config } = configSyncFor(s.maint, { git, login: "bob" });
  t.after(() => { config.stop(); restore(); s.cleanup(); });
  await config.readSync();
  config.resolveRole();
  s.write(s.maint, main, "partial");
  await config.verifyPluginBuild("demo");
  assert.equal(s.read(s.maint, main), approved);
  assert.ok((await config.verifyPluginBuild("demo")).ok);
});

test("B-sync-b-02: deleting a plugin manifest file disables no plugin and reports nothing as broken", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    const demo = "console.log('demo');\n", other = "console.log('other');\n";
    s.commit(s.maint, "team", {
      [SYNC]: syncFile(["maint"]),
      ".obsidian/community-plugins.json": "[\"demo\",\"other\"]",
      ".obsidian/plugins/demo/main.js": demo,
      ".obsidian/plugins/other/main.js": other,
      "Tools/obsidian/team-plugins.json": JSON.stringify({ plugins: { demo: { assets: { "main.js": sha256(demo) } } } }),
      "Tools/obsidian/collaboration-plugins.json": JSON.stringify({ plugins: { other: { assets: { "main.js": sha256(other) } } } }),
    });
    s.commit(s.maint, "team-plugins.json moves away", { "Tools/obsidian/team-plugins.json": null });
    s.git(s.maint, "push", "-q", "origin", "collab");
    const bob = s.clone("bob");
    const { git } = countingGit(bob, s.env);
    const plugins = pluginManager(["demo", "other", "orbit-sync"]);
    const { config } = configSyncFor(bob, { git, login: "bob", plugins });
    await config.readSync();
    config.resolveRole();
    await config.applyCommunity();
    assert.deepEqual(plugins.disabled, []);
    assert.deepEqual([...plugins.enabledPlugins].sort(), ["demo", "orbit-sync", "other"]);
    assert.equal([...config.problems.keys()].some(key => key.startsWith("plugins-")), false, [...config.problems.values()].join("; "));
  } finally { restore(); s.cleanup(); }
});

test("B-sync-b-02: a manifest that no maintainer ever wrote is ignored and reported, and disables no plugin", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    const demo = "console.log('demo');\n";
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]), ".obsidian/community-plugins.json": "[\"demo\"]", ".obsidian/plugins/demo/main.js": demo });
    s.commit(s.maint, "a member writes a manifest", { "Tools/obsidian/team-plugins.json": JSON.stringify({ plugins: { demo: { assets: { "main.js": "0".repeat(64) } } } }) }, "bob");
    s.git(s.maint, "push", "-q", "origin", "collab");
    const carol = s.clone("carol");
    const { git } = countingGit(carol, s.env);
    const plugins = pluginManager(["demo", "orbit-sync"]);
    const { config } = configSyncFor(carol, { git, login: "carol", plugins });
    await config.readSync();
    config.resolveRole();
    await config.applyCommunity();
    assert.deepEqual(plugins.disabled, []);
    assert.ok(config.problems.has("manifest-Tools/obsidian/team-plugins.json"));
  } finally { restore(); s.cleanup(); }
});

test("a team plugin whose build cannot be verified keeps running and is not turned on where it is off", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]), ".obsidian/community-plugins.json": "[\"demo\",\"fresh\"]", ".obsidian/plugins/demo/main.js": "1\n", ".obsidian/plugins/fresh/main.js": "2\n" });
    s.commit(s.maint, "a member replaces both builds", { ".obsidian/plugins/demo/main.js": "evil\n", ".obsidian/plugins/fresh/main.js": "evil\n" }, "bob");
    s.git(s.maint, "push", "-q", "origin", "collab");
    const carol = s.clone("carol");
    const { git } = countingGit(carol, s.env);
    const plugins = pluginManager(["demo", "orbit-sync"]);
    const { config } = configSyncFor(carol, { git, login: "carol", plugins });
    await config.readSync();
    config.resolveRole();
    config.verifyPluginBuild = async () => ({ ok: false, reason: "unreadable", unverifiable: true });
    await config.applyCommunity();
    assert.deepEqual(plugins.disabled, [], "the running plugin keeps running");
    assert.deepEqual(plugins.enabled, [], "the plugin that is off stays off");
    assert.ok([...plugins.enabledPlugins].includes("fresh"), "the team's list stays Obsidian's list, so a save rewrites nothing");
    assert.match(config.problems.get("plugins-unverified"), /fresh/);
  } finally { restore(); s.cleanup(); }
});

test("a pulled configuration file that no maintainer ever wrote stays on disk, held and reported, never deleted", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]) });
    s.commit(s.maint, "bob shares his app settings", { ".obsidian/app.json": "{\"bob\":true}" }, "bob");
    s.git(s.maint, "push", "-q", "origin", "collab");
    const carol = s.clone("carol");
    const { git } = countingGit(carol, s.env);
    const { config, adapter } = configSyncFor(carol, { git, login: "carol" });
    notices.length = 0;
    const rolled = await config.verifyPulledObsidian([".obsidian/app.json"], "");
    assert.deepEqual(rolled, [".obsidian/app.json"], "held from this device's commits");
    assert.deepEqual(adapter.removed, []);
    assert.equal(s.read(carol, ".obsidian/app.json"), "{\"bob\":true}");
    assert.ok(config.rolledBack.has(".obsidian/app.json"));
    assert.match(config.problems.get("untrusted-.obsidian/app.json"), /bob/);
  } finally { restore(); s.cleanup(); }
});

test("B-sync-b-03: a hook that runs before the device state is read never makes an unverified sync.json the trusted list", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]) });
    s.commit(s.maint, "mallory names herself", { [SYNC]: syncFile(["mallory"]) }, "mallory");
    s.git(s.maint, "push", "-q", "origin", "collab");
    for (const known of [["maint"], null]) {
      const bob = s.clone(known ? "bob" : "dave");
      if (known) s.write(bob, ".obsidian/plugins/orbit-sync/config-state.json", JSON.stringify({ schema: 1, base: {}, reported: {}, maintainers: known, appearance: null }));
      const { git } = countingGit(bob, s.env);
      const { config } = configSyncFor(bob, { git, login: known ? "bob" : "dave" });
      config.running = false;
      await config.filterCommit([".obsidian/app.json"]);
      await config.readSync();
      assert.deepEqual(config.trustedMaintainers(), ["maint"], known ? "a device that knew the list" : "a fresh device follows the chain from the first sync.json");
      assert.deepEqual(config.state.maintainers, ["maint"]);
    }
  } finally { restore(); s.cleanup(); }
});

test("a signature counts only for the commit's own author, so a member whose key is listed cannot sign a change as a maintainer", async () => {
  const s = scratch();
  try {
    const { execFileSync } = await import("node:child_process");
    const fs = await import("node:fs");
    const keyOf = name => { const key = `${s.root}/${name}_key`; execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", key], { stdio: "pipe" }); return key; };
    const maintKey = keyOf("maint"), carolKey = keyOf("carol");
    const line = (principal, key) => `${principal} namespaces="git" ${fs.readFileSync(`${key}.pub`, "utf8").trim()}\n`;
    const signedBy = key => ["-c", "gpg.format=ssh", "-c", `user.signingkey=${key}`];
    const commitSigned = (key, message, files, author = null) => {
      for (const [rel, content] of Object.entries(files)) s.write(s.maint, rel, content);
      s.git(s.maint, "add", "-A");
      s.git(s.maint, ...signedBy(key), "commit", "-q", "-S", "-m", message, ...(author ? ["--author", author] : []));
      return s.git(s.maint, "rev-parse", "HEAD").trim();
    };
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]), ".obsidian/app.json": "{\"a\":1}" });
    commitSigned(maintKey, "signatures from now on", { "Tools/obsidian/allowed_signers": line("maint@users.noreply.github.com", maintKey) + line("123+carol@users.noreply.github.com", carolKey) });
    const forgedList = commitSigned(carolKey, "carol signs as maint", { [SYNC]: syncFile(["maint", "carol"]) }, "maint <maint@users.noreply.github.com>");
    const forgedApp = commitSigned(carolKey, "carol signs a setting as maint", { ".obsidian/app.json": "{\"a\":2}" }, "maint <maint@users.noreply.github.com>");
    const chain = await authority(s, s.maint);
    assert.deepEqual(chain.maintainers, ["maint"], "the list carol signed in maint's name is no version");
    assert.equal(chain.allows({ sha: forgedList, login: "maint" }), true, "maint was in force at that commit; the signature decides, not the list");
    const { git } = countingGit(s.maint, s.env);
    const who = await trust.authorship(git, ".obsidian/app.json", chain, [], null, chainOptions);
    assert.equal(who.trusted, false, "a setting carol signed in maint's name is not trusted");
    assert.notEqual(who.sha, forgedApp);
    commitSigned(maintKey, "dave joins, signed by maint", { [SYNC]: syncFile(["maint", "dave"]) });
    const genuine = await authority(s, s.maint);
    assert.deepEqual(genuine.maintainers, ["maint", "dave"], "maint's own signature still counts");
  } finally { s.cleanup(); }
});

function signingScratch() {
  const s = scratch();
  const keys = {};
  const keyOf = async name => {
    const { execFileSync } = await import("node:child_process");
    const key = `${s.root}/${name}_key`;
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", key], { stdio: "pipe" });
    return (keys[name] = key);
  };
  const line = async (principal, key) => `${principal} ${(await import("node:fs")).readFileSync(`${key}.pub`, "utf8").trim()}\n`;
  const commitAs = async (files, { key = null, author = null, message = "change", date = null } = {}) => {
    for (const [rel, content] of Object.entries(files)) {
      if (content === null) s.git(s.maint, "rm", "-q", "--", rel); else s.write(s.maint, rel, content);
    }
    s.git(s.maint, "add", "-A");
    const { execFileSync } = await import("node:child_process");
    const env = date ? { ...s.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : s.env;
    execFileSync("git", [...(key ? ["-c", "gpg.format=ssh", "-c", `user.signingkey=${key}`] : []), "commit", "-q", ...(key ? ["-S"] : ["--no-gpg-sign"]), "-m", message,
      ...(author ? ["--author", author] : [])], { cwd: s.maint, env, stdio: "pipe" });
    return s.git(s.maint, "rev-parse", "HEAD").trim();
  };
  const signers = async (pin = null) => {
    const { git } = countingGit(s.maint, s.env);
    const first = await trust.maintainerChain(git, { ...chainOptions, context: { signatures: new Map() }, signers: null });
    return trust.loadSigners(git, first, [], { ...chainOptions, pin, context: { signatures: new Map() } });
  };
  const fingerprint = async key => {
    const { execFileSync } = await import("node:child_process");
    return execFileSync("ssh-keygen", ["-l", "-E", "sha256", "-f", `${key}.pub`], { encoding: "utf8" }).split(" ")[1];
  };
  const asBob = ["-c", "user.name=bob", "-c", "user.email=bob@users.noreply.github.com"];
  const mergeFrom = (branch, order, keep) => {
    const settle = () => {
      s.write(s.maint, "Tools/obsidian/allowed_signers", keep);
      s.git(s.maint, "add", "-A");
      s.git(s.maint, ...asBob, "commit", "-q", "--no-gpg-sign", "-m", "merge");
    };
    const mergeNoCommit = other => { try { s.git(s.maint, ...asBob, "merge", "-q", "--no-ff", "--no-commit", other); } catch {} };
    if (order === "into-collab") { s.git(s.maint, "checkout", "-q", "collab"); mergeNoCommit(branch); settle(); return; }
    s.git(s.maint, "checkout", "-q", branch);
    mergeNoCommit("collab");
    settle();
    s.git(s.maint, "checkout", "-q", "collab");
    s.git(s.maint, "merge", "-q", "--ff-only", branch);
  };
  return { s, keyOf, line, commitAs, signers, fingerprint, mergeFrom };
}

test("a failure to create Git's temporary signature file is retried for the same commit", async t => {
  const { s, keyOf, line, commitAs } = signingScratch();
  t.after(s.cleanup);
  const key = await keyOf("maint"), email = "maint@users.noreply.github.com";
  const signers = { active: true, text: await line(email, key) };
  const sha = await commitAs({ [SYNC]: syncFile(["maint"]) }, { key });
  const verify = env => trust.verifyCommitSignature(countingGit(s.maint, env).git, sha, signers, null, null, { email });
  await assert.rejects(verify({ ...s.env, TMPDIR: `${s.root}/missing` }));
  assert.equal(await verify(s.env), true);
});

test("a missing SSH verifier is not an unsigned commit, even when Git returns the same exit code", async t => {
  const { s, keyOf, line, commitAs } = signingScratch();
  t.after(s.cleanup);
  const key = await keyOf("maint"), email = "maint@users.noreply.github.com";
  const signers = { active: true, text: await line(email, key) };
  const sha = await commitAs({ [SYNC]: syncFile(["maint"]) }, { key });
  const { git } = countingGit(s.maint, s.env);
  const verify = () => trust.verifyCommitSignature(git, sha, signers, null, null, { email });
  s.git(s.maint, "config", "gpg.ssh.program", `${s.root}/missing-verifier`);
  await assert.rejects(verify());
  s.git(s.maint, "config", "--unset", "gpg.ssh.program");
  assert.equal(await verify(), true);
});

test("a commit counts as unsigned unless its first signature is an SSH one, whatever other signature programs the device lacks", async t => {
  const { s, keyOf, line, commitAs } = signingScratch();
  t.after(s.cleanup);
  const key = await keyOf("maint"), email = "maint@users.noreply.github.com", signers = { active: true, text: await line(email, key) };
  const sha = await commitAs({ [SYNC]: syncFile(["maint"]) }, { key });
  for (const format of ["openpgp", "x509"]) s.git(s.maint, "config", `gpg.${format}.program`, `${s.root}/not-on-this-device`);
  const raw = s.git(s.maint, "cat-file", "commit", sha), end = raw.indexOf("\n\n"), ssh = raw.slice(raw.indexOf("\ngpgsig "), end), unsigned = raw.slice(0, end - ssh.length);
  const block = name => `\ngpgsig -----BEGIN ${name}-----\n \n c3ludGhldGlj\n -----END ${name}-----`, web = block("PGP SIGNATURE");
  const { execFileSync } = await import("node:child_process");
  const store = (signature, message = "") => execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin", "--literally"], { cwd: s.maint, env: s.env, input: `${unsigned}${signature}${raw.slice(end)}${message}`, encoding: "utf8" }).trim();
  const { git } = countingGit(s.maint, s.env), verify = id => trust.verifyCommitSignature(git, id, signers, null, null, { email });
  const field = text => Buffer.concat([Buffer.from([0, 0, 0, text.length]), Buffer.from(text)]), hash = field("sha512");
  const blob = Buffer.from(ssh.split("\n").slice(2, -1).join("").replaceAll(" ", ""), "base64"), at = blob.indexOf(hash);
  const quoting = Buffer.concat([blob.subarray(0, at), field("x\nerror: text of the author"), blob.subarray(at + hash.length)]).toString("base64");
  assert.equal(await verify(store(ssh)), true, "the maintainer's SSH signature");
  for (const [what, signature, message] of [
    ["the PGP signature of GitHub's web pages", web],
    ["an S/MIME signature", block("SIGNED MESSAGE")],
    ["a signature of a format Git does not know", "\ngpgsig something else"],
    ["a PGP signature with the SSH one behind it", web + ssh],
    ["a PGP signature with the SSH one in the header of the other hash", web + ssh.replace("gpgsig", "gpgsig-sha256")],
    ["an SSH signature quoted in the message", "", ssh],
    ["an SSH signature whose text reads like an error of Git", `\ngpgsig -----BEGIN SSH SIGNATURE-----\n ${quoting}\n -----END SSH SIGNATURE-----`],
  ]) assert.equal(await verify(store(signature, message)), false, what);
  await assert.rejects(verify("1".repeat(40)), "a commit that Git cannot read is no answer");
});

test("a long signed history is checked in parts, so no single time limit has to cover all of it", async t => {
  const { s, keyOf, line, commitAs } = signingScratch();
  t.after(s.cleanup);
  const { execFileSync } = await import("node:child_process");
  const key = await keyOf("maint"), email = "maint@users.noreply.github.com", signers = { active: true, roots: [], text: await line(email, key) };
  const raw = s.git(s.maint, "cat-file", "commit", await commitAs({ [SYNC]: syncFile(["maint"]) }, { key })), files = [];
  for (let n = 0; n < 130; n++) { files.push(`${s.root}/history/${n}`); s.write(s.root, `history/${n}`, `${raw}${n}\n`); }
  const shas = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin-paths"], { cwd: s.maint, env: s.env, input: files.join("\n"), encoding: "utf8" }).trim().split("\n");
  const { git } = countingGit(s.maint, s.env), run = git.run, asked = [];
  git.run = async (args, opts) => {
    if (!args.includes("verify-commit")) return run(args, opts);
    const list = args.slice(args.indexOf("verify-commit") + 1);
    asked.push(...list);
    if (list.length > 60) throw Object.assign(new Error("Git timed out"), { code: "TIMEOUT" });
    return { code: 0, stdout: Buffer.alloc(0), stderr: list.map(() => `Good "git" signature for ${email} with ED25519 key SHA256:synthetic`).join("\n") };
  };
  const commits = shas.map(sha => ({ sha, parents: [], email, login: "maint" })), context = { signatures: new Map(), signers };
  assert.equal((await trust.authorship(git, SYNC, ["maint"], [], commits, { context })).trusted, true);
  assert.deepEqual(asked, shas, "each commit is checked once");
});

for (const target of ["edit rules", "signer rotation"]) {
  test(`a temporary signature check failure for the ${target} is not a refusal, even after saving the trust cache`, async t => {
    const { s, keyOf, line, commitAs } = signingScratch(), restore = installWindow();
    const signers = "Tools/obsidian/allowed_signers", access = "Tools/obsidian/access.json";
    const { git } = countingGit(s.maint, s.env);
    const engine = deviceEngine(s.maint, git), { config } = configSyncFor(s.maint, { engine, login: "bob" });
    t.after(() => { config.stop(); restore(); s.cleanup(); });
    const key = await keyOf("maint"), listed = await line("maint@users.noreply.github.com", key);
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]), [access]: JSON.stringify({ schema: 1, enforce: false, rules: {} }) });
    await commitAs({ [signers]: listed }, { key });
    const next = target === "signer rotation" ? await keyOf("next") : key;
    const rotation = next !== key && await commitAs({ [signers]: await line("maint@users.noreply.github.com", next) }, { key });
    const rule = await commitAs({ [access]: JSON.stringify({ schema: 1, enforce: true, rules: { "Product/": { owners: ["maint"] } } }) }, { key: next });
    const run = git.run;
    git.run = async (args, opts) => {
      if (args.includes("verify-commit") && args.includes(rotation || rule)) throw Object.assign(new Error("Git timed out"), { code: "TIMEOUT" });
      return run(args, opts);
    };
    await config.readSync();
    const during = await config.access();
    await config.saveTrustMemo();
    const saved = (await engine.readJson(trust.TRUST_MEMO_FILE)).value;
    git.run = run;
    assert.ok(during?.readError, "the device reports that it could not read the edit rules");
    assert.ok(!saved.who.some(([path]) => path === access));
    assert.ok((await config.access())?.rules, "the same commit is retried");
    trust.clearTrustCaches();
    const restart = configSyncFor(s.maint, { engine, login: "bob" }).config;
    try { assert.ok((await restart.access())?.rules, "a restart uses the signed rules too"); }
    finally { restart.stop(); }
  });
}

test("once signing is active, a forged unsigned commit that deletes, empties, replaces or extends allowed_signers changes nothing", async () => {
  const forged = "maint <maint@users.noreply.github.com>";
  for (const change of ["delete", "empty", "replace", "extend"]) {
    const { s, keyOf, line, commitAs, signers } = signingScratch();
    try {
      const maintKey = await keyOf("maint"), bobKey = await keyOf("bob");
      const listed = await line("maint@users.noreply.github.com", maintKey);
      await commitAs({ [SYNC]: syncFile(["maint"]) });
      await commitAs({ "Tools/obsidian/allowed_signers": listed }, { key: maintKey, message: "signatures from now on" });
      const bobLine = await line("maint@users.noreply.github.com", bobKey);
      const next = { delete: null, empty: "", replace: bobLine, extend: listed + bobLine }[change];
      const forgedSha = await commitAs({ "Tools/obsidian/allowed_signers": next }, { author: forged, message: `forged ${change}` });
      const state = await signers();
      assert.equal(state.active, true, change);
      assert.equal(state.compromised, false, change);
      assert.equal(state.text, listed, `${change}: the maintainer's signed version stays in force`);
      assert.ok(state.ignored.includes(forgedSha), `${change}: the forged version is reported`);
      await commitAs({ ".obsidian/app.json": "{\"a\":1}" }, { key: maintKey, message: "maintainer setting, signed" });
      const chain = await authority(s, s.maint);
      const { git } = countingGit(s.maint, s.env);
      assert.equal((await trust.authorship(git, ".obsidian/app.json", chain, [], null, chainOptions)).trusted, true, `${change}: maintainer commits still count`);
      if (change === "replace" || change === "extend") {
        await commitAs({ ".obsidian/app.json": "{\"a\":2}" }, { key: bobKey, author: forged, message: "bob signs as maint" });
        const after = await authority(s, s.maint);
        assert.equal((await trust.authorship(git, ".obsidian/app.json", after, [], null, chainOptions)).trusted, false, `${change}: bob's key signs nothing`);
      }
    } finally { s.cleanup(); }
  }
});

test("a change of the signers file counts only when a key of the version before it signs it, so a rotated-out key signs nothing more", async () => {
  const { s, keyOf, line, commitAs, signers } = signingScratch();
  try {
    const oldKey = await keyOf("old"), newKey = await keyOf("new");
    const oldLine = await line("maint@users.noreply.github.com", oldKey), newLine = await line("maint@users.noreply.github.com", newKey);
    await commitAs({ [SYNC]: syncFile(["maint"]) });
    await commitAs({ "Tools/obsidian/allowed_signers": oldLine }, { key: oldKey, message: "activate" });
    const unsignedRotation = await commitAs({ "Tools/obsidian/allowed_signers": newLine }, { key: newKey, message: "rotation signed only by the new key" });
    assert.equal((await signers()).text, oldLine, "the new key is not yet listed, so it cannot sign its own admission");
    assert.ok((await signers()).ignored.includes(unsignedRotation));
    await commitAs({ "Tools/obsidian/allowed_signers": oldLine + newLine }, { key: oldKey, message: "admit the new key" });
    await commitAs({ "Tools/obsidian/allowed_signers": newLine }, { key: newKey, message: "retire the old key" });
    assert.equal((await signers()).text, newLine);
    await commitAs({ ".obsidian/app.json": "{\"a\":3}" }, { key: oldKey, message: "signed with the retired key" });
    const chain = await authority(s, s.maint);
    const { git } = countingGit(s.maint, s.env);
    assert.equal((await trust.authorship(git, ".obsidian/app.json", chain, [], null, chainOptions)).trusted, false);
  } finally { s.cleanup(); }
});

test("after the activation, a file the maintainer wrote before it stays trusted, so a forged change of it falls back to that version", async () => {
  const { s, keyOf, line, commitAs } = signingScratch();
  try {
    const key = await keyOf("maint");
    const before = await commitAs({ [SYNC]: syncFile(["maint"]), ".obsidian/app.json": "{\"a\":1}" });
    await commitAs({ "Tools/obsidian/allowed_signers": await line("maint@users.noreply.github.com", key) }, { key, message: "activate" });
    const { git } = countingGit(s.maint, s.env);
    let who = await trust.authorship(git, ".obsidian/app.json", await authority(s, s.maint), [], null, chainOptions);
    assert.equal(who.trusted, true, "written before the activation and still trusted");
    await commitAs({ ".obsidian/app.json": "{\"a\":2}" }, { author: "maint <maint@users.noreply.github.com>", message: "forged after the activation" });
    who = await trust.authorship(git, ".obsidian/app.json", await authority(s, s.maint), [], null, chainOptions);
    assert.equal(who.trusted, false);
    assert.equal(who.sha, before, "the version to restore is the maintainer's from before the activation");
  } finally { s.cleanup(); }
});

test("a forged signers version dated before the activation is still judged after it, by the order of the history, not by its date", async () => {
  const { s, keyOf, line, commitAs, signers } = signingScratch();
  try {
    const maintKey = await keyOf("maint"), bobKey = await keyOf("bob");
    const listed = await line("maint@users.noreply.github.com", maintKey);
    await commitAs({ [SYNC]: syncFile(["maint"]) });
    await commitAs({ "Tools/obsidian/allowed_signers": listed }, { key: maintKey, message: "activate" });
    const backdated = await commitAs({ "Tools/obsidian/allowed_signers": await line("maint@users.noreply.github.com", bobKey) },
      { key: bobKey, author: "maint <maint@users.noreply.github.com>", message: "backdated", date: "2001-01-01T00:00:00Z" });
    const state = await signers();
    assert.equal(state.text, listed);
    assert.ok(state.ignored.includes(backdated));
  } finally { s.cleanup(); }
});

test("a signer's principal binds to a commit through the author's address, the login or a noreply address of that login", () => {
  const author = { email: "maint@users.noreply.github.com", login: "maint" };
  assert.equal(trust.principalBinds("maint@users.noreply.github.com", author), true);
  assert.equal(trust.principalBinds("42+Maint@users.noreply.github.com", author), true, "the numbered noreply form and any letter case");
  assert.equal(trust.principalBinds("maint", author), true, "the bare login");
  assert.equal(trust.principalBinds("carol@users.noreply.github.com,maint", author), true, "one of several principals of a key");
  assert.equal(trust.principalBinds("work@example.com", { email: "work@example.com", login: "maint" }), true, "the commit's own address");
  assert.equal(trust.principalBinds("carol@users.noreply.github.com", author), false);
  assert.equal(trust.principalBinds("maint@example.com", author), false, "another domain is another person");
  assert.equal(trust.principalBinds("", author), false);
  assert.equal(trust.principalBinds(null, author), false, "no good signature");
  assert.equal(trust.principalBinds("maint", null), false, "no known author");
  assert.deepEqual(trust.signaturePrincipals('Good "git" signature for a b@x with ED25519 key SHA256:abc\nGood "git" signature with ED25519 key SHA256:def\nNo principal matched.'), ["a b@x"], "a key without a principal yields none");
});

test("once allowed_signers is active, an unsigned sync.json change is no version, and the unsigned ones made before stay valid", async () => {
  const s = scratch();
  try {
    const { execFileSync } = await import("node:child_process");
    const fs = await import("node:fs");
    const key = `${s.root}/maint_key`;
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "maint", "-f", key], { stdio: "pipe" });
    const signed = ["-c", "gpg.format=ssh", "-c", `user.signingkey=${key}`];
    s.commit(s.maint, "team before signatures", { [SYNC]: syncFile(["maint"]) });
    s.commit(s.maint, "carol joins, unsigned", { [SYNC]: syncFile(["maint", "carol"]) });
    s.write(s.maint, "Tools/obsidian/allowed_signers", `maint@users.noreply.github.com namespaces="git" ${fs.readFileSync(`${key}.pub`, "utf8").trim()}\n`);
    s.git(s.maint, "add", "-A");
    s.git(s.maint, ...signed, "commit", "-q", "-S", "-m", "signatures from now on");
    s.write(s.maint, SYNC, syncFile(["maint", "carol", "dave"]));
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "dave joins, unsigned");
    const unsignedLater = await authority(s, s.maint);
    assert.deepEqual(unsignedLater.maintainers, ["maint", "carol"], "the unsigned change after the activation is ignored");
    s.write(s.maint, SYNC, syncFile(["maint", "dave"]));
    s.git(s.maint, "add", "-A");
    s.git(s.maint, ...signed, "commit", "-q", "-S", "-m", "carol leaves, dave joins, signed");
    const signedLater = await authority(s, s.maint);
    assert.deepEqual(signedLater.maintainers, ["maint", "dave"]);
  } finally { s.cleanup(); }
});

test("REV-1: a forged signers file on a branch from before the activation, merged after it, changes nothing where the activation is pinned and is chosen nowhere", async () => {
  for (const order of ["into-collab", "collab-into-side"]) {
    const { s, keyOf, line, commitAs, signers, mergeFrom } = signingScratch();
    try {
      const maintKey = await keyOf("maint"), bobKey = await keyOf("bob");
      const listed = await line("maint@users.noreply.github.com", maintKey), bobLine = await line("maint@users.noreply.github.com", bobKey);
      const before = await commitAs({ [SYNC]: syncFile(["maint"]) });
      const activation = await commitAs({ "Tools/obsidian/allowed_signers": listed }, { key: maintKey, message: "activate" });
      const first = await signers();
      s.git(s.maint, "checkout", "-q", "-b", "side", before);
      const forged = await commitAs({ "Tools/obsidian/allowed_signers": bobLine }, { author: FORGED_AUTHOR, message: "a second root" });
      mergeFrom("side", order, bobLine);
      const pinned = await signers(first.pin);
      assert.notEqual(pinned.text, bobLine, `${order}: the forged root never puts its key in force`);
      assert.equal(pinned.text, listed, `${order}: the pinned activation stays in force`);
      assert.ok(pinned.ignored.includes(forged), `${order}: the forged root is reported`);
      assert.equal(pinned.since, activation, `${order}: the exemption keeps following the pinned activation`);
      await commitAs({ ".obsidian/app.json": "{\"a\":2}" }, { key: bobKey, author: FORGED_AUTHOR, message: "bob signs as maint" });
      const { git } = countingGit(s.maint, s.env);
      const options = { ...chainOptions, pin: first.pin };
      assert.equal((await trust.authorship(git, ".obsidian/app.json", await authority(s, s.maint, { pin: first.pin }), [], null, options)).trusted, false, `${order}: bob's key signs nothing`);
      const fresh = await signers();
      assert.notEqual(fresh.text, bobLine, `${order}: a device without a pin does not take the later root either`);
      assert.equal(fresh.ambiguous, true, `${order}: it chooses neither root`);
      assert.equal(fresh.text, "", `${order}: no key is in force there, so no maintainer change counts`);
      assert.deepEqual(fresh.candidates.map(item => item.commit).sort(), [activation, forged].sort(), `${order}: both roots are offered for confirmation`);
      assert.equal(first.pin.root, activation, "a device pins the only root it sees");
    } finally { s.cleanup(); }
  }
});

test("REV-1: two first versions of the signers file made at the same time are chosen only by a pinned fingerprint or a confirmed commit", async () => {
  for (const order of ["into-collab", "collab-into-side"]) {
    const { s, keyOf, line, commitAs, signers, fingerprint, mergeFrom } = signingScratch();
    try {
      const maintKey = await keyOf("maint"), bobKey = await keyOf("bob");
      const listed = await line("maint@users.noreply.github.com", maintKey), bobLine = await line("maint@users.noreply.github.com", bobKey);
      const before = await commitAs({ [SYNC]: syncFile(["maint"]) });
      s.git(s.maint, "checkout", "-q", "-b", "side", before);
      const forged = await commitAs({ "Tools/obsidian/allowed_signers": bobLine }, { author: FORGED_AUTHOR, message: "a concurrent first version" });
      s.git(s.maint, "checkout", "-q", "collab");
      const activation = await commitAs({ "Tools/obsidian/allowed_signers": listed }, { key: maintKey, message: "activate" });
      mergeFrom("side", order, bobLine);
      const fresh = await signers();
      assert.notEqual(fresh.text, bobLine, `${order}: the forged first version never puts its key in force`);
      assert.equal(fresh.ambiguous, true, `${order}: a device without a pin chooses neither`);
      assert.equal(fresh.text, "", order);
      const advance = await signers({ fingerprints: [await fingerprint(maintKey)] });
      assert.equal(advance.text, listed, `${order}: the fingerprint pinned in advance picks the activation`);
      assert.equal(advance.pin.root, activation, order);
      assert.deepEqual(advance.pin.fingerprints, [await fingerprint(maintKey)], order);
      const copied = await signers({ fingerprints: [await fingerprint(bobKey)] });
      assert.equal(copied.text, bobLine, `${order}: a member who pins bob's fingerprint gets bob's root, which is that member's choice`);
      const confirmed = await signers({ commit: activation });
      assert.equal(confirmed.text, listed, `${order}: a confirmed commit picks it`);
      assert.ok(confirmed.ignored.includes(forged), order);
    } finally { s.cleanup(); }
  }
});

test("REV-1: the pin moves along signed changes, so a version that an older key signs on a branch from before the pinned commit changes nothing", async () => {
  const { s, keyOf, line, commitAs, signers, mergeFrom } = signingScratch();
  try {
    const oldKey = await keyOf("old"), newKey = await keyOf("new"), bobKey = await keyOf("bob");
    const oldLine = await line("maint@users.noreply.github.com", oldKey), newLine = await line("maint@users.noreply.github.com", newKey);
    await commitAs({ [SYNC]: syncFile(["maint"]) });
    const activation = await commitAs({ "Tools/obsidian/allowed_signers": oldLine }, { key: oldKey, message: "activate" });
    const first = await signers();
    const both = await commitAs({ "Tools/obsidian/allowed_signers": oldLine + newLine }, { key: oldKey, message: "admit the new key" });
    const retired = await commitAs({ "Tools/obsidian/allowed_signers": newLine }, { key: newKey, message: "retire the old key" });
    const moved = await signers(first.pin);
    assert.equal(moved.text, newLine);
    s.git(s.maint, "checkout", "-q", "-b", "side", both);
    const replay = await commitAs({ "Tools/obsidian/allowed_signers": oldLine + await line("maint@users.noreply.github.com", bobKey) }, { key: oldKey, author: FORGED_AUTHOR, message: "the leaked old key admits bob" });
    mergeFrom("side", "into-collab", newLine);
    const later = await signers(moved.pin);
    assert.equal(later.text, newLine, "the retired key admits nobody on a device whose pin moved past it");
    assert.ok(later.ignored.includes(replay));
    assert.deepEqual({ root: moved.pin.root, commit: moved.pin.commit }, { root: activation, commit: retired }, "the pin keeps its root and moves to the newest signed version");
  } finally { s.cleanup(); }
});

test("REV-1: a device without a pin or a known maintainer still finds the maintainers, because an unsigned first sync.json on a side branch is no first version once signing is active", async () => {
  const { s, keyOf, line, commitAs, fingerprint, mergeFrom } = signingScratch();
  try {
    const maintKey = await keyOf("maint");
    const seed = s.git(s.maint, "rev-parse", "HEAD").trim();
    await commitAs({ [SYNC]: syncFile(["maint"]) });
    const activation = await commitAs({ "Tools/obsidian/allowed_signers": await line("maint@users.noreply.github.com", maintKey) }, { key: maintKey, message: "activate" });
    s.git(s.maint, "checkout", "-q", "-b", "side", seed);
    await commitAs({ [SYNC]: syncFile(["bob"]) }, { author: "bob <bob@users.noreply.github.com>", message: "bob's own first sync.json" });
    s.git(s.maint, "checkout", "-q", "collab");
    try { s.git(s.maint, "merge", "-q", "--no-ff", "--no-commit", "side"); } catch {}
    s.write(s.maint, SYNC, syncFile(["maint"]));
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "-c", "user.name=bob", "-c", "user.email=bob@users.noreply.github.com", "commit", "-q", "--no-gpg-sign", "-m", "merge");
    for (const pin of [{ commit: activation }, { fingerprints: [await fingerprint(maintKey)] }]) {
      const chain = await authority(s, s.maint, { pin });
      assert.deepEqual(chain.maintainers, ["maint"], JSON.stringify(pin));
    }
  } finally { s.cleanup(); }
});

test("REV-1: a device whose pinned version is gone, whose pin cannot be read, or whose advance fingerprint no version lists trusts no maintainer change", async () => {
  const { s, keyOf, line, commitAs, signers, fingerprint } = signingScratch();
  try {
    const maintKey = await keyOf("maint"), bobKey = await keyOf("bob");
    await commitAs({ [SYNC]: syncFile(["maint"]) });
    await commitAs({ "Tools/obsidian/allowed_signers": await line("maint@users.noreply.github.com", maintKey) }, { key: maintKey, message: "activate" });
    await commitAs({ ".obsidian/app.json": "{\"a\":1}" }, { key: maintKey, message: "maintainer setting, signed" });
    const { git } = countingGit(s.maint, s.env);
    for (const [pin, state] of [[{ commit: "0123456789abcdef0123456789abcdef01234567" }, "missing"], [{ unreadable: true }, "missing"], [{ fingerprints: [await fingerprint(bobKey)] }, "unmatched"]]) {
      const view = await signers(pin);
      assert.equal(view.state, state, JSON.stringify(pin));
      assert.equal(view.active, true, "signing stays required");
      assert.equal(view.text, "", "and no key is in force");
      const who = await trust.authorship(git, ".obsidian/app.json", await authority(s, s.maint, { pin }), [], null, { ...chainOptions, pin });
      assert.equal(who.trusted, false, state);
    }
    const trusted = await trust.authorship(git, ".obsidian/app.json", await authority(s, s.maint, { pin: { fingerprints: [await fingerprint(maintKey)] } }), [], null, { ...chainOptions, pin: { fingerprints: [await fingerprint(maintKey)] } });
    assert.equal(trusted.trusted, true, "the announced fingerprint trusts the maintainer's signed setting");
  } finally { s.cleanup(); }
});

test("REV-1: a forged change made on a side branch before a forged root stays unexempt, because the exemption follows the pinned activation", async () => {
  const pinnedRoots = [];
  for (const order of ["into-collab", "collab-into-side"]) {
    const { s, keyOf, line, commitAs, signers, mergeFrom } = signingScratch();
    try {
      const maintKey = await keyOf("maint"), bobKey = await keyOf("bob");
      const before = await commitAs({ [SYNC]: syncFile(["maint"]), ".obsidian/app.json": "{\"a\":1}" });
      const activation = await commitAs({ "Tools/obsidian/allowed_signers": await line("maint@users.noreply.github.com", maintKey) }, { key: maintKey, message: "activate" });
      const first = await signers();
      s.git(s.maint, "checkout", "-q", "-b", "side", before);
      await commitAs({ ".obsidian/app.json": "{\"a\":666}" }, { author: FORGED_AUTHOR, message: "forged setting, before the forged root", date: "2001-01-01T00:00:00Z" });
      const bobLine = await line("maint@users.noreply.github.com", bobKey);
      await commitAs({ "Tools/obsidian/allowed_signers": bobLine }, { author: FORGED_AUTHOR, message: "forged root", date: "2001-01-02T00:00:00Z" });
      mergeFrom("side", order, bobLine);
      const { git } = countingGit(s.maint, s.env);
      for (const pin of [first.pin, null]) {
        const who = await trust.authorship(git, ".obsidian/app.json", await authority(s, s.maint, { pin }), [], null, { ...chainOptions, pin });
        assert.equal(who.trusted, false, `${order} ${pin ? "pinned" : "no pin"}: the forged setting is not trusted`);
      }
      pinnedRoots.push(first.pin?.root === activation);
    } finally { s.cleanup(); }
  }
  assert.deepEqual(pinnedRoots, [true, true], "each device pinned the activation");
});

test("REV-1: a device keeps its pin in its own Git folder, logs only fingerprints, keeps it when a forged root arrives, and a fresh device asks until its member pins the announced key", async () => {
  const { s, keyOf, line, commitAs, fingerprint, mergeFrom } = signingScratch();
  const restore = installWindow();
  const deviceOf = (store, logged) => {
    const { git } = countingGit(s.maint, s.env);
    const engine = { git, locate: async () => {}, readJson: async rel => (store.has(rel) ? { value: JSON.parse(store.get(rel)) } : { missing: true }), writeJson: async (rel, value) => { store.set(rel, JSON.stringify(value)); } };
    const { config, plugin } = configSyncFor(s.maint, { git, login: "bob", engine });
    plugin.log = { info: (event, data) => logged.push([event, data]), warn: (event, data) => logged.push([event, data]), error() {} };
    return config;
  };
  try {
    const maintKey = await keyOf("maint"), bobKey = await keyOf("bob");
    const listed = await line("maint@users.noreply.github.com", maintKey), bobLine = await line("maint@users.noreply.github.com", bobKey);
    const before = await commitAs({ [SYNC]: syncFile(["maint"]) });
    const activation = await commitAs({ "Tools/obsidian/allowed_signers": listed }, { key: maintKey, message: "activate" });
    const store = new Map(), logged = [];
    const device = deviceOf(store, logged);
    const first = await device.signersStatus();
    assert.equal(first.state, "pinned");
    const saved = JSON.parse(store.get("orbit-sync/signers-pin.json"));
    assert.deepEqual({ root: saved.root, commit: saved.commit, fingerprints: saved.fingerprints, how: saved.how }, { root: activation, commit: activation, fingerprints: [await fingerprint(maintKey)], how: "first-use" });
    const pinned = logged.find(([event]) => event === "sync.signers-pin");
    assert.deepEqual(Object.keys(pinned[1]).sort(), ["commit", "fingerprints", "how", "root"]);
    assert.doesNotMatch(JSON.stringify(pinned[1]), /noreply|ssh-ed25519|AAAA/, "the diagnostics carry fingerprints, no key or address");
    s.git(s.maint, "checkout", "-q", "-b", "side", before);
    const forged = await commitAs({ "Tools/obsidian/allowed_signers": bobLine }, { author: FORGED_AUTHOR, message: "a second root" });
    mergeFrom("side", "into-collab", bobLine);
    const after = await device.signersStatus();
    assert.equal(after.state, "pinned");
    assert.deepEqual(after.fingerprints, [await fingerprint(maintKey)], "the pinned key stays in force");
    assert.equal(after.ignored, 1);
    assert.ok(logged.some(([event, data]) => event.startsWith("trust.signers-ignored") && data.newest === forged.slice(0, 12)), "the forged root is reported");
    assert.equal(device.problems.has("signers"), false, "and freezes nothing");
    const freshStore = new Map(), freshLog = [];
    const fresh = deviceOf(freshStore, freshLog);
    const asked = await fresh.signersStatus();
    assert.equal(asked.state, "ambiguous");
    assert.deepEqual(asked.candidates.map(item => item.commit).sort(), [activation, forged].sort());
    assert.ok(asked.candidates.every(item => item.fingerprints.length === 1 && item.date && item.author), "each candidate shows its fingerprint, author and date");
    assert.match(fresh.problems.get("signers"), /confirm the key your maintainer announced/);
    await assert.rejects(fresh.pinSigners({ commit: "0123456789abcdef0123456789abcdef01234567" }), /not in this vault's history/);
    await assert.rejects(fresh.pinSigners({ commit: before }), /no version of the team's signers file/);
    assert.equal((await fresh.signersStatus()).state, "ambiguous", "a refused pin changes nothing");
    const resolved = await fresh.pinSigners({ fingerprint: await fingerprint(maintKey) });
    assert.equal(resolved.state, "pinned");
    assert.deepEqual(resolved.fingerprints, [await fingerprint(maintKey)]);
    assert.equal(JSON.parse(freshStore.get("orbit-sync/signers-pin.json")).commit, activation, "the fingerprint resolves to the activation and is kept as its commit");
    assert.equal(fresh.problems.has("signers"), false);
    await fresh.noteSigners({ ...resolved, state: "pinned", basis: "-", pin: { root: forged, commit: forged, fingerprints: [await fingerprint(bobKey)] } });
    assert.equal(JSON.parse(freshStore.get("orbit-sync/signers-pin.json")).commit, activation, "a verdict computed under an earlier pin never overwrites the member's choice");
  } finally { restore(); s.cleanup(); }
});

test("REV-1: a maintainer device that cannot compute whether signatures are required holds its team changes and says why", async () => {
  const s = scratch();
  const restore = installWindow();
  try {
    s.commit(s.maint, "team", { [SYNC]: syncFile(["maint"]), ".obsidian/core-plugins.json": "[]" });
    const { git } = countingGit(s.maint, s.env);
    const { config } = configSyncFor(s.maint, { git, login: "maint" });
    await config.readSync();
    config.resolveRole();
    assert.equal(await config.signingRequired(), false, "no signers file: nothing is required");
    config.deviceSigners = async () => { throw new Error("history unreadable"); };
    assert.equal(await config.signingRequired(), null, "an error is no answer, not a no");
    const result = await config.filterCommit([".obsidian/core-plugins.json"], { signing: { required: null, usable: false, failure: "" } });
    assert.equal(result.stage.includes(".obsidian/core-plugins.json"), false);
    assert.ok(result.held.includes(".obsidian/core-plugins.json"));
    assert.match(config.problems.get("signing"), /could not tell whether the team requires signed maintainer commits \(history unreadable\)/);
  } finally { restore(); s.cleanup(); }
});

test("an unpinned device in the ambiguous state never trusts a maintainer change, also when a check that began under its earlier pin finishes after the pin is gone", async () => {
  const { s, keyOf, line, commitAs, mergeFrom } = signingScratch();
  const restore = installWindow();
  try {
    const maintKey = await keyOf("maint"), bobKey = await keyOf("bob");
    const listed = await line("maint@users.noreply.github.com", maintKey), bobLine = await line("maint@users.noreply.github.com", bobKey);
    const before = await commitAs({ [SYNC]: syncFile(["maint"]) });
    const activation = await commitAs({ "Tools/obsidian/allowed_signers": listed }, { key: maintKey, message: "activate" });
    await commitAs({ ".obsidian/app.json": "{\"a\":1}" }, { key: maintKey, message: "maintainer setting, signed" });
    s.git(s.maint, "checkout", "-q", "-b", "side", before);
    await commitAs({ "Tools/obsidian/allowed_signers": bobLine }, { author: FORGED_AUTHOR, message: "a second root" });
    mergeFrom("side", "into-collab", listed);
    const { git: real } = countingGit(s.maint, s.env);
    let gate = null, waiting = 0;
    const git = new Proxy(real, { get: (target, key) => (typeof target[key] !== "function" ? target[key] : async (...args) => { if (gate) { waiting += 1; await gate; } return target[key](...args); }) });
    const store = new Map([["orbit-sync/signers-pin.json", JSON.stringify({ schema: 1, root: activation, commit: activation, fingerprints: [], how: "first-use", at: 1 })]]);
    const engine = { git, locate: async () => {}, readJson: async rel => (store.has(rel) ? { value: JSON.parse(store.get(rel)) } : { missing: true }), writeJson: async (rel, value) => { store.set(rel, JSON.stringify(value)); } };
    const { config } = configSyncFor(s.maint, { git, login: "bob", engine });
    assert.equal((await config.authorship(".obsidian/app.json")).trusted, true, "pinned, the maintainer's signed setting counts");
    trust.clearTrustCaches();
    config.dropTrustAuthority();
    let release = null;
    gate = new Promise(resolve => { release = resolve; });
    const earlier = config.authorship(".obsidian/app.json");
    for (let tries = 0; !waiting && tries < 200; tries++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(waiting > 0, "the earlier check waits inside Git");
    await config.clearSignersPin();
    config.dropTrustAuthority();
    gate = null;
    release();
    await earlier;
    assert.equal((await config.signersStatus()).state, "ambiguous", "without the pin the device sees two roots");
    const after = await config.authorship(".obsidian/app.json");
    assert.equal(after.trusted, false, "no verdict from before the pin was cleared counts");
    assert.equal(after.sha, null);
  } finally { restore(); s.cleanup(); }
});

function deviceThatKnows(t, state) {
  const s = scratch(), restore = installWindow(), app = ".obsidian/app.json", opened = [];
  t.after(() => { for (const config of opened) config.stop(); restore(); s.cleanup(); });
  const open = async () => {
    const { git } = countingGit(s.maint, s.env), { config } = configSyncFor(s.maint, { git, login: "bob" });
    opened.push(config);
    if (state) s.write(s.maint, config.stateFile, JSON.stringify({ schema: 1, ...state }));
    state = null;
    await config.readSync();
    return config;
  };
  const restart = async config => {
    config.stop();
    await config.saveState();
    trust.clearTrustCaches();
    return open();
  };
  return { s, app, open, restart };
}
test("a history whose first list names people this device cannot verify is unsettled, a vault that names nobody is not", async t => {
  const s = scratch();
  t.after(() => s.cleanup());
  const seed = s.git(s.maint, "rev-parse", "HEAD").trim(), settled = async options => { const { unsettled, maintainers } = await authority(s, s.maint, options); return [Boolean(unsettled), maintainers]; };
  const begin = (message, list, author) => { s.git(s.maint, "checkout", "-q", "-B", "collab", seed); return s.commit(s.maint, message, { [SYNC]: syncFile(list) }, author); };
  begin("a list its author is not on, as at the end of a shallow clone", ["maint"], "bob");
  assert.deepEqual(await settled(), [true, []]);
  assert.deepEqual(await settled({ anchor: ["carol"] }), [true, ["carol"]]);
  begin("a vault without maintainers", [], "bob");
  assert.deepEqual(await settled(), [false, []]);
  const first = begin("a team", ["maint"]);
  assert.deepEqual(await settled(), [false, ["maint"]]);
  begin("another beginning", ["dave"], "dave");
  s.git(s.maint, "merge", "-q", "-s", "ours", "--no-edit", first);
  assert.deepEqual(await settled(), [true, []]);
  assert.deepEqual(await settled({ anchor: ["maint"] }), [false, ["maint"]]);
  s.git(s.maint, "checkout", "-q", "-B", "collab", seed);
  assert.deepEqual(await settled(), [false, []], "no sync.json at all");
});

test("a shallow clone that is completed later finds the team's beginning, also when its author has retired", async t => {
  const s = scratch(), restore = installWindow(), app = ".obsidian/app.json", dir = `${s.root}/shallow`;
  s.commit(s.maint, "the team starts", { [SYNC]: syncFile(["maint"]), [app]: "{}" });
  s.commit(s.maint, "hand over", { [SYNC]: syncFile(["newmaint"]) });
  s.commit(s.maint, "a note of the new maintainer", { "note.md": "note" }, "newmaint");
  s.git(s.root, "clone", "-q", "--depth", "1", pathToFileURL(s.maint).href, dir);
  const { git } = countingGit(dir, s.env), opened = [];
  const open = () => { opened.push(configSyncFor(dir, { git, login: "bob" }).config); return opened.at(-1); };
  t.after(() => { for (const config of opened) config.stop(); restore(); s.cleanup(); });
  const shallow = open();
  await shallow.readSync();
  assert.deepEqual(shallow.trustedMaintainers(), ["newmaint"]);
  shallow.stop();
  await shallow.saveState();
  s.git(dir, "fetch", "-q", "--unshallow");
  trust.clearTrustCaches();
  const complete = open();
  await complete.readSync();
  assert.deepEqual(complete.trustedMaintainers(), ["newmaint"]);
  assert.equal((await complete.authorship(app)).trusted, true);
  assert.equal(complete.problems.has("maintainer-history"), false);
});

function bringInSecondVault(s, files, { writer = "maint", list = [writer] } = {}) {
  s.git(s.maint, "checkout", "-q", "--orphan", "second");
  s.git(s.maint, "rm", "-rfq", ".");
  s.commit(s.maint, "a second vault", { [SYNC]: syncFile(list), ...files }, writer);
  s.git(s.maint, "checkout", "-q", "collab");
  s.git(s.maint, "merge", "-q", "--allow-unrelated-histories", "-X", "ours", "-m", "bring in the second vault", "second");
}

test("a history that this device cannot recognize leaves its own list in force: strangers stay refused and a known maintainer can put the team right, also after a restart", async t => {
  const { s, app, open, restart } = deviceThatKnows(t, { maintainers: ["maint"], maintainerRoot: "0123456789abcdef0123456789abcdef01234567" });
  s.commit(s.maint, "another history", { [SYNC]: syncFile(["other"]), [app]: "{}" }, "other");
  let config = await open();
  assert.deepEqual(config.state.maintainers, ["maint"]);
  assert.equal((await config.authorship(app)).trusted, false);
  assert.ok(config.problems.has("maintainer-history"));
  s.commit(s.maint, "the maintainer puts it right", { [SYNC]: syncFile(["maint"]), [app]: "{\"a\":1}" });
  for (let start = 0; start < 2; start++) {
    await config.readSync();
    assert.deepEqual([config.trustedMaintainers(), config.sync?.maintainers], [["maint"], ["maint"]]);
    assert.equal((await config.authorship(app)).trusted, true);
    config = await restart(config);
  }
  s.commit(s.maint, "the stranger again", { [app]: "{\"a\":2}" }, "other");
  await config.readSync();
  assert.equal((await config.authorship(app)).trusted, false);
  assert.equal((await authority(s, s.maint, { anchor: ["maint"] })).ambiguous, true);
  assert.deepEqual((await authority(s, s.maint)).maintainers, ["other"], "first use without a local list still works");
});

test("a device whose earlier build kept only the list follows the history that leads to this list, and no other, when the first maintainer has retired", async t => {
  const { s, app, open } = deviceThatKnows(t, { maintainers: ["carol", "newmaint"] });
  const first = s.commit(s.maint, "the team starts", { [SYNC]: syncFile(["maint"]), [app]: "{}" });
  s.commit(s.maint, "hand over", { [SYNC]: syncFile(["newmaint", "carol"]) });
  s.commit(s.maint, "carol leaves", { [SYNC]: syncFile(["newmaint"]) }, "newmaint");
  const config = await open();
  assert.deepEqual(config.trustedMaintainers(), ["newmaint"]);
  assert.equal((await config.authorship(app)).trusted, true, "written while maint maintained the team");
  assert.equal(config.problems.has("maintainer-history"), false);
  assert.equal(config.state.maintainerRoot, first);
  const stranger = await authority(s, s.maint, { anchor: ["dave"] });
  assert.deepEqual([stranger.ambiguous, stranger.maintainers], [true, ["dave"]]);
  const replaced = await authority(s, s.maint, { anchor: ["newmaint"], root: "0123456789abcdef0123456789abcdef01234567" });
  assert.equal(replaced.ambiguous, true, "a device that remembers where its history began takes no other beginning");
});

for (const [who, state] of [["remembers the first one", undefined], ["knows only the maintainer", { maintainers: ["maint"] }], ["knows only the later maintainer", { maintainers: ["newmaint"] }], ["joins later", null]]) {
  test(`a second vault that the maintainer brought in, with a sync.json of its own, takes nobody's rights, before and after a hand-over (a device that ${who})`, async t => {
    const { s, app, open, restart } = deviceThatKnows(t, state), snippet = ".obsidian/snippets/second.css";
    s.commit(s.maint, "the team starts", { [SYNC]: syncFile(["maint"]), [app]: "{}" });
    let config = state === undefined && await open();
    bringInSecondVault(s, { [snippet]: ".a{}" });
    if (config) await config.readSync();
    if (state?.maintainers[0] !== "newmaint") {
      config ||= await open();
      assert.deepEqual(config.trustedMaintainers(), ["maint"]);
      for (const p of [app, snippet]) assert.equal((await config.authorship(p)).trusted, true, p);
    }
    s.commit(s.maint, "hand over", { [SYNC]: syncFile(["newmaint"]) });
    if (config) await config.readSync(); else config = await open();
    config = await restart(config);
    assert.deepEqual(config.trustedMaintainers(), ["newmaint"]);
    for (const p of [app, snippet]) assert.equal((await config.authorship(p)).trusted, true, p);
    assert.equal(config.problems.has("maintainer-history"), false);
  });
}

for (const [who, state] of [["remembers where the history began", undefined], ["comes from an earlier build", { maintainers: ["maint", "carol"] }]]) {
  test(`bringing in another maintainer's own vault changes neither who maintains the team nor who wrote its files (a device that ${who})`, async t => {
    const { s, app, open } = deviceThatKnows(t, state), snippet = ".obsidian/snippets/second.css", theirs = ".obsidian/snippets/dave.css";
    s.commit(s.maint, "the team starts", { [SYNC]: syncFile(["maint"]), [app]: "{}" });
    s.commit(s.maint, "carol joins", { [SYNC]: syncFile(["maint", "carol"]) });
    let config = state ? null : await open();
    s.git(s.maint, "checkout", "-q", "--orphan", "daves");
    s.git(s.maint, "rm", "-rfq", ".");
    s.commit(s.maint, "dave helps carol", { [theirs]: ".b{}" }, "dave");
    s.git(s.maint, "checkout", "-q", "collab");
    s.git(s.maint, "merge", "-q", "--allow-unrelated-histories", "-m", "bring in what dave made", "daves");
    bringInSecondVault(s, { [snippet]: ".a{}" }, { writer: "carol", list: ["carol", "dave"] });
    if (config) await config.readSync(); else config = await open();
    assert.deepEqual(config.trustedMaintainers(), ["maint", "carol"]);
    assert.deepEqual([(await config.authorship(app)).trusted, (await config.authorship(snippet)).trusted, (await config.authorship(theirs)).trusted], [true, true, false]);
    s.commit(s.maint, "maint is still in charge", { [app]: "{\"a\":1}" });
    await config.readSync();
    assert.equal((await config.authorship(app)).trusted, true);
  });
}

test("a first list that does not name its own author leaves a new device with the beginning that does", async t => {
  const s = scratch();
  t.after(() => s.cleanup());
  const seed = s.git(s.maint, "rev-parse", "HEAD").trim();
  s.commit(s.maint, "the team starts", { [SYNC]: syncFile(["maint"]) });
  s.git(s.maint, "checkout", "-q", "-b", "draft", seed);
  s.commit(s.maint, "a member drafts a settings file", { [SYNC]: syncFile(["maint", "dave"]) }, "bob");
  s.git(s.maint, "checkout", "-q", "collab");
  s.git(s.maint, "merge", "-q", "-s", "ours", "--no-edit", "draft");
  const chain = await authority(s, s.maint);
  assert.deepEqual([chain.maintainers, chain.ambiguous], [["maint"], false]);
  s.git(s.maint, "checkout", "-q", "-b", "stranger", seed);
  s.commit(s.maint, "somebody names herself", { [SYNC]: syncFile(["mallory"]) }, "mallory");
  s.git(s.maint, "checkout", "-q", "collab");
  s.git(s.maint, "merge", "-q", "-s", "ours", "--no-edit", "stranger");
  assert.deepEqual([(await authority(s, s.maint)).maintainers, (await authority(s, s.maint)).ambiguous], [[], true], "two people who each name themselves stay undecided");
});

test("a device that knows the maintainers follows the beginning that leads to them, also when the team's vault was merged into another one of the same maintainer", async t => {
  const s = scratch();
  t.after(() => s.cleanup());
  const first = s.commit(s.maint, "the team starts", { [SYNC]: syncFile(["maint"]) });
  s.commit(s.maint, "carol joins", { [SYNC]: syncFile(["maint", "carol"]) });
  s.git(s.maint, "checkout", "-q", "--orphan", "second");
  s.git(s.maint, "rm", "-rfq", ".");
  s.commit(s.maint, "a second vault", { [SYNC]: syncFile(["maint"]), "own.md": "own\n" });
  s.git(s.maint, "merge", "-q", "--allow-unrelated-histories", "-X", "theirs", "-m", "take the team's vault in", "collab");
  for (const known of [{ anchor: ["maint", "carol"], root: first }, { anchor: ["maint", "carol"] }]) {
    const chain = await authority(s, s.maint, known);
    assert.deepEqual([chain.maintainers, chain.versions[0].sha], [["maint", "carol"], first]);
  }
});

test("a verified hand-over survives a restart even when the first maintainer has retired", async t => {
  const s = scratch(), restore = installWindow();
  const app = ".obsidian/app.json";
  s.commit(s.maint, "first", { [SYNC]: syncFile(["maint"]), [app]: "{}" });
  s.commit(s.maint, "hand over", { [SYNC]: syncFile(["newmaint"]) });
  const { git } = countingGit(s.maint, s.env);
  const open = () => configSyncFor(s.maint, { git, login: "bob" }).config;
  const first = open();
  const save = first.saveState.bind(first);
  let saved;
  first.saveState = () => (saved = save());
  await first.readSync();
  await saved;
  first.stop();
  trust.clearTrustCaches();
  const second = open();
  t.after(() => { second.stop(); restore(); s.cleanup(); });
  await second.readSync();
  assert.deepEqual(second.trustedMaintainers(), ["newmaint"]);
  assert.equal((await second.authorship(app)).trusted, true);
  assert.equal(second.problems.has("maintainer-history"), false);
});

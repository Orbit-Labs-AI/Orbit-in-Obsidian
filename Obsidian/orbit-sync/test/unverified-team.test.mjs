import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { require, syncFile } from "./config-fixtures.mjs";
import { ACCESS, DAMAGED, DIARY, GUIDE, MONEY, NOTE, PROTECTION, SIGNERS, SYNC, access, device, json, protection, secondBeginning, signs, team } from "./team-device.mjs";

const { scratchRepos } = require("./engine-helpers.cjs");
const HANDBOOK = "Handbook/a.md", MINE = "私有/a.md", IDEA = "Ideas/a.md";
const BASE = { [GUIDE]: "guide\n", [HANDBOOK]: "handbook\n", [MONEY]: "numbers\n", [NOTE]: "a\n" }, RULES = { [PROTECTION]: protection(["Tools/", "Handbook/"]), [ACCESS]: access() };
const withBase = (t, files = {}) => team(t, { ...BASE, ...RULES, ...files });
function shallow(s) {
  s.commitAs(s.bob, "bob's note", { "notes/x.md": "bob\n" });
  const folder = path.join(s.root, "new");
  s.git(s.root, "clone", "-q", "--depth", "1", pathToFileURL(s.remote).href, folder);
  for (const [option, value] of [["user.name", "bob"], ["user.email", "bob@users.noreply.github.com"], ["commit.gpgsign", "false"]]) s.git(folder, "config", option, value);
  return folder;
}
function twoLists(s, author) {
  const folder = secondBeginning(s, author, { [SYNC]: syncFile([author]) });
  s.git(folder, "checkout", "-q", "collab");
  s.git(folder, "merge", "-q", "-s", "ours", "--allow-unrelated-histories", "-m", "both", "beginning");
  s.git(folder, "push", "-q", "origin", "collab");
  return s.clone("new");
}
function notItsAuthor(s, files = RULES) {
  s.git(secondBeginning(s, "helper", { [SYNC]: syncFile(["maint"]), ...BASE, ...files }), "push", "-qf", "origin", "beginning:collab");
  return s.clone("new");
}
const newDevice = (s, folder) => device(s, "bob", { folder });
async function leaves(s, bob, when, files = [GUIDE, HANDBOOK, MONEY, NOTE, DIARY, MINE, IDEA]) {
  for (const file of files) bob.write(file, `bob, ${when}\n`);
  await bob.sync();
  return files.filter(file => s.remoteText(file) === `bob, ${when}\n`);
}
const told = bob => Object.fromEntries(bob.config.problems);

describe("a device that has never known the team and cannot verify who maintains it", () => {
  for (const [why, arrive, next] of [
    ["was cloned without its full history", shallow, /not lost.*git fetch --unshallow|不会丢失.*git fetch --unshallow/],
    ["has first lists of maintainers by two people", s => twoLists(s, "mallory"), /not lost.*[Aa]sk a maintainer|不会丢失.*联系维护者/],
    ["begins with a list that does not name its author", notItsAuthor, /not lost.*[Aa]sk a maintainer|不会丢失.*联系维护者/],
  ]) it(`because the vault ${why} holds what the team's rules and the built-in ones protect, syncs every other note, and says once what to do`, async t => {
    const s = withBase(t), bob = newDevice(s, arrive(s));
    for (const when of ["in the session", "after a restart"]) {
      if (when === "after a restart") bob.restart();
      assert.deepEqual(await leaves(s, bob, when), [NOTE], when);
      const { "maintainer-history": sentence = "", ...others } = told(bob);
      assert.match(sentence, next, when);
      assert.deepEqual(others, {}, `${when}: one cause, one sentence`);
      assert.deepEqual(bob.held(), [MONEY], when);
    }
  });

  it("keeps notes in the private folder that the committed rules name on this device, also when the vault has a file in it already", async t => {
    const s = withBase(t, { "Private/README.md": "what this folder is for\n" }), bob = newDevice(s, shallow(s));
    assert.deepEqual(await leaves(s, bob, "shallow"), [NOTE]);
    assert.equal(bob.skipped()[DIARY], "held until this device can verify who maintains the team");
  });

  it("follows the team's rules as soon as the missing history is there and Obsidian has restarted", async t => {
    const s = withBase(t), folder = shallow(s), bob = newDevice(s, folder);
    await leaves(s, bob, "shallow");
    s.git(folder, "fetch", "-q", "--unshallow");
    bob.restart();
    assert.deepEqual(await leaves(s, bob, "whole"), [GUIDE, NOTE, IDEA]);
    assert.deepEqual([told(bob), bob.held()], [{}, [MONEY]]);
  });

  it("lets a rules file whose author it cannot verify only add to what is protected", async t => {
    const s = withBase(t), bob = newDevice(s, notItsAuthor(s, { [PROTECTION]: json({ schema: 1, paths: [], allow: ["Guides/"], privateFolder: "Elsewhere" }), [ACCESS]: access() }));
    assert.deepEqual(await leaves(s, bob, "now", [GUIDE, NOTE, DIARY, "Elsewhere/a.md"]), [NOTE]);
  });

  it("syncs every note but the built-in private folder in a team that has no rules files", async t => {
    const s = withBase(t), bob = newDevice(s, notItsAuthor(s, {}));
    assert.deepEqual(await leaves(s, bob, "now"), [GUIDE, HANDBOOK, MONEY, NOTE, DIARY, IDEA]);
  });

  it("keeps a member's notes in 私有 back also when the vault has a file there already", async t => {
    const s = withBase(t), bob = newDevice(s, notItsAuthor(s, { ...RULES, "私有/README.md": "what this folder is for\n" }));
    assert.deepEqual([await leaves(s, bob, "now", [NOTE, MINE]), bob.skipped()["私有/"]], [[NOTE], "inside the private folder"]);
  });

  it("waits with everything while the committed edit rules are damaged, names that as a second cause, and goes on when somebody has repaired them", async t => {
    const s = withBase(t), folder = notItsAuthor(s, { ...RULES, [ACCESS]: DAMAGED }), bob = newDevice(s, folder);
    assert.deepEqual(await leaves(s, bob, "damaged", [MONEY, NOTE]), []);
    assert.deepEqual(Object.entries(told(bob)).map(([key, text]) => [key, /not lost|不会丢失/.test(text)]), [["maintainer-history", true], ["access", true]]);
    s.git(s.bob, "fetch", "-q", "origin");
    s.git(s.bob, "reset", "-q", "--hard", "origin/collab");
    s.commitAs(s.bob, "repaired", { [ACCESS]: access() });
    await bob.sync();
    assert.deepEqual([await leaves(s, bob, "repaired", [MONEY, NOTE]), told(bob).access], [[NOTE], undefined]);
  });
});

it("two first lists by the same maintainer can be verified, so a new device follows the team's rules and has nothing to say", async t => {
  const s = withBase(t), bob = newDevice(s, twoLists(s, "maint"));
  assert.deepEqual([await leaves(s, bob, "now"), told(bob), bob.held()], [[GUIDE, NOTE, IDEA], {}, [MONEY]]);
});

it("a vault without a list of maintainers has no rules to wait for", async t => {
  const s = scratchRepos("orbit-no-team-"), bob = device(s, "bob");
  t.after(s.cleanup);
  assert.deepEqual([await leaves(s, bob, "now", [NOTE, IDEA, MINE]), told(bob)], [[NOTE, IDEA], {}]);
});

it("a device that knows the maintainers verifies a vault whose first list somebody else committed from the first version that one of them saves", async t => {
  const s = withBase(t), folder = notItsAuthor(s);
  s.write(folder, ".obsidian/plugins/orbit-sync/config-state.json", JSON.stringify({ schema: 1, base: {}, reported: {}, maintainers: ["maint"] }));
  const bob = newDevice(s, folder);
  assert.deepEqual(await leaves(s, bob, "before", [NOTE, IDEA]), [NOTE]);
  assert.ok(told(bob)["maintainer-history"]);
  s.git(s.maint, "fetch", "-q", "origin");
  s.git(s.maint, "reset", "-q", "--hard", "origin/collab");
  s.commitAs(s.maint, "the maintainer saves the list and the rules", { [SYNC]: `${syncFile(["maint"])}\n`, ...Object.fromEntries(Object.entries(RULES).map(([file, text]) => [file, `${text}\n`])) });
  const saved = s.git(s.maint, "rev-parse", "HEAD").trim();
  await bob.sync();
  for (const when of ["after the save", "after a restart"]) {
    if (when === "after a restart") bob.restart();
    assert.deepEqual(await leaves(s, bob, when), [GUIDE, NOTE, IDEA], when);
    assert.deepEqual([told(bob), bob.held(), bob.config.trustedMaintainers(), bob.config.state.maintainerRoot], [{}, [MONEY], ["maint"], saved], when);
  }
});

it("a list whose first version somebody else committed can be handed over after a maintainer has saved it, also on a device that sleeps through both", async t => {
  const s = withBase(t), folder = notItsAuthor(s), asleep = s.clone("asleep");
  for (const place of [folder, asleep]) s.write(place, ".obsidian/plugins/orbit-sync/config-state.json", JSON.stringify({ schema: 1, base: {}, reported: {}, maintainers: ["maint"] }));
  const bob = newDevice(s, folder), saved = [];
  s.git(s.maint, "fetch", "-q", "origin");
  s.git(s.maint, "reset", "-q", "--hard", "origin/collab");
  for (const files of [{ [SYNC]: `${syncFile(["maint"])}\n`, [PROTECTION]: `${RULES[PROTECTION]}\n` }, { [SYNC]: syncFile(["carol"]) }]) {
    s.commitAs(s.maint, "the maintainer saves the list", files);
    saved.push(s.git(s.maint, "rev-parse", "HEAD").trim());
    await bob.sync();
  }
  const late = newDevice(s, asleep);
  await late.sync();
  for (const who of [bob, late]) {
    assert.deepEqual([who.config.trustedMaintainers(), who.config.state.maintainerRoot, told(who)["maintainer-history"]], [["carol"], saved[0], undefined]);
    assert.equal((await who.config.authorship(PROTECTION)).trusted, true);
  }
});

it("a device that knows the maintainers takes no version by somebody else for the beginning, also when a maintainer's list follows from it", async t => {
  const s = withBase(t), folder = notItsAuthor(s), other = s.clone("other");
  for (const [option, value] of [["user.name", "alice"], ["user.email", "alice@users.noreply.github.com"]]) s.git(other, "config", option, value);
  s.write(folder, ".obsidian/plugins/orbit-sync/config-state.json", JSON.stringify({ schema: 1, base: {}, reported: {}, maintainers: ["maint"] }));
  s.commitAs(other, "alice names herself", { [SYNC]: syncFile(["alice", "maint"]), [PROTECTION]: protection([]) });
  const bob = newDevice(s, folder);
  await bob.sync();
  assert.deepEqual(bob.config.trustedMaintainers(), ["maint"]);
  s.git(s.maint, "fetch", "-q", "origin");
  s.git(s.maint, "reset", "-q", "--hard", "origin/collab");
  s.commitAs(s.maint, "the maintainer saves the list", { [SYNC]: syncFile(["maint"]) });
  await bob.sync();
  assert.deepEqual(bob.config.trustedMaintainers(), ["maint"]);
  assert.equal(bob.config.state.maintainerRoot, s.git(s.maint, "rev-parse", "HEAD").trim());
  assert.equal((await bob.config.authorship(PROTECTION)).trusted, false);
});

describe("a vault whose list a maintainer has saved, but not the rules, which somebody else committed", () => {
  const STATE = JSON.stringify({ schema: 1, base: {}, reported: {}, maintainers: ["maint"] }), LAST = ".git/orbit-sync/access-last.json";
  const resaved = files => Object.fromEntries(Object.entries(files).map(([file, text]) => [file, `${text}\n`]));
  function begun(t, login, files = RULES, last = undefined) {
    const s = withBase(t), folder = login === "maint" ? s.maint : notItsAuthor(s, files);
    if (login === "maint") notItsAuthor(s, files);
    s.git(s.maint, "fetch", "-q", "origin");
    s.git(s.maint, "reset", "-q", "--hard", "origin/collab");
    s.write(folder, ".obsidian/plugins/orbit-sync/config-state.json", STATE);
    if (last !== undefined) s.write(folder, LAST, json({ schema: 1, sha: "", text: last, at: 1 }));
    return { s, box: device(s, login, { folder }), save: saved => s.commitAs(s.maint, "a maintainer saves", resaved(saved)) };
  }

  it("keeps back what those rules protect and new top-level folders, also after a member has loosened them, names each file to save, and follows them once they are saved", async t => {
    const { s, box: bob, save } = begun(t, "bob"), alice = s.clone("other");
    for (const [option, value] of [["user.name", "alice"], ["user.email", "alice@users.noreply.github.com"]]) s.git(alice, "config", option, value);
    assert.deepEqual(await leaves(s, bob, "before"), [NOTE]);
    save({ [SYNC]: syncFile(["maint"]) });
    await bob.sync();
    for (const when of ["the list is saved", "after a restart", "loosened"]) {
      if (when === "after a restart") bob.restart();
      if (when === "loosened") {
        s.git(alice, "pull", "-q", "--ff-only", "origin", "collab");
        s.commitAs(alice, "alice loosens the rules", { [PROTECTION]: protection([], { privateFolder: "" }), [ACCESS]: access({}) });
        await bob.sync();
      }
      assert.deepEqual(await leaves(s, bob, when), [NOTE], when);
      const problems = told(bob);
      assert.deepEqual(Object.keys(problems).sort(), ["unsaved-access", "unsaved-protection"], when);
      for (const [key, file] of [["unsaved-access", ACCESS], ["unsaved-protection", PROTECTION]]) assert.ok(problems[key].includes(file) && problems[key].includes("@maint"), when);
      assert.deepEqual([bob.held(), bob.skipped()[HANDBOOK]], [[MONEY], "held until a maintainer has saved the protection rules"], when);
    }
    s.git(s.maint, "pull", "-q", "--ff-only", "origin", "collab");
    save(RULES);
    await bob.sync();
    assert.deepEqual([await leaves(s, bob, "all saved"), told(bob), bob.held()], [[GUIDE, NOTE, IDEA], {}, [MONEY]]);
  });

  for (const [what, last, committed] of [["knew no edit rules takes the committed ones", null, access()], ["knew stricter edit rules keeps those", access(), access({})]]) {
    it(`a device whose earlier build ${what} until a maintainer has saved the file`, async t => {
      const { s, box: bob, save } = begun(t, "bob", { ...RULES, [ACCESS]: committed }, last);
      save({ [SYNC]: syncFile(["maint"]) });
      await bob.sync();
      assert.deepEqual([await leaves(s, bob, "the list is saved", [MONEY, NOTE]), bob.held()], [[NOTE], [MONEY]]);
      save({ [ACCESS]: access({ "notes/": { owners: ["alice"], editors: [] } }) });
      await bob.sync();
      assert.deepEqual([await leaves(s, bob, "all saved", [MONEY, NOTE]), bob.held()], [[MONEY], [NOTE]]);
    });
  }

  for (const [first, other, notes] of [[PROTECTION, ACCESS, [GUIDE, NOTE, IDEA]], [ACCESS, PROTECTION, [NOTE]]]) {
    it(`follows ${path.basename(first)} once a maintainer has saved it, also before the list, and goes on holding what the other rules file protects`, async t => {
      const { s, box: bob, save } = begun(t, "bob"), saved = { [SYNC]: syncFile(["maint"]), ...RULES };
      for (const file of [first, SYNC]) {
        s.git(s.maint, "pull", "-q", "--ff-only", "origin", "collab");
        save({ [file]: saved[file] });
        await bob.sync();
      }
      assert.deepEqual([await leaves(s, bob, "one is saved"), Object.keys(told(bob)), bob.held()], [notes, [`unsaved-${path.basename(other, ".json")}`], [MONEY]]);
      s.git(s.maint, "pull", "-q", "--ff-only", "origin", "collab");
      save({ [other]: saved[other] });
      await bob.sync();
      assert.deepEqual([await leaves(s, bob, "both are saved"), told(bob), bob.held()], [[GUIDE, NOTE, IDEA], {}, [MONEY]]);
    });
  }

  it("in a team that signs, goes on holding what those rules protect after a save without the maintainer's signature, and follows them after a signed one", async t => {
    const { s, box: bob, save } = begun(t, "bob"), key = signs(s, s.maint, "laptop");
    s.commitAs(s.maint, "the list and the signers", { [SYNC]: `${syncFile(["maint"])}\n`, [SIGNERS]: key });
    await bob.sync();
    for (const [signature, notes, held] of [["false", [NOTE], ["unsaved-access", "unsaved-protection"]], ["true", [GUIDE, NOTE, IDEA], []]]) {
      s.git(s.maint, "pull", "-q", "--ff-only", "origin", "collab");
      s.git(s.maint, "config", "commit.gpgsign", signature);
      save(signature === "true" ? resaved(RULES) : RULES);
      await bob.sync();
      assert.deepEqual([await leaves(s, bob, `signed: ${signature}`), Object.keys(told(bob)).sort(), bob.held()], [notes, held, [MONEY]], signature);
    }
  });

  it("keeps the maintainer's private notes on their own device and tells them there which files to save", async t => {
    const { s, box: maint, save } = begun(t, "maint");
    save({ [SYNC]: syncFile(["maint"]) });
    assert.deepEqual(await leaves(s, maint, "the list is saved", [HANDBOOK, NOTE, DIARY]), [HANDBOOK, NOTE]);
    assert.deepEqual(Object.keys(told(maint)).sort(), ["unsaved-access", "unsaved-protection"]);
    for (const [file, text] of Object.entries(resaved(RULES))) maint.write(file, text);
    await maint.sync();
    assert.deepEqual([await leaves(s, maint, "all saved", [IDEA, DIARY]), told(maint)], [[IDEA], {}]);
  });

  it("goes on as before when nobody has written any rules, also when a member adds some later", async t => {
    const { s, box: bob, save } = begun(t, "bob", {}), alice = s.clone("other");
    for (const [option, value] of [["user.name", "alice"], ["user.email", "alice@users.noreply.github.com"]]) s.git(alice, "config", option, value);
    save({ [SYNC]: syncFile(["maint"]) });
    s.git(alice, "pull", "-q", "--ff-only", "origin", "collab");
    s.commitAs(alice, "alice writes rules", { [PROTECTION]: protection(["Handbook/"]) });
    await bob.sync();
    assert.deepEqual(await leaves(s, bob, "now", [HANDBOOK, NOTE, IDEA]), [HANDBOOK, NOTE, IDEA]);
    assert.deepEqual(Object.keys(told(bob)).filter(key => key.startsWith("unsaved-")), []);
  });
});

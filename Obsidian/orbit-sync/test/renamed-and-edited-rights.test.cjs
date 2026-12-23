"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const access = require("../../orbit-collab-core/access");
const { scratchRepos, engineFor } = require("./engine-helpers.cjs");

const MEMBERS = [{ id: "maint", label: "Maint" }, { id: "bob", label: "Bob" }], NOTE = "notes/a.md", RULED = "Rules/a.md", OWN = "Finance/plan.md", MOVED = "Finance/budget.md", LINKS = "Rules/links.md", BOARD = "People/Bob (@bob)/任务与待办.md";
const RULES = { "Finance/": { owners: ["maint"], editors: ["bob"] }, "Rules/": { owners: ["maint"], editors: [] }, "People/": { owners: ["maint"], editors: [] } };
const lines = what => `${Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of ${what}.`).join("\n")}\n`, edited = text => text.replace("Line 9 ", "Line nine ");
const accessContext = () => ({ memberRoot: "People", members: MEMBERS, decisionOf: null, requesterOf: "", key: "team" });
const guardOf = rules => ({ rules: access.parseAccess(JSON.stringify({ schema: 1, enforce: true, rules })).rules, admins: ["maint"], actor: "bob", key: JSON.stringify(rules) });

function teamOf(t) {
  const s = scratchRepos();
  t.after(s.cleanup);
  s.commitAs(s.maint, "pages", { [NOTE]: lines("the note"), [OWN]: lines("the plan"), [LINKS]: "See [[plan]].\n" });
  s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
  const seed = s.head(s.bob);
  return {
    s,
    device(rules) {
      const engine = engineFor(s, s.bob, { hooks: { access: () => guardOf(rules), accessContext, members: () => MEMBERS } });
      t.after(() => engine.stop());
      return engine;
    },
    rename(engine, from, to) {
      fs.mkdirSync(path.dirname(path.join(s.bob, to)), { recursive: true });
      fs.renameSync(path.join(s.bob, from), path.join(s.bob, to));
      engine.noteRenames([[from, to]]);
    },
    edit(file, edit) { s.write(s.bob, file, edit(s.read(s.bob, file))); },
    commits: () => s.git(s.remote, "-c", "core.quotepath=off", "log", "--reverse", "--no-merges", "--author=bob", "--format=%x01", "-M", "--name-status", `${seed}..collab`, "--").split("\x01").slice(1).map(part => part.split("\n").filter(Boolean).map(line => line.replaceAll("\t", " ")).sort()),
    async crossed() {
      const maint = engineFor(s, s.maint, { hooks: { accessAudit: () => ({ ...guardOf(RULES), actor: "maint" }), accessContext, members: () => MEMBERS } });
      t.after(() => maint.stop());
      await maint.cycle("manual");
      return maint.status().crossed;
    },
  };
}

test("both commits of a page that was renamed and changed keep to the rules on every other device, with the links that follow it into pages the member may not edit", async t => {
  const { s, device, rename, edit, commits, crossed } = teamOf(t), bob = device(RULES);
  rename(bob, OWN, MOVED);
  edit(MOVED, edited);
  s.write(s.bob, LINKS, "See [[budget]].\n");
  await bob.cycle("manual");
  assert.deepEqual([bob.status().heldAccess, commits()], [[], [[`R100 ${OWN} ${MOVED}`], [`M ${MOVED}`, `M ${LINKS}`]]]);
  assert.deepEqual(await crossed(), []);
});

test("a page that may not go to its new place goes out neither as a move nor as an edit, and as both once it may, after a restart and with what the team wrote meanwhile", async t => {
  const { s, device, rename, edit, commits, crossed } = teamOf(t), bob = device(RULES);
  rename(bob, NOTE, RULED);
  edit(RULED, edited);
  await bob.cycle("manual");
  assert.deepEqual([bob.status().heldAccess.map(item => [item.action, item.from, item.path]), commits(), s.remoteText(NOTE)], [[["move", NOTE, RULED]], [], lines("the note")]);
  s.commitAs(s.maint, "the team goes on", { [NOTE]: lines("the note").replace("Line 3 ", "Line three ") });
  await bob.cycle("manual");
  assert.deepEqual([commits(), s.read(s.bob, NOTE)], [[], null]);
  await bob.saveRenames();
  bob.stop();
  await device({ ...RULES, "Rules/": { owners: ["maint"], editors: ["bob"] } }).cycle("startup");
  assert.deepEqual([commits(), s.remoteText(RULED)], [[[`R100 ${NOTE} ${RULED}`], [`M ${RULED}`]], edited(lines("the note").replace("Line 3 ", "Line three "))]);
  assert.equal(s.remoteText(NOTE), null);
});

test("a page that its member may only put at its new place, not change there, goes out in one commit", async t => {
  const { device, rename, edit, commits, crossed } = teamOf(t), bob = device(RULES);
  rename(bob, NOTE, BOARD);
  edit(BOARD, edited);
  await bob.cycle("manual");
  assert.deepEqual([bob.status().heldAccess, commits().length], [[], 1]);
  assert.deepEqual(await crossed(), []);
});

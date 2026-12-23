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

test("a page that its member may only put at its new place moves there with its new text before another page takes the name it had", async t => {
  const { s, device, rename, edit, commits, crossed } = teamOf(t), bob = device(RULES);
  rename(bob, NOTE, BOARD);
  edit(BOARD, edited);
  rename(bob, OWN, NOTE);
  await bob.cycle("manual");
  const [first, second, ...more] = commits();
  assert.deepEqual([bob.status().heldAccess, first[0].replace(/^R\d+/, "R"), first.length, second, more], [[], `R ${NOTE} ${BOARD}`, 1, [`R100 ${OWN} ${NOTE}`], []]);
  assert.deepEqual([s.remoteText(BOARD), s.remoteText(NOTE)], [edited(lines("the note")), lines("the plan")]);
  assert.deepEqual(await crossed(), []);
});

test("a place where the member may not put a page never shows in the history, although the page was there for a moment and a comment was written about it", async t => {
  const { s, device, rename, commits, crossed } = teamOf(t), bob = device(RULES), event = "11111111-1111-4111-8111-111111111111", RECORD = `Collaboration/log/events/2026-12/${event}.json`, pause = () => new Promise(resolve => setTimeout(resolve, 5));
  rename(bob, NOTE, RULED);
  await pause();
  s.write(s.bob, RECORD, `${JSON.stringify({ schema: 1, id: event, actor: "bob", at: new Date().toISOString(), patch: { anchor: { path: RULED } } })}\n`);
  await pause();
  rename(bob, RULED, "notes/b.md");
  await bob.cycle("manual");
  assert.deepEqual([bob.status().heldAccess, commits()], [[], [[`A ${RECORD}`, `R100 ${NOTE} notes/b.md`]]]);
  assert.deepEqual(await crossed(), []);
});

for (const [what, steps, before, after] of [
  ["a page", [[NOTE, "notes/A.md"]], "../notes/a", "../notes/A"],
  ["a folder", [["notes", "Notes"]], "../notes/a", "../Notes/a"],
  ["a folder in which the page was renamed just before", [[NOTE, "notes/b.md"], ["notes", "Notes"]], "../notes/a", "../Notes/b"],
]) {
  test(`the links that Obsidian rewrites after a change of only the letter case go out with it, also in pages the member may not edit: of ${what}`, async t => {
    const { s, device, rename } = teamOf(t), bob = device(RULES), linkTo = place => `See [[${place}]].\n`;
    s.commitAs(s.maint, "a link", { [LINKS]: linkTo(before) });
    await bob.cycle("manual");
    for (const [from, to] of steps) {
      if (from.endsWith(".md")) { rename(bob, from, to); continue; }
      fs.renameSync(path.join(s.bob, from), path.join(s.bob, to));
      bob.noteRenames(fs.readdirSync(path.join(s.bob, to)).map(name => [`${from}/${name}`, `${to}/${name}`]));
    }
    s.write(s.bob, LINKS, linkTo(after));
    await bob.cycle("manual");
    assert.deepEqual([bob.status().heldAccess, s.remoteText(LINKS), s.remoteText(`${after.slice(3)}.md`)], [[], linkTo(after), lines("the note")]);
  });
}

test("a folder gets its new letter case for the team only when the member may rename every page in it; until then the panel names it, and what is written there goes out under the old name", async t => {
  const { s, device, edit, commits } = teamOf(t), HERS = "notes/Team/plan.md", rules = { ...RULES, "notes/Team/": { owners: ["maint"], editors: [] } }, bob = device(rules), waiting = () => bob.status().skipped.map(item => item.path);
  s.commitAs(s.maint, "a page of the maintainer", { [HERS]: lines("the plan of the team") });
  await bob.cycle("manual");
  fs.renameSync(path.join(s.bob, "notes"), path.join(s.bob, "Notes"));
  bob.noteRenames([[NOTE, "Notes/a.md"], [HERS, "Notes/Team/plan.md"]]);
  edit("Notes/a.md", edited);
  for (let time = 0; time < 2; time++) await bob.cycle("manual");
  assert.deepEqual([commits(), waiting(), bob.status().heldAccess, bob.status().state], [[[`M ${NOTE}`]], ["Notes/"], [], "synced"]);
  await bob.saveRenames();
  bob.stop();
  const later = device(RULES);
  await later.cycle("startup");
  assert.deepEqual([commits().at(-1), later.status().skipped, s.remoteText("Notes/a.md")], [[`R100 ${HERS} Notes/Team/plan.md`, `R100 ${NOTE} Notes/a.md`], [], edited(lines("the note"))]);
});

for (const [what, from, to, place] of [["the folder", "Rules", "rules", "rules/a.md"], ["the page", RULED, "Rules/A.md", "Rules/A.md"]]) {
  test(`an edit that the member may not make stays on the device, whole and once, when somebody changes only the letter case of ${what}`, async t => {
    const { s, device, edit, commits } = teamOf(t), bob = device(RULES), mine = text => text.replace("Line 5 ", "Line 5, as Bob would like it, ");
    s.commitAs(s.maint, "a page of the maintainer", { [RULED]: lines("the rules") });
    await bob.cycle("manual");
    edit(RULED, mine);
    await bob.cycle("manual");
    for (const [a, b] of [[from, "between"], ["between", to]]) s.git(s.maint, "mv", a, b);
    s.git(s.maint, "commit", "-qm", "letter case");
    s.git(s.maint, "push", "-q");
    for (let time = 0; time < 2; time++) await bob.cycle("manual");
    const held = () => bob.status().heldAccess.map(item => [item.action, item.path]);
    assert.deepEqual([bob.status().state, held(), s.read(s.bob, place), s.remoteText(place), commits()], ["synced", [["edit", place]], mine(lines("the rules")), lines("the rules"), []]);
    assert.deepEqual(fs.readdirSync(path.join(s.bob, path.dirname(place))).sort(), [path.basename(place), "links.md"].sort());
  });
}

test("in a folder whose new letter case waits, a renamed page, its text and a new page go out under the old name, and a letter case from the maintainer ends the waiting", async t => {
  const { s, device, rename, edit, commits, crossed } = teamOf(t), HERS = "notes/Team/plan.md", bob = device({ ...RULES, "notes/Team/": { owners: ["maint"], editors: [] } }), listed = () => bob.status().skipped.map(item => item.path);
  s.commitAs(s.maint, "a page of the maintainer", { [HERS]: lines("the plan of the team") });
  await bob.cycle("manual");
  fs.renameSync(path.join(s.bob, "notes"), path.join(s.bob, "Notes"));
  bob.noteRenames([[NOTE, "Notes/a.md"], [HERS, "Notes/Team/plan.md"]]);
  await bob.cycle("manual");
  rename(bob, "Notes/a.md", "Notes/c.md");
  edit("Notes/c.md", edited);
  s.write(s.bob, "Notes/New.md", "New.\n");
  for (let time = 0; time < 2; time++) await bob.cycle("manual");
  assert.deepEqual([commits(), listed()], [[[`R100 ${NOTE} notes/c.md`], ["A notes/New.md", "M notes/c.md"]], ["Notes/"]]);
  assert.deepEqual(await crossed(), []);
  for (const [from, to] of [["notes", "between"], ["between", "NOTES"]]) s.git(s.maint, "mv", from, to);
  s.git(s.maint, "commit", "-qm", "letter case");
  s.git(s.maint, "push", "-q");
  for (let time = 0; time < 2; time++) await bob.cycle("manual");
  assert.deepEqual([listed(), fs.readdirSync(s.bob).filter(name => /^notes$/i.test(name)), s.read(s.bob, "NOTES/c.md")], [[], ["NOTES"], edited(lines("the note"))]);
});

test("a page that only its owner may change stays closed after a new letter case of its folder, and keeps the folder from getting one from anybody else", async t => {
  const { s, device, edit, commits } = teamOf(t), OWNED = "notes/own.md", bob = device(RULES), held = () => bob.status().heldAccess.map(item => [item.action, item.path]);
  s.commitAs(s.maint, "a page of its owner", { [OWNED]: `---\nAuthor: [maint]\nOwner: maint\norbit_permission: owner\n---\n\n${lines("the owner")}` });
  await bob.cycle("manual");
  fs.renameSync(path.join(s.bob, "notes"), path.join(s.bob, "Notes"));
  bob.noteRenames([[NOTE, "Notes/a.md"], [OWNED, "Notes/own.md"]]);
  await bob.cycle("manual");
  assert.deepEqual([commits(), bob.status().skipped.map(item => item.path)], [[], ["Notes/"]]);
  s.git(s.maint, "pull", "-q", "--ff-only");
  for (const [from, to] of [["notes", "between"], ["between", "Notes"]]) s.git(s.maint, "mv", from, to);
  s.git(s.maint, "commit", "-qm", "letter case");
  s.git(s.maint, "push", "-q");
  await bob.cycle("manual");
  edit("Notes/own.md", edited);
  edit("Notes/a.md", edited);
  await bob.cycle("manual");
  assert.deepEqual([commits(), held(), s.remoteText("Notes/own.md").includes("Line nine")], [[["M Notes/a.md"]], [["edit", "Notes/own.md"]], false]);
});

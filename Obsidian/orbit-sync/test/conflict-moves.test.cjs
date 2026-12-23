"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { VERSIONS, createConflicts } = require("./conflict-vault.cjs");
const { t: say } = require("../../orbit-core/runtime/i18n");
const { PathMoves } = require("../../orbit-collab-core/path-moves");
const { GitHistory } = require("../../orbit-collab-core/git-history");

const CHOICES = { "notes/passage.md": ["keep", "theirs", "both"], "notes/property.md": ["keep", "theirs"], "notes/deleted.md": ["keep", "theirs"], "data/plan.json": ["keep", "theirs"], "img/plan.png": ["keep", "theirs", "both"] };
const FILES = Object.keys(CHOICES), refused = (message, values) => ({ message: say(message, values) });
const newName = file => `plans 2027/${file.replace("/", " ")}`;

async function withMoves(t, can = () => ({ ok: true })) {
  const c = await createConflicts(t), moves = new PathMoves({ app: c.app, git: new GitHistory({ root: c.engine.root, gitPath: "git" }), index: null }), asked = new Set();
  t.after(() => moves.dispose());
  await moves.refresh();
  c.app.plugins.plugins["orbit-identity"] = { api: {
    version: 1, access: { can: (action, path) => { asked.add(path); return can(path); } },
    moves: { trail: (path, record) => moves.trail(path, record), resolve: (path, options) => moves.resolve(path, options), current: () => moves.current(), ready: path => moves.isRead(path) },
  } };
  return { ...c, moves, asked };
}
const RENAMES = {
  "the member, a moment ago": async (c, from, to) => { c.move(from, to); c.moves.noteRename(from, to); },
  "a colleague, whose rename a pull brings": async (c, from, to) => { c.elsewhere({ [from]: null, [to]: c.text(from) }); assert.equal(await c.sync(), "synced"); await c.moves.refresh(); },
};

for (const [who, rename] of Object.entries(RENAMES)) test(`a conflict goes along with a file that was renamed by ${who}: the other version can still be taken`, async t => {
  const c = await withMoves(t);
  for (const file of FILES) {
    const to = newName(file);
    await rename(c, file, to);
    assert.equal(c.store.summary(c.record(file)).path, to);
    c.asked.clear();
    await c.choose(file, "theirs");
    assert.deepEqual([c.text(to), c.text(file), c.closed(file), [...c.asked]], [VERSIONS[file].theirs, null, true, [to]], file);
  }
  assert.deepEqual(c.trashed.filter(path => !path.includes("(conflict ")), [newName("notes/deleted.md")]);
});

test("Identity hears the present name of a page that stays and the one that it had when the conflict arose", async t => {
  const c = await withMoves(t), file = "notes/deleted.md", heard = [];
  c.app.plugins.plugins["orbit-identity"].api.references = { keepPage: async page => { heard.push(page); } };
  await RENAMES["the member, a moment ago"](c, file, newName(file));
  await c.choose(file, "keep");
  assert.deepEqual([heard, c.text(newName(file)), c.closed(file)], [[{ path: newName(file), was: file }], VERSIONS[file].ours, true]);
});

test("Identity hears the name that was deleted, and the merge that kept the page, when the page stays under another name", async t => {
  const c = await withMoves(t), file = "notes/deleted.md", heard = [];
  c.app.plugins.plugins["orbit-identity"].api.references = { keepPage: async page => { heard.push(page); } };
  await c.forge(file, { base: "notes/before.md" });
  await c.choose(file, "keep");
  assert.deepEqual([heard, c.closed(file)], [[{ path: file, was: "notes/before.md", commit: (await c.engine.git.text(["rev-list", "--merges", "-1", "HEAD"])).trim() }], true]);
});

test("a page that has the old name by now is neither changed nor deleted, and its rights do not count", async t => {
  const c = await withMoves(t), other = "Somebody else's page\n";
  for (const file of FILES) {
    const to = newName(file);
    await RENAMES["the member, a moment ago"](c, file, to);
    c.put(file, other);
    c.moves.noteCreation(file);
    c.asked.clear();
    await c.choose(file, "theirs");
    assert.deepEqual([c.text(to), c.text(file), [...c.asked]], [VERSIONS[file].theirs, other, [to]], file);
  }
});

for (const [clock, ahead] of [["committed in the second of the conflict", 0], ["committed by a computer whose clock is a minute ahead", 60]]) test(`the card of a deleted file stays with the file that was kept when another page takes the old name: the deletion was ${clock}`, async t => {
  const c = await withMoves(t), file = "notes/deleted.md", to = newName(file), other = "Somebody else's page\n";
  const deletedAt = Number(await c.engine.git.text(["log", "-1", "--no-merges", "--diff-filter=D", "--format=%ct", "HEAD", "--", file])) * 1000;
  await c.forge(file, { at: deletedAt + 1 - ahead * 1000 });
  await RENAMES["the member, a moment ago"](c, file, to);
  c.put(file, other);
  c.moves.noteCreation(file);
  assert.equal(c.store.summary(c.store.get(c.record(file).id)).path, to);
  await c.choose(file, "theirs");
  assert.deepEqual([c.text(to), c.text(file), c.closed(file)], [null, other, true]);
});

test("two notes that swapped their names keep their own conflicts, and a note that was renamed there and back keeps its own", async t => {
  const c = await withMoves(t), [first, second, third] = ["notes/passage.md", "notes/deleted.md", "notes/property.md"], away = "notes/away.md", rename = RENAMES["the member, a moment ago"];
  for (const [from, to] of [[first, away], [second, first], [away, second], [third, away], [away, third]]) await rename(c, from, to);
  await c.choose(first, "theirs");
  assert.deepEqual([c.text(second), c.text(first)], [VERSIONS[first].theirs, VERSIONS[second].ours]);
  await c.choose(third, "theirs");
  await c.choose(second, "theirs");
  assert.deepEqual([c.text(third), c.text(first), c.text(second)], [VERSIONS[third].theirs, null, VERSIONS[first].theirs]);
});

test("who may settle the conflict of a renamed file is asked for the place where it is now", async t => {
  const c = await withMoves(t, path => (path.startsWith("plans 2027/") ? { ok: false, reason: "folder", owners: ["anna"], enforced: true } : { ok: true }));
  for (const [file, choices] of Object.entries(CHOICES)) {
    const to = newName(file);
    await RENAMES["the member, a moment ago"](c, file, to);
    for (const choice of choices) await assert.rejects(c.choose(file, choice), refused("{owners} in charge of this file: only they can settle this conflict.", { owners: "@anna" }), `${file} ${choice}`);
    assert.deepEqual([c.text(to), c.closed(file)], [VERSIONS[file].ours, false], file);
  }
});

test("a renamed file that somebody changed after the conflict is neither replaced nor deleted", async t => {
  const c = await withMoves(t);
  for (const file of ["notes/deleted.md", "img/plan.png"]) {
    const to = newName(file), changed = `${VERSIONS[file].ours}more`;
    await RENAMES["the member, a moment ago"](c, file, to);
    c.put(to, changed);
    await assert.rejects(c.choose(file, "theirs"), refused("This file changed after the conflict, so nothing was replaced or deleted. Open it and decide by hand, then keep this version to close the conflict."));
    assert.deepEqual([c.text(to), c.closed(file)], [changed, false], file);
  }
});

test("while it is not known yet where a file went, no choice is made; it is made as soon as that is known", async t => {
  const c = await withMoves(t), file = "notes/passage.md", to = newName(file);
  c.move(file, to);
  c.moves.pullBegins({});
  for (const choice of CHOICES[file]) await assert.rejects(c.choose(file, choice), refused("Access rules are still loading. Wait a moment and try again."), choice);
  assert.deepEqual([await c.store.whyNot(c.record(file)), c.text(to), c.closed(file)], ["", VERSIONS[file].ours, false]);
  c.moves.noteRename(file, to);
  c.moves.pullEnds({});
  await c.choose(file, "theirs");
  assert.equal(c.text(to), VERSIONS[file].theirs);
  const next = "notes/property.md";
  c.move(next, newName(next));
  c.moves.pullBegins({});
  c.moves.ready = true;
  await assert.rejects(c.choose(next, "keep"), refused("Access rules are still loading. Wait a moment and try again."), "a file that is not there may only have moved");
  assert.equal(c.closed(next), false);
});

test("the conflict of a file that is gone for good can be closed", async t => {
  const c = await withMoves(t), file = "notes/passage.md";
  c.elsewhere({ [file]: null });
  assert.equal(await c.sync(), "synced");
  await c.moves.refresh();
  await assert.rejects(c.choose(file, "theirs"), refused("The note {path} is unavailable. It may have been moved or deleted.", { path: file }));
  assert.equal(c.closed(file), false);
  await c.choose(file, "keep");
  assert.equal(c.closed(file), true);
});

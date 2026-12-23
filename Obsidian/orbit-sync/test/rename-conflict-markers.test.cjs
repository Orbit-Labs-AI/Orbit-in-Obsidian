"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { scratchRepos, engineFor } = require("./engine-helpers.cjs");

const MARKERS = /^(?:<{7}|={7}|>{7})/m, body = Array.from({ length: 24 }, (_, i) => "line " + i + "\n").join("");
const edited = who => body.replace("line 5\n", "line 5 by " + who + "\n");

for (const [title, rename] of [
  ["one member renames a note and the other creates a note of that name", s => s.write(s.maint, "notes/Plan.md", edited("anna"))],
  ["both rename a note differently and one creates a note under the other's name", s => { s.git(s.maint, "mv", "notes/Plan.md", "notes/Plan old.md"); s.write(s.maint, "notes/Plan old.md", edited("anna")); }],
]) {
  test("no conflict marker enters a note when " + title, async t => {
    const s = scratchRepos();
    t.after(s.cleanup);
    s.commitAs(s.maint, "plan", { "notes/Plan.md": body });
    s.git(s.bob, "pull", "-q", "--ff-only");
    s.git(s.bob, "mv", "notes/Plan.md", "notes/Plan 2027.md");
    s.write(s.bob, "notes/Plan 2027.md", edited("bob"));
    rename(s);
    s.write(s.maint, "notes/Plan 2027.md", "Anna's new plan\n");
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "anna");
    s.git(s.maint, "push", "-q", "origin", "collab");
    const engine = engineFor(s, s.bob);
    engine.noteRenames([["notes/Plan.md", "notes/Plan 2027.md"]]);
    t.after(() => engine.stop());
    await engine.cycle("manual");
    assert.equal(engine.status().state, "synced", engine.status().detail);
    const paths = s.git(s.remote, "ls-tree", "-r", "--name-only", "collab").split("\n");
    const records = paths.filter(p => p.includes("/conflicts/")).map(p => JSON.parse(s.remoteText(p)));
    const notes = paths.filter(p => p.startsWith("notes/Plan")).map(s.remoteText);
    for (const text of notes) assert.doesNotMatch(text, MARKERS);
    assert.ok(notes.includes(edited("bob")));
    assert.ok(notes.includes("Anna's new plan\n"));
    assert.ok(records.some(r => r.copyPath && s.remoteText(r.copyPath) === "Anna's new plan\n"));
    if (title.startsWith("both")) {
      assert.ok(notes.includes(edited("anna")));
      assert.ok(records.some(r => r.kind === "special" && r.theirs === "notes/Plan old.md"));
    } else assert.ok(records.some(r => r.kind === "text" && r.theirs.includes("line 5 by anna")));
  });
}

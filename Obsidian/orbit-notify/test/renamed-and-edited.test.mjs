import assert from "node:assert/strict";
import { test } from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const { source } = loader.createSandbox(), { GitHistory } = source("orbit-core/node/git-history.js"), { analyzeBatch, groupChanges } = source("orbit-core/collab/activity.js"), { trailerBlock } = source("orbit-core/collab/editing.js");
const { copiesOf, dayRecords } = source("orbit-notify/src/stats-records.js"), { pageRows } = source("orbit-notify/src/team-feed.js");
const PLAN = "Notes/plan.md", MOVED = "Projects/plan of 2026.md", MEMBERS = [{ id: "alice" }, { id: "bob" }], BODY = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of the plan has a subject of its own.`).join("\n");
const readsAsBob = { actor: "bob", members: MEMBERS, allowed: () => true, parseYaml: () => ({}), journal: { get: () => null, list: () => [] } };

for (const [how, session] of [["types in", "a1b2c3d4e5f6"], ["has an agent change", ""]]) {
  test(`a page that a member renames and ${how} within seconds counts once: one row for its author, one time in Team activity, one commit in the statistics`, async t => {
    let typed = PLAN;
    const team = await createTeam(t, { devices: ["alice"], files: { "Projects/README.md": "Projects.\n" }, hooks: () => ({ commitTrailer: paths => (session && paths.includes(typed) ? trailerBlock([{ session, path: typed, section: "" }]) : "") }) }), alice = team.device("alice");
    team.lab.push("bob", { [PLAN]: `${BODY}\n` });
    await team.run(["alice"]);
    const base = alice.head();
    alice.edit(PLAN, text => text.replace("Line 3 of", "Line 3, as Alice wrote it, of"));
    await team.run(["alice"]);
    await team.clock.advance(20_000);
    alice.rename(PLAN, typed = MOVED);
    alice.engine.noteRenames([[PLAN, MOVED]]);
    alice.edit(MOVED, text => text.replace("Line 9 of", "Line 9, as Alice wrote it, of"));
    await team.run(["alice"]);
    const git = new GitHistory({ root: alice.folder, gitPath: "git" }), head = alice.head(), commits = await git.log(base, head, { details: true });
    t.after(() => git.dispose());
    assert.equal(commits.length, 3);
    const { units: [unit, ...others] } = groupChanges(commits, { now: team.clock.now() }), { rows } = await analyzeBatch({ git, ...readsAsBob, base: unit.base, head: unit.last, scope: { paths: unit.paths, sender: unit.sender, key: unit.key, at: unit.at, events: false } });
    assert.deepEqual([others.length, rows.map(row => [row.kind, row.path, row.added])], [0, [["edit", MOVED, 2]]]);
    assert.deepEqual(pageRows((await git.markdownLog({ base, head })).commits).map(row => [row.login, row.start, row.path, row.count]), [["alice", PLAN, MOVED, 2]]);
    const patches = [];
    await git.patchLog({ head }, commit => { patches.push(commit); });
    const [{ series }] = Object.values(await dayRecords(patches, { moved: copiesOf(await git.changes(null, head)) }));
    assert.deepEqual([series.alice.commits, series.alice.hours.filter(Boolean), Object.values(series.alice.pages).reduce((sum, page) => sum + page[0] + page[2], 0)], [2, [2], 8]);
  });
}

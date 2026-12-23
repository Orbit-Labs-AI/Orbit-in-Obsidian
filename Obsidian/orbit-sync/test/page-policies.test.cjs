"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { engineFor, gitWith, seededRepos } = require("./engine-helpers.cjs");
const { PathMoves } = require("../../orbit-collab-core/path-moves");
const { placeBlock } = require("../../orbit-core/collab/placement");

const PLAN = "Pages/Plan.md", OLD = "Pages/Old.md", OPEN = "Pages/Open.md", SHARED = "Pages/Shared.md", RENAMED = "Pages/Plan 2027.md";
const FOLDER = "Collaboration/records/tasks-db/2026-12", ALICES = `${FOLDER}/alice--one.jsonl`, BOBS = `${FOLDER}/bob--two.jsonl`;
const DECISION = "3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b";
let minute = 0;
const page = (body = "Text\n", more = "") => `---\nAuthor: [alice]\nOwner: alice\n${more}---\n\n${body}`;
const line = (actor, path, patch, extra = {}) => `${JSON.stringify({ schema: 1, eventId: randomUUID(), kind: "doc-meta", op: "update", path, at: new Date(Date.UTC(2026, 11, 1, 8, minute++)).toISOString(), seq: 1, actor, device: "one", patch, ...extra })}\n`;

const team = t => seededRepos(t, "page-policies", s => s.commitAs(s.maint, "pages", {
  [PLAN]: page(), [OLD]: page("Text\n", "orbit_permission: owner\n"), [OPEN]: page(), [SHARED]: page(),
  [ALICES]: line("alice", PLAN, { permission: "owner" }) + line("alice", SHARED, { permission: "participants", editors: ["bob"] }),
}));
function device(t, s, { actor = "bob", rules = {}, hooks = {}, ...options } = {}) {
  s.git(s.bob, "pull", "-q", "--ff-only");
  const guard = { rules, admins: ["maint"], actor, key: `${actor}:${JSON.stringify(rules)}` }, engine = engineFor(s, s.bob, { ...options, hooks: { access: () => guard, ...hooks } });
  return { engine, sync: () => engine.cycle("manual"), held: () => (engine.status().heldAccess || []).map(({ path, action, owners }) => [path, action, owners]).sort(), guard };
}
const edit = (s, path, text = "Text by bob\n") => s.write(s.bob, path, (s.read(s.bob, path) || "").replace("Text\n", text));
const isPublished = (s, path, text = /by bob/) => text.test(s.remoteText(path) || "");

test("with edit rules in force, a change of a page that its owner restricted stays on the device, whether the records or the page's old property say so", async t => {
  const s = await team(t), bob = device(t, s);
  for (const path of [PLAN, OLD, OPEN, SHARED]) edit(s, path);
  await bob.sync();
  assert.deepEqual(bob.held(), [[OLD, "edit", ["alice"]], [PLAN, "edit", ["alice"]]]);
  assert.deepEqual([PLAN, OLD, OPEN, SHARED].map(path => isPublished(s, path)), [false, false, true, true]);
  assert.match(s.read(s.bob, PLAN), /by bob/, "the member's text stays where it is");
});

test("the change is published once the owner opens the page, and is held again from the moment they close it", async t => {
  const s = await team(t), bob = device(t, s);
  edit(s, PLAN);
  await bob.sync();
  s.commitAs(s.maint, "alice opens the page", { [ALICES]: s.read(s.maint, ALICES) + line("alice", PLAN, { permission: "team" }) });
  await bob.sync();
  await bob.sync();
  assert.deepEqual([bob.held(), isPublished(s, PLAN)], [[], true]);
  s.commitAs(s.maint, "alice closes it", { [ALICES]: s.read(s.maint, ALICES) + line("alice", PLAN, { permission: "owner" }) });
  await bob.sync();
  s.write(s.bob, PLAN, s.read(s.bob, PLAN).replace("by bob", "by bob again"));
  await bob.sync();
  assert.deepEqual([bob.held(), isPublished(s, PLAN, /again/)], [[[PLAN, "edit", ["alice"]]], false]);
});

test("an editor named in the records may change the page although a folder rule leaves them out, and an editor named only in the page's old property no longer may", async t => {
  const s = await team(t), bob = device(t, s, { rules: { "Pages/": { owners: ["carol"], editors: [] } } });
  s.commitAs(s.maint, "bob in the property only", { "Pages/Named.md": page("Text\n", "orbit_editors: [bob]\n"), [ALICES]: s.read(s.maint, ALICES) + line("alice", "Pages/Named.md", { editors: [] }) });
  await bob.sync();
  for (const path of [SHARED, "Pages/Named.md"]) edit(s, path);
  await bob.sync();
  assert.deepEqual([isPublished(s, SHARED), isPublished(s, "Pages/Named.md")], [true, false]);
});

test("deleting or renaming a restricted page is held, a rename as one change", async t => {
  const s = await team(t), bob = device(t, s);
  s.git(s.bob, "rm", "-q", OLD);
  s.git(s.bob, "mv", PLAN, RENAMED);
  await bob.sync();
  assert.deepEqual(bob.held(), [[OLD, "delete", ["alice"]], [RENAMED, "move", ["alice"]]]);
  assert.ok(s.remoteText(PLAN) && s.remoteText(OLD) && !s.remoteText(RENAMED));
});

test("the restriction goes with the page through a rename, and a new page at the old name is free", async t => {
  const s = await team(t);
  s.commitAs(s.maint, "rename", { [PLAN]: null, [RENAMED]: page() });
  s.commitAs(s.maint, "a new page", { [PLAN]: page("New page\nText\n") });
  const app = { vault: { adapter: { getBasePath: () => s.bob }, getAbstractFileByPath: () => null } }, moves = new PathMoves({ app, index: null });
  t.after(() => moves.dispose());
  const bob = device(t, s, { hooks: { moves: async () => { await moves.refresh(); return moves; } } });
  await moves.start();
  for (const path of [PLAN, RENAMED]) edit(s, path);
  await bob.sync();
  assert.deepEqual([bob.held(), isPublished(s, PLAN), isPublished(s, RENAMED)], [[[RENAMED, "edit", ["alice"]]], true, false]);
});

test("a deletion takes the restriction off exactly the page it took: not off one that somebody else had renamed meanwhile, and it does not go to a new page that Git takes for the deleted one", async t => {
  for (const isRenamed of [true, false]) {
    const s = await team(t), run = (...args) => s.git(s.maint, ...args), head = () => run("rev-parse", "HEAD").trim(), base = head(), name = isRenamed ? RENAMED : "Pages/Draft.md";
    const commit = login => { run("add", "-A"); run("-c", `user.name=${login}`, "-c", `user.email=${login}@users.noreply.github.com`, "commit", "-qm", login); return head(); };
    run("rm", "-q", PLAN);
    s.write(s.maint, ALICES, s.read(s.maint, ALICES) + line("alice", PLAN, {}, { op: "delete" }));
    if (!isRenamed) s.write(s.maint, name, page());
    const deleted = commit("alice");
    if (isRenamed) {
      run("checkout", "-q", base);
      run("mv", PLAN, RENAMED);
      const renamed = commit("carol");
      run("checkout", "-q", "-");
      run("reset", "-q", "--hard", deleted);
      run("checkout", "-q", renamed, "--", RENAMED);
      run("reset", "-q", "--hard", run("commit-tree", "-p", deleted, "-p", renamed, "-m", "merge", run("write-tree").trim()).trim());
    } else assert.match(run("show", "-M", "--name-status", "--format=", deleted), /^R\d+\tPages\/Plan\.md\tPages\/Draft\.md$/m);
    run("push", "-q");
    const app = { vault: { adapter: { getBasePath: () => s.bob }, getAbstractFileByPath: () => null } }, moves = new PathMoves({ app, index: null });
    t.after(() => moves.dispose());
    const bob = device(t, s, { hooks: { moves: async () => { await moves.refresh(); return moves; } } });
    await moves.start();
    edit(s, name);
    await bob.sync();
    assert.deepEqual([bob.held(), isPublished(s, name)], isRenamed ? [[[RENAMED, "edit", ["alice"]]], false] : [[], true], name);
  }
});

test("while the rename index cannot catch up, page edits wait locally and are checked at their new paths on recovery", async t => {
  const s = await team(t), other = "Pages/Other.txt";
  const app = { vault: { adapter: { getBasePath: () => s.bob }, getAbstractFileByPath: () => null } }, moves = new PathMoves({ app, index: null });
  t.after(() => moves.dispose());
  const index = { ready: path => moves.isRead(path), leftFrom: path => moves.leftFrom(path), current: () => moves.current(), trail: (...args) => moves.trail(...args) };
  const bob = device(t, s, { hooks: { moves: () => index } });
  await moves.start();
  assert.equal(await index.current(), true);
  const head = moves.git.head;
  moves.git.head = async () => { throw new Error("Git busy"); };
  s.commitAs(s.maint, "rename", { [PLAN]: null, [RENAMED]: page() });
  s.git(s.bob, "pull", "-q", "--ff-only");
  for (const path of [RENAMED, OPEN]) edit(s, path);
  s.write(s.bob, other, "Text by bob\n");
  await bob.sync();
  assert.equal(bob.engine.status().accessError?.kind, "step");
  assert.deepEqual([isPublished(s, RENAMED), isPublished(s, other)], [false, true]);
  assert.match(s.read(s.bob, RENAMED), /by bob/);
  const current = index.current;
  index.current = () => { throw new Error("Index busy"); };
  await bob.sync();
  assert.equal(isPublished(s, RENAMED), false);
  index.current = current;
  moves.git.head = head;
  await bob.sync();
  assert.ok(!bob.engine.status().accessError);
  assert.deepEqual([bob.held(), isPublished(s, RENAMED), isPublished(s, OPEN)], [[[RENAMED, "edit", ["alice"]]], false, true]);
});

for (const busy of [1, 2]) test(`an edit that waits only because the rename index is busy for ${busy === 1 ? "one cycle" : "two cycles"} goes along when a pull renames its page, and is judged there`, async t => {
  const s = await team(t), NEW = "Pages/Open 2027.md", app = { vault: { adapter: { getBasePath: () => s.bob }, getAbstractFileByPath: path => (s.read(s.bob, path) === null ? null : { path }) } }, moves = new PathMoves({ app, index: null });
  t.after(() => moves.dispose());
  let left = 0;
  const index = { ready: path => !left && moves.isRead(path), leftFrom: path => moves.leftFrom(path), current: async () => !left && moves.current(), trail: (...args) => moves.trail(...args) };
  const bob = device(t, s, { hooks: { moves: () => index, pageRefused: path => path === OLD, pulling: detail => moves.pullBegins(detail), pulled: detail => moves.pullEnds(detail) } }), sides = path => [s.read(s.bob, path), s.remoteText(path)].map(text => (text === null ? "" : /by bob/.test(text) ? "bob" : "old"));
  await moves.start();
  await bob.sync();
  const long = "Text\n\nOne\nTwo\nThree\nFour\n", plan = `${long}The plan\n`;
  s.commitAs(s.maint, "longer pages", { [OPEN]: page(long), [PLAN]: page(plan) });
  await bob.sync();
  s.commitAs(s.maint, "alice renames three pages", { [OPEN]: null, [NEW]: page(long), [PLAN]: null, [RENAMED]: page(plan), [OLD]: null, "Pages/Old 2027.md": page("Text\n", "orbit_permission: owner\n") });
  s.commitAs(s.maint, "alice adds a line", { [NEW]: page(`${long}Five\n`) });
  for (const path of [OPEN, PLAN, OLD]) edit(s, path);
  left = busy;
  for (let cycle = 0; cycle < 4; cycle++) { await bob.sync(); if (left) left--; }
  assert.deepEqual([OPEN, NEW].map(sides), [["", ""], ["bob", "bob"]]);
  assert.match(s.remoteText(NEW), /Text by bob\n[^]*Five\n/, "with what the team changed in it");
  assert.deepEqual([PLAN, RENAMED].map(sides), [["", ""], ["bob", "old"]], "an edit that the page's owner does not allow is still held, under the new name");
  assert.deepEqual([OLD, "Pages/Old 2027.md"].map(sides), [["", ""], ["bob", "old"]], "and so is one that this device knew to be refused before");
  assert.ok(bob.held().some(([path, action]) => path === RENAMED && action === "edit"), JSON.stringify(bob.held()));
  assert.equal(bob.engine.status().state, "synced");
});

test("an edit that waits only because the rename index is busy stays in the vault when the team deletes its page, and then goes out with a note about the deletion", async t => {
  const s = await team(t), app = { vault: { adapter: { getBasePath: () => s.bob }, getAbstractFileByPath: path => (s.read(s.bob, path) === null ? null : { path }) } }, moves = new PathMoves({ app, index: null });
  t.after(() => moves.dispose());
  let isBusy = false;
  const index = { ready: path => !isBusy && moves.isRead(path), leftFrom: path => moves.leftFrom(path), current: async () => !isBusy && moves.current(), trail: (...args) => moves.trail(...args) };
  const bob = device(t, s, { hooks: { moves: () => index, pageRefused: () => false, pulling: detail => moves.pullBegins(detail), pulled: detail => moves.pullEnds(detail) } });
  await moves.start();
  await bob.sync();
  s.commitAs(s.maint, "alice deletes the page", { [OPEN]: null });
  edit(s, OPEN);
  isBusy = true;
  await bob.sync();
  assert.deepEqual([/by bob/.test(s.read(s.bob, OPEN)), s.remoteText(OPEN)], [true, null]);
  isBusy = false;
  await bob.sync();
  const notes = s.git(s.remote, "ls-tree", "-r", "--name-only", "collab").split("\n").filter(path => path.includes("/conflicts/")).map(path => JSON.parse(s.remoteText(path)));
  assert.deepEqual([bob.held(), isPublished(s, OPEN), notes.map(({ path, kind }) => [path, kind])], [[], true, [[OPEN, "deleted"]]]);
});

for (const when of ["before", "while"]) test(`an edit that the page's owner does not allow, written ${when} the owner's rename arrives, goes along to the new name, stays held there with what it disputes, and goes out once it is allowed`, async t => {
  const s = await team(t), app = { vault: { adapter: { getBasePath: () => s.bob }, getAbstractFileByPath: p => (s.read(s.bob, p) === null ? null : { path: p }) } }, moves = new PathMoves({ app, index: null });
  t.after(() => moves.dispose());
  const index = { ready: p => moves.isRead(p), leftFrom: p => moves.leftFrom(p), current: () => moves.current(), trail: (...args) => moves.trail(...args) }, told = [], records = [];
  const bob = device(t, s, { hooks: { moves: () => index, pulling: detail => moves.pullBegins(detail), pulled: detail => moves.pullEnds(detail), onAccessHeld: ({ paths }) => told.push(...paths), onConflicts: items => records.push(...(items || [])) } }), sides = p => [s.read(s.bob, p), s.remoteText(p)].map(text => (text === null ? "" : /by bob/.test(text) ? "bob" : "old"));
  await moves.start();
  await bob.sync();
  let now = page();
  if (when === "before") {
    edit(s, PLAN);
    await bob.sync();
    now = page("Text by alice\n");
    s.commitAs(s.maint, "alice changes the same line", { [PLAN]: now });
    await bob.sync();
    assert.equal(bob.engine.heldConflicts.count(PLAN), 1);
  }
  s.commitAs(s.maint, "alice renames the page", { [PLAN]: null, [RENAMED]: now });
  if (when === "while") edit(s, PLAN);
  for (let cycle = 0; cycle < 3; cycle++) await bob.sync();
  assert.deepEqual([PLAN, RENAMED].map(sides), [["", ""], ["bob", "old"]], "the team has the page once, as its owner left it");
  assert.deepEqual([bob.held(), bob.engine.status().accessNotes, bob.engine.status().state], [[[RENAMED, "edit", ["alice"]]], [], "synced"]);
  assert.deepEqual([told.at(-1), bob.engine.heldConflicts.count(PLAN), bob.engine.heldConflicts.count(RENAMED)], [RENAMED, 0, when === "before" ? 1 : 0]);
  s.commitAs(s.maint, "alice opens the page", { [ALICES]: s.read(s.maint, ALICES) + line("alice", RENAMED, { permission: "team" }) });
  for (let cycle = 0; cycle < 2; cycle++) await bob.sync();
  assert.deepEqual([bob.held(), isPublished(s, RENAMED), records.map(item => [item.path, item.theirs.trim()])], [[], true, when === "before" ? [[RENAMED, "Text by alice"]] : []]);
});

test("while a pull that did not get through is still announced, only the pages it moves wait, and before the first read no page does", async t => {
  const s = await team(t), app = { vault: { adapter: { getBasePath: () => s.bob }, getAbstractFileByPath: () => null } }, moves = new PathMoves({ app, index: null });
  t.after(() => moves.dispose());
  const index = { ready: path => moves.isRead(path), leftFrom: path => moves.leftFrom(path), current: () => moves.current(), trail: (...args) => moves.trail(...args) };
  const bob = device(t, s, { hooks: { moves: () => index } });
  edit(s, OPEN);
  await bob.sync();
  assert.equal(isPublished(s, OPEN), true, "the index has not been read yet");
  await moves.start();
  s.commitAs(s.maint, "rename", { [PLAN]: null, [RENAMED]: page() });
  s.git(s.bob, "fetch", "-q");
  moves.pullBegins({ target: s.git(s.bob, "rev-parse", "@{upstream}").trim() });
  await moves.refresh();
  assert.deepEqual([index.ready(), index.ready(PLAN), index.ready(SHARED)], [false, false, true]);
  const policies = bob.engine.policies, read = pages => policies.follow({ tracked: policies.tracked, admins: ["maint"], moves: index, pages });
  await read([SHARED, OPEN]);
  await assert.rejects(read([SHARED, PLAN]), error => assert.deepEqual([...error.waitingForMoves], [PLAN]) === undefined);
});

test("what a member writes in a page that a colleague renamed goes to its new name, also when the pull of the rename failed once before it wrote a file", async t => {
  const s = await team(t), NEW = "Pages/Open 2027.md", lock = path.join(s.bob, ".git", "index.lock");
  const app = { vault: { adapter: { getBasePath: () => s.bob }, getAbstractFileByPath: p => (s.read(s.bob, p) === null ? null : { path: p }) } }, moves = new PathMoves({ app, index: null });
  t.after(() => moves.dispose());
  const index = { ready: p => moves.isRead(p), leftFrom: p => moves.leftFrom(p), current: () => moves.current(), trail: (...args) => moves.trail(...args) };
  let isLocked = true;
  const bob = device(t, s, { hooks: { moves: () => index, pulling: detail => { if (isLocked) fs.writeFileSync(lock, ""); moves.pullBegins(detail); }, pulled: detail => moves.pullEnds(detail) } });
  await moves.start();
  await bob.sync();
  s.commitAs(s.maint, "alice renames the page", { [OPEN]: null, [NEW]: page() });
  await bob.sync();
  assert.deepEqual([bob.engine.status().state, s.read(s.bob, OPEN), s.read(s.bob, NEW)], ["waiting", page(), null]);
  isLocked = false;
  fs.rmSync(lock);
  edit(s, OPEN);
  for (let cycle = 0; cycle < 2; cycle++) await bob.sync();
  assert.deepEqual([OPEN, NEW].map(p => [s.read(s.bob, p), s.remoteText(p)]), [[null, null], Array(2).fill(page("Text by bob\n"))]);
});

test("what a member writes into the records opens no page: a line of their own does not count, and a change of somebody else's file stays on the device", async t => {
  const s = await team(t), bob = device(t, s), forged = line("alice", PLAN, { permission: "team" }), newDevice = `${FOLDER}/alice--three.jsonl`;
  s.write(s.bob, BOBS, line("bob", PLAN, { permission: "team", editors: ["bob"] }));
  s.write(s.bob, ALICES, s.read(s.bob, ALICES) + forged);
  s.write(s.bob, newDevice, forged);
  edit(s, PLAN);
  for (let cycle = 0; cycle < 3; cycle++) await bob.sync();
  assert.deepEqual(bob.held(), [[newDevice, "create", ["alice"]], [ALICES, "edit", ["alice"]], [PLAN, "edit", ["alice"]]].sort());
  assert.deepEqual([Boolean(s.remoteText(BOBS)), Boolean(s.remoteText(newDevice)), isPublished(s, PLAN)], [true, false, false]);
});

const LEGACY = "Agent/collaboration/tasks-db/2026-12/alice--one.jsonl", MARKER = "Collaboration/store.json";
const moved = JSON.stringify({ schema: 1, layout: 2, from: "Agent/collaboration", movedBy: "bob" });

test("only the active store decides page permissions and another member cannot change either copy", async t => {
  const s = await team(t);
  s.commitAs(s.maint, "keep a different legacy copy after migration", { [LEGACY]: line("alice", PLAN, { permission: "team" }), [MARKER]: moved });
  const bob = device(t, s);
  edit(s, PLAN);
  await bob.sync();
  assert.equal(isPublished(s, PLAN), false);
  for (const path of [ALICES, LEGACY]) s.write(s.bob, path, s.read(s.bob, path) + line("alice", PLAN, { priority: "high" }));
  await bob.sync();
  assert.deepEqual(bob.held().map(([path]) => path).sort(), [PLAN, ALICES, LEGACY].sort());
});

test("record files in the old store also belong to the member in the file name", async t => {
  const s = await team(t);
  s.commitAs(s.maint, "old layout", { [LEGACY]: s.read(s.maint, ALICES), [ALICES]: null });
  const bob = device(t, s), before = s.read(s.bob, LEGACY);
  s.write(s.bob, LEGACY, before + line("alice", PLAN, { priority: "high" }));
  await bob.sync();
  assert.deepEqual(bob.held(), [[LEGACY, "edit", ["alice"]]]);
  assert.equal(s.remoteText(LEGACY), before);
});

for (const changed of [false, true]) test("a store move " + (changed ? "holds a changed" : "carries an unchanged") + " record belonging to another member", async t => {
  const s = await team(t);
  s.commitAs(s.maint, "old layout", { [LEGACY]: s.read(s.maint, ALICES), [ALICES]: null });
  const bob = device(t, s);
  s.write(s.bob, ALICES, s.read(s.bob, LEGACY) + (changed ? line("alice", PLAN, { priority: "high" }) : ""));
  s.git(s.bob, "rm", "-q", LEGACY);
  s.write(s.bob, MARKER, moved);
  edit(s, PLAN);
  await bob.sync();
  await bob.sync();
  assert.deepEqual([!!s.remoteText(LEGACY), !!s.remoteText(ALICES), !!s.remoteText(MARKER), isPublished(s, PLAN)], [changed, !changed, !changed, false]);
});

test("the marker of a store move waits while another member's record stays in the old store, so it opens no page", async t => {
  const s = await team(t);
  s.commitAs(s.maint, "old layout", { [LEGACY]: s.read(s.maint, ALICES), [ALICES]: null });
  const bob = device(t, s), own = LEGACY.replace("alice", "bob");
  s.write(s.bob, MARKER, moved);
  s.write(s.bob, own, line("bob", OPEN, { priority: "high" }));
  edit(s, PLAN);
  await bob.sync();
  await bob.sync();
  assert.deepEqual([!!s.remoteText(MARKER), isPublished(s, PLAN), !!s.remoteText(own)], [false, false, true]);
  assert.deepEqual(bob.held().filter(([path]) => path === MARKER), [[MARKER, "create", ["alice"]]]);
  s.write(s.bob, ALICES, s.read(s.bob, LEGACY));
  await bob.sync();
  await bob.sync();
  assert.deepEqual([!!s.remoteText(MARKER), !!s.remoteText(ALICES), isPublished(s, PLAN)], [true, true, false], "its exact copy in the new store takes its place");
});

test("a decision on a restricted page is published, but a later edit of the prose is not", async t => {
  const s = await team(t), block = ["```orbit-decision", JSON.stringify({ id: DECISION }), "```"].join("\n");
  const bob = device(t, s, { hooks: { accessContext: () => ({ memberRoot: "", members: [{ id: "bob", label: "Bob" }], key: "team", decisionOf: id => (id === DECISION ? { exists: true, deleted: false, owner: "bob" } : null) }) } });
  s.write(s.bob, PLAN, placeBlock(s.read(s.bob, PLAN), {}, { block }).text);
  await bob.sync();
  assert.deepEqual([bob.held(), isPublished(s, PLAN, /orbit-decision/)], [[], true]);
  edit(s, PLAN);
  await bob.sync();
  assert.deepEqual([bob.held(), isPublished(s, PLAN)], [[[PLAN, "edit", ["alice"]]], false]);
});

test("a member's task page lets others in whatever the folder rules say, but not when its owner restricted the page itself", async t => {
  const s = await team(t), tasks = "Members/Alice (@alice)/任务与待办.md", note = page("Text\n", "orbit_kind: personal-tasks\n");
  const accessContext = () => ({ memberRoot: "Members", members: [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }], key: "team" });
  s.commitAs(s.maint, "a task page", { [tasks]: note });
  const bob = device(t, s, { rules: { "Members/": { owners: ["maint"], editors: [] } }, hooks: { accessContext } });
  edit(s, tasks);
  await bob.sync();
  assert.deepEqual([bob.held(), isPublished(s, tasks)], [[], true]);
  s.commitAs(s.maint, "alice restricts it", { [ALICES]: s.read(s.maint, ALICES) + line("alice", tasks, { permission: "owner" }) });
  await bob.sync();
  s.write(s.bob, tasks, s.read(s.bob, tasks).replace("by bob", "by bob again"));
  await bob.sync();
  assert.deepEqual([bob.held(), isPublished(s, tasks, /again/)], [[[tasks, "edit", ["alice"]]], false]);
});

test("a page restriction starts holding edits only when the team enforces the rules", async t => {
  let enforce = false;
  const s = await team(t), calls = [], bob = device(t, s, { calls, hooks: { access: () => enforce ? bob.guard : null } });
  edit(s, PLAN);
  await bob.sync();
  assert.deepEqual([bob.held(), isPublished(s, PLAN)], [[], true]);
  assert.deepEqual(calls.filter(args => args.some(arg => String(arg).includes("tasks-db"))), []);
  enforce = true;
  s.write(s.bob, PLAN, s.read(s.bob, PLAN).replace("by bob", "by bob again"));
  await bob.sync();
  assert.deepEqual([bob.held(), isPublished(s, PLAN, /again/)], [[[PLAN, "edit", ["alice"]]], false]);
});

test("a cycle without a changed page asks Git nothing about pages, and unchanged records are read once", async t => {
  const s = await team(t), calls = [], bob = device(t, s, { calls }), asked = () => calls.filter(args => args.some(arg => String(arg).includes("tasks-db"))).length;
  s.write(s.bob, "Pages/list.txt", "no page\n");
  await bob.sync();
  assert.equal(asked(), 0);
  edit(s, OPEN);
  await bob.sync();
  const bodies = calls.filter(args => args[0] === "cat-file" && args[1] === "--batch").length;
  edit(s, SHARED);
  await bob.sync();
  assert.ok(asked() > 0);
  assert.equal(calls.filter(args => args[0] === "cat-file" && args[1] === "--batch").length - bodies, 1, "the page's text, not the records again");
});

test("while Git cannot read the records, a page that this device knows as restricted waits, and the others go on", async t => {
  const s = await team(t), git = gitWith(s.env, s.bob, args => (args[0] === "ls-tree" && args.some(arg => String(arg).includes("tasks-db")) ? Object.assign(new Error("a lock"), { code: 128, stderr: "fatal: a lock" }) : null));
  const bob = device(t, s, { git, hooks: { pageRefused: path => path === PLAN } });
  for (const path of [PLAN, OPEN]) edit(s, path);
  await bob.sync();
  assert.deepEqual([bob.held().map(([path]) => path), isPublished(s, PLAN), isPublished(s, OPEN)], [[PLAN], false, true]);
  assert.equal(bob.engine.status().accessError?.kind, "step");
});

test("YAML comments and legacy JSON keep the committed owner's restriction and the editors named in the records", async t => {
  const s = await team(t), json = "Pages/Legacy.md";
  s.commitAs(s.maint, "notes with comments and JSON", {
    [PLAN]: page("Text\n", "# Project\n").replaceAll("\n", "\r\n"),
    [SHARED]: page().replace("Owner: alice", "# Project\nOwner: alice"),
    [json]: '---\n{ "custom": { "Owner": "bob" }, "orbit_author": "alice" }\n---\nText\n',
    [ALICES]: s.read(s.maint, ALICES) + line("alice", json, { permission: "owner" }),
  });
  const bob = device(t, s);
  for (const path of [PLAN, SHARED, json]) s.write(s.bob, path, s.read(s.bob, path).replace("Text", "Text by bob"));
  await bob.sync();
  assert.deepEqual(bob.held(), [[json, "edit", ["alice"]], [PLAN, "edit", ["alice"]]]);
  assert.deepEqual([PLAN, SHARED, json].map(path => isPublished(s, path)), [false, true, false]);
  assert.match(s.read(s.bob, PLAN), /by bob/);
});

test("properties that Orbit leaves alone hold back nobody who may change the page: neither its owner, nor anybody once the page is open again", async t => {
  const s = await team(t), odd = ["tags: [plan] # for the board\n", "tags: [plan]\ntags: [plan]\n", '"@source": web\n'], hers = odd.map((_, i) => `Pages/Hers ${i}.md`), open = [...odd, "Owner: bob\n"].map((_, i) => `Pages/Open ${i}.md`);
  s.commitAs(s.maint, "pages with unusual properties", {
    ...Object.fromEntries([...odd.map((more, i) => [hers[i], page("Text\n", more)]), ...[...odd, "Owner: bob\n"].map((more, i) => [open[i], page("Text\n", more)])]),
    [ALICES]: s.read(s.maint, ALICES) + [...hers, ...open].map(path => line("alice", path, { permission: "owner" })).join("") + open.map(path => line("alice", path, { permission: "team" })).join(""),
  });
  const alice = device(t, s, { actor: "alice" });
  for (const path of hers) edit(s, path, "Text by alice\n");
  await alice.sync();
  assert.deepEqual([alice.held(), hers.map(path => isPublished(s, path, /by alice/))], [[], [true, true, true]]);
  s.write(s.bob, hers[0], page("Text by alice, repaired\n"));
  await alice.sync();
  assert.deepEqual([alice.held(), isPublished(s, hers[0], /repaired/)], [[], true]);
  const bob = device(t, s);
  for (const path of [...hers.slice(1), ...open]) s.write(s.bob, path, s.read(s.bob, path).replace("Text", "Text by bob"));
  await bob.sync();
  assert.deepEqual([bob.held(), open.map(path => isPublished(s, path))], [hers.slice(1).map(path => [path, "edit", ["alice"]]), [true, true, true, true]]);
});

test("when the committed properties cannot be read, a recorded restriction holds the edit and unrelated pages still sync", async t => {
  const s = await team(t), long = "Pages/Long.md", alias = "Pages/Alias.md";
  s.commitAs(s.maint, "ambiguous and oversized properties", {
    [PLAN]: page("Text\n", "Owner: bob\n"),
    [long]: page("Text\n", "detail: " + "x".repeat(4097) + "\n"),
    [alias]: page().replace("Owner: alice", "login: &name alice\nOwner: *name"),
    [OPEN]: page("Text\n", "Owner: bob\n"),
    [ALICES]: s.read(s.maint, ALICES) + [long, alias].map(path => line("alice", path, { permission: "owner" })).join(""),
  });
  const bob = device(t, s);
  for (const path of [PLAN, long, alias, OPEN]) edit(s, path);
  await bob.sync();
  assert.deepEqual(bob.held().map(([path]) => path), [alias, long, PLAN]);
  assert.deepEqual([PLAN, long, alias, OPEN].map(path => isPublished(s, path)), [false, false, false, true]);
  assert.match(s.read(s.bob, PLAN), /by bob/);
  s.commitAs(s.maint, "repair and grant permission", {
    [PLAN]: page(), [ALICES]: s.read(s.maint, ALICES) + line("alice", PLAN, { permission: "team" }),
  });
  await bob.sync();
  await bob.sync();
  assert.equal(isPublished(s, PLAN), true);
});

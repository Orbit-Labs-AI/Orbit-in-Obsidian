import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createTeam, page, HOUR, MINUTE, OTHER_SESSION, SESSION } from "./helpers/member-devices.mjs";

const OLD = "Untitled.md", NEW = "Minutes.md";
const ASKED = page(["# Meeting", "", "@小鲍 please confirm the budget.", "", "The budget has three parts."], { Owner: "alice" });
const HOME = { files: { "Home.md": page(["# Home"]) } };
const OTHER = page(["# Reading notes", "", "The first chapter is about history."], { Owner: "carol" });

async function ready(team) {
  const bob = await team.ready("bob"), { app, api } = bob;
  const { PathMoves } = bob.source("orbit-collab-core/path-moves.js"), { DocumentLifecycle } = bob.source("orbit-collab-core/document-lifecycle.js");
  const moves = new PathMoves({ app, actor: () => "bob", onChange: () => app.workspace.trigger("orbit-moves:changed"), index: null });
  const lifecycle = new DocumentLifecycle({ app, moves, onChange: () => app.workspace.trigger("orbit-identity:lifecycle") });
  const asked = ["resolve", "history", "trail", "current"].map(name => [name, (...args) => moves[name](...args)]);
  api.moves = { version: 1, ready: path => moves.isRead(path), ...Object.fromEntries(asked) };
  api.documentLifecycle = { version: 1, status: (path, record) => lifecycle.status(path, record), history: path => lifecycle.history(path) };
  await team.clock.until(moves.start());
  await team.clock.until(lifecycle.start());
  const opened = [];
  app.workspace.getLeaf = () => ({ view: {}, openFile: async file => { opened.push(file.path); } });
  const seen = (...kinds) => bob.rows().filter(row => kinds.includes(row.kind)).map(row => [row.kind, row.path, row.read]);
  return {
    ...bob, moves, opened, seen,
    async takes(login, changes, options) {
      team.commit(login, changes, options);
      await bob.pulled();
      await team.clock.until(moves.refresh());
      await team.clock.advance(6 * MINUTE);
      await bob.cycle();
    },
    async opens(kind) {
      const row = bob.rows().find(one => one.kind === kind);
      opened.length = 0;
      await team.clock.until(bob.plugin.openActivity("bob", row.id, api));
      return [...opened];
    },
    facts: kind => bob.plugin.itemFacts.facts(bob.plugin.activity("bob").find(row => row.kind === kind), true, api),
  };
}

describe("an inbox row and the page it was written about, when another page takes the name", () => {
  it("a mention and an edit stay with the renamed page, open it, and stay unread when the other page is deleted", async t => {
    const team = createTeam(t, HOME), bob = await ready(team), rows = path => [["edit", path, false], ["mention", path, false]];
    await bob.takes("alice", { [OLD]: page(["# Meeting"], { Owner: "bob" }) });
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    const seen = () => bob.seen("mention", "edit").sort();
    assert.deepEqual(seen(), rows(OLD));
    await bob.takes("alice", { [OLD]: null, [NEW]: ASKED });
    assert.deepEqual(seen(), rows(NEW));
    await bob.takes("carol", { [OLD]: OTHER }, { session: OTHER_SESSION });
    assert.deepEqual(seen(), rows(NEW));
    assert.equal(bob.facts("mention").note, "Minutes");
    await bob.takes("carol", { [OLD]: null });
    assert.deepEqual(seen(), rows(NEW));
    assert.deepEqual(await bob.opens("mention"), [NEW]);
    assert.deepEqual(bob.seen("mention"), [["mention", NEW, true]]);
  });

  it("a colleague's rename that was made offline, before the mention by the clock, does not lead the mention to the page that he put in its place", async t => {
    const team = createTeam(t, HOME), bob = await ready(team), offline = team.clock.now() + MINUTE;
    await bob.takes("alice", { [OLD]: page(["# Meeting"], { Owner: "alice" }) });
    await team.clock.advance(HOUR);
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    await bob.takes("carol", { [OLD]: null, [NEW]: ASKED }, { at: offline + 10 * MINUTE });
    await bob.takes("carol", { [OLD]: OTHER }, { session: OTHER_SESSION, at: offline + 20 * MINUTE });
    assert.deepEqual(bob.seen("mention"), [["mention", NEW, false]]);
    assert.deepEqual(await bob.opens("mention"), [NEW]);
  });

  it("a mention whose own page was deleted ends as deleted, and neither shows nor opens the page that has the name now", async t => {
    const team = createTeam(t, HOME), bob = await ready(team);
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    await bob.takes("alice", { [OLD]: null, [NEW]: ASKED });
    await bob.takes("carol", { [OLD]: OTHER }, { session: OTHER_SESSION });
    await bob.takes("alice", { [NEW]: null });
    assert.deepEqual(bob.seen("mention"), [["mention", NEW, true]]);
    await bob.takes("carol", { [NEW]: OTHER.replace("first", "second") }, { session: OTHER_SESSION });
    assert.deepEqual(bob.seen("mention"), [["mention", "", true]]);
    const { note, target, archived } = bob.facts("mention");
    assert.deepEqual([note, target.unavailable, archived], ["Untitled", true, true]);
    await assert.rejects(bob.opens("mention"), /no longer available/);
    assert.deepEqual(bob.opened, []);
  });

  it("an unread edit stays in the inbox when a colleague renames its page and the same author goes on in a new page of that name", async t => {
    const team = createTeam(t, HOME), bob = await ready(team), mine = (...lines) => page(lines, { Owner: "bob" });
    await bob.takes("alice", { [OLD]: mine("# Meeting") });
    await bob.takes("alice", { [OLD]: mine("# Meeting", "The budget has three parts.") }, { session: SESSION });
    await bob.takes("carol", { [OLD]: null, [NEW]: mine("# Meeting", "The budget has three parts.") });
    await bob.takes("carol", { [OLD]: mine("# Reading notes") });
    await bob.takes("alice", { [OLD]: mine("# Reading notes", "The first chapter is about history.") }, { session: OTHER_SESSION });
    const edits = bob.plugin.activity("bob").filter(row => row.kind === "edit" && row.sender === "alice");
    assert.deepEqual(edits.map(row => [row.path, row.read, row.added]).sort(), [[NEW, false, 1], [OLD, false, 1]]);
  });

  it("the unread mark of a renamed page's mention shows at the same line of another page only while no other page has the name", async t => {
    const team = createTeam(t, HOME), bob = await ready(team), { activityKeysOf } = bob.source("orbit-collab-core/notify-sections.js");
    const keys = () => activityKeysOf(bob.plugin.activity("bob").find(row => row.kind === "mention")).map(key => key.split(":")[1]);
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    await bob.takes("alice", { [OLD]: null, [NEW]: ASKED });
    assert.deepEqual(keys(), [NEW, OLD]);
    await bob.takes("carol", { [OLD]: OTHER }, { session: OTHER_SESSION });
    assert.deepEqual(keys(), [NEW]);
  });

  it("a notice and an archived review open the page they were about", async t => {
    const team = createTeam(t, HOME), bob = await ready(team), { plugin, api, opened } = bob;
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    const row = { id: "d".repeat(64), kind: "page", targetId: OLD, sourcePath: OLD, category: "page-review", title: "Untitled", reason: "Waits for your review" };
    const { notice } = await team.clock.until(plugin.postNotice({ to: ["alice"], body: "Please read it.", paths: [OLD] }));
    await team.clock.until(plugin.notices({ force: true }));
    plugin.todoList([row], api, "bob", team.clock.now());
    plugin.archiveTodos([row.id], [row], "bob");
    await bob.takes("alice", { [OLD]: null, [NEW]: ASKED });
    await bob.takes("carol", { [OLD]: OTHER }, { session: OTHER_SESSION });
    assert.deepEqual(plugin.todoList([], api, "bob", team.clock.now()).archived.map(item => [item.targetId, item.title]), [[NEW, "Minutes"]]);
    await team.clock.until(plugin.openReminder("bob", row.id, api));
    await team.clock.until(plugin.openNotice(notice.id, api, {}));
    assert.deepEqual(opened, [NEW, NEW]);
  });

  it("a mention follows the reader's own rename, before and after its commit, when he starts the next page of that name", async t => {
    const team = createTeam(t, HOME), bob = await ready(team), { vault } = bob.app, folder = `${team.lab.root}/bob`;
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    await vault.rename(vault.getAbstractFileByPath(OLD), NEW);
    bob.moves.noteRename(OLD, NEW);
    await vault.create(OLD, OTHER);
    bob.app.workspace.trigger("orbit-moves:changed");
    assert.deepEqual(bob.seen("mention"), [["mention", NEW, false]]);
    team.lab.git(folder, "add", "-A");
    team.lab.git(folder, "commit", "-q", "-m", "docs: bob edits");
    await team.clock.until(bob.moves.refresh());
    await bob.cycle();
    assert.deepEqual(bob.seen("mention"), [["mention", NEW, false]]);
    assert.deepEqual(await bob.opens("mention"), [NEW]);
  });

  it("a page that was deleted and written anew keeps the mention unread", async t => {
    const team = createTeam(t, HOME), bob = await ready(team);
    await bob.takes("alice", { [OLD]: ASKED }, { session: SESSION });
    await bob.takes("alice", { [OLD]: null });
    assert.deepEqual(bob.seen("mention"), [["mention", OLD, true]]);
    await bob.takes("alice", { [OLD]: ASKED.replace("three", "four") });
    assert.deepEqual(bob.seen("mention"), [["mention", OLD, false]]);
  });
});

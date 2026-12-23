import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";
import { PathMoves } from "../../orbit-collab-core/path-moves.js";

const REPORT = "Notes/report.md", OLD_REPORT = "Notes/report W50.md", DRAFT = "Notes/draft.md", IDEAS = "Notes/ideas.md", NEXT = "Notes/draft 2.md";
const RECORDS = "Collaboration/records/tasks-db/2026-12", ALICES = `${RECORDS}/alice--one.jsonl`, BOBS = `${RECORDS}/bob--two.jsonl`;
const text = (what, owner) => `---\nAuthor: [${owner}]\nOwner: ${owner}\n---\n\n${Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of ${what}.`).join("\n")}\n`;
const TEXTS = { [REPORT]: text("the report", "alice"), [DRAFT]: text("the draft", "bob"), [IDEAS]: text("the ideas", "bob") };
const byAlice = page => page.replace("Line 9 ", "Line 9, as Alice wrote it, "), byBob = page => page.replace("Line 3 ", "Line 3, as Bob wrote it, ");
const named = page => (page === null ? null : [/ of the (\w+)/.exec(page)?.[1] || page, ...["Alice", "Bob"].filter(who => page.includes(`as ${who} wrote it`))].join(" + "));
const namesOf = (paths, textOf) => Object.fromEntries(paths.filter(p => p.startsWith("Notes/")).sort().map(p => [p.slice(6), named(textOf(p))]));
let minute = 0;
const record = (actor, path, patch) => `${JSON.stringify({ schema: 1, eventId: randomUUID(), kind: "doc-meta", op: "update", path, at: new Date(Date.UTC(2026, 11, 1, 8, minute++)).toISOString(), seq: 1, actor, device: "one", patch })}\n`;

async function teamOf(t, { isReported = true, rules = {}, enforce = true, files = {} } = {}) {
  const access = { rules, enforce, admins: ["maint"] }, indexes = new Map();
  const guardOf = login => (access.enforce ? { rules: access.rules, admins: access.admins, actor: login, key: JSON.stringify([login, access]) } : null);
  const team = await createTeam(t, {
    devices: ["alice", "bob", { name: "laptop", login: "bob" }],
    files: { "README.md": "init\n", ...TEXTS, [ALICES]: record("alice", REPORT, { permission: "owner" }), [BOBS]: record("bob", DRAFT, { priority: "high" }) + record("bob", IDEAS, { priority: "low" }), ...files },
    hooks: device => ({ access: () => guardOf(device.login), members: () => ["alice", "bob", "maint"].map(id => ({ id, label: id })), moves: async () => { const index = indexes.get(device.name); await (index && team.clock.track(index.refresh())); return access.isRead ? { leftFrom: () => ({}), current: async () => false, ready: access.isRead } : index; } }),
  });
  const [alice, bob, laptop] = team.devices, { lab } = team;
  await team.run(["alice", "bob", "laptop"]);
  const watch = async device => {
    indexes.get(device.name)?.dispose();
    const index = new PathMoves({ app: { vault: { adapter: { getBasePath: () => device.folder }, getAbstractFileByPath: () => null } }, actor: () => device.login, index: null });
    indexes.set(device.name, index);
    await index.start();
  };
  t.after(() => { for (const index of indexes.values()) index.dispose(); });
  if (isReported) for (const device of team.devices) await watch(device);
  const seen = lab.tip();
  return {
    team, lab, alice, bob, laptop, access,
    pages: () => namesOf(lab.remotePaths(), lab.remoteText),
    here: (device = bob) => namesOf(device.paths(), device.text),
    held: (device = bob) => device.status().heldAccess.map(item => [item.from || "", item.path].map(p => p.replace("Notes/", ""))).sort(),
    reasons: () => bob.status().heldAccess.map(({ path, from = path, because }) => [from, because]).sort(),
    rename(from, to, device = bob) {
      device.rename(from, to);
      if (!isReported) return;
      device.engine.noteRenames([[from, to]]);
      indexes.get(device.name).noteRename(from, to);
    },
    async restart(device = bob) { await device.engine.saveRenames(); device.restart(); if (isReported) await watch(device); },
    commits: () => lab.git(lab.remote, "-c", "core.quotepath=off", "log", "--reverse", "--no-merges", "--format=%x01", "-M", "--name-status", `${seen}..${lab.branch}`, "--", "Notes").split("\x01").slice(1).map(part => part.split("\n").filter(Boolean).map(line => line.replaceAll("\t", " ").replaceAll("Notes/", "")).sort()).filter(lines => lines.length),
  };
}

const TEAM = { "draft.md": "draft", "ideas.md": "ideas", "report.md": "report" };

const HOW = { "in Obsidian": true, "with another program": false };

for (const [how, isReported] of Object.entries(HOW)) for (const isOnce of [true, false]) {
  test(`a page that a member may not edit keeps its name, its text and its rights for the team when he renames it and gives its name to a page of his own: ${how}, ${isOnce ? "both within one sync" : "with a sync in between"}`, async t => {
    const { bob, team, pages, here, held, reasons, rename } = await teamOf(t, { isReported });
    rename(REPORT, OLD_REPORT);
    if (!isOnce) await bob.sync();
    rename(DRAFT, REPORT);
    for (let time = 0; time < 2; time++) await team.run(["bob", "alice"]);
    assert.deepEqual(pages(), TEAM);
    assert.deepEqual(here(), { "ideas.md": "ideas", "report W50.md": "report", "report.md": "draft" });
    assert.deepEqual(held(), [["draft.md", "report.md"], ["report.md", "report W50.md"]]);
    assert.deepEqual(reasons(), [[DRAFT, REPORT], [REPORT, undefined]], "only the closed page is refused itself; the other one says what it waits for");
  });
}

const CHAINS = {
  "the first": { [REPORT]: OLD_REPORT, [DRAFT]: REPORT, [IDEAS]: DRAFT },
  "the one in the middle": { [IDEAS]: "Notes/ideas W50.md", [REPORT]: IDEAS, [DRAFT]: REPORT },
  "the last": { [IDEAS]: "Notes/ideas W50.md", [DRAFT]: IDEAS, [REPORT]: DRAFT },
};
for (const [how, isReported] of Object.entries(HOW)) for (const [which, moves] of Object.entries(CHAINS)) {
  test(`three pages of which each takes the name of the one before wait together when a member may not edit ${which} of them, also after a restart, and go out together once its owner opens it: ${how}`, async t => {
    const { alice, bob, team, pages, here, held, reasons, commits, rename, restart } = await teamOf(t, { isReported }), renamed = Object.entries(moves).map(names => names.map(p => p.slice(6)));
    for (const names of Object.entries(moves)) rename(...names);
    const mine = here();
    await team.run(["bob", "alice", "bob"]);
    assert.deepEqual([pages(), held(), here()], [TEAM, renamed.toSorted(), mine]);
    await restart();
    await team.run(["bob", "alice"]);
    assert.deepEqual([pages(), held(), here()], [TEAM, renamed.toSorted(), mine]);
    assert.deepEqual(reasons(), [[DRAFT, REPORT], [IDEAS, REPORT], [REPORT, undefined]]);
    alice.edit(ALICES, lines => lines + record("alice", REPORT, { permission: "team" }));
    await team.run(["alice", "bob", "bob", "alice"]);
    assert.deepEqual([pages(), held(), here()], [mine, [], mine]);
    if (isReported) assert.deepEqual(commits(), renamed.map(([from, to]) => [`R100 ${from} ${to}`]));
  });
}

for (const [how, isReported] of Object.entries(HOW)) {
  test(`when the member gives the closed page its name back, everything that waited because of it goes out: ${how}`, async t => {
    const { bob, team, pages, held, commits, rename } = await teamOf(t, { isReported });
    rename(REPORT, OLD_REPORT);
    rename(DRAFT, REPORT);
    rename(IDEAS, DRAFT);
    bob.edit(REPORT, byBob);
    await bob.sync();
    rename(REPORT, NEXT);
    rename(OLD_REPORT, REPORT);
    await team.run(["bob", "alice"]);
    assert.deepEqual([pages(), held()], [{ "draft 2.md": "draft + Bob", "draft.md": "ideas", "report.md": "report" }, []]);
    if (isReported) assert.deepEqual(commits(), [["R100 draft.md draft 2.md"], ["R100 ideas.md draft.md"], ["M draft 2.md"]]);
    await team.converged();
  });

  test(`what the team writes meanwhile goes into the page it belongs to, wherever that page stands on this device: ${how}`, async t => {
    const { alice, bob, laptop, team, pages, here, held, rename, restart, access } = await teamOf(t, { isReported });
    rename(REPORT, OLD_REPORT);
    await bob.sync();
    rename(DRAFT, REPORT);
    await bob.sync();
    alice.edit(REPORT, byAlice);
    await team.run(["alice", "bob"]);
    laptop.edit(DRAFT, byBob);
    await team.run(["laptop", "bob"]);
    await restart();
    alice.edit(REPORT, page => page.replace("Line 5 ", "Line five "));
    laptop.edit(DRAFT, page => page.replace("Line 5 ", "Line five "));
    await team.run(["alice", "laptop", "bob", "alice"]);
    assert.deepEqual([pages(), held()], [{ "draft.md": "draft + Bob", "ideas.md": "ideas", "report.md": "report + Alice" }, [["draft.md", "report.md"], ["report.md", "report W50.md"]]]);
    assert.deepEqual([here(), bob.text(OLD_REPORT), bob.text(REPORT)], [{ "ideas.md": "ideas", "report W50.md": "report + Alice", "report.md": "draft + Bob" }, alice.text(REPORT), alice.text(DRAFT)]);
    access.enforce = false;
    await team.converged();
    assert.deepEqual(pages(), { "ideas.md": "ideas", "report W50.md": "report + Alice", "report.md": "draft + Bob" });
  });
}

for (const [how, isReported] of Object.entries(HOW)) {
  test(`discarding one of the changes that wait together brings every page back to its name and keeps what was written: ${how}`, async t => {
    const { bob, team, pages, here, held, rename } = await teamOf(t, { isReported });
    rename(REPORT, OLD_REPORT);
    rename(DRAFT, REPORT);
    bob.edit(REPORT, byBob);
    await bob.sync();
    const { kept, count } = await team.clock.until(bob.engine.discardHeld(REPORT));
    assert.deepEqual([count, here(), pages(), held()], [2, TEAM, TEAM, []]);
    assert.equal(named(bob.text(`${kept}/${REPORT}`)), "draft + Bob");
    bob.edit(DRAFT, byBob);
    await team.run(["bob", "alice"]);
    assert.deepEqual([pages(), held()], [{ ...TEAM, "draft.md": "draft + Bob" }, []]);
  });

  test(`discarding pages that wait together, when the disk refuses halfway, leaves every page where it stands, and the next attempt brings all of them back: ${how}`, async t => {
    const { bob, team, pages, here, held, rename, restart } = await teamOf(t, { isReported });
    rename(REPORT, OLD_REPORT);
    rename(DRAFT, REPORT);
    rename(IDEAS, DRAFT);
    bob.edit(REPORT, byBob);
    await bob.sync();
    const [mine, waiting] = [here(), held()];
    bob.faults.fail("copyFile", { code: "ENOSPC", times: 1 });
    await assert.rejects(team.clock.until(bob.engine.discardHeld(DRAFT)));
    bob.faults.clear();
    await restart();
    await team.run(["bob", "alice"]);
    assert.deepEqual([here(), held(), pages()], [mine, waiting, TEAM]);
    const { kept, count } = await team.clock.until(bob.engine.discardHeld(DRAFT));
    assert.deepEqual([count, here(), pages(), held()], [3, TEAM, TEAM, []]);
    assert.equal(named(bob.text(`${kept}/${REPORT}`)), "draft + Bob");
  });

  test(`a new page under the name of a page that the member may not edit waits too, and the closed page does not go out as an open copy: ${how}`, async t => {
    const { bob, team, pages, held, rename } = await teamOf(t, { isReported });
    rename(REPORT, OLD_REPORT);
    bob.write(REPORT, text("the news", "bob"));
    await team.run(["bob", "alice"]);
    assert.deepEqual([pages(), held()], [TEAM, [["", "report.md"], ["report.md", "report W50.md"]]]);
  });

  test(`a page whose new place is closed to the member keeps its old name for the team, although another page has that name here: ${how}`, async t => {
    const { bob, team, pages, held, rename } = await teamOf(t, { isReported, rules: { "Rules/": { owners: ["alice"], editors: [] } } });
    rename(IDEAS, "Rules/ideas.md");
    rename(DRAFT, IDEAS);
    await team.run(["bob", "alice"]);
    assert.deepEqual([pages(), held()], [TEAM, [["draft.md", "ideas.md"], ["ideas.md", "Rules/ideas.md"]]]);
    assert.deepEqual(bob.status().heldAccess.map(({ path, owners, because }) => [path, owners, because]).sort(), [[IDEAS, ["alice"], "Rules/ideas.md"], ["Rules/ideas.md", ["alice"], undefined]]);
  });

  test(`two pages that change names wait when one of them is closed to the member: ${how}`, async t => {
    const { team, pages, held, rename } = await teamOf(t, { isReported });
    rename(REPORT, "Notes/between.md");
    rename(DRAFT, REPORT);
    rename("Notes/between.md", DRAFT);
    await team.run(["bob", "alice"]);
    assert.deepEqual([pages(), held()], [TEAM, [["draft.md", "report.md"], ["report.md", "draft.md"]]]);
  });

  test(`the same two renames go out at once where nothing is refused: by the owner of the page, by a maintainer, and by everybody while the team does not enforce its rules: ${how}`, async t => {
    const { alice, bob, team, pages, held, rename, access } = await teamOf(t, { isReported });
    const thereAndBack = async device => {
      rename(REPORT, OLD_REPORT, device);
      rename(DRAFT, REPORT, device);
      await device.sync();
      assert.deepEqual([pages(), held(device)], [{ "ideas.md": "ideas", "report W50.md": "report", "report.md": "draft" }, []]);
      rename(REPORT, DRAFT, device);
      rename(OLD_REPORT, REPORT, device);
      await device.sync();
      await team.converged();
      assert.deepEqual(pages(), TEAM);
    };
    await thereAndBack(alice);
    access.admins = ["bob"];
    await thereAndBack(bob);
    Object.assign(access, { admins: ["maint"], enforce: false });
    await thereAndBack(bob);
  });

  test(`a renamed folder goes out but for the page in it that the member may not edit: ${how}`, async t => {
    const { bob, team, lab, held, rename } = await teamOf(t, { isReported });
    for (const p of [REPORT, DRAFT, IDEAS]) rename(p, p.replace("Notes/", "Notes of 2026/"));
    await team.run(["bob", "alice"]);
    assert.deepEqual([lab.remotePaths().filter(p => p.startsWith("Notes")), held()], [["Notes of 2026/draft.md", "Notes of 2026/ideas.md", REPORT], [["report.md", "Notes of 2026/report.md"]]]);
  });
}

test("a copy of a page that the member may not edit goes out also while his edit of that page waits", async t => {
  const { bob, team, pages, held } = await teamOf(t, { isReported: false });
  bob.write("Notes/my copy.md", bob.text(REPORT));
  bob.edit(REPORT, byBob);
  await team.run(["bob", "alice"]);
  assert.deepEqual([pages(), held()], [{ ...TEAM, "my copy.md": "report" }, [["", "report.md"]]]);
});

test("a page that another program puts under a name which was given up in Obsidian waits too, whatever is written in it afterwards", async t => {
  const { bob, team, pages, held, rename } = await teamOf(t);
  rename(REPORT, OLD_REPORT);
  await bob.sync();
  bob.rename(DRAFT, REPORT);
  await team.run(["bob", "alice"]);
  bob.write(REPORT, text("the news", "bob"));
  await team.run(["bob", "alice"]);
  assert.deepEqual([pages(), held()], [TEAM, [["draft.md", "report.md"], ["report.md", "report W50.md"]]]);
});

test("the renames that git mv stages are no better known: the pages wait together although Git takes the second page for the first", async t => {
  const { bob, team, pages, held } = await teamOf(t, { isReported: false });
  bob.git("mv", REPORT, OLD_REPORT);
  bob.git("mv", DRAFT, REPORT);
  bob.engine.touch(REPORT);
  await team.run(["bob", "alice"]);
  assert.deepEqual([pages(), held()], [TEAM, [["draft.md", "report.md"], ["report.md", "report W50.md"]]]);
});

test("while Orbit cannot tell yet which pages have moved, the pages that share a name with a closed one wait as well", async t => {
  const { bob, team, pages, held, rename, access } = await teamOf(t, { rules: { [REPORT]: { owners: ["alice"], editors: [] } } });
  rename(REPORT, OLD_REPORT);
  rename(DRAFT, REPORT);
  access.isRead = p => p === DRAFT;
  for (let time = 0; time < 2; time++) await team.run(["bob", "alice"]);
  assert.deepEqual([pages(), bob.status().accessError.kind], [TEAM, "step"]);
  access.isRead = null;
  await bob.sync();
  assert.deepEqual([pages(), held(), bob.status().accessError], [TEAM, [["draft.md", "report.md"], ["report.md", "report W50.md"]], null]);
});

for (const change of ["renames", "deletes"]) test(`when the owner ${change} the closed page meanwhile, the page that took its name goes out, and the member keeps his copy with a card`, async t => {
  const { alice, team, lab, pages, held, rename } = await teamOf(t), cards = () => lab.remotePaths().filter(p => p.includes("/conflicts/")).map(p => JSON.parse(lab.remoteText(p))).map(({ kind, path }) => [kind, path]);
  rename(REPORT, OLD_REPORT);
  rename(DRAFT, REPORT);
  await team.run(["bob"]);
  if (change === "renames") rename(REPORT, "Notes/the report.md", alice);
  else { alice.remove(REPORT); alice.engine.noteDeletion(REPORT); }
  await team.run(["alice", "bob", "bob", "alice"]);
  assert.deepEqual([pages(), held(), cards()], [{ "ideas.md": "ideas", "report W50.md": "report", "report.md": "draft", ...(change === "renames" ? { "the report.md": "report" } : {}) }, [], [[change === "renames" ? "special" : "deleted", OLD_REPORT]]]);
});

test("both devices of a member may hold the same two renames; once they are allowed, the second device takes them from the first", async t => {
  const { bob, laptop, team, pages, held, rename, access } = await teamOf(t), renamed = [["draft.md", "report.md"], ["report.md", "report W50.md"]];
  for (const device of [bob, laptop]) { rename(REPORT, OLD_REPORT, device); rename(DRAFT, REPORT, device); }
  await team.run(["bob", "laptop", "bob"]);
  assert.deepEqual([pages(), held(bob), held(laptop)], [TEAM, renamed, renamed]);
  access.enforce = false;
  await team.run(["bob", "laptop"]);
  await team.converged();
  assert.deepEqual(pages(), { "ideas.md": "ideas", "report W50.md": "report", "report.md": "draft" });
});

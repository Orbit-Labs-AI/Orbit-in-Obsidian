import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import loader from "../../orbit-testkit/loader.cjs";
import { createTeam } from "../../orbit-testkit/devices.mjs";

const source = loader.createSandbox().source, { parseProtection } = source("orbit-core/collab/team-rules.js"), { rulesFor } = source("orbit-sync/src/protection.js");
const PLAN = "notes/plan.md", TEXT = `---\nadded: 2026-12-01\n---\n\n${Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of the plan.`).join("\n")}\n`, HALF = "renamed to a name that is not synced";

async function teamOf(t, { files = { [PLAN]: TEXT }, hooks = {} } = {}) {
  const team = await createTeam(t, { devices: ["alice", "bob"], files: { "README.md": "init\n", "Guides/README.md": "guide\n", "notes/other.md": "other\n", ...files }, hooks: device => (device.name === "bob" ? hooks : {}) }), [alice, bob] = team.devices;
  await team.run(["alice", "bob"]);
  return {
    team, alice, bob,
    pages: () => team.lab.remotePaths().filter(p => p !== "README.md" && p !== "Guides/README.md" && p !== "notes/other.md").sort(),
    listed: () => bob.status().skipped.map(({ path: p, reason }) => [p, reason]).sort(),
    move(from, to, { seen = true } = {}) { bob.rename(from, to); if (seen) bob.engine.noteRenames([[from, to]]); },
  };
}

for (const [what, place, reason, shown = place] of [
  ["a question mark", "notes/What next?.md", /characters Windows does not allow/], ["quotation marks", 'notes/The "plan".md', /characters Windows does not allow/],
  ["a dot at the end of its folder", "notes./plan.md", /ends with a dot/], ["a hidden folder", ".drafts/plan.md", /new hidden folder/, ".drafts/"],
]) for (const seen of [true, false]) {
  test(`the team keeps a page that a member moved to a name with ${what} until its name can go everywhere (${seen ? "in Obsidian" : "in the file manager"})`, async t => {
    const { team, alice, bob, pages, listed, move } = await teamOf(t);
    move(PLAN, place, { seen });
    if (seen) bob.edit(place, text => `${text}Written after the rename.\n`);
    await team.run(["bob", "alice"]);
    assert.deepEqual([pages(), alice.text(PLAN), bob.status().state], [[PLAN], TEXT, "synced"]);
    assert.deepEqual(listed().map(([p]) => p), [PLAN, shown].sort());
    assert.match(listed().find(([p]) => p === shown)[1], reason);
    assert.equal(listed().find(([p]) => p === PLAN)[1], HALF);
    move(place, "notes/next.md", { seen });
    await team.run(["bob", "alice"]);
    await team.converged();
    assert.deepEqual([pages(), alice.text("notes/next.md"), listed()], [["notes/next.md"], bob.text("notes/next.md"), []]);
  });
}

test("a folder of many pages that gets an impossible name is no deletion on this device either", async t => {
  const files = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`questions/q${i}.md`, `Question ${i} of the team.\n`])), { team, bob, pages, listed, move } = await teamOf(t, { files });
  move("questions", "questions?", { seen: false });
  await team.run(["bob"]);
  assert.deepEqual([pages().length, bob.status().heldDeletes, listed().filter(([, reason]) => reason === HALF).length], [120, null, 120]);
});

test("a page that is moved into a protected folder before the device knows whose it is stays for the team, and comes back to its place once it is known", async t => {
  const parsed = parseProtection(JSON.stringify({ schema: 1, paths: ["Guides/"], allow: [], topLevel: false, gitHook: false, privateFolder: "" }));
  let hold = true;
  const { team, bob, pages, move } = await teamOf(t, { hooks: { protection: async () => ({ rules: rulesFor(parsed, hold ? "" : "bob"), hold }) } });
  move(PLAN, "Guides/plan.md", { seen: false });
  await bob.sync("startup");
  assert.deepEqual(pages(), [PLAN]);
  hold = false;
  await bob.sync("manual"); await bob.sync("manual");
  await team.converged();
  assert.deepEqual([pages(), bob.text(PLAN), bob.text("Guides/plan.md")], [[PLAN], TEXT, null]);
});

test("a renamed page whose new file cannot be read for a moment goes out whole with the next cycle", { skip: process.platform === "win32" || process.getuid() === 0 }, async t => {
  const { team, bob, pages, move } = await teamOf(t), NEW = "notes/roadmap.md", file = path.join(bob.folder, NEW);
  move(PLAN, NEW);
  fs.chmodSync(file, 0);
  await bob.sync("change");
  assert.deepEqual(pages(), [PLAN]);
  fs.chmodSync(file, 0o644);
  await team.clock.advance(10_000);
  await bob.sync("timer");
  assert.deepEqual(pages(), [NEW]);
});

test("a renamed page that waits for its open pane goes out whole once it is saved", async t => {
  const NEW = "notes/roadmap.md", waiting = new Set(), { bob, pages, move } = await teamOf(t, { hooks: { saveEditors: async () => ({ saved: [], failed: [...waiting] }) } });
  move(PLAN, NEW);
  waiting.add(NEW);
  await bob.sync("change");
  assert.deepEqual(pages(), [PLAN]);
  waiting.clear();
  await bob.sync("timer");
  assert.deepEqual(pages(), [NEW]);
});

test("a page that goes into the private folder or into Obsidian's trash leaves the team, and so does one whose text goes out under another name", async t => {
  for (const place of ["Private/plan.md", ".trash/plan.md"]) {
    const { bob, pages, move } = await teamOf(t, { hooks: { privateFolder: () => "Private" } });
    move(PLAN, place, { seen: false });
    await bob.sync("change");
    assert.deepEqual(pages(), [], place);
  }
  const { bob, pages, move } = await teamOf(t);
  bob.write("notes/copy.md", TEXT);
  move(PLAN, "notes/What?.md", { seen: false });
  await bob.sync("change");
  assert.deepEqual(pages(), ["notes/copy.md"]);
});

test("copies that already lie in a folder that is not synced hold no deletion back; a page that comes there as it leaves its place does", async t => {
  const { bob, pages, move, listed } = await teamOf(t, { files: { [PLAN]: TEXT, "notes/index.md": TEXT.replaceAll("plan", "index"), "notes/old.md": TEXT.replaceAll("plan", "old") } });
  for (const name of ["plan.md", "index.md", "old.md"]) bob.write(`.backup/${name}`, bob.text(`notes/${name}`));
  bob.remove("notes/old.md");
  bob.restart();
  await bob.sync("startup");
  assert.deepEqual(pages(), ["notes/index.md", PLAN]);
  bob.remove(PLAN);
  await bob.sync("change");
  assert.deepEqual(pages(), ["notes/index.md"]);
  move("notes/index.md", ".drafts/index.md", { seen: false });
  for (let i = 0; i < 3; i++) await bob.sync("change");
  assert.deepEqual([pages(), listed().at(-1)], [["notes/index.md"], ["notes/index.md", HALF]]);
});

test("a page that was moved and written in while Obsidian was closed is known by its name and text; another page of that name holds no deletion back", async t => {
  const { bob, pages, move } = await teamOf(t, { files: { [PLAN]: TEXT, "notes/index.md": TEXT.replaceAll("plan", "index") } });
  move(PLAN, "Drafts./plan.md", { seen: false });
  bob.edit("Drafts./plan.md", text => `${text}Written in another program.\n`);
  bob.remove("notes/index.md");
  bob.write("Drafts./index.md", "Something quite different.\n");
  bob.restart();
  await bob.sync("startup");
  assert.deepEqual(pages(), [PLAN]);
});

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import loader from "../../orbit-testkit/loader.cjs";
import { createTeam } from "../../orbit-testkit/devices.mjs";

const source = loader.createSandbox().source, { parseProtection } = source("orbit-core/collab/team-rules.js"), { rulesFor } = source("orbit-sync/src/protection.js");
const PLAN = "notes/plan.md", TEXT = `---\nadded: 2026-12-01\n---\n\n${Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of the plan.`).join("\n")}\n`, HALF = "renamed to a name that is not synced", TIED = "waits for another page that had this name or took it; once that one can be synced, both go out by themselves";
const DRAFT = "notes/draft.md", TWO = { [PLAN]: TEXT, [DRAFT]: TEXT.replaceAll("plan", "draft") };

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

for (const [what, place, seen] of [["was renamed in Obsidian to a name that others cannot have", "notes/What next?.md", true], ["came into a hidden folder", ".drafts/plan.md", false]]) {
  test(`a page that ${what} and was written in stays with the team after every restart, until it has a place that can be synced or its old one again`, async t => {
    const { team, bob, pages, listed, move } = await teamOf(t), RECORD = ".git/orbit-sync/half-moves.json";
    move(PLAN, place, { seen });
    bob.edit(place, text => `${text}Written after the move.\n`);
    await bob.sync("change");
    for (const start of [1, 2]) {
      bob.restart();
      bob.edit("notes/other.md", text => `${text}${start}\n`);
      await bob.sync("startup");
      assert.deepEqual([pages(), listed().find(([p]) => p === PLAN)?.[1], team.lab.remoteText("notes/other.md").split("\n").length], [[PLAN], HALF, 2 + start], `start ${start}`);
    }
    bob.restart();
    move(place, "notes/next.md", { seen: false });
    await bob.sync("startup");
    assert.deepEqual([pages(), bob.disk.exists(RECORD)], [["notes/next.md"], false]);
  });
}

test("a deletion that a member makes after the page was back at its place goes out, although the copy still waits", async t => {
  const { bob, pages, move } = await teamOf(t), COPY = "notes/plan?.md";
  move(PLAN, COPY);
  await bob.sync("change");
  bob.write(PLAN, TEXT);
  await bob.sync("change");
  bob.restart();
  await bob.sync("startup");
  bob.remove(PLAN);
  await bob.sync("change");
  assert.deepEqual([pages(), bob.text(COPY)], [[], TEXT]);
});

test("a page that another program renames to an impossible name and changes is known by its lines, the one it resembles most and no other", async t => {
  const day = n => `---\nadded: 2026-12-0${n}\n---\n\n${["Plan", "Done", "Open", "Tomorrow"].map(part => `## ${part}\n\n${part} of day ${n}.\n`).join("\n")}`, days = { "notes/day 1.md": day(1), "notes/day 2.md": day(2) };
  const { bob, pages, move } = await teamOf(t, { files: { ...days, "notes/own.md": "Something else altogether.\n", "notes/blank.md": "\n\n \n" } });
  move("notes/day 2.md", "notes/day 2?.md", { seen: false });
  bob.edit("notes/day 2?.md", text => text.replace("Done of day 2.", "Done of day 2, and more."));
  for (const name of ["day 1", "own", "blank"]) bob.remove(`notes/${name}.md`);
  await bob.sync("change");
  assert.deepEqual(pages(), ["notes/day 2.md"]);
});

test("a page that Obsidian renamed to a name that goes out leaves its old name, although a page much like it waits", async t => {
  const { bob, pages, move } = await teamOf(t);
  move(PLAN, "notes/roadmap.md");
  bob.edit("notes/roadmap.md", text => `${text}Written after the rename.\n`);
  bob.write("notes/plan?.md", `${TEXT}A copy of another program.\n`);
  await bob.sync("change");
  assert.deepEqual(pages(), ["notes/roadmap.md"]);
});

test("another engine of the same vault respects a page that waits, which it did not see leave", async t => {
  const { team, bob, pages, move } = await teamOf(t), { engineFor } = loader.createSandbox({}).source("orbit-sync/test/engine-helpers.cjs"), other = engineFor({ env: team.lab.env }, bob.folder);
  t.after(() => other.stop());
  await other.cycle("startup");
  move(PLAN, "notes/What next?.md");
  bob.write("notes/What next?.md", "Written anew from the first word to the last.\n");
  await bob.sync("change");
  await other.cycle("manual");
  await other.cycle("manual");
  assert.deepEqual(pages(), [PLAN]);
});

test("a folder of many pages that gets an impossible name is no deletion on this device either", async t => {
  const files = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`questions/q${i}.md`, `Question ${i} of the team.\n`])), { team, bob, pages, listed, move } = await teamOf(t, { files });
  move("questions", "questions?", { seen: false });
  await team.run(["bob"]);
  assert.deepEqual([pages().length, bob.status().heldDeletes, listed().filter(([, reason]) => reason === HALF).length], [120, null, 120]);
});

const parsed = parseProtection(JSON.stringify({ schema: 1, paths: ["Guides/"], allow: [], topLevel: false, gitHook: false, privateFolder: "" }));
const ANEW = "Written anew.\n\nFrom the first word.\n\nTo the last one.\n", MORE = text => `${text}Bob's own line.\n`;

test("a folder of many pages that Obsidian renames, and whose links it rewrites, is no deletion that somebody has to confirm", async t => {
  const files = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`questions/q${i}.md`, `Question ${i}, see [[questions/q0]].\n`])), { bob, pages } = await teamOf(t, { files });
  bob.rename("questions", "answers");
  bob.engine.noteRenames(Object.keys(files).map(p => [p, p.replace("questions/", "answers/")]));
  for (const p of Object.keys(files)) bob.edit(p.replace("questions/", "answers/"), text => text.replace("[[questions/", "[[answers/"));
  await bob.sync("change");
  assert.deepEqual([bob.status().heldDeletes, pages().filter(p => p.startsWith("questions/")).length, pages().filter(p => p.startsWith("answers/")).length], [null, 0, 120]);
});

test("a page that is moved into a protected folder before the device knows whose it is stays for the team, and comes back to its place once it is known", async t => {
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

for (const [how, { seen, edit, late = false }] of Object.entries({
  "Obsidian reported the move and the page was written anew": { seen: true, edit: () => ANEW },
  "only its lines tell, as another program moved and changed it": { seen: false, edit: MORE },
  "only the record of this device tells, as the page was written anew and Obsidian was restarted before the account was known": { seen: true, edit: () => ANEW, late: true },
})) {
  test(`a page that a member moves into a folder of the maintainers under another name comes back to its place and never leaves the team (${how})`, async t => {
    let known = !late;
    const PLACE = "Guides/My plan.md", { team, bob, pages, move } = await teamOf(t, { hooks: { protection: async () => ({ rules: rulesFor(parsed, known ? "bob" : ""), hold: !known }) } });
    move(PLAN, PLACE, { seen });
    if (late) await bob.sync("change");
    bob.edit(PLACE, edit);
    if (late) { bob.restart(); await bob.sync("startup"); known = true; }
    for (const reason of ["change", "timer"]) { bob.edit("notes/other.md", MORE); await bob.sync(reason); assert.deepEqual(pages(), [PLAN], reason); }
    await team.converged();
    assert.deepEqual([bob.text(PLAN), bob.text(PLACE)], [TEXT, null]);
    const kept = bob.disk.paths(".git/orbit-sync/kept").filter(p => p.endsWith("/My plan.md"));
    assert.deepEqual(kept.map(p => bob.text(p)), [edit(TEXT)]);
    bob.remove(PLAN);
    await bob.sync("change");
    assert.deepEqual(pages(), [], "a deletion after that is one");
  });
}

test("a page that waits because of its name goes on waiting under its next one, also after a restart and when nothing of its old text is left", async t => {
  const { bob, pages, listed, move } = await teamOf(t), ONE = "notes/What next?.md", TWO = "archive/What is next?.md";
  move(PLAN, ONE);
  bob.write(ONE, ANEW);
  await bob.sync("change");
  bob.restart();
  move(ONE, TWO);
  await bob.sync("startup");
  bob.restart();
  await bob.sync("startup");
  assert.deepEqual([pages(), listed().map(([p]) => p)], [[PLAN], [TWO, PLAN]]);
  move(TWO, "archive/next.md");
  await bob.sync("change");
  assert.deepEqual(pages(), ["archive/next.md"]);
});

test("a page that waits stays with the team when the record of its move is damaged and nothing else tells where it came from", async t => {
  const { bob, pages, move } = await teamOf(t), WAITS = "notes/What next?.md";
  move(PLAN, WAITS);
  bob.write(WAITS, ANEW);
  await bob.sync("change");
  bob.disk.outside.write(".git/orbit-sync/half-moves.json", "\0".repeat(90));
  bob.restart();
  for (const reason of ["startup", "manual"]) { await bob.sync(reason); assert.deepEqual(pages(), [PLAN], reason); }
});

for (const seen of [true, false]) for (const [when, isApart] of [["in the same step", false], ["later", true]]) {
  test(`a page that takes the old name of one that waits, ${when}, waits with it and replaces nothing for the team (${seen ? "in Obsidian" : "in the file manager"})`, async t => {
    const { team, alice, bob, pages, listed, move } = await teamOf(t, { files: TWO }), WAITS = "notes/What next?.md", MOVED = "notes/next.md";
    move(PLAN, WAITS, { seen });
    if (isApart) await bob.sync("change");
    move(DRAFT, PLAN, { seen });
    for (const reason of ["change", "startup", "timer"]) {
      if (reason === "startup") bob.restart();
      bob.edit("notes/other.md", MORE);
      await bob.sync(reason);
      await alice.sync("timer");
      assert.deepEqual([pages(), alice.text(PLAN), alice.text(DRAFT), alice.text("notes/other.md")], [[DRAFT, PLAN], TEXT, TWO[DRAFT], bob.text("notes/other.md")], reason);
      assert.deepEqual(listed().filter(([p]) => p !== WAITS), [[DRAFT, TIED], [PLAN, TIED]], reason);
    }
    move(WAITS, MOVED, { seen });
    await team.run(["bob", "alice"]);
    await team.converged();
    assert.deepEqual([pages(), alice.text(PLAN), alice.text(MOVED), listed()], [[MOVED, PLAN], TWO[DRAFT], TEXT, []]);
  });
}

test("a page begun at the old name of one that waits goes out with it, and its deletion leaves the team's page alone", async t => {
  const { team, alice, bob, pages, listed, move } = await teamOf(t), WAITS = "notes/plan?.md", OTHER = "Another page, begun by Bob.\n";
  move(PLAN, WAITS);
  await bob.sync("change");
  bob.write(PLAN, OTHER);
  await bob.sync("change");
  assert.deepEqual([pages(), team.lab.remoteText(PLAN), listed().find(([p]) => p === PLAN)], [[PLAN], TEXT, [PLAN, TIED]]);
  bob.remove(PLAN);
  await bob.sync("change");
  assert.deepEqual([pages(), team.lab.remoteText(PLAN), bob.text(WAITS)], [[PLAN], TEXT, TEXT]);
  bob.write(PLAN, OTHER);
  bob.restart();
  await bob.sync("startup");
  move(WAITS, "notes/next.md");
  await team.run(["bob", "alice"]);
  await team.converged();
  assert.deepEqual([pages(), alice.text(PLAN), alice.text("notes/next.md")], [["notes/next.md", PLAN], OTHER, TEXT]);
});

test("a page whose open pane is not saved yet keeps back the pages that took over its name and its text", async t => {
  const NEW = "notes/roadmap.md", waiting = new Set([NEW]), { alice, bob, team, pages, move } = await teamOf(t, { files: TWO, hooks: { saveEditors: async () => ({ saved: [], failed: [...waiting] }) } });
  move(PLAN, NEW);
  move(DRAFT, PLAN);
  await bob.sync("change");
  assert.deepEqual([pages(), team.lab.remoteText(PLAN)], [[DRAFT, PLAN], TEXT]);
  waiting.clear();
  await team.run(["bob", "alice"]);
  await team.converged();
  assert.deepEqual([pages(), alice.text(PLAN), alice.text(NEW)], [[PLAN, NEW], TWO[DRAFT], TEXT]);
});

for (const seen of [true, false]) test(`renames in which each page takes the name of the one before go out at once beside pages that wait (${seen ? "in Obsidian" : "in the file manager"})`, async t => {
  const IDEA = "notes/idea.md", WAITS = "notes/What next?.md", { team, bob, pages, listed, move } = await teamOf(t, { files: { ...TWO, [IDEA]: TEXT.replaceAll("plan", "idea") } });
  move(PLAN, WAITS, { seen });
  await bob.sync("change");
  bob.write("notes/Is it new?.md", "A new page that waits too.\n");
  move(DRAFT, "notes/first.md", { seen });
  move(IDEA, DRAFT, { seen });
  await bob.sync("change");
  assert.deepEqual([pages(), team.lab.remoteText("notes/first.md"), team.lab.remoteText(DRAFT), team.lab.remoteText(PLAN)], [[DRAFT, "notes/first.md", PLAN], TWO[DRAFT], TEXT.replaceAll("plan", "idea"), TEXT]);
  assert.deepEqual(listed().map(([p]) => p), ["notes/Is it new?.md", WAITS, PLAN]);
});

for (const seen of [true, false]) test(`what the team writes in a page whose name was taken stays, and so does every text of the pages that wait (${seen ? "in Obsidian" : "in the file manager"})`, async t => {
  const { team, alice, bob, move } = await teamOf(t, { files: TWO }), WAITS = "notes/What next?.md";
  move(PLAN, WAITS, { seen });
  move(DRAFT, PLAN, { seen });
  await bob.sync("change");
  alice.edit(PLAN, MORE);
  await alice.sync("change");
  await team.run(["bob", "alice"]);
  move(WAITS, "notes/next.md", { seen });
  await team.run(["bob", "alice", "bob"]);
  await team.converged();
  const texts = team.lab.remotePaths().map(p => team.lab.remoteText(p));
  assert.equal(alice.text(PLAN), MORE(TEXT));
  for (const text of [TEXT, TWO[DRAFT]]) assert.ok(texts.includes(text));
});

test("other pages go out as usual beside a page that waits, also one that is rewritten or deleted", async t => {
  const { team, bob, pages, move } = await teamOf(t, { files: TWO });
  move(PLAN, "notes/What next?.md", { seen: false });
  bob.write("notes/Is it so?.md", bob.text(DRAFT));
  bob.edit(DRAFT, MORE);
  bob.edit("notes/other.md", () => "Rewritten.\n");
  await bob.sync("change");
  assert.deepEqual([pages(), team.lab.remoteText(DRAFT), team.lab.remoteText("notes/other.md")], [[DRAFT, PLAN], MORE(TWO[DRAFT]), "Rewritten.\n"]);
  bob.remove(DRAFT);
  await bob.sync("change");
  assert.deepEqual(pages(), [PLAN]);
});

for (const seen of [true, false]) test(`a page to which a member gives the name of a page of the maintainers comes back to its place and never leaves the team (${seen ? "in Obsidian" : "in the file manager"})`, async t => {
  const GUIDE = "Guides/plan.md", { team, alice, bob, pages, move } = await teamOf(t, { files: { ...TWO, [GUIDE]: TEXT.replaceAll("plan", "guide") }, hooks: { protection: async () => ({ rules: rulesFor(parsed, "bob") }) } });
  move(GUIDE, "notes/old guide.md", { seen });
  move(DRAFT, GUIDE, { seen });
  if (seen) bob.edit(GUIDE, () => ANEW);
  const written = bob.text(GUIDE);
  for (const reason of ["change", "startup"]) {
    if (reason === "startup") bob.restart();
    await bob.sync(reason);
    assert.deepEqual([pages().filter(p => p === DRAFT || p === GUIDE), team.lab.remoteText(DRAFT), team.lab.remoteText(GUIDE)], [[GUIDE, DRAFT], TWO[DRAFT], TEXT.replaceAll("plan", "guide")], reason);
  }
  await alice.sync("timer");
  await team.converged();
  assert.equal(bob.text(DRAFT), TWO[DRAFT]);
  assert.deepEqual(bob.disk.paths(".git/orbit-sync/kept").filter(p => p.endsWith("/plan.md")).map(p => bob.text(p)), [written]);
});

test("a page that a member deletes stays deleted, although he changes a page of the maintainers with the same name in the same step", async t => {
  const GUIDE = "Guides/plan.md", { bob, pages } = await teamOf(t, { files: { ...TWO, [GUIDE]: TEXT.replaceAll("plan", "guide") }, hooks: { protection: async () => ({ rules: rulesFor(parsed, "bob") }) } });
  bob.edit(GUIDE, MORE);
  bob.remove(PLAN);
  await bob.sync("change");
  assert.deepEqual([pages(), bob.text(PLAN)], [[GUIDE, DRAFT], null]);
});

for (const seen of [true, false]) test(`a renamed page whose new file cannot be read for a moment goes out whole with the next cycle (${seen ? "in Obsidian" : "in the file manager"})`, { skip: process.platform === "win32" || process.getuid() === 0 }, async t => {
  const { team, bob, pages, move } = await teamOf(t), NEW = "notes/roadmap.md", file = path.join(bob.folder, NEW);
  move(PLAN, NEW, { seen });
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

for (const seen of [true, false]) test(`a page that waits stays with the team when a page from the same template takes its old name (${seen ? "in Obsidian" : "in the file manager"})`, async t => {
  const from = what => ["## Present", "Everybody", "## Decisions", `Decision of the ${what}.`, "## Next", "See the calendar"].join("\n") + "\n", { team, bob, pages, listed, move } = await teamOf(t, { files: { [PLAN]: from("plan"), [DRAFT]: from("draft") } });
  move(DRAFT, "notes/What next?.md", { seen });
  move(PLAN, DRAFT, { seen });
  await bob.sync("change");
  assert.deepEqual([pages(), team.lab.remoteText(DRAFT), team.lab.remoteText(PLAN)], [[DRAFT, PLAN], from("draft"), from("plan")]);
  assert.deepEqual(listed().filter(([, reason]) => reason === TIED).map(([p]) => p), [DRAFT, PLAN]);
});

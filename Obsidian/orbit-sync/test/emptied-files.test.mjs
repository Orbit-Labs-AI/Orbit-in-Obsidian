import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";

const PLAN = "notes/plan.md", PROPERTIES = "---\nadded: 2026-12-14\nAuthor:\n  - bob\n---\n";
const TEXT = `${PROPERTIES}\n${Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of the plan.`).join("\n")}\n`;
const zeros = count => "\0".repeat(count);

async function teamOf(t, files = { [PLAN]: TEXT }) {
  const told = [], beside = [], hooks = device => (device.name === "bob" ? { onEmptied: found => told.push(found), onSetAside: moved => beside.push(...moved) } : {});
  const team = await createTeam(t, { devices: ["alice", "bob"], files: { "README.md": "init\n", ...files }, hooks }), [alice, bob] = team.devices;
  await team.run(["alice", "bob"]);
  return {
    team, alice, bob, told, beside,
    comesBack(left, p = PLAN) { bob.disk.outside.write(p, left); bob.restart(); },
    rename(from, to, device = bob) { device.rename(from, to); device.engine.noteRenames([[from, to]]); },
    waiting: () => (bob.status().heldEmptied?.files || []).map(file => file.path),
    async decide(choose) {
      bob.engine.stopped = false;
      try { return await team.clock.until(choose(bob.engine)); } finally { bob.engine.stop(); }
    },
    keptAside() {
      const root = path.join(bob.folder, ".git/orbit-sync/kept");
      return fs.existsSync(root) ? fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8")) : [];
    },
  };
}

for (const [how, left] of Object.entries({
  "empty": () => "",
  "filled with zeros": text => zeros(Buffer.byteLength(text)),
  "with its first part and then zeros": text => text.slice(0, 200) + zeros(Buffer.byteLength(text) - 200),
  "with nothing but its properties": () => PROPERTIES,
})) {
  test(`a note that comes back ${how} from a save that was cut off waits for the member, and the team keeps its text`, async t => {
    const { team, alice, bob, told, comesBack, waiting } = await teamOf(t), saved = `${TEXT}A line that Bob saved and that is synced.\n`, now = left(`${saved}The line that Bob was typing.\n`);
    bob.write(PLAN, saved);
    await team.run(["bob"]);
    comesBack(now);
    bob.write("notes/other.md", "Something else that Bob wrote.\n");
    await bob.sync("startup");
    await team.run(["bob", "alice"]);
    assert.equal(alice.text(PLAN), saved);
    assert.equal(alice.text("notes/other.md"), "Something else that Bob wrote.\n", "everything else goes out");
    assert.deepEqual(bob.status().heldEmptied.files.map(({ path: p, here, team: there }) => [p, here, there]), [[PLAN, Buffer.byteLength(now), Buffer.byteLength(saved)]]);
    assert.deepEqual(told, [{ count: 1, paths: [PLAN] }], "told once");
    bob.restart();
    await bob.sync("startup");
    assert.deepEqual(waiting(), [PLAN], "the question outlives a restart");
    assert.equal(told.length, 1);
    assert.equal(bob.text(PLAN), now, "nothing on this device is touched before the member decides");
  });
}

test("Restore brings the committed text back and keeps what the file held; Publish sends the file as it is", async t => {
  const { team, alice, bob, comesBack, waiting, decide, keptAside } = await teamOf(t, { [PLAN]: TEXT, "notes/old.md": TEXT });
  bob.disk.outside.write("notes/old.md", "");
  comesBack(zeros(40));
  await bob.sync("startup");
  assert.deepEqual(waiting().sort(), ["notes/old.md", PLAN]);
  assert.equal(await decide(engine => engine.restoreEmptied([PLAN])), 1);
  assert.equal(bob.text(PLAN), TEXT);
  assert.deepEqual(keptAside(), [zeros(40)]);
  assert.deepEqual(waiting(), ["notes/old.md"]);
  await decide(engine => engine.publishEmptied(["notes/old.md"]));
  await team.run(["alice"]);
  assert.deepEqual([alice.text("notes/old.md"), alice.text(PLAN), bob.status().heldEmptied], ["", TEXT, null]);
  assert.equal(bob.git("status", "--porcelain"), "");
});

const REPORT = "Collaboration/reports/runs/2026-12/build.md";
for (const [where, from, to] of [["of the shared folder", REPORT, REPORT.replace("build", "Build report")], ["anywhere else", PLAN, "archive/Plan W52.md"]]) {
  for (const [how, left] of Object.entries({ "empty": "", "filled with zeros": zeros(40) })) {
    test(`a page ${where} that is renamed in Obsidian and comes out ${how} before the next commit waits for the member, and the team keeps it under its earlier name`, async t => {
      const { team, alice, bob, told, waiting, decide, rename, keptAside } = await teamOf(t, { [from]: TEXT, "notes/old.md": TEXT });
      rename(from, to);
      bob.write(to, left);
      bob.write("notes/other.md", "Something else that Bob wrote.\n");
      await bob.sync("change");
      bob.restart();
      await bob.sync("startup");
      await team.run(["alice"]);
      assert.deepEqual([waiting(), alice.text(from), alice.text(to), alice.text("notes/other.md")], [[to], TEXT, null, "Something else that Bob wrote.\n"]);
      assert.deepEqual([told, bob.status().skipped, bob.status().heldDeletes], [[{ count: 1, paths: [to] }], [], null], "one question, and no other");
      assert.equal(await decide(engine => engine.restoreEmptied([to])), 1);
      await team.run(["alice", "bob"]);
      await team.converged();
      assert.deepEqual([alice.text(from), alice.text(to), keptAside(), bob.status().heldEmptied], [null, TEXT, [left], null]);
    });
  }
}

for (const [how, left] of Object.entries({ "empty": "", "filled with zeros": zeros(Buffer.byteLength(TEXT)) })) {
  test(`a page that was renamed just before a power cut and comes back ${how} waits for the member at the first sync after the start, and the team keeps its text`, async t => {
    const { team, alice, bob, comesBack, waiting, rename } = await teamOf(t);
    rename(PLAN, "notes/b.md");
    await team.clock.advance(1000);
    assert.match(bob.text(".git/orbit-sync/renames.json"), /notes\/b\.md/, "the rename is on the disk before the power goes");
    comesBack(left, "notes/b.md");
    await bob.sync("startup");
    await team.run(["alice"]);
    assert.deepEqual([alice.text(PLAN), alice.text("notes/b.md"), waiting()], [TEXT, null, ["notes/b.md"]]);
  });
}

for (const [when, waitsFirst] of [["while the page waits", true], ["in the same step", false]]) for (const [what, fresh] of [["with words", "A new plan.\n"], ["without words", ""]]) {
  test(`a new page ${what} that takes the old name of a renamed and emptied one ${when} replaces nothing before the member decides, and after Restore the team has both`, async t => {
    const { team, alice, bob, comesBack, waiting, decide, rename, keptAside } = await teamOf(t), sync = async () => { await bob.sync("change"); await team.run(["alice"]); };
    if (waitsFirst) {
      comesBack("");
      await bob.sync("startup");
      assert.deepEqual(waiting(), [PLAN]);
    }
    rename(PLAN, "notes/b.md");
    bob.write("notes/b.md", "");
    bob.write(PLAN, fresh);
    for (let i = 0; i < 2; i++) {
      await sync();
      assert.deepEqual([waiting(), alice.text(PLAN), alice.text("notes/b.md"), bob.text(PLAN), bob.text("notes/b.md")], [["notes/b.md"], TEXT, null, fresh, ""]);
    }
    bob.restart();
    await bob.sync("startup");
    assert.deepEqual([waiting(), keptAside()], [["notes/b.md"], []]);
    await decide(engine => engine.restoreEmptied());
    await sync();
    await team.converged();
    assert.deepEqual([alice.text(PLAN), alice.text("notes/b.md"), keptAside(), bob.status().heldEmptied], [fresh, TEXT, [""], null]);
  });
}

test("two emptied pages that swap their names keep both questions, and Restore gives each page its own text back", async t => {
  const other = TEXT.replaceAll("plan", "report"), { team, alice, bob, comesBack, waiting, decide, rename } = await teamOf(t, { [PLAN]: TEXT, "notes/b.md": other });
  bob.disk.outside.write("notes/b.md", "");
  comesBack("");
  await bob.sync("startup");
  for (const [from, to] of [[PLAN, "notes/c.md"], ["notes/b.md", PLAN], ["notes/c.md", "notes/b.md"]]) rename(from, to);
  await bob.sync("change");
  await team.run(["alice"]);
  assert.deepEqual([waiting().sort(), alice.text(PLAN), alice.text("notes/b.md")], [["notes/b.md", PLAN], TEXT, other]);
  await decide(engine => engine.restoreEmptied());
  await team.run(["alice"]);
  await team.converged();
  assert.deepEqual([alice.text(PLAN), alice.text("notes/b.md"), bob.status().heldEmptied], [other, TEXT, null]);
});

test("an emptied page that takes the name of another renamed and emptied one waits beside it, and answering for one of them sends nothing of the other", async t => {
  const other = TEXT.replaceAll("plan", "report"), { team, alice, bob, comesBack, waiting, decide, rename } = await teamOf(t, { [PLAN]: TEXT, "notes/x.md": other }), sync = async () => { await bob.sync("change"); await team.run(["alice"]); };
  bob.disk.outside.write("notes/x.md", "");
  comesBack("");
  await bob.sync("startup");
  rename(PLAN, "notes/b.md");
  rename("notes/x.md", PLAN);
  await sync();
  assert.deepEqual([waiting().sort(), alice.text(PLAN), alice.text("notes/x.md"), alice.text("notes/b.md")], [["notes/b.md", PLAN], TEXT, other, null]);
  await decide(engine => engine.restoreEmptied([PLAN]));
  await sync();
  assert.deepEqual([waiting(), bob.text(PLAN), alice.text(PLAN), alice.text("notes/b.md")], [["notes/b.md"], other, TEXT, null]);
  await decide(engine => engine.restoreEmptied());
  await sync();
  await team.converged();
  assert.deepEqual([alice.text(PLAN), alice.text("notes/b.md"), alice.text("notes/x.md"), bob.status().heldEmptied], [other, TEXT, null, null]);
});

test("a renamed and emptied page that is deleted while a new page has its old name still waits, and Restore gives the team both", async t => {
  const { team, alice, bob, waiting, decide, rename } = await teamOf(t), sync = async () => { await bob.sync("change"); await team.run(["alice"]); };
  rename(PLAN, "notes/b.md");
  bob.write("notes/b.md", "");
  bob.write(PLAN, "A new plan.\n");
  await sync();
  bob.remove("notes/b.md");
  bob.engine.noteDeletion("notes/b.md");
  await sync();
  bob.restart();
  await bob.sync("startup");
  await team.run(["alice"]);
  assert.deepEqual([waiting(), alice.text(PLAN)], [["notes/b.md"], TEXT]);
  await decide(engine => engine.restoreEmptied());
  await sync();
  await team.converged();
  assert.deepEqual([alice.text(PLAN), alice.text("notes/b.md"), bob.status().heldEmptied], ["A new plan.\n", TEXT, null]);
});

test("the question ends when the text is back at the old name, and when the team changes the page a new one at that name stays beside it as a copy", async t => {
  for (const [fresh, theirs] of [[TEXT, ""], ["A new plan.\n", `${TEXT}A line from Alice.\n`]]) {
    const { team, alice, bob, comesBack, waiting, keptAside, rename } = await teamOf(t);
    comesBack("");
    await bob.sync("startup");
    rename(PLAN, "notes/b.md");
    bob.write(PLAN, fresh);
    await bob.sync("change");
    if (theirs) {
      assert.deepEqual(waiting(), ["notes/b.md"]);
      alice.write(PLAN, theirs);
    }
    await team.run(["alice", "bob", "alice", "bob"]);
    await team.converged();
    const copies = alice.paths().filter(p => p.startsWith("notes/plan (conflict bob ")).map(p => alice.text(p));
    assert.deepEqual([alice.text(PLAN), alice.text("notes/b.md"), copies, waiting(), keptAside()], [theirs || TEXT, null, theirs ? [fresh] : [], [], [""]]);
  }
});

test("a renamed page that is published as it is goes out empty under its new name alone", async t => {
  const { team, alice, bob, waiting, decide, rename } = await teamOf(t);
  rename(PLAN, "notes/b.md");
  bob.write("notes/b.md", "");
  await bob.sync("change");
  assert.deepEqual(waiting(), ["notes/b.md"]);
  await decide(engine => engine.publishEmptied(["notes/b.md"]));
  await team.run(["alice"]);
  await team.converged();
  assert.deepEqual([alice.text(PLAN), alice.text("notes/b.md"), bob.status().heldEmptied], [null, "", null]);
});

test("a renamed page that was empty for a moment only, as while a program saves it, goes out by itself once its text is back", async t => {
  const { team, alice, bob, waiting, keptAside, rename } = await teamOf(t), saved = `${TEXT}A line that the program added.\n`;
  rename(PLAN, "notes/b.md");
  bob.write("notes/b.md", "");
  await bob.sync("change");
  assert.deepEqual(waiting(), ["notes/b.md"]);
  bob.write("notes/b.md", saved);
  await bob.sync("change");
  await team.run(["alice"]);
  await team.converged();
  assert.deepEqual([alice.text(PLAN), alice.text("notes/b.md"), waiting(), keptAside()], [null, saved, [], []]);
});

test("the question about an emptied page goes along with each rename, also back to the first name, and after a deletion Restore writes the text at the last one", async t => {
  const { team, alice, bob, told, comesBack, waiting, decide, rename } = await teamOf(t), sync = async () => { await bob.sync("change"); await team.run(["alice"]); return [waiting(), alice.paths().filter(p => p.startsWith("notes/"))]; };
  comesBack("");
  await bob.sync("startup");
  for (const [from, to] of [[PLAN, "notes/b.md"], ["notes/b.md", "notes/c.md"], ["notes/c.md", PLAN], [PLAN, "notes/d.md"]]) {
    rename(from, to);
    assert.deepEqual(await sync(), [[to], [PLAN]], to);
  }
  assert.deepEqual([alice.text(PLAN), told.length], [TEXT, 1], "told once");
  bob.remove("notes/d.md");
  bob.engine.noteDeletion("notes/d.md");
  assert.deepEqual(await sync(), [["notes/d.md"], [PLAN]]);
  await decide(engine => engine.restoreEmptied());
  assert.deepEqual([await sync(), alice.text("notes/d.md")], [[[], ["notes/d.md"]], TEXT]);
});

test("a page that is renamed and written anew, one that was empty before, and an empty new page at a name that a renamed one left are no question", async t => {
  const { team, alice, bob, told, rename } = await teamOf(t, { [PLAN]: TEXT, "notes/blank.md": PROPERTIES });
  rename(PLAN, "notes/b.md");
  bob.write("notes/b.md", "Another plan.\n");
  rename("notes/blank.md", "notes/c.md");
  bob.write(PLAN, "");
  await bob.sync("change");
  await team.run(["alice"]);
  assert.deepEqual([["notes/b.md", "notes/c.md", PLAN].map(p => alice.text(p)), told], [["Another plan.\n", PROPERTIES, ""], []]);
});

for (const [what, change, theirs] of [
  ["changes", alice => alice.write(PLAN, `${TEXT}A line from Alice.\n`), { [PLAN]: `${TEXT}A line from Alice.\n` }],
  ["moves", (alice, rename) => rename(PLAN, "notes/archive/plan.md", alice), { "notes/archive/plan.md": TEXT }],
  ["deletes", alice => alice.remove(PLAN), {}],
]) {
  test(`when the team ${what} a page that waits empty under a new name here, no empty page goes out: the empty file is kept aside`, async t => {
    const { team, alice, bob, keptAside, rename } = await teamOf(t);
    rename(PLAN, "notes/b.md");
    bob.write("notes/b.md", zeros(40));
    await bob.sync("change");
    change(alice, rename);
    await team.run(["alice", "bob", "alice", "bob"]);
    await team.converged();
    assert.deepEqual(Object.fromEntries(alice.paths().filter(p => p.startsWith("notes/")).map(p => [p, alice.text(p)])), theirs);
    assert.deepEqual([keptAside(), bob.status().heldEmptied], [[zeros(40)], null]);
  });
}

test("a page that a member empties while Sync is running goes out as ever, also as the first change after a start", async t => {
  const { team, alice, bob, told } = await teamOf(t);
  bob.restart();
  await bob.sync("startup");
  bob.write(PLAN, "");
  await bob.sync("change");
  await team.run(["alice"]);
  assert.deepEqual([alice.text(PLAN), told], ["", []]);
});

test("a page that already was empty, and a new one, are no question", async t => {
  const { team, alice, bob, told } = await teamOf(t, { [PLAN]: "\n" });
  bob.disk.outside.write("notes/new.md", "");
  bob.disk.outside.write(PLAN, "");
  bob.restart();
  await bob.sync("startup");
  await team.run(["alice"]);
  assert.deepEqual([alice.text(PLAN), alice.text("notes/new.md"), told], ["", "", []]);
});

test("words typed into an emptied page do not publish it, not after a restart either; once its text is back it goes out by itself", async t => {
  const { team, alice, bob, comesBack, waiting } = await teamOf(t);
  comesBack("");
  await bob.sync("startup");
  bob.write(PLAN, "Where is my text?\n");
  await bob.sync("change");
  bob.restart();
  await bob.sync("startup");
  await team.run(["alice"]);
  assert.deepEqual([waiting(), alice.text(PLAN)], [[PLAN], TEXT]);
  const recovered = `${TEXT}Taken from File Recovery.\n`;
  bob.write(PLAN, recovered);
  await bob.sync("change");
  await team.run(["alice"]);
  assert.deepEqual([bob.status().heldEmptied, alice.text(PLAN)], [null, recovered]);
});

test("an emptied page that is then deleted still waits, and Restore brings it back", async t => {
  const { team, alice, bob, comesBack, waiting, decide } = await teamOf(t);
  comesBack("");
  await bob.sync("startup");
  bob.remove(PLAN);
  await bob.sync("change");
  await team.run(["alice"]);
  assert.deepEqual([waiting(), alice.text(PLAN)], [[PLAN], TEXT]);
  await decide(engine => engine.restoreEmptied());
  assert.deepEqual([bob.text(PLAN), bob.status().heldEmptied], [TEXT, null]);
});

test("when the team changes a page that waits, its version comes in place, the damaged file is kept aside and no copy lies beside the page", async t => {
  const { team, alice, bob, comesBack, keptAside } = await teamOf(t), newer = `${TEXT}A line from Alice.\n`;
  comesBack(zeros(40));
  await bob.sync("startup");
  alice.write(PLAN, newer);
  await team.run(["alice", "bob"]);
  await team.converged();
  assert.equal(bob.text(PLAN), newer);
  assert.deepEqual(bob.paths().filter(p => p.startsWith("notes/")), [PLAN]);
  assert.deepEqual([keptAside(), bob.status().heldEmptied], [[zeros(40)], null]);
  assert.deepEqual(bob.status().accessNotes.map(note => [note.path, note.kind]), [[PLAN, "kept"]]);
});

test("what a member writes into a page that waits empty under a new name stays there as a page of its own when the team changes the page first", async t => {
  const { team, alice, bob, keptAside, waiting, rename } = await teamOf(t), newer = `${TEXT}A line from Alice.\n`;
  rename(PLAN, "notes/b.md");
  bob.write("notes/b.md", "");
  await bob.sync("change");
  bob.write("notes/b.md", "Where is my text?\n");
  await bob.sync("change");
  assert.deepEqual(waiting(), ["notes/b.md"]);
  alice.write(PLAN, newer);
  await team.run(["alice", "bob", "alice", "bob"]);
  await team.converged();
  assert.deepEqual([alice.text(PLAN), alice.text("notes/b.md"), keptAside(), waiting()], [newer, "Where is my text?\n", [], []]);
});

const TYPED = Array.from({ length: 12 }, (_, i) => `Bob writes the plan again, sentence ${i + 1}.`).join("\n");
for (const [what, change, theirs] of [
  ["changes", alice => alice.write(PLAN, `${TEXT}A line from Alice.\n`), { [PLAN]: `${TEXT}A line from Alice.\n` }],
  ["moves", alice => alice.rename(PLAN, "notes/archive/plan.md"), { "notes/archive/plan.md": TEXT }],
  ["deletes", alice => alice.remove(PLAN), {}],
]) {
  test(`what a member writes into a page that waits stays beside it, in a copy that is named to the member, when the team ${what} the page`, async t => {
    const { team, alice, bob, beside, comesBack, keptAside } = await teamOf(t);
    comesBack("");
    await bob.sync("startup");
    bob.write(PLAN, `${PROPERTIES}\n${TYPED}\n`);
    await bob.sync("change");
    change(alice);
    await team.run(["alice", "bob"]);
    await team.converged();
    const [copy] = bob.paths().filter(p => p.startsWith("notes/plan (conflict bob "));
    assert.deepEqual(Object.fromEntries(alice.paths().filter(p => p.startsWith("notes/")).map(p => [p, alice.text(p)])), { ...theirs, [copy]: `${PROPERTIES}\n${TYPED}\n` });
    assert.deepEqual([beside, bob.status().setAside, keptAside(), bob.status().heldEmptied], [[{ path: PLAN, copy }], [{ path: PLAN, copy }], [], null]);
  });
}

test("only words that the team's version does not hold make a copy of a page that waits, not what a cut has left of its text", async t => {
  const text = `${PROPERTIES}\n${Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 行计划。`).join("\n")}\n`, newer = `${text}A line from Alice.\n`, bytes = Buffer.from(text), inside = bytes.indexOf("计", 150) + 1;
  const first = Buffer.concat([bytes.subarray(0, inside), Buffer.alloc(bytes.length - inside)]);
  const cases = { "its first part": [first, first, false], "a new property": ["", PROPERTIES, false], "a sentence below its first part": [first, Buffer.concat([first, Buffer.from("\nBob writes on.\n")]), true], "one character": ["", "第\n", true] };
  for (const [name, [left, later, isCopied]] of Object.entries(cases)) {
    const { team, alice, bob, beside, comesBack, keptAside, waiting } = await teamOf(t, { [PLAN]: text });
    comesBack(left);
    await bob.sync("startup");
    bob.disk.outside.write(PLAN, later);
    await bob.sync("manual");
    assert.deepEqual(waiting(), [PLAN], name);
    alice.write(PLAN, newer);
    await team.run(["alice", "bob"]);
    assert.deepEqual([bob.text(PLAN), beside.length, keptAside().length], [newer, Number(isCopied), Number(!isCopied)], name);
  }
});

test("a page that is held back for another reason at the first look is judged as soon as it may go out", async t => {
  const { team, alice, bob, comesBack, waiting } = await teamOf(t);
  comesBack("");
  const { hooks } = bob.engine;
  hooks.filterCommit = list => ({ stage: list.map(item => item.path).filter(p => p !== PLAN), revert: [] });
  await bob.sync("startup");
  assert.deepEqual(waiting(), []);
  delete hooks.filterCommit;
  await bob.sync("manual");
  await team.run(["alice"]);
  assert.deepEqual([waiting(), alice.text(PLAN)], [[PLAN], TEXT]);
});

test("while the list of waiting files cannot be read nothing goes out, and a damaged one is set aside and judged anew", { skip: process.platform === "win32" || process.getuid() === 0 }, async t => {
  const { team, alice, bob, comesBack, waiting } = await teamOf(t), list = path.join(bob.folder, ".git/orbit-sync/emptied.json");
  comesBack("");
  await bob.sync("startup");
  bob.restart();
  bob.write("notes/other.md", "Something else.\n");
  fs.chmodSync(list, 0);
  assert.deepEqual([(await bob.sync("startup")).state, bob.status().message], ["waiting", "Orbit Sync cannot read yet which files wait for your decision, so it commits nothing until it can. Your files stay as they are."]);
  fs.chmodSync(list, 0o644);
  fs.writeFileSync(list, JSON.stringify({ schema: 1, paths: { [PLAN]: null } }));
  await bob.sync("manual");
  await team.run(["alice"]);
  assert.deepEqual([bob.status().state, waiting(), alice.text(PLAN), alice.text("notes/other.md")], ["synced", [PLAN], TEXT, "Something else.\n"]);
  assert.equal(fs.readdirSync(path.dirname(list)).filter(name => name.startsWith("emptied.json.unreadable-")).length, 1);
});

test("a dispute about a page stays on record while the page waits", async t => {
  const { bob, comesBack, waiting } = await teamOf(t), conflict = { kind: "text", line: 1, from: 0, to: 4, quote: "", prefix: "", suffix: "", base: "a", ours: "Bob's words", theirs: "b" };
  comesBack("");
  await bob.sync("startup");
  await bob.engine.heldConflicts.keep([{ path: PLAN, conflict, theirs: Buffer.from(TEXT), theirsPath: PLAN }], bob.time.now());
  for (let i = 0; i < 3; i++) { bob.write("notes/other.md", `${i}\n`); await bob.sync("change"); }
  assert.deepEqual([waiting(), bob.engine.heldConflicts.count(PLAN)], [[PLAN], 1]);
});

test("a picture that comes back empty waits, and one that replaces it goes out", async t => {
  const picture = "notes/map.png", png = `\u0001PNG\0\0first\0picture`, other = `\u0001PNG\0\0another\0one`, { team, alice, comesBack, bob, waiting } = await teamOf(t, { [picture]: png });
  comesBack("", picture);
  await bob.sync("startup");
  assert.deepEqual(waiting(), [picture]);
  bob.write(picture, other);
  await bob.sync("change");
  await team.run(["alice"]);
  assert.deepEqual([alice.text(picture), bob.status().heldEmptied], [other, null]);
});

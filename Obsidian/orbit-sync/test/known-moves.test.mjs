import assert from "node:assert/strict";
import test from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";

const lines = (count, what) => Array.from({ length: count }, (_, i) => `Line ${i + 1} of ${what}.`);
const report = (who, done) => ["---", "added: 2026-12-14", "Author:", `  - ${who}`, "tags:", "  - weekly", "---", "", "## Done", "", `- ${done}`, "", "## Next", "", "- open", "", "## Help", "", "- none", ""].join("\n");
const PLAN = "notes/plan.md", MOVED = "archive/plan.md", TEXT = `${lines(12, "the plan").join("\n")}\n`, edited = text => text.replace("Line 3 of the plan.", "Line 3, as Bob wrote it.");

async function teamOf(t, files, names = ["alice", "bob", "carol"]) {
  const team = await createTeam(t, { devices: names, files: { "README.md": "init\n", "archive/README.md": "Old pages.\n", ...files } });
  await team.run(names);
  const { lab } = team;
  return {
    team, ...Object.fromEntries(team.devices.map(device => [device.name, device])), text: p => lab.remoteText(p),
    pages: () => lab.remotePaths().filter(p => /^(?:notes|archive|reports)\//.test(p) && p !== "archive/README.md").sort(),
    records: () => lab.remotePaths().filter(p => p.includes("/conflicts/")).map(p => JSON.parse(lab.remoteText(p))),
    rename(device, from, to) { device.rename(from, to); device.engine.noteRenames([[from, to]]); },
    async meet(...order) { await team.run(order); await team.converged(); },
  };
}

test("an edit of a page that somebody else deleted never lands in another member's page of the same template: the page stays and is asked about", async t => {
  const ALICE = "reports/alice.md", BOB = "reports/bob.md", own = report("bob", "Bob's own work"), { alice, bob, carol, text, records, meet } = await teamOf(t, { [ALICE]: report("alice", "review") });
  bob.edit(ALICE, page => page.replace("- review", "- review\n- written on the laptop only"));
  alice.remove(ALICE);
  carol.write(BOB, own);
  await meet("alice", "carol", "bob");
  assert.equal(text(BOB), own);
  assert.match(text(ALICE), /written on the laptop only/);
  assert.deepEqual(records().map(({ path, kind, deletedBy }) => [path, kind, deletedBy]), [[ALICE, "deleted", "theirs"]]);
});

test("two untouched pages of one template are two pages, also when one goes and the other comes at the same time", async t => {
  const ONE = "reports/one.md", TWO = "reports/two.md", page = report("team", ""), { alice, bob, carol, text, records, meet } = await teamOf(t, { [ONE]: page });
  bob.edit(ONE, text => text.replace("- none", "- Bob's question"));
  alice.remove(ONE);
  carol.write(TWO, page);
  await meet("alice", "carol", "bob");
  assert.deepEqual([text(TWO), /Bob's question/.test(text(ONE)), records().length], [page, true, 1]);
});

for (const [who, first, second] of [["the one who moved it", "bob", "alice"], ["the one who wrote in it", "alice", "bob"]]) {
  test(`an edit goes with the page that somebody moved, however much is written there later, and leaves a new page of that name alone (${who} syncs last)`, async t => {
    const { team, alice, carol, bob, text, pages, records, rename, meet } = await teamOf(t, { [PLAN]: TEXT }), more = `\n${lines(60, "the conclusions").join("\n")}\n`;
    rename(alice, PLAN, MOVED);
    if (first === "alice") await team.run(["alice"]);
    else { alice.git("add", "-A"); alice.git("commit", "-q", "-m", "moved"); }
    alice.edit(MOVED, page => page + more);
    carol.write("reports/plan.md", TEXT.replace("Line 1 ", "Carol's line "));
    bob.edit(PLAN, edited);
    await meet("carol", first, second);
    assert.equal(text(MOVED), edited(TEXT) + more);
    assert.equal(text("reports/plan.md"), TEXT.replace("Line 1 ", "Carol's line "));
    assert.deepEqual([pages(), records()], [[MOVED, "reports/plan.md"], []]);
  });
}

test("a page that was moved and rewritten in one go is followed on every device when Obsidian moved it; when another program did, the edited page stays and is asked about", async t => {
  const rewritten = `${lines(40, "a new text").join("\n")}\nLine 3 of the plan.\n`, inObsidian = await teamOf(t, { [PLAN]: TEXT }), elsewhere = await teamOf(t, { [PLAN]: TEXT });
  for (const [{ alice, bob, meet }, move] of [[inObsidian, inObsidian.rename], [elsewhere, (device, from, to) => device.rename(from, to)]]) {
    move(alice, PLAN, MOVED);
    alice.write(MOVED, `${TEXT}${rewritten}`);
    bob.edit(PLAN, edited);
    await meet("alice", "bob");
  }
  assert.deepEqual([inObsidian.pages(), inObsidian.text(MOVED), inObsidian.records()], [[MOVED], `${edited(TEXT)}${rewritten}`, []]);
  assert.deepEqual([elsewhere.pages(), elsewhere.text(MOVED), elsewhere.text(PLAN)], [[MOVED, PLAN], `${TEXT}${rewritten}`, edited(TEXT)]);
  assert.deepEqual(elsewhere.records().map(({ path, kind, deletedBy }) => [path, kind, deletedBy]), [[PLAN, "deleted", "theirs"]]);
});

for (const [what, change] of [["", page => page], [" and rewrote", page => page.replace("Line 9 ", "Line nine ")]]) {
  test(`a page that a member moved${what} while offline is not the one that the team has begun under its name since: an edit of the new page stays there`, async t => {
    const OLD = "archive/plan of November.md", { team, alice, bob, carol, text, records, rename, meet } = await teamOf(t, { [PLAN]: TEXT }), next = `${lines(12, "the next plan").join("\n")}\n`;
    rename(alice, PLAN, OLD);
    await team.run(["alice"]);
    alice.write(PLAN, next);
    await team.run(["alice", "carol"]);
    rename(bob, PLAN, MOVED);
    bob.edit(MOVED, change);
    alice.edit(PLAN, page => page.replace("Line 9 ", "Line nine "));
    carol.edit(PLAN, page => page.replace("Line 3 ", "Line three "));
    await meet("alice", "bob", "carol");
    assert.deepEqual([text(PLAN), text(MOVED)], [next.replace("Line 9 ", "Line nine ").replace("Line 3 ", "Line three "), change(TEXT)]);
    assert.deepEqual(records().map(({ kind, base }) => [kind, base]), [["special", PLAN]]);
  });
}

test("a page that two members deleted, each of whom began the next one under its name, is no question to somebody who writes in one of the new ones", async t => {
  const { team, alice, bob, carol, text, pages, records, meet } = await teamOf(t, { [PLAN]: TEXT }), next = who => `${lines(12, `the next plan by ${who}`).join("\n\n")}\n`;
  for (const device of [alice, carol]) {
    device.remove(PLAN);
    if (device === alice) await team.run(["alice"]); else { device.git("add", "-A"); device.git("commit", "-q", "-m", "by hand"); }
    device.write(PLAN, next(device.name));
    if (device === alice) await team.run(["alice", "bob"]);
  }
  bob.edit(PLAN, page => page.replace("Line 3 of the next plan by alice.", "Line 3, as Bob wrote it."));
  await meet("carol", "bob");
  assert.deepEqual([pages(), records().filter(({ kind }) => kind === "deleted")], [[PLAN], []]);
  for (const line of ["Line 3, as Bob wrote it.", "Line 5 of the next plan by alice.", "Line 5 of the next plan by carol."]) assert.ok(text(PLAN).includes(line), line);
});

test("an edit follows a page through two moves, and the page that took the old name keeps its own text", async t => {
  const { team, alice, bob, text, pages, records, rename, meet } = await teamOf(t, { [PLAN]: TEXT }), next = report("alice", "the next plan");
  rename(alice, PLAN, "notes/plan of December.md");
  await team.run(["alice"]);
  alice.write(PLAN, next);
  await team.run(["alice"]);
  rename(alice, "notes/plan of December.md", "archive/plan of December.md");
  await team.run(["alice"]);
  bob.edit(PLAN, edited);
  await meet("bob");
  assert.deepEqual([pages(), text(PLAN), text("archive/plan of December.md"), records()], [["archive/plan of December.md", PLAN], next, edited(TEXT), []]);
});

test("a page that is renamed and replaced by the next one under its name within one commit takes the edit along, as the device saw it", async t => {
  const { alice, bob, text, pages, records, rename, meet } = await teamOf(t, { [PLAN]: TEXT }), next = report("alice", "the next plan");
  rename(alice, PLAN, "notes/draft.md");
  rename(alice, "notes/draft.md", MOVED);
  alice.edit(MOVED, page => `${page}Closed.\n`);
  alice.write(PLAN, next);
  bob.edit(PLAN, edited);
  await meet("bob", "alice");
  assert.deepEqual([pages(), text(PLAN), text(MOVED), records()], [[MOVED, PLAN], next, `${edited(TEXT)}Closed.\n`, []]);
});

test("a rename that was over before the page came is no news about it", async t => {
  const { team, alice, bob, text, pages, records, rename, meet } = await teamOf(t, { [PLAN]: TEXT }), second = `${lines(12, "another page").join("\n")}\n`;
  rename(alice, PLAN, MOVED);
  await team.run(["alice"]);
  alice.write(PLAN, second);
  await team.run(["alice", "bob"]);
  alice.remove(PLAN);
  alice.remove(MOVED);
  await team.run(["alice"]);
  alice.write(MOVED, "A new page at the place of the first move.\n");
  bob.edit(PLAN, page => page.replace("Line 3 of another page.", "Line 3, as Bob wrote it."));
  await meet("bob", "alice");
  assert.deepEqual([pages(), text(MOVED)], [[MOVED, PLAN], "A new page at the place of the first move.\n"]);
  assert.match(text(PLAN), /Line 3, as Bob wrote it/);
  assert.deepEqual(records().map(({ path, kind }) => [path, kind]), [[PLAN, "deleted"]]);
});

test("a rename that Obsidian reported counts for the commit that carried it out, and for no later page of those names", async t => {
  const { team, alice, bob, text, records, rename, meet } = await teamOf(t, { [PLAN]: TEXT }), second = `${lines(12, "the second page").join("\n")}\n`;
  rename(alice, PLAN, MOVED);
  await team.run(["alice"]);
  alice.remove(MOVED);
  alice.write(PLAN, second);
  await team.run(["alice", "bob"]);
  alice.edit(PLAN, page => page.replace("Line 9 ", "Line nine "));
  alice.write(MOVED, "A new page.\n");
  bob.edit(PLAN, page => page.replace("Line 3 ", "Line three "));
  await meet("bob", "alice");
  assert.deepEqual([text(PLAN), text(MOVED), records()], [second.replace("Line 9 ", "Line nine ").replace("Line 3 ", "Line three "), "A new page.\n", []]);
});

test("two pages that two members moved to one place keep both texts and the edits of both", async t => {
  const ONE = "notes/one.md", TWO = "notes/two.md", PLACE = "archive/both.md", other = `${lines(12, "the second page").join("\n")}\n`;
  const { team, lab = team.lab, alice, bob, rename, meet } = await teamOf(t, { [ONE]: TEXT, [TWO]: other });
  rename(alice, ONE, PLACE);
  alice.edit(TWO, page => page.replace("Line 5 of the second page.", "Line 5, as Alice wrote it."));
  rename(bob, TWO, PLACE);
  bob.edit(ONE, edited);
  await meet("alice", "bob");
  const all = lab.remotePaths().filter(p => p.endsWith(".md")).map(p => lab.remoteText(p)).join("\n");
  for (const line of ["Line 3, as Bob wrote it.", "Line 5, as Alice wrote it.", "Line 1 of the plan.", "Line 1 of the second page."]) assert.ok(all.includes(line), line);
});

test("a folder that moves with several equal pages takes an edit to the right one", async t => {
  const { team, alice, bob, text, pages, records, meet } = await teamOf(t, { "notes/a/index.md": TEXT, "notes/b/index.md": TEXT, "notes/b/plan.md": "b\n" });
  alice.disk.outside.mkdir("archive");
  alice.rename("notes/a", "archive/a");
  alice.rename("notes/b", "archive/b");
  await team.run(["alice"]);
  bob.edit("notes/b/index.md", edited);
  await meet("bob");
  assert.deepEqual(pages(), ["archive/a/index.md", "archive/b/index.md", "archive/b/plan.md"]);
  assert.deepEqual([text("archive/a/index.md"), text("archive/b/index.md"), records()], [TEXT, edited(TEXT), []]);
});

test("a name that changes only in letter case is the same page on Mac and Windows, also when its text changed with it", async t => {
  const { team, alice, bob, text, pages, records, meet } = await teamOf(t, { [PLAN]: TEXT });
  alice.git("mv", PLAN, "notes/Plan.md");
  alice.write("notes/Plan.md", `${TEXT}${lines(30, "Alice").join("\n")}\n`);
  await team.run(["alice"]);
  bob.edit(PLAN, edited);
  await meet("bob");
  assert.deepEqual([pages(), text("notes/Plan.md"), records()], [["notes/Plan.md"], `${edited(TEXT)}${lines(30, "Alice").join("\n")}\n`, []]);
});

for (const [who, order] of [["the one who changed the old page", ["alice", "bob"]], ["the one who wrote the new page", ["bob", "alice"]]]) {
  test(`a new page under the name of a deleted one is another page: what somebody else moved or wrote in the old one stays beside it and is asked about (${who} syncs last)`, async t => {
    const WEEK = "notes/weekly.md", CARRIED = "archive/plan of last week.md", ON_LAPTOP = page => page.replace("- none", "- written on the laptop");
    const { team, alice, bob, text, pages, records, rename, meet } = await teamOf(t, { [WEEK]: report("alice", "last week"), [PLAN]: TEXT }), next = report("alice", "this week"), plan = `${lines(20, "the next plan").join("\n")}\n`;
    const start = async () => { for (const p of [WEEK, PLAN]) alice.remove(p); await commit(alice); alice.write(WEEK, next); alice.write(PLAN, plan); await commit(alice); };
    const commit = async device => { if (order[0] === "alice") await team.run([device.name]); else { device.git("add", "-A"); device.git("commit", "-q", "-m", "by hand"); } };
    await start();
    bob.edit(WEEK, ON_LAPTOP);
    rename(bob, PLAN, CARRIED);
    await meet(...order);
    const beside = pages().find(p => p.startsWith("notes/weekly (conflict bob "));
    assert.deepEqual(pages(), [CARRIED, PLAN, beside, WEEK].sort());
    assert.deepEqual([text(WEEK), text(PLAN), text(CARRIED), text(beside)], [next, plan, TEXT, ON_LAPTOP(report("alice", "last week"))]);
    const deletedBy = order[1] === "bob" ? "theirs" : "ours";
    assert.deepEqual(records().map(record => [record.path, record.kind, record.deletedBy, record[`${deletedBy}Login`]]).sort(), [[CARRIED, "deleted", deletedBy, "alice"], [beside, "deleted", deletedBy, "alice"]].sort());
  });
}

test("a name that got its next page twice keeps the last one, and what two others wrote in the two earlier pages stays beside it, each in a page of its own", async t => {
  const [second, third] = ["the second page", "the third page"].map(what => `${lines(12, what).join("\n")}\n`), CAROL = page => page.replace("Line 4 of the second page.", "Line 4, as Carol wrote it.");
  const { team, alice, bob, carol, text, pages, records, meet } = await teamOf(t, { [PLAN]: TEXT });
  bob.edit(PLAN, edited);
  for (const [next, readers] of [[second, ["carol"]], [third, []]]) {
    alice.remove(PLAN);
    await team.run(["alice"]);
    alice.write(PLAN, next);
    await team.run(["alice", ...readers]);
    if (readers.length) carol.edit(PLAN, CAROL);
  }
  await meet("carol", "bob");
  const beside = who => pages().find(p => p.includes(`(conflict ${who} `));
  assert.deepEqual([pages().length, text(PLAN), text(beside("bob")), text(beside("carol"))], [3, third, edited(TEXT), CAROL(second)]);
  assert.deepEqual(records().map(({ path, kind }) => [path, kind]).sort(), [[beside("bob"), "deleted"], [beside("carol"), "deleted"]].sort());
});

test("the question about a deleted page names the one who deleted it, not the one who wrote the next page of that name", async t => {
  const { team, alice, bob, carol, text, records, meet } = await teamOf(t, { [PLAN]: TEXT });
  carol.remove(PLAN);
  await team.run(["carol", "alice"]);
  alice.write(PLAN, "The next plan.\n");
  await team.run(["alice"]);
  bob.edit(PLAN, edited);
  await meet("bob");
  assert.equal(text(PLAN), "The next plan.\n");
  assert.deepEqual(records().map(({ kind, oursLogin, theirsLogin }) => [kind, oursLogin, theirsLogin]), [["deleted", "bob", "carol"]]);
});

test("a page that was deleted by mistake and put back unchanged is the same page: an edit made meanwhile goes into it", async t => {
  const { team, alice, bob, text, pages, records, meet } = await teamOf(t, { [PLAN]: TEXT });
  alice.edit(PLAN, page => page.replace("Line 9 ", "Line nine "));
  await team.run(["alice"]);
  alice.remove(PLAN);
  await team.run(["alice"]);
  alice.write(PLAN, TEXT.replace("Line 9 ", "Line nine "));
  await team.run(["alice"]);
  bob.edit(PLAN, edited);
  await meet("bob");
  assert.deepEqual([pages(), text(PLAN), records()], [[PLAN], edited(TEXT).replace("Line 9 ", "Line nine "), []]);
});

test("a page that a merge kept although somebody had deleted it is still the same page for the next edit", async t => {
  const { alice, bob, carol, text, pages, records, meet, team } = await teamOf(t, { [PLAN]: TEXT });
  carol.remove(PLAN);
  alice.edit(PLAN, page => page.replace("Line 9 ", "Line nine "));
  await team.run(["carol", "alice"]);
  bob.edit(PLAN, edited);
  await meet("bob");
  assert.deepEqual([pages(), text(PLAN), records().length], [[PLAN], edited(TEXT).replace("Line 9 ", "Line nine "), 1]);
});

test("a page that both deleted leaves the next page of its name alone, without a question", async t => {
  const { team, alice, bob, text, pages, records, meet } = await teamOf(t, { [PLAN]: TEXT });
  alice.remove(PLAN);
  await team.run(["alice"]);
  alice.write(PLAN, "The next plan.\n");
  await team.run(["alice"]);
  bob.remove(PLAN);
  await meet("bob");
  assert.deepEqual([pages(), text(PLAN), records()], [[PLAN], "The next plan.\n", []]);
});

test("two new pages under the name of a page that both deleted meet as two new pages: what only one of them took over from the old page is not taken for deleted", async t => {
  const STANDING = "A standing item of every week.", page = (done, ...standing) => ["# Weekly", ...standing, "## Help", "- none", "## Next", "- open", "## Done", `- ${done}`, ""].join("\n\n");
  const { team, alice, bob, text, pages, records, meet } = await teamOf(t, { [PLAN]: page("last week's item", STANDING) });
  for (const [device, next] of [[alice, page("Alice's item", STANDING)], [bob, page("Bob's item")]]) {
    device.remove(PLAN);
    if (device === alice) await team.run(["alice"]); else { device.git("add", "-A"); device.git("commit", "-q", "-m", "by hand"); }
    device.write(PLAN, next);
    if (device === alice) await team.run(["alice"]);
  }
  await meet("bob");
  const all = [text(PLAN), ...records().map(({ ours, theirs }) => `${ours}\n${theirs}`)].join("\n");
  assert.deepEqual([pages(), [STANDING, "Alice's item", "Bob's item"].filter(line => !all.includes(line))], [[PLAN], []]);
});

test("the next page of a name may be spelled with another letter case: the old page stays beside it and every device goes on syncing", async t => {
  const NEXT = "notes/Plan.md", { team, alice, bob, text, pages, records, meet } = await teamOf(t, { [PLAN]: TEXT });
  alice.remove(PLAN);
  await team.run(["alice"]);
  alice.write(NEXT, "The next plan.\n");
  await team.run(["alice"]);
  bob.edit(PLAN, edited);
  await meet("bob");
  const beside = pages().find(p => p.includes("(conflict bob "));
  assert.deepEqual([pages(), text(NEXT), text(beside), records().map(({ path, kind }) => [path, kind])], [[NEXT, beside].sort(), "The next plan.\n", edited(TEXT), [[beside, "deleted"]]]);
});

for (const [what, away] of [["deleted", null], ["archived", "archive/plan of last week.md"]]) for (const last of ["alice", "bob"]) {
  test(`a page that one member gives another letter case while somebody else has ${what} it and begun the next one of its name stops no device, and both pages stay (${last} syncs last)`, async t => {
    const NEXT = "The next plan.\n", { team, alice, bob, text, pages, records, rename, meet } = await teamOf(t, { [PLAN]: TEXT }), url = alice.git("config", "remote.origin.url").trim();
    for (const device of [alice, bob]) device.git("config", "remote.origin.url", "/nowhere/at/all");
    if (away) rename(alice, PLAN, away); else alice.remove(PLAN);
    await alice.sync("change");
    alice.write(PLAN, NEXT);
    await alice.sync("change");
    for (const [from, to] of [[PLAN, "notes/plan draft.md"], ["notes/plan draft.md", "notes/Plan.md"]]) { rename(bob, from, to); await bob.sync("change"); }
    bob.edit("notes/Plan.md", edited);
    for (const device of [alice, bob]) device.git("config", "remote.origin.url", url);
    await meet(...(last === "bob" ? ["alice", "bob"] : ["bob", "alice"]));
    const old = away || pages().find(p => p.startsWith("notes/plan (conflict bob "));
    assert.deepEqual([pages(), text(PLAN), text(old)], [[old, PLAN].sort(), NEXT, edited(TEXT)]);
    assert.deepEqual(records().map(({ path, kind }) => [path, kind]), away ? [] : [[old, "deleted"]]);
  });
}

test("two members who each gave the old page another letter case while a third began the next one of its name both keep their text, and all devices go on", async t => {
  const NEXT = "The next plan.\n", { team, alice, bob, carol, text, pages, rename, meet } = await teamOf(t, { [PLAN]: TEXT }), url = alice.git("config", "remote.origin.url").trim(), words = { alice: "Line 9, as Alice wrote it.", bob: "Line 3, as Bob wrote it." };
  for (const [device, name, line] of [[alice, "notes/PLAN.md", 9], [bob, "notes/Plan.md", 3]]) {
    device.git("config", "remote.origin.url", "/nowhere/at/all");
    for (const [from, to] of [[PLAN, "notes/plan draft.md"], ["notes/plan draft.md", name]]) { rename(device, from, to); await device.sync("change"); }
    device.edit(name, page => page.replace(`Line ${line} of the plan.`, words[device.name]));
    await device.sync("change");
    device.git("config", "remote.origin.url", url);
  }
  carol.remove(PLAN);
  await carol.sync();
  carol.write(PLAN, NEXT);
  await meet("carol", "alice", "bob");
  assert.equal(text(PLAN), NEXT);
  for (const line of Object.values(words)) assert.ok(pages().some(p => p !== PLAN && text(p).includes(line)), line);
  assert.deepEqual(team.devices.map(device => device.status().state), ["synced", "synced", "synced"]);
});

for (const [what, before, after] of [["was renamed", "archive/plan old.md", (text, old) => assert.equal(text(old), edited(TEXT))], ["was deleted", null, (text, old, records) => assert.deepEqual([text(PLAN), records().map(({ path, kind }) => [path, kind])], [edited(TEXT), [[PLAN, "deleted"]]])]]) {
  test(`an edit goes with the page it was made in and never into the next page of that name, also when the page ${what}, another took its name and got a new one, all in one commit`, async t => {
    const DRAFT = "notes/draft.md", FINAL = "notes/final.md", draft = `${lines(12, "the draft").join("\n")}\n`, { alice, bob, text, records, rename, meet } = await teamOf(t, { [PLAN]: TEXT, [DRAFT]: draft });
    if (before) rename(alice, PLAN, before); else alice.remove(PLAN);
    rename(alice, DRAFT, PLAN);
    rename(alice, PLAN, FINAL);
    alice.edit(FINAL, page => `${page}Ready.\n`);
    bob.edit(PLAN, edited);
    bob.edit(DRAFT, page => page.replace("Line 5 of the draft.", "Line 5, as Bob wrote it."));
    await meet("bob", "alice");
    assert.equal(text(FINAL), `${draft.replace("Line 5 of the draft.", "Line 5, as Bob wrote it.")}Ready.\n`);
    after(text, before, records);
  });
}

test("another device tells by the unchanged text which page took the name of one that was renamed or deleted in the same commit", async t => {
  const DRAFT = "notes/draft.md", OLD = "archive/plan old.md", ONE = "notes/one.md", TWO = "notes/two.md", FIVE = page => page.replace("Line 5 ", "Line five "), text12 = what => `${lines(12, what).join("\n")}\n`;
  const files = { [PLAN]: TEXT, [DRAFT]: text12("the draft"), [ONE]: text12("page one"), [TWO]: text12("page two") }, { alice, bob, text, pages, records, rename, meet } = await teamOf(t, files);
  rename(alice, PLAN, OLD);
  rename(alice, DRAFT, PLAN);
  alice.remove(ONE);
  rename(alice, TWO, ONE);
  for (const p of [PLAN, ONE]) bob.edit(p, FIVE);
  await meet("alice", "bob");
  const beside = pages().find(p => p.startsWith("notes/one (conflict bob "));
  assert.deepEqual(pages(), [OLD, PLAN, beside, ONE].sort());
  assert.deepEqual([OLD, PLAN, beside, ONE].map(text), [FIVE(TEXT), files[DRAFT], FIVE(files[ONE]), files[TWO]]);
  assert.deepEqual(records().map(({ path, kind, deletedBy, base }) => [path, kind, deletedBy, base]), [[beside, "deleted", "theirs", ONE]], "the card names the page that was deleted");
});

test("a page that takes the name of another one within one commit takes no edit of that one", async t => {
  const DRAFT = "notes/draft.md", draft = `${lines(12, "the draft").join("\n")}\n`, { alice, bob, text, pages, records, rename, meet } = await teamOf(t, { [PLAN]: TEXT, [DRAFT]: draft });
  alice.remove(PLAN);
  rename(alice, DRAFT, PLAN);
  bob.edit(PLAN, edited);
  await meet("bob", "alice");
  const beside = pages().find(p => p.includes("(conflict bob "));
  assert.deepEqual([pages(), text(PLAN), text(beside)], [[beside, PLAN].sort(), draft, edited(TEXT)]);
  assert.deepEqual(records().map(({ path, kind, deletedBy, base }) => [path, kind, deletedBy, base]), [[beside, "deleted", "ours", PLAN]]);
});

test("a page that one member moved and another deleted stays at its new place with one question", async t => {
  const { team, alice, bob, text, pages, records, rename, meet } = await teamOf(t, { [PLAN]: TEXT });
  rename(alice, PLAN, MOVED);
  await team.run(["alice"]);
  bob.remove(PLAN);
  await meet("bob");
  assert.deepEqual([pages(), text(MOVED)], [[MOVED], TEXT]);
  assert.deepEqual(records().map(({ path, kind, deletedBy, base }) => [path, kind, deletedBy, base]), [[MOVED, "deleted", "ours", ""]]);
});

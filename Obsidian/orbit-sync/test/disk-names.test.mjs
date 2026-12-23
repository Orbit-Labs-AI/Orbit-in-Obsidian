import assert from "node:assert/strict";
import test from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const host = new Proxy({ Platform: { isDesktopApp: true } }, { get: (known, key) => (key in known ? known[key] : class {}) });
const { noteRename } = loader.createSandbox(host).source("orbit-sync/src/plugin.js").prototype;
const textOf = name => `${Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of ${name}.`).join("\n")}\n`;
const WEEK = textOf("the week"), PLAN = textOf("the plan"), REPORT = textOf("the report");
const FILES = { "README.md": "init\n", "Notes/Weekly.md": WEEK, "Notes/Plan.md": PLAN, "Notes/Old Ones/Report.md": REPORT, "Notes/Élan.md": "Verve.\n" };
const BUSY = () => { throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); };

async function teamOf(t, files = FILES) {
  const team = await createTeam(t, { devices: ["alice", "bob"], files }), { lab } = team, [alice, bob] = team.devices;
  await team.run(["alice", "bob"]);
  const pagesOn = device => device.paths().filter(path => path !== "README.md").sort(), listed = (device = alice) => device.status().skipped.map(({ path }) => path);
  const start = lab.tip(), sent = () => lab.git(lab.remote, "-c", "core.quotepath=off", "log", "--reverse", "--no-merges", "--format=%x01", "-M", "--name-status", `${start}..${lab.tip()}`, "--").split("\x01").slice(1).map(part => part.split("\n").filter(Boolean).map(line => line.replaceAll("\t", " > ")).sort());
  return { team, lab, alice, bob, sent, listed, pagesOn, pages: () => lab.remotePaths().filter(path => path !== "README.md").sort(), meet: async (...order) => { await team.run(order); await team.converged(); } };
}

function renameInObsidian(device, from, to) {
  const inside = device.paths().filter(path => path.startsWith(`${from}/`));
  device.disk.outside.rename(from, to);
  noteRename.call(device, inside.length ? { path: to, children: [] } : { path: to }, from);
  for (const path of inside) noteRename.call(device, { path: to + path.slice(from.length) }, path);
  for (const path of inside.length ? inside : [from]) device.engine.touch(to + path.slice(from.length));
}

for (const [how, act] of [
  ["while Obsidian is closed", (device, from, to) => { device.disk.outside.rename(from, to); device.restart(); }],
  ["while Obsidian runs", (device, from, to) => device.rename(from, to)],
]) {
  for (const [what, from, to, names] of [
    ["a page", "Notes/Weekly.md", "Notes/weekly.md", ["R100 > Notes/Weekly.md > Notes/weekly.md"]],
    ["a page with a letter that Git does not fold", "Notes/Élan.md", "Notes/élan.md", ["R100 > Notes/Élan.md > Notes/élan.md"]],
    ["a folder within a folder", "Notes/Old Ones", "Notes/old ones", ["R100 > Notes/Old Ones/Report.md > Notes/old ones/Report.md"]],
    ["a folder with all that is in it", "Notes", "notes", ["R100 > Notes/Old Ones/Report.md > notes/Old Ones/Report.md", "R100 > Notes/Plan.md > notes/Plan.md", "R100 > Notes/Weekly.md > notes/Weekly.md", "R100 > Notes/Élan.md > notes/Élan.md"]],
  ]) {
    test(`the team gets the new letter case that Finder or another program gave ${what} ${how}`, async t => {
      const { alice, bob, sent, pages, pagesOn, listed, meet } = await teamOf(t);
      act(alice, from, to);
      await meet("alice", "bob");
      assert.deepEqual([sent(), pagesOn(bob), pagesOn(alice), listed()], [[names], pages(), pages(), []]);
    });
  }
}

for (const [what, from, to] of [["a page", "Notes/Weekly.md", "Notes/weekly.md"], ["a folder", "Notes", "notes"]]) {
  test(`a colleague's edit follows when Finder gives ${what} a new letter case and Obsidian reports the old names as deleted and the new ones as begun`, async t => {
    const { lab, alice, bob, pages, pagesOn, meet } = await teamOf(t), files = pagesOn(alice).filter(path => path.startsWith(from)), now = path => to + path.slice(from.length);
    alice.disk.outside.rename(from, to);
    for (const path of files) { alice.engine.noteDeletion(path); alice.engine.touch(path); alice.engine.touch(now(path)); }
    bob.edit("Notes/Weekly.md", text => text.replace("Line 2 of", "Bob's line 2 of"));
    await meet("bob", "alice", "bob");
    assert.deepEqual([pages(), pagesOn(alice), lab.remoteText(now("Notes/Weekly.md"))], [pagesOn(bob), pagesOn(bob), WEEK.replace("Line 2 of", "Bob's line 2 of")]);
    assert.deepEqual([pages().length, files.map(now).every(path => pages().includes(path))], [4, true]);
  });

  test(`a device whose disk still shows an earlier letter case of ${what} takes the team's, and sends nothing back`, async t => {
    const { lab, alice, bob, pages, pagesOn, listed, meet } = await teamOf(t);
    alice.rename(from, to);
    await meet("alice", "bob");
    const tip = lab.tip();
    bob.disk.outside.rename(to, from);
    bob.restart();
    await meet("bob", "alice");
    assert.deepEqual([lab.tip() === tip, pagesOn(bob), listed(bob)], [true, pages(), []]);
  });
}

for (const [what, from, to] of [["a page", "Notes/Weekly.md", "Notes/weekly.md"], ["a folder", "Notes", "notes"], ["a folder within a folder", "Notes/Old Ones", "Notes/old ones"]]) {
  for (const [how, ways] of [["", []], [", by way of another name", ["Notes 2"]]]) {
    for (const who of ["alice", "bob"]) {
      test(`${what} gets an earlier letter case again on every device when ${who} renames it in Obsidian${how}, which reports the folder and each file in it`, async t => {
        const { team, alice, pages, pagesOn, meet } = await teamOf(t), before = pages();
        renameInObsidian(alice, from, to);
        await meet("alice", "bob");
        const steps = [to, ...ways, from];
        for (const [i, name] of steps.slice(1).entries()) renameInObsidian(team.device(who), steps[i], name);
        await meet(who, "alice", "bob");
        assert.deepEqual([pages(), ...team.devices.map(pagesOn)], [before, before, before]);
      });
    }
  }
}

test("a folder gets an earlier letter case again when a member renames it in Obsidian while a colleague's edit and new page in it wait to be pulled, and keeps both members' text", async t => {
  const { lab, alice, bob, pages, pagesOn, meet } = await teamOf(t), expected = [...pages(), "Notes/New.md"].sort();
  renameInObsidian(alice, "Notes", "notes");
  await meet("alice", "bob");
  alice.edit("notes/Weekly.md", text => text.replace("Line 2 of", "Alice's line 2 of"));
  alice.write("notes/New.md", textOf("the new page"));
  await alice.sync();
  renameInObsidian(bob, "notes", "Notes");
  bob.edit("Notes/Weekly.md", text => text.replace("Line 9 of", "Bob's line 9 of"));
  await meet("bob", "alice", "bob");
  assert.deepEqual([pages(), pagesOn(alice), pagesOn(bob)], [expected, expected, expected]);
  assert.equal(lab.remoteText("Notes/Weekly.md"), WEEK.replace("Line 2 of", "Alice's line 2 of").replace("Line 9 of", "Bob's line 9 of"));
});

test("a page that a member renames in a folder with an earlier letter case on the disk leaves the folder to the team's", async t => {
  const { alice, bob, pages, pagesOn, meet } = await teamOf(t);
  renameInObsidian(alice, "Notes", "notes");
  await meet("alice", "bob");
  bob.disk.outside.rename("notes", "Notes");
  bob.restart();
  renameInObsidian(bob, "Notes/Weekly.md", "Notes/Week 51.md");
  await meet("bob", "alice");
  const expected = ["notes/Old Ones/Report.md", "notes/Plan.md", "notes/Week 51.md", "notes/Élan.md"];
  assert.deepEqual([pages(), pagesOn(alice), pagesOn(bob)], [expected, expected, expected]);
});

test("the first look of a device takes over the team's letter case of a folder, for an older build in the team can stop at a new one, and sends that of a page", async t => {
  const { lab, alice, bob, sent, pages, pagesOn, listed, meet } = await teamOf(t);
  alice.disk.outside.rename("Notes/Old Ones", "Notes/old ones");
  alice.disk.outside.rename("Notes/Weekly.md", "Notes/weekly.md");
  alice.disk.outside.remove(".git/orbit-sync/disk-names.json");
  alice.restart();
  await meet("alice", "bob");
  assert.deepEqual([sent(), pagesOn(alice), pagesOn(bob), listed()], [[["R100 > Notes/Weekly.md > Notes/weekly.md"]], pages(), pages(), []]);
  alice.disk.outside.rename("Notes/Old Ones", "Notes/old ones");
  alice.restart();
  await meet("alice", "bob");
  assert.equal(lab.remoteText("Notes/old ones/Report.md"), REPORT);
});

test("a pull that brings the first page of a folder gives an empty folder of that name the team's letter case, and sends nothing back", async t => {
  const { lab, alice, bob, pages, pagesOn, meet } = await teamOf(t);
  bob.disk.outside.mkdir("ideas/first ones");
  alice.write("Ideas/First Ones/Idea.md", "An idea.\n");
  await meet("alice", "bob");
  const tip = lab.tip();
  bob.edit("Ideas/First Ones/Idea.md", text => `${text}Bob likes it.\n`);
  bob.restart();
  await meet("bob", "alice");
  assert.deepEqual([lab.git(lab.remote, "log", "--format=", "--name-status", `${tip}..${lab.tip()}`).trim(), pagesOn(bob)], ["M\tIdeas/First Ones/Idea.md", pages()]);
});

for (const [what, prepare, there] of [
  ["a folder that was empty here", async ({ alice, bob }) => { bob.disk.outside.mkdir("ideas"); alice.write("Ideas/Idea.md", "An idea.\n"); }, "Ideas"],
  ["a folder that the team respelled", async ({ alice }) => { alice.rename("Notes", "NOTES"); }, "NOTES"],
]) {
  test(`a letter case that another program keeps from ${what} is named in the status, never sent back, and put right once the program is done, also after a restart`, async t => {
    const at = await teamOf(t), { team, lab, alice, bob, pages, pagesOn, listed, meet } = at, isPlace = path => path.toLowerCase() === there.toLowerCase();
    let isOpen = true;
    const hold = () => bob.faults.before("rename", { times: Infinity }, entry => { if (isOpen && isPlace(entry.path)) BUSY(); });
    hold();
    await prepare(at);
    await team.run(["alice", "bob"]);
    const tip = lab.tip();
    bob.restart();
    hold();
    await team.run(["bob", "alice", "bob"]);
    assert.deepEqual([lab.tip() === tip, listed(bob), pagesOn(bob).some(path => path.startsWith(`${there}/`))], [true, [there], false]);
    isOpen = false;
    bob.edit("README.md", text => `${text}More.\n`);
    await meet("bob", "alice");
    assert.deepEqual([listed(bob), pagesOn(bob), pagesOn(alice)], [[], pages(), pages()]);
  });
}

test("a page that takes the name of another one in other letters, while that one moves away, keeps its text and gets its letter case with the team", async t => {
  const { alice, bob, lab, pages, pagesOn, meet } = await teamOf(t);
  alice.engine.noteRenames([["Notes/Weekly.md", "Notes/Week 50.md"], ["Notes/Plan.md", "Notes/weekly.md"]]);
  alice.rename("Notes/Weekly.md", "Notes/Week 50.md");
  alice.rename("Notes/Plan.md", "Notes/weekly.md");
  await alice.sync();
  await meet("alice", "bob");
  assert.deepEqual([pagesOn(alice), pagesOn(bob), lab.remoteText("Notes/weekly.md"), lab.remoteText("Notes/Week 50.md")], [pages(), pages(), PLAN, WEEK]);
});

test("a folder that holds files of the team's settings keeps its letter case for the team, and the status names it", async t => {
  const { lab, alice, listed, team } = await teamOf(t, { "README.md": "init\n", "Tools/obsidian/access.json": "{}\n", "Tools/script.md": "A script.\n", "Collaboration/store.json": "{\"layout\":2}\n" }), tip = lab.tip();
  alice.disk.outside.rename("Tools", "tools");
  alice.disk.outside.rename("Collaboration", "collaboration");
  alice.restart();
  await team.run(["alice", "alice"]);
  assert.deepEqual([lab.tip() === tip, listed()], [true, ["tools/"]]);
});

test("two devices never send a letter case back and forth: over twenty rounds of names given in Finder, closed or running, each member's spelling goes out once at most, and both end with the same names", async t => {
  const { team, lab, alice, bob, pages, pagesOn, listed } = await teamOf(t), spellings = ["Notes", "notes", "NOTES", "nOTES", "NOtes"], start = lab.tip();
  const nameOn = device => device.disk.paths().find(path => /^notes\//i.test(path)).split("/")[0], isFolder = path => /^notes$/i.test(path);
  for (let round = 0; round < 20; round += 1) {
    const both = [[alice, spellings[(round * 3) % 5]], [bob, spellings[(round * 2 + 1) % 5]]];
    for (const [i, [device, name]] of both.entries()) {
      if (round % 4 === 3 && i) continue;
      const from = nameOn(device), isLocked = round % 5 === 4;
      if (from !== name) { if ((round + i) % 2) device.rename(from, name); else { device.disk.outside.rename(from, name); device.restart(); } }
      if (isLocked) device.faults.before("rename", { times: 2 }, entry => { if (isFolder(entry.path)) BUSY(); });
      if (round % 6 === 5) device.edit(`${nameOn(device)}/Plan.md`, text => text.replace(`Line ${i ? 2 : 10} of`, `Line ${i ? 2 : 10} of round ${round}, of`));
    }
    await team.run(round % 2 ? ["alice", "bob", "alice"] : ["bob", "alice", "bob"]);
    await team.settle();
    const tip = lab.tip();
    for (const device of [alice, bob, alice, bob]) { device.edit("README.md", text => text); await device.sync(); }
    await team.settle();
    assert.equal(lab.tip(), tip, `round ${round}: the devices go on without any member`);
    assert.deepEqual([pagesOn(alice), pagesOn(bob), listed(alice), listed(bob)], [pages(), pages(), [], []], `round ${round}`);
  }
  const given = lab.git(lab.remote, "log", "--no-merges", "--no-renames", "--diff-filter=A", "--format=%x01%an", "--name-only", `${start}..${lab.tip()}`, "--").split("\x01").slice(1).map(part => part.split(/\n+/)).map(([by, page]) => `${by}: ${page.split("/")[0]}`);
  assert.deepEqual([given.length === new Set(given).size, given.some(name => name.endsWith(": Notes")), given.length > 1], [true, false, true], given.join(", "));
});

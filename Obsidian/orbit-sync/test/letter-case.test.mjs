import assert from "node:assert/strict";
import test from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";
import loader from "../../orbit-testkit/loader.cjs";
import { createVault } from "../../orbit-testkit/vault.mjs";

const host = new Proxy({ Platform: { isDesktopApp: true } }, { get: (known, key) => (key in known ? known[key] : class {}) });
const { noteRename } = loader.createSandbox(host).source("orbit-sync/src/plugin.js").prototype;
const textOf = name => `${Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of ${name}.`).join("\n")}\n`;
const byAlice = text => text.replace("Line 9 ", "Line 9, as Alice wrote it, "), byBob = text => text.replace("Line 3 ", "Line 3, as Bob wrote it, ");
const WEEK = textOf("the week"), PLAN = textOf("the plan"), REPORT = textOf("the report");
const FILES = { "README.md": "init\n", "Notes/Weekly.md": WEEK, "Notes/Plan.md": PLAN, "Notes/Old Ones/Report.md": REPORT, "Notes/.keep": "kept\n" };
const IN = folder => ({ [`${folder}/.keep`]: "kept\n", [`${folder}/Old Ones/Report.md`]: REPORT, [`${folder}/Plan.md`]: PLAN, [`${folder}/Weekly.md`]: WEEK });

async function teamOf(t, { files = FILES, ...options } = {}) {
  const team = await createTeam(t, { devices: ["alice", "bob"], files, ...options }), { lab } = team, [alice, bob] = team.devices;
  await team.run(["alice", "bob"]);
  let seen = lab.tip();
  const vaultOf = async device => {
    const vault = createVault(device.disk, { clock: team.clock });
    await team.clock.until(vault.load());
    vault.on("rename", (file, old) => { noteRename.call({ engine: device.engine }, file, old); device.engine.touch(file.path); });
    vault.on("delete", file => device.engine.noteDeletion(file.path));
    return vault;
  };
  const vault = await vaultOf(alice), renameNow = (from, to) => vault.rename(vault.getAbstractFileByPath(from), to);
  return {
    team, lab, alice, bob, renameNow,
    async rename(...steps) { for (const [from, to] of steps) await team.clock.until(renameNow(from, to)); },
    async bobs() { const own = await vaultOf(bob); return (from, to) => team.clock.until(own.rename(own.getAbstractFileByPath(from), to)); },
    pages: () => Object.fromEntries(lab.remotePaths().filter(path => path !== "README.md").map(path => [path, lab.remoteText(path)])),
    listed: (device = alice) => device.status().skipped.map(({ path }) => path),
    news(device = alice) {
      const log = device.git("log", "--reverse", "--no-merges", "--topo-order", `--author=${device.login}`, "--format=%x01", "-M", "--name-status", `${seen}..HEAD`, "--");
      seen = device.head();
      return log.split("\x01").slice(1).map(part => part.split("\n").filter(Boolean).map(line => line.replaceAll("\t", " > ")).sort());
    },
    async meet(...order) { await team.run(order); await team.converged(); },
  };
}

for (const [what, steps, names, expected] of [
  ["a page", [["Notes/Weekly.md", "Notes/weekly.md"]], ["R100 > Notes/Weekly.md > Notes/weekly.md"], { "Notes/.keep": "kept\n", "Notes/Old Ones/Report.md": REPORT, "Notes/Plan.md": PLAN, "Notes/weekly.md": WEEK }],
  ["a page, by way of another name", [["Notes/Weekly.md", "Notes/tmp.md"], ["Notes/tmp.md", "Notes/weekly.md"]], ["R100 > Notes/Weekly.md > Notes/weekly.md"], { "Notes/.keep": "kept\n", "Notes/Old Ones/Report.md": REPORT, "Notes/Plan.md": PLAN, "Notes/weekly.md": WEEK }],
  ["a folder with all that is in it", [["Notes", "notes"]], ["R100 > Notes/.keep > notes/.keep", "R100 > Notes/Old Ones/Report.md > notes/Old Ones/Report.md", "R100 > Notes/Plan.md > notes/Plan.md", "R100 > Notes/Weekly.md > notes/Weekly.md"], IN("notes")],
  ["a folder within a folder", [["Notes/Old Ones", "Notes/old ones"]], ["R100 > Notes/Old Ones/Report.md > Notes/old ones/Report.md"], { "Notes/.keep": "kept\n", "Notes/old ones/Report.md": REPORT, "Notes/Plan.md": PLAN, "Notes/Weekly.md": WEEK }],
  ["a folder and a page in it", [["Notes", "notes"], ["notes/Weekly.md", "notes/weekly.md"]], ["R100 > Notes/.keep > notes/.keep", "R100 > Notes/Old Ones/Report.md > notes/Old Ones/Report.md", "R100 > Notes/Plan.md > notes/Plan.md", "R100 > Notes/Weekly.md > notes/weekly.md"], { "notes/.keep": "kept\n", "notes/Old Ones/Report.md": REPORT, "notes/Plan.md": PLAN, "notes/weekly.md": WEEK }],
]) {
  test(`the team gets the new letter case of ${what}, as a rename that changes nothing else`, async t => {
    const { bob, rename, pages, news, meet } = await teamOf(t);
    await rename(...steps);
    await meet("alice", "bob");
    assert.deepEqual([news(), pages(), bob.paths().filter(path => path !== "README.md").sort()], [[names], expected, Object.keys(expected).sort()]);
  });
}

test("a page that gets another letter case and new text goes out as a rename and an edit after it", async t => {
  const { alice, rename, pages, news, meet } = await teamOf(t);
  await rename(["Notes/Weekly.md", "Notes/weekly.md"]);
  alice.edit("Notes/weekly.md", byAlice);
  await meet("alice", "bob");
  assert.deepEqual([news(), pages()["Notes/weekly.md"]], [[["R100 > Notes/Weekly.md > Notes/weekly.md"], ["M > Notes/weekly.md"]], byAlice(WEEK)]);
});

test("a page whose old letter case is back before the commit is no news", async t => {
  const { rename, pages, news, meet } = await teamOf(t);
  await rename(["Notes/Weekly.md", "Notes/weekly.md"], ["Notes/weekly.md", "Notes/Weekly.md"]);
  await meet("alice", "bob");
  assert.deepEqual([news(), pages()], [[], IN("Notes")]);
});

const NEXT = "The next week.\n", folder = [["Notes", "notes"]], page = [["Notes/Weekly.md", "Notes/weekly.md"]], without = (pages, ...gone) => Object.fromEntries(Object.entries(pages).filter(([path]) => !gone.includes(path)));
for (const [what, steps, act, expected] of [
  ["writes in a page of it", folder, ({ bob }) => bob.edit("Notes/Weekly.md", byBob), { ...IN("notes"), "notes/Weekly.md": byBob(WEEK) }],
  ["adds a page", folder, ({ bob }) => bob.write("Notes/New.md", NEXT), { ...IN("notes"), "notes/New.md": NEXT }],
  ["adds a page to a folder in it", folder, ({ bob }) => bob.write("Notes/Old Ones/New.md", NEXT), { ...IN("notes"), "notes/Old Ones/New.md": NEXT }],
  ["renames and changes a page of it", folder, async ({ bob, his }) => { await his("Notes/Weekly.md", "Notes/Week 51.md"); bob.edit("Notes/Week 51.md", byBob); }, { ...without(IN("notes"), "notes/Weekly.md"), "notes/Week 51.md": byBob(WEEK) }],
  ["deletes a page of it", folder, ({ bob }) => bob.remove("Notes/Weekly.md"), without(IN("notes"), "notes/Weekly.md")],
  ["gives the folder another name", folder, ({ his }) => his("Notes", "Pages"), IN("Pages")],
  ["renames the page", page, ({ his }) => his("Notes/Weekly.md", "Notes/Week 51.md"), { ...without(IN("Notes"), "Notes/Weekly.md"), "Notes/Week 51.md": WEEK }],
  ["deletes the page", page, ({ bob }) => bob.remove("Notes/Weekly.md"), without(IN("Notes"), "Notes/Weekly.md")],
]) {
  for (const order of [["alice", "bob"], ["bob", "alice"]]) {
    test(`a new letter case asks nobody anything and stops no device when a colleague ${what} at the same moment (${order.join(", then ")})`, async t => {
      const at = await teamOf(t), { rename, pages, meet } = at;
      await rename(...steps);
      await act({ ...at, his: await at.bobs() });
      await meet(...order);
      assert.deepEqual(pages(), expected);
    });
  }
}

test("when two members give one folder two new spellings, the one that reached the team first stays, for the pages and for what is new in it", async t => {
  const { alice, bob, rename, bobs, pages, meet } = await teamOf(t), his = await bobs();
  await rename(["Notes", "notes"]);
  alice.write("notes/New.md", NEXT);
  await his("Notes", "NOTES");
  bob.edit("NOTES/Weekly.md", byBob);
  await meet("bob", "alice");
  assert.deepEqual(pages(), { ...IN("NOTES"), "NOTES/Weekly.md": byBob(WEEK), "NOTES/New.md": NEXT });
});

test("a question that a merge asks about a page of the folder names the page where it is now", async t => {
  const { alice, bob, lab, rename, meet } = await teamOf(t);
  await rename(["Notes", "notes"]);
  alice.edit("notes/Weekly.md", text => text.replace("Line 5 of the week.", "Line 5, as Alice wants it."));
  bob.edit("Notes/Weekly.md", text => text.replace("Line 5 of the week.", "Line 5, as Bob wants it."));
  await meet("bob", "alice");
  const cards = lab.remotePaths().filter(path => path.includes("/conflicts/")).map(path => JSON.parse(lab.remoteText(path)));
  assert.deepEqual(cards.map(({ path, kind, oursLogin, theirsLogin }) => [path, kind, oursLogin, theirsLogin]), [["notes/Weekly.md", "text", "alice", "bob"]]);
});

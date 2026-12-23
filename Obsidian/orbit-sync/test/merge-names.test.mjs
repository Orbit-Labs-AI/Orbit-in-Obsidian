import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";

const require = createRequire(import.meta.url), { PathMoves } = require("../../orbit-collab-core/path-moves"), { GitHistory } = require("../../orbit-core/node/git-history");
const textOf = name => `${Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of ${name}.`).join("\n")}\n`, REPORT = textOf("the report"), DRAFT = textOf("the draft"), byBob = text => text.replace("Line 3 ", "Line 3, as Bob wrote it, ");
const COPY = /^Notes\/Report \(conflict bob [^)]+\)\.md$/;

async function readBy(device) {
  const app = { vault: { adapter: {}, getAbstractFileByPath: path => (device.paths().includes(path) ? { path } : null) } }, moves = new PathMoves({ app, git: new GitHistory({ root: device.folder, gitPath: "git" }), index: null });
  await moves.start();
  return moves;
}

async function tipsOf(team) {
  await team.converged();
  return Object.fromEntries(team.devices.map(device => [device.name, device.git("reflog", "--format=%H %gs").split("\n").find(line => line.includes(" commit: ")).split(" ")[0]]));
}

for (const [what, files, bobs] of [
  ["puts a page back under a name", { "Archive/Report.md": REPORT }, bob => { bob.rename("Archive/Report.md", "Notes/Report.md"); bob.engine.noteRenames([["Archive/Report.md", "Notes/Report.md"]]); }],
  ["begins a page under a name", {}, bob => bob.write("Notes/Report.md", REPORT)],
]) {
  for (const order of [["alice", "bob"], ["bob", "alice"]]) {
    test(`when Bob ${what} that Alice gives to a page which he changes, what was written about his page goes with it to the conflict copy (${order.join(", then ")})`, async t => {
      const team = await createTeam(t, { devices: ["alice", "bob"], files: { "README.md": "init\n", "Notes/Draft.md": DRAFT, ...files } }), [alice, bob] = team.devices;
      await team.run(["alice", "bob"]);
      alice.rename("Notes/Draft.md", "Notes/Report.md");
      alice.engine.noteRenames([["Notes/Draft.md", "Notes/Report.md"]]);
      bobs(bob);
      bob.edit("Notes/Draft.md", byBob);
      await team.run(order);
      const tips = await tipsOf(team), moves = await readBy(alice), [his, hers] = ["bob", "alice"].map(name => moves.resolve("Notes/Report.md", { since: 0, commit: tips[name] }));
      moves.dispose();
      assert.match(String(his), COPY);
      assert.deepEqual([alice.text(his), hers, alice.text(hers)], [REPORT, "Notes/Report.md", byBob(DRAFT)]);
    });
  }
}

for (const order of [["alice", "bob"], ["bob", "alice"]]) {
  test(`what was written about a file goes with it to the conflict copy when a colleague begins a folder of its name (${order.join(", then ")})`, async t => {
    const team = await createTeam(t, { devices: ["alice", "bob"], files: { "README.md": "init\n", "Notes/Draft.md": DRAFT } }), [alice, bob] = team.devices;
    await team.run(["alice", "bob"]);
    alice.write("Notes/Plans/Next.md", DRAFT);
    bob.write("Notes/Plans", REPORT);
    await team.run(order);
    const { bob: tip } = await tipsOf(team), moves = await readBy(alice), place = moves.resolve("Notes/Plans", { since: 0, commit: tip });
    moves.dispose();
    assert.match(String(place), /^Notes\/Plans \(conflict bob [^)]+\)$/);
    assert.deepEqual([alice.text(place), alice.text("Notes/Plans/Next.md")], [REPORT, DRAFT]);
  });
}

test("when both members have merged a third one's work before their pages meet, and the conflict copy is renamed afterwards, what was written about the page put aside is still on it for all three", async t => {
  const team = await createTeam(t, { devices: ["alice", "bob", "carol"], files: { "README.md": "init\n", "Notes/Draft.md": DRAFT, "Archive/Report.md": REPORT } }), [alice, bob, carol] = team.devices;
  await team.run(["alice", "bob", "carol"]);
  for (const [device, from, to] of [[alice, "Notes/Draft.md", "Notes/Report.md"], [bob, "Archive/Report.md", "Notes/Report.md"]]) {
    device.rename(from, to);
    device.engine.noteRenames([[from, to]]);
  }
  bob.edit("Notes/Draft.md", byBob);
  carol.edit("README.md", text => `${text}carol\n`);
  for (const device of [alice, bob]) device.disk.faults.fail("git push", { code: 128, times: 1 });
  await team.run(["carol", "alice", "bob", "alice", "bob"]);
  const tips = await tipsOf(team), copy = bob.paths().find(path => COPY.test(path)), named = "Notes/Report of Bob.md";
  bob.rename(copy, named);
  bob.engine.noteRenames([[copy, named]]);
  await team.converged();
  team.nothingLost();
  for (const device of team.devices) {
    const moves = await readBy(device), places = ["bob", "alice"].map(name => moves.resolve("Notes/Report.md", { since: 0, commit: tips[name] }));
    moves.dispose();
    assert.deepEqual(places, [named, "Notes/Report.md"], device.name);
    assert.deepEqual([device.text(named), device.text("Notes/Report.md")], [REPORT, byBob(DRAFT)], device.name);
  }
});

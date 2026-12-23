import assert from "node:assert/strict";
import test from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";
import loader from "../../orbit-testkit/loader.cjs";
import { createVault } from "../../orbit-testkit/vault.mjs";

const host = new Proxy({ Platform: { isDesktopApp: true } }, { get: (known, key) => (key in known ? known[key] : class {}) });
const { noteRename } = loader.createSandbox(host).source("orbit-sync/src/plugin.js").prototype;
const textOf = name => `${Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of ${name}.`).join("\n")}\n`;
const byAlice = text => text.replace("Line 9 ", "Line 9, as Alice wrote it, "), byBob = text => text.replace("Line 3 ", "Line 3, as Bob wrote it, ");
const PLAN = textOf("the plan"), WEEK = textOf("the week"), DAY = textOf("the day");
const ORDERS = [["alice", "bob"], ["bob", "alice"]];

async function folders(t) {
  const team = await createTeam(t, { devices: ["alice", "bob"], files: { "README.md": "init\n", "archive/README.md": "Old pages.\n", "notes/plan.md": PLAN, "notes/weeks/week.md": WEEK, "notes/weeks/days/day.md": DAY } }), [alice, bob] = team.devices, told = [];
  await team.run(["alice", "bob"]);
  const vault = createVault(alice.disk, { clock: team.clock });
  await team.clock.until(vault.load());
  const engine = { noteRenames: pairs => { told.push(...pairs); alice.engine.noteRenames(pairs); } };
  vault.on("rename", (file, old) => noteRename.call({ engine }, file, old));
  return {
    team, alice, bob, told,
    renameNow: (from, to) => vault.rename(vault.getAbstractFileByPath(from), to),
    rename: (from, to) => team.clock.until(vault.rename(vault.getAbstractFileByPath(from), to)),
    pages: () => Object.fromEntries(team.lab.remotePaths().filter(path => /(plan|week|day)\.md$|\/conflicts\//.test(path)).map(path => [path, team.lab.remoteText(path)])),
  };
}

test("a renamed folder is reported page by page, each with the name it had and the name it has", async t => {
  const { told, rename } = await folders(t);
  await rename("notes", "archive/2026");
  await rename("archive/2026/weeks", "w");
  assert.deepEqual(told.map(pair => pair.join(" > ")).sort(), [
    "archive/2026/weeks/days/day.md > w/days/day.md", "archive/2026/weeks/week.md > w/week.md",
    "notes/plan.md > archive/2026/plan.md", "notes/weeks/days/day.md > archive/2026/weeks/days/day.md", "notes/weeks/week.md > archive/2026/weeks/week.md",
  ]);
});

for (const [what, steps, places] of [
  ["got another place", [["notes", "archive/2026"]], ["archive/2026/plan.md", "archive/2026/weeks/week.md", "archive/2026/weeks/days/day.md"]],
  ["was renamed twice", [["notes", "archive/2026"], ["archive/2026", "archive/2026 done"]], ["archive/2026 done/plan.md", "archive/2026 done/weeks/week.md", "archive/2026 done/weeks/days/day.md"]],
  ["was renamed, and a folder in it as well", [["notes", "archive/2026"], ["archive/2026/weeks", "archive/w"]], ["archive/2026/plan.md", "archive/w/week.md", "archive/w/days/day.md"]],
  ["had a name in between that is not synced", [["notes", "What next?"], ["What next?", "archive/2026"]], ["archive/2026/plan.md", "archive/2026/weeks/week.md", "archive/2026/weeks/days/day.md"]],
]) {
  for (const order of ORDERS) {
    test(`pages that are changed right after their folder ${what} in Obsidian stay the same pages when another member changes them too (${order.join(", then ")})`, async t => {
      const { team, alice, bob, rename, pages } = await folders(t);
      for (const [from, to] of steps) await rename(from, to);
      for (const path of places) alice.edit(path, byAlice);
      for (const path of ["notes/plan.md", "notes/weeks/week.md", "notes/weeks/days/day.md"]) bob.edit(path, byBob);
      await team.run(order);
      await team.converged();
      assert.deepEqual(pages(), Object.fromEntries([PLAN, WEEK, DAY].map((text, i) => [places[i], byBob(byAlice(text))])));
    });
  }
}

for (const [when, command] of [["reads its files", "git update-index"], ["looks at what it has read", "git diff-index"], ["is written", "git commit-tree"], ["is sent", "git push"]]) for (const folder of ["notes", "first"]) {
  test(`a folder that moves in Obsidian just before a commit ${when} keeps its pages whole, with what was written before and after and what another member wrote${folder === "notes" ? "" : ", also when it had been renamed since the last commit"}`, async t => {
    const { team, alice, bob, told, pages, rename, renameNow } = await folders(t), before = text => text.replace("Line 6 ", "Line 6, before the move, ");
    if (folder !== "notes") await rename("notes", folder);
    alice.edit(`${folder}/plan.md`, before);
    alice.faults.before(command, {}, async () => {
      await renameNow(folder, "archive/2026");
      alice.edit("archive/2026/plan.md", byAlice);
    });
    await alice.sync("change");
    assert.equal(told.length, folder === "notes" ? 3 : 6);
    bob.edit("notes/plan.md", byBob);
    await team.run(["alice", "bob"]);
    await team.converged();
    assert.deepEqual(pages(), { "archive/2026/plan.md": byBob(byAlice(before(PLAN))), "archive/2026/weeks/week.md": WEEK, "archive/2026/weeks/days/day.md": DAY });
  });
}

for (const [what, first, second, there] of [
  ["page", ["notes/plan.md", "notes/plan of 2026.md"], ["notes/plan of 2026.md", "archive/plan.md"], { "archive/plan.md": "plan", "notes/weeks/week.md": "week", "notes/weeks/days/day.md": "day" }],
  ["folder", ["notes", "first"], ["first", "archive/2026"], { "archive/2026/plan.md": "plan", "archive/2026/weeks/week.md": "week", "archive/2026/weeks/days/day.md": "day" }],
]) {
  for (const order of ORDERS) {
    test(`a renamed ${what} that is renamed again while Orbit Sync prepares the commit never leaves the team for a moment, and stays one with what another member writes in it (${order.join(", then ")})`, async t => {
      const { team, alice, bob, pages, rename, renameNow } = await folders(t), start = team.lab.tip(), place = Object.keys(there)[0];
      await rename(...first);
      alice.edit(place.replace(second[1], first[1]), byAlice);
      alice.faults.after("git status", {}, () => renameNow(...second));
      await alice.sync("change");
      bob.edit("notes/plan.md", byBob);
      await team.run(order);
      await team.converged();
      assert.equal(alice.git("log", "--no-merges", "-M", "--diff-filter=D", "--name-only", "--format=", `${start}..HEAD`, "--"), "", "a commit that only deletes");
      assert.deepEqual(pages(), Object.fromEntries(Object.entries(there).map(([path, page]) => [path, page === "plan" ? byBob(byAlice(PLAN)) : page === "week" ? WEEK : DAY])));
    });
  }
}

test("a page that is written anew right after its folder got a name that is not synced stays with the team", async t => {
  const { team, alice, rename, pages } = await folders(t);
  await rename("notes", "What next?");
  alice.write("What next?/plan.md", "Begun again.\n");
  await team.run(["alice", "bob"]);
  assert.deepEqual(pages(), { "notes/plan.md": PLAN, "notes/weeks/week.md": WEEK, "notes/weeks/days/day.md": DAY });
});

test("pages that waited over a sync in a folder with a name that is not synced are still the same pages when the folder gets a name that is", async t => {
  const { team, alice, bob, rename, pages } = await folders(t);
  await rename("notes", "What next?");
  alice.edit("What next?/plan.md", byAlice);
  await team.run(["alice", "bob"]);
  assert.deepEqual(pages(), { "notes/plan.md": PLAN, "notes/weeks/week.md": WEEK, "notes/weeks/days/day.md": DAY });
  await rename("What next?", "archive/2026");
  bob.edit("notes/plan.md", byBob);
  await team.run(["bob", "alice"]);
  await team.converged();
  assert.deepEqual(pages(), { "archive/2026/plan.md": byBob(byAlice(PLAN)), "archive/2026/weeks/week.md": WEEK, "archive/2026/weeks/days/day.md": DAY });
});

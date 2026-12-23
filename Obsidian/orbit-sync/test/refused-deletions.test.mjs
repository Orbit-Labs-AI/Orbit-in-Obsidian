import { describe, it } from "node:test";
import assert from "node:assert/strict";

import loader from "../../orbit-testkit/loader.cjs";
import { createTeam } from "../../orbit-testkit/devices.mjs";
import { gitFailure } from "../../orbit-testkit/git.mjs";

const source = loader.createSandbox().source, { parseProtection } = source("orbit-core/collab/team-rules.js"), { rulesFor } = source("orbit-sync/src/protection.js");
const RULES = rulesFor(parseProtection(JSON.stringify({ schema: 1, paths: ["Guides/"], allow: [], topLevel: true, gitHook: false, privateFolder: "" })), "bob");
const PLAN = "work/plan.md", MOVED = "Guides/plan.md", RECORD = ".git/orbit-sync/pull.json", PAGE = "The plan.\n\nIts second line.\n";
const FOLDER = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`team/page ${i}.md`, `Page ${i} of the team.\n`]));
const MANY = Object.fromEntries(Array.from({ length: 105 }, (_, i) => [`archive/page ${i}.md`, `Page ${i} of the archive.\n`]));

async function teamOf(t, files, rules = RULES) {
  const team = await createTeam(t, { devices: ["maint", "bob"], files: { "README.md": "init\n", "Guides/README.md": "guide\n", "work/other.md": "other\n", ...files }, hooks: device => (device.name === "bob" && rules ? { protection: async () => ({ rules, hold: false }) } : {}) }), bob = team.device("bob");
  await team.run(["maint", "bob"]);
  const has = folder => Object.fromEntries(team.lab.remotePaths().filter(name => name.startsWith(folder)).map(name => [name, team.lab.remoteText(name)]));
  return { team, bob, has };
}
const arrivesAt = name => entry => (entry.op === "link" || entry.op === "rename") && entry.to === name;
const refuse = (bob, name, times = 1) => bob.faults.fail(["link", "rename"], { path: name, times: 2 * times, code: "EBUSY" });

async function endAt(team, bob, fits, act) {
  let reached = false;
  bob.gate.cutWith(entry => { if (reached || !fits(entry)) return null; reached = true; return "before"; });
  const ended = new Promise(resolve => bob.gate.program.endings.add(resolve));
  void act().catch(() => {});
  await team.clock.until(ended);
  bob.gate.cutWith(null);
  bob.restart();
}

async function comesBack({ team, bob, has }, folder, files) {
  for (const reason of ["startup", "timer", "manual"]) {
    await bob.sync(reason);
    assert.deepEqual(has(folder), files, `the team has every page after a ${reason} sync`);
    await team.clock.advance(65_000);
  }
  await team.converged();
  for (const [name, text] of Object.entries(files)) assert.equal(bob.text(name), text);
  assert.deepEqual([bob.disk.exists(RECORD), bob.status().skipped.filter(item => item.path in files), bob.status().heldDeletes], [false, [], null]);
}

describe("a page that a member moves into a folder of the maintainers", () => {
  const move = bob => { bob.rename(PLAN, MOVED); bob.edit(MOVED, text => `${text}Bob's line.\n`); };

  for (const [when, fail] of Object.entries({
    "its place refuses it": bob => refuse(bob, PLAN),
    "its place refuses it for minutes": bob => refuse(bob, PLAN, 3),
    "the disk is full for a moment": bob => { bob.faults.fail("writeFile", { path: /landing\/fresh\/.*plan\.md$/, code: "ENOSPC" }); bob.faults.fail("git checkout-index", { code: () => gitFailure("error: unable to write file work/plan.md\n", { code: 1 }) }); },
    "its new file cannot be taken away": bob => bob.faults.fail(["rename", "copyFile"], { path: MOVED, times: 2, code: "EBUSY" }),
  })) {
    it(`comes back to its place and never leaves the team when ${when}`, async t => {
      const at = await teamOf(t, { [PLAN]: PAGE }), { bob } = at;
      move(bob);
      fail(bob);
      await bob.sync("change");
      await comesBack(at, PLAN, { [PLAN]: PAGE });
      const kept = bob.disk.paths(".git/orbit-sync/kept").map(name => bob.text(name));
      assert.deepEqual([bob.text(MOVED), kept], [null, [`${PAGE}Bob's line.\n`]]);
    });
  }

  for (const [when, fits] of Object.entries({ "is back": arrivesAt(PLAN), "was taken away from there": entry => entry.op === "rename" && entry.path === MOVED })) {
    it(`comes back also when Obsidian ends before it ${when}`, async t => {
      const at = await teamOf(t, { [PLAN]: PAGE }), { team, bob } = at;
      move(bob);
      await endAt(team, bob, fits, () => bob.engine.cycle("change"));
      await comesBack(at, PLAN, { [PLAN]: PAGE });
      assert.equal(bob.text(MOVED), null);
    });
  }

  it("holds up neither the member's other pages nor the word where his version lies when Git fails while it is put back", async t => {
    const at = await teamOf(t, { [PLAN]: PAGE }), { team, bob } = at;
    move(bob);
    bob.edit("work/other.md", text => `${text}Bob\n`);
    bob.faults.fail("git checkout-index", { code: () => gitFailure("fatal: unable to create thread: Resource temporarily unavailable\n") });
    await bob.sync("change");
    const { state, kept, skipped } = bob.status();
    assert.deepEqual([state, kept.paths, skipped.map(item => item.path), team.lab.remoteText("work/other.md")], ["synced", [MOVED], [PLAN], "other\nBob\n"]);
    assert.match(skipped[0].reason, /could not be saved here yet/);
    await comesBack(at, PLAN, { [PLAN]: PAGE });
  });

  it("goes on with what the member writes into it once it is back, without a conflict", async t => {
    const at = await teamOf(t, { [PLAN]: PAGE }), { team, bob, has } = at;
    move(bob);
    await endAt(team, bob, entry => entry.op === "unlink" && entry.path === RECORD, () => bob.engine.cycle("change"));
    bob.edit(PLAN, text => text.replace("second", "next"));
    await bob.sync("startup");
    await team.converged();
    assert.deepEqual([has(PLAN), bob.paths().filter(name => /conflict/.test(name))], [{ [PLAN]: PAGE.replace("second", "next") }, []]);
  });
});

for (const [what, { files, folder, rules, begin }] of Object.entries({
  "a top-level folder that a member removes and only the maintainers may": { files: FOLDER, folder: "team/", rules: RULES, begin: ({ bob }) => () => bob.engine.cycle("change") },
  "more pages than one deletion may take, when the member restores them": { files: MANY, folder: "archive/", rules: null, begin: async ({ bob }) => { await bob.sync("change"); assert.equal(bob.status().heldDeletes.count, 105); return () => bob.engine.restoreDeletions(); } },
})) describe(what, () => {
  const half = Object.keys(files)[Math.floor(Object.keys(files).length / 2)];
  const lose = async t => {
    const at = await teamOf(t, files, rules);
    at.bob.disk.outside.remove(folder.slice(0, -1));
    for (const name of Object.keys(files)) at.bob.engine.touch(name);
    return { ...at, act: await begin(at) };
  };

  it("comes back whole although one of its pages is refused at first", async t => {
    const at = await lose(t);
    refuse(at.bob, half);
    await at.team.clock.until(at.act());
    await comesBack(at, folder, files);
  });

  it("comes back whole after Obsidian ended halfway", async t => {
    const at = await lose(t);
    await endAt(at.team, at.bob, arrivesAt(half), at.act);
    await comesBack(at, folder, files);
  });
});

it("a folder that comes back has what the team wrote meanwhile, and not the page that the team deleted", async t => {
  const at = await teamOf(t, FOLDER), { team, bob } = at, [changed, deleted, waiting] = Object.keys(FOLDER), { [deleted]: _, ...rest } = FOLDER, TEXT = "Page 0, changed by the team.\n";
  bob.disk.outside.remove("team");
  for (const name of Object.keys(FOLDER)) bob.engine.touch(name);
  for (const name of [changed, deleted, waiting]) refuse(bob, name, Infinity);
  await bob.sync("change");
  team.lab.push("maint", { [changed]: TEXT, [deleted]: null });
  await bob.sync("timer");
  bob.faults.clear();
  await comesBack(at, "team/", { ...rest, [changed]: TEXT });
  assert.equal(bob.text(deleted), null);
});

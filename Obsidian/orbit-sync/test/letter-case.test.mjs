import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";
import loader from "../../orbit-testkit/loader.cjs";
import { createVault } from "../../orbit-testkit/vault.mjs";

const require = createRequire(import.meta.url), { PathMoves } = require("../../orbit-collab-core/path-moves"), { GitHistory } = require("../../orbit-core/node/git-history");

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
    async placesNow(written) {
      const app = { vault: { adapter: {}, getAbstractFileByPath: path => (bob.paths().includes(path) ? { path } : null) } }, moves = new PathMoves({ app, git: new GitHistory({ root: bob.folder, gitPath: "git" }), index: null });
      const ownCommit = login => team.device(login).git("reflog", "--format=%H %gs").split("\n").find(line => line.includes(" commit: ")).split(" ")[0];
      await moves.start();
      const places = Object.entries(written).flatMap(([login, names]) => names.map(name => moves.resolve(name, { since: 0, commit: ownCommit(login) })));
      moves.dispose();
      return places;
    },
    takenAwayByMerges() {
      const namesOf = (...args) => lab.git(bob.folder, ...args).split("\n").filter(Boolean), left = new Set(namesOf("log", "--no-merges", "--no-renames", "--diff-filter=D", "--name-only", "--format=", "HEAD", "--"));
      return namesOf("rev-list", "--merges", "--parents", "HEAD").flatMap(line => { const [merge, ...parents] = line.split(" "); return parents.flatMap(parent => namesOf("diff-tree", "-r", "--no-renames", "--diff-filter=D", "--name-only", parent, merge)); }).filter(name => !left.has(name));
    },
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

test("a new letter case goes out signed when Git can sign, and without a signature while the key fails", async t => {
  const { lab, alice, rename, pages, meet } = await teamOf(t), folder = alice.git("rev-parse", "--absolute-git-dir").trim(), key = path.join(folder, "key"), signer = path.join(folder, "signer.sh"), lock = path.join(folder, "locked");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "alice", "-f", key], { stdio: "pipe" });
  fs.writeFileSync(signer, `#!/bin/sh\n[ -e '${lock}' ] && exit 1\nexec ssh-keygen "$@"\n`, { mode: 0o755 });
  for (const [name, value] of [["gpg.format", "ssh"], ["user.signingkey", key], ["gpg.ssh.program", signer], ["commit.gpgsign", "true"]]) alice.git("config", name, value);
  const isSigned = () => /^gpgsig/m.test(alice.git("cat-file", "commit", lab.tip()));
  await rename(["Notes/Weekly.md", "Notes/weekly.md"]);
  await meet("alice", "bob");
  const first = isSigned();
  fs.writeFileSync(lock, "");
  await rename(["Notes/Plan.md", "Notes/plan.md"]);
  await meet("alice", "bob");
  assert.deepEqual([first, isSigned(), Object.keys(pages()).sort()], [true, false, ["Notes/.keep", "Notes/Old Ones/Report.md", "Notes/plan.md", "Notes/weekly.md"]]);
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

for (const [what, act, written, expected] of [
  ["begins a page in the folder that Alice spells anew", async ({ bob, rename }) => { await rename(["Notes", "notes"]); bob.write("Notes/New.md", NEXT); }, { alice: ["notes/Weekly.md"], bob: ["Notes/New.md"] }, ["notes/Weekly.md", "notes/New.md"]],
  ["renames a page in the folder that Alice spells anew", async ({ rename, his }) => { await rename(["Notes", "notes"]); await his("Notes/Weekly.md", "Notes/Week 51.md"); }, { alice: ["notes/Weekly.md"], bob: ["Notes/Week 51.md"] }, ["notes/Week 51.md", "notes/Week 51.md"]],
  ["renames the page that Alice spells anew", async ({ rename, his }) => { await rename(["Notes/Weekly.md", "Notes/weekly.md"]); await his("Notes/Weekly.md", "Notes/Week 51.md"); }, { alice: ["Notes/weekly.md"], bob: ["Notes/Week 51.md"] }, ["Notes/Week 51.md", "Notes/Week 51.md"]],
  ["renames and changes the page that Alice spells anew and changes", async ({ alice, bob, rename, his }) => { await rename(["Notes/Weekly.md", "Notes/weekly.md"]); alice.edit("Notes/weekly.md", byAlice); await his("Notes/Weekly.md", "Notes/Week 51.md"); bob.edit("Notes/Week 51.md", byBob); }, { alice: ["Notes/weekly.md"], bob: ["Notes/Week 51.md"] }, ["Notes/Week 51.md", "Notes/Week 51.md"]],
  ["gives the folder another name that Alice spells anew", async ({ rename, his }) => { await rename(["Notes", "notes"]); await his("Notes", "Pages"); }, { alice: ["notes/Weekly.md", "notes/Old Ones/Report.md"], bob: ["Pages/Weekly.md"] }, ["Pages/Weekly.md", "Pages/Old Ones/Report.md", "Pages/Weekly.md"]],
  ["spells a page anew in the folder that Alice spells anew", async ({ rename, his }) => { await rename(["Notes", "notes"]); await his("Notes/Weekly.md", "Notes/weekly.md"); }, { alice: ["notes/Weekly.md"], bob: ["Notes/weekly.md"] }, ["notes/weekly.md", "notes/weekly.md"]],
  ["renames the page that Alice spells anew, and begins the next one under its old name", async ({ bob, rename, his }) => { await rename(["Notes/Weekly.md", "Notes/weekly.md"]); await his("Notes/Weekly.md", "Notes/Week 51.md"); bob.write("Notes/Weekly.md", NEXT); }, { alice: ["Notes/weekly.md"], bob: ["Notes/Week 51.md", "Notes/Weekly.md"] }, ["Notes/Week 51.md", "Notes/Week 51.md", "Notes/Weekly.md"]],
  ["moves all pages out of the folder that Alice spells anew, and begins the next one there", async ({ bob, rename, his }) => { await rename(["Notes", "notes"]); await his("Notes", "Pages"); bob.write("Notes/Weekly.md", NEXT); }, { alice: ["notes/Plan.md", "notes/Weekly.md"], bob: ["Pages/Weekly.md", "Notes/Weekly.md"] }, ["Pages/Plan.md", "Pages/Weekly.md", "Pages/Weekly.md", "notes/Weekly.md"]],
]) {
  for (const order of [["alice", "bob"], ["bob", "alice"]]) {
    test(`what either wrote about a page under the name it had on their device leads to the page after the merge, when Bob ${what} (${order.join(", then ")})`, async t => {
      const at = await teamOf(t);
      await act({ ...at, his: await at.bobs() });
      await at.meet(...order);
      assert.deepEqual([await at.placesNow(written), at.takenAwayByMerges()], [expected, []]);
    });
  }
}

for (const [what, act, names] of [
  ["a page", ({ rename, his }) => Promise.all([rename(["Notes/Weekly.md", "Notes/weekly.md"]), his("Notes/Weekly.md", "Notes/WEEKLY.md")]), ["Notes/weekly.md", "Notes/WEEKLY.md"]],
  ["a folder", ({ rename, his }) => Promise.all([rename(["Notes", "notes"]), his("Notes", "NOTES")]), ["notes/Weekly.md", "NOTES/Weekly.md"]],
  ["a new page", async ({ alice, bob }) => { alice.write("Notes/Ideas.md", NEXT); bob.write("Notes/ideas.md", "An idea.\n"); }, ["Notes/Ideas.md", "Notes/ideas.md"]],
]) {
  for (const order of [["alice", "bob"], ["bob", "alice"]]) {
    test(`what either wrote about ${what} that both spell differently leads to the one page after the merge (${order.join(", then ")})`, async t => {
      const at = await teamOf(t), first = names[order[0] === "bob" ? 1 : 0];
      await act({ ...at, his: await at.bobs() });
      await at.meet(...order);
      assert.deepEqual([await at.placesNow({ alice: names.slice(0, 1), bob: names.slice(1) }), at.takenAwayByMerges()], [[first, first], []]);
    });
  }
}

for (const [what, act, first, last, expected] of [
  ["move one page to the same place", async ({ alice, bob, rename, his }) => { await rename(["Notes/Weekly.md", "Notes/Old Ones/WEEKLY.md"]); alice.edit("Notes/Old Ones/WEEKLY.md", byAlice); await his("Notes/Weekly.md", "Notes/Old Ones/weekly.md"); bob.edit("Notes/Old Ones/weekly.md", byBob); }, "Notes/Old Ones/weekly.md", "Notes/Old Ones/WEEKLY.md", byBob(byAlice(WEEK))],
  ["begin a page of one name", async ({ alice, bob }) => { alice.write("Notes/Ideas.md", "An idea.\n"); bob.write("Notes/ideas.md", "An idea.\n"); }, "Notes/ideas.md", "Notes/Ideas.md", "An idea.\n"],
  ["begin a folder of one name", async ({ alice, bob }) => { alice.write("Ideas/Mine.md", "Mine.\n"); alice.write("Ideas/Idea.md", "An idea.\n"); bob.write("ideas/Idea.md", "An idea.\n"); }, "ideas/Idea.md", "Ideas/Idea.md", "An idea.\n"],
]) {
  for (const order of [["alice", "bob"], ["bob", "alice"]]) {
    test(`two members who ${what} at the same moment, spelled with other letter cases, stop no device: it is one, named as it reached the team first (${order.join(", then ")})`, async t => {
      const at = await teamOf(t), { lab, pages, meet } = at, [place, other] = order[0] === "bob" ? [first, last] : [last, first];
      await act({ ...at, his: await at.bobs() });
      await meet(...order);
      assert.deepEqual([lab.remoteText(place), lab.remoteText(other), Object.keys(pages()).filter(path => path.includes("/conflicts/"))], [expected, null, []]);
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

for (const [what, act, there] of [
  ["gave the page another letter case", device => device.rename("Notes/Weekly.md", "Notes/weekly.md"), "notes/weekly.md"],
  ["renamed the page", device => device.rename("Notes/Weekly.md", "Notes/Week 51.md"), "notes/Week 51.md"],
]) {
  for (const order of [["alice", "bob"], ["bob", "alice"]]) {
    test(`what a third member writes in a page meanwhile stays in it when one gave its folder another letter case while another ${what} (${order.join(", then ")})`, async t => {
      const { team, rename, bobs, pages, lab } = await teamOf(t, { devices: ["alice", "bob", "carol"] }), his = await bobs(), carol = team.device("carol");
      await carol.sync();
      await rename(["Notes", "notes"]);
      await act({ rename: his });
      await team.run([...order, order[0]]);
      carol.edit("Notes/Weekly.md", byBob);
      await team.run(["carol"]);
      await team.converged();
      assert.deepEqual([Object.keys(pages()).sort(), lab.remoteText(there)], [Object.keys({ ...without(IN("notes"), "notes/Weekly.md"), [there]: "" }).sort(), byBob(WEEK)]);
    });
  }
}

test("a question that a merge asks about a page of the folder names the page where it is now", async t => {
  const { alice, bob, lab, rename, meet } = await teamOf(t);
  await rename(["Notes", "notes"]);
  alice.edit("notes/Weekly.md", text => text.replace("Line 5 of the week.", "Line 5, as Alice wants it."));
  bob.edit("Notes/Weekly.md", text => text.replace("Line 5 of the week.", "Line 5, as Bob wants it."));
  await meet("bob", "alice");
  const cards = lab.remotePaths().filter(path => path.includes("/conflicts/")).map(path => JSON.parse(lab.remoteText(path)));
  assert.deepEqual(cards.map(({ path, kind, oursLogin, theirsLogin }) => [path, kind, oursLogin, theirsLogin]), [["notes/Weekly.md", "text", "alice", "bob"]]);
});

for (const [what, from, to, names] of [
  ["a page with a letter that Git does not fold", "Notes/Élan.md", "Notes/élan.md", { "Notes/élan.md": PLAN }],
  ["a folder with such a letter", "Über", "über", { "über/Weekly.md": WEEK }],
  ["a page whose name Git has in the decomposed form of another program", "Notes/Caf\u00e9.md", "Notes/caf\u00e9.md", { "Notes/caf\u00e9.md": REPORT }],
]) {
  test(`the team gets the new letter case of ${what}`, async t => {
    const { bob, rename, pages, listed, meet } = await teamOf(t, { files: { "README.md": "init\n", "Notes/Élan.md": PLAN, "Über/Weekly.md": WEEK, "Notes/Cafe\u0301.md": REPORT } });
    await rename([from, to]);
    await meet("alice", "bob");
    assert.deepEqual(Object.fromEntries(Object.entries(pages()).filter(([path]) => Object.hasOwn(names, path))), names);
    assert.deepEqual([Object.keys(pages()).length, listed(), Object.keys(names).filter(path => bob.text(path) !== names[path])], [3, [], []]);
  });
}

test("a new letter case that Obsidian reported just before it was closed goes out with the next start", async t => {
  const { alice, rename, pages, meet } = await teamOf(t);
  await rename(["Notes", "notes"], ["notes/Weekly.md", "notes/weekly.md"]);
  alice.restart();
  await meet("alice", "bob");
  assert.deepEqual(Object.keys(pages()).sort(), ["notes/.keep", "notes/Old Ones/Report.md", "notes/Plan.md", "notes/weekly.md"]);
});

test("a second new letter case goes out with the next start too, when Obsidian was closed right after it", async t => {
  const { alice, rename, pages, meet } = await teamOf(t);
  await rename(["Notes", "notes"]);
  await meet("alice", "bob");
  await rename(["notes", "NOTES"]);
  await alice.engine.saveRenames();
  alice.restart();
  await meet("alice", "bob");
  assert.deepEqual(pages(), IN("NOTES"));
});

test("the folders of the store and of the team's settings keep the spelling under which Orbit looks for them", async t => {
  const own = { "Collaboration/store.json": "{\"layout\":2}\n", "Collaboration/tasks/plan.md": "A task.\n", "Tools/obsidian/access.json": "{}\n", "Tools/script.md": "A script.\n" }, { team, rename, lab, listed } = await teamOf(t, { files: { ...FILES, ...own } });
  await rename(["Collaboration", "collaboration"], ["Tools", "tools"], ["tools/script.md", "tools/Script.md"], ["Notes", "notes"]);
  await team.run(["alice"]);
  assert.deepEqual([lab.remotePaths().filter(path => !path.startsWith("notes/")), listed().sort()], [["Collaboration/store.json", "Collaboration/tasks/plan.md", "README.md", "Tools/Script.md", "Tools/obsidian/access.json"], ["collaboration/", "tools/"]]);
});

for (const [what, hold] of [
  ["came back empty and waits for the member's decision", async ({ alice }) => {
    alice.restart();
    alice.write("Notes/Plan.md", "");
    await alice.sync("startup");
    return () => alice.engine.restoreEmptied();
  }],
  ["has not arrived yet, because another program holds its old version", async ({ alice, bob, team }) => {
    let isOpen = true;
    alice.faults.before("rename", { times: Infinity }, entry => { if (isOpen && /^notes\/plan\.md$/i.test(entry.path)) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); });
    bob.edit("Notes/Plan.md", byBob);
    await team.run(["bob", "alice"]);
    return async () => { isOpen = false; };
  }],
]) {
  test(`a folder keeps its old letter case for the team while a file in it ${what}, and nothing of it is lost`, async t => {
    const at = await teamOf(t), { team, alice, lab, rename, listed, meet } = at, decide = await hold(at), plan = lab.remoteText("Notes/Plan.md");
    await rename(["Notes", "notes"]);
    alice.edit("notes/Weekly.md", byAlice);
    await team.run(["alice", "alice"]);
    assert.deepEqual([lab.remoteText("Notes/Weekly.md"), lab.remoteText("Notes/Plan.md"), listed().includes("notes/")], [byAlice(WEEK), plan, true]);
    await team.clock.until(decide());
    await team.run(["alice", "alice"]);
    await meet("bob");
    assert.deepEqual([lab.remoteText("notes/Weekly.md"), lab.remoteText("notes/Plan.md"), alice.text("notes/Plan.md"), listed()], [byAlice(WEEK), plan, plan, []]);
  });
}

for (const [when, count] of [["has the new names in an ordinary commit and has not merged yet", 3], ["has merged and not moved its branch yet", 4]]) {
  test(`a program that ends when it ${when} merges again after the next start, and what both wrote leads to the page`, async t => {
    const { team, lab, bob, rename, pages, placesNow, takenAwayByMerges } = await teamOf(t);
    await rename(["Notes", "notes"]);
    bob.write("Notes/New.md", NEXT);
    await team.run(["alice"]);
    const tip = lab.tip(), ended = new Promise(resolve => bob.gate.program.endings.add(resolve));
    let seen = 0;
    bob.gate.cutWith(entry => (entry.op === "git commit-tree" && ++seen === count ? "after" : null));
    void bob.engine.cycle("change").catch(() => {});
    await team.clock.until(ended);
    bob.gate.cutWith(null);
    assert.equal(lab.tip(), tip);
    bob.restart();
    if (await bob.clearStaleLock()) await bob.sync();
    await team.run(["bob", "alice"]);
    await team.converged();
    assert.deepEqual(pages(), { ...IN("notes"), "notes/New.md": NEXT });
    assert.deepEqual([await placesNow({ alice: ["notes/Weekly.md"], bob: ["Notes/New.md"] }), takenAwayByMerges()], [["notes/Weekly.md", "notes/New.md"], []]);
  });
}

for (const command of ["git write-tree", "git commit-tree", "git update-index", "git update-ref"]) {
  test(`a page whose old letter case comes back just before "${command}" of the commit has its old name again, with what was written in it`, async t => {
    const { team, alice, rename, renameNow, pages, meet } = await teamOf(t);
    await rename(["Notes/Weekly.md", "Notes/weekly.md"]);
    alice.faults.before(command, {}, async () => { await renameNow("Notes/weekly.md", "Notes/Weekly.md"); alice.edit("Notes/Weekly.md", byAlice); });
    await team.run(["alice", "alice"]);
    await meet("bob", "alice");
    assert.deepEqual(pages(), { ...IN("Notes"), "Notes/Weekly.md": byAlice(WEEK) });
  });

  test(`a program that ends just before "${command}" of the commit leaves the folder whole, and the next start goes on`, async t => {
    const { team, alice, rename, pages, meet } = await teamOf(t);
    await rename(["Notes", "notes"]);
    alice.edit("notes/Weekly.md", byAlice);
    let isCut = false;
    alice.gate.cutWith(entry => { if (isCut || entry.op !== command) return null; isCut = true; return "before"; });
    const ended = new Promise(resolve => alice.gate.program.endings.add(resolve));
    void alice.engine.cycle("change");
    await team.clock.until(ended);
    alice.gate.cutWith(null);
    alice.restart();
    if (await alice.clearStaleLock()) await alice.sync();
    await meet("alice", "bob");
    assert.deepEqual(pages(), { ...IN("notes"), "notes/Weekly.md": byAlice(WEEK) });
  });
}

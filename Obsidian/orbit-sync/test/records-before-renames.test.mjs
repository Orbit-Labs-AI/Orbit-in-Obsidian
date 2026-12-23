import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";

const require = createRequire(import.meta.url);
const { PathMoves } = require("../../orbit-collab-core/path-moves");
const { GitHistory } = require("../../orbit-collab-core/git-history");

const lines = what => `${Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of ${what}.`).join("\n")}\n`, edited = text => text.replace("Line 9 ", "Line nine ");
const PLAN = "notes/plan.md", MOVED = "archive/plan of 2026.md", DRAFT = "notes/draft.md", OTHER = "notes/other.md", BETWEEN = "notes/plan, old.md";
const eventName = event => `Collaboration/log/events/2026-12/${event}.json`;

async function teamOf(t, { files = {}, ...options } = {}) {
  const team = await createTeam(t, { devices: ["alice", "bob"], ...options, files: { ...files, "README.md": "init\n", "archive/README.md": "Old pages.\n", [PLAN]: lines("the plan"), [DRAFT]: lines("the draft"), [OTHER]: "Other.\n" } }), { lab, clock } = team, [alice, bob] = team.devices, names = new Map();
  await team.run(["alice", "bob"]);
  let seen = lab.tip();
  const pause = () => clock.advance(200);
  const world = {
    team, lab, alice, bob,
    async rename(from, to) { await pause(); alice.rename(from, to); alice.engine.noteRenames([[from, to]]); },
    async remove(path) { await pause(); alice.remove(path); alice.engine.noteDeletion(path); },
    async write(path, text) { await pause(); alice.write(path, text); },
    async edit(path) { await pause(); alice.edit(path, edited); },
    async record(name, body, { at = null } = {}) {
      await pause();
      const written = new Date(at ?? alice.time.now()), event = `${String(names.size + 1).padStart(8, "0")}-1111-4111-8111-111111111111`, path = typeof body === "string" ? body : "";
      names.set(event, name);
      const text = JSON.stringify({ schema: 1, id: event, entity: path ? "comment" : "decision", entityId: event, actor: "alice", at: written.toISOString(), parents: [], patch: path ? { text: "Please check.", anchor: { path } } : body });
      alice.write(eventName(event), `${text}\n`);
      return { event, since: written.getTime(), path };
    },
    news() {
      const log = alice.git("-c", "core.quotepath=off", "log", "--reverse", "--no-merges", "--topo-order", "--format=%x01", "-M", "--name-status", `${seen}..HEAD`, "--"), named = line => line.replace(/Collaboration\/log\/events\/2026-12\/([^.]+)\.json/, (_, event) => names.get(event));
      seen = alice.head();
      return log.split("\x01").slice(1).map(part => part.split("\n").filter(Boolean).map(line => named(line).replaceAll("\t", " ")).sort());
    },
    async everywhere(expected) {
      const newcomer = lab.clone("carol", `newcomer-${seen.slice(0, 8)}`);
      for (const [who, folder] of [["the device that renamed", alice.folder], ["the other device", bob.folder], ["a fresh clone", newcomer]]) {
        const moves = new PathMoves({ app: { vault: { adapter: {}, getAbstractFileByPath: () => null } }, git: new GitHistory({ root: folder, gitPath: "git" }), index: null });
        await moves.start();
        try { for (const [{ path, ...record }, place] of expected) assert.deepEqual(moves.trail(path, record), [place], `${names.get(record.event)} on ${who}`); }
        finally { moves.dispose(); }
      }
    },
    async restart() { await clock.until(alice.engine.saveRenames()); alice.restart(); await clock.until(alice.engine.locate()); },
    async commit() { await pause(); await alice.sync("change"); return world.news(); },
    async meet() { await team.run(["bob", "alice"]); await team.converged(); },
    async nextPage(path) { await clock.advance(9 * 86_400_000); alice.write(path, lines("the next page of this name")); await alice.sync("change"); await world.meet(); },
  };
  return world;
}

test("a comment written right before its page is renamed stays with this page when the draft takes the name before the commit, and one written after that belongs to the draft", async t => {
  const { rename, record, commit, meet, everywhere } = await teamOf(t), before = await record("before", PLAN);
  await rename(PLAN, MOVED);
  await rename(DRAFT, PLAN);
  const after = await record("after", PLAN);
  assert.deepEqual(await commit(), [["A before", `R100 ${PLAN} ${MOVED}`], [`R100 ${DRAFT} ${PLAN}`], ["A after"]]);
  await meet();
  await everywhere([[before, MOVED], [after, PLAN]]);
});

test("a comment written right before its page is renamed stays with this page when a new page begins under its name before the commit", async t => {
  const { rename, write, record, commit, meet, everywhere } = await teamOf(t), before = await record("before", PLAN);
  await rename(PLAN, MOVED);
  await write(PLAN, lines("the next plan"));
  const after = await record("after", PLAN);
  assert.deepEqual(await commit(), [["A before", `R100 ${PLAN} ${MOVED}`], ["A after", `A ${PLAN}`]]);
  await meet();
  await everywhere([[before, MOVED], [after, PLAN]]);
});

test("a comment stays with its page when the page is renamed and changed before the commit and somebody makes a new page of the old name days later", async t => {
  const { rename, edit, record, commit, meet, nextPage, everywhere } = await teamOf(t), before = await record("before", PLAN);
  await rename(PLAN, MOVED);
  await edit(MOVED);
  assert.deepEqual(await commit(), [["A before", `R100 ${PLAN} ${MOVED}`], [`M ${MOVED}`]]);
  await meet();
  await nextPage(PLAN);
  await everywhere([[before, MOVED]]);
});

test("a comment written under a name that its page had for a moment stays with the page, also when the next page gets that name", async t => {
  const { rename, record, commit, meet, nextPage, everywhere } = await teamOf(t);
  await rename(PLAN, BETWEEN);
  const between = await record("between", BETWEEN);
  await rename(BETWEEN, MOVED);
  assert.deepEqual(await commit(), [[`R100 ${PLAN} ${BETWEEN}`], ["A between", `R100 ${BETWEEN} ${MOVED}`]]);
  await meet();
  await nextPage(BETWEEN);
  await everywhere([[between, MOVED]]);
});

test("a comment on a new page stays with it when the page gets its name before the first commit, also when another new page begins as this one did", async t => {
  const UNTITLED = "notes/Untitled.md", REPORT = "notes/report.md", { write, rename, record, commit, meet, nextPage, everywhere } = await teamOf(t);
  await write(UNTITLED, lines("the report"));
  const before = await record("before", UNTITLED);
  await rename(UNTITLED, REPORT);
  assert.deepEqual(await commit(), [[`A ${UNTITLED}`], ["A before", `R100 ${UNTITLED} ${REPORT}`]]);
  await meet();
  await nextPage(UNTITLED);
  await everywhere([[before, REPORT]]);
});

test("the time in the record counts, not that of its file, and it still counts after a restart", async t => {
  const { alice, rename, record, commit, meet, everywhere, restart } = await teamOf(t), at = alice.time.now();
  await rename(PLAN, MOVED);
  await rename(DRAFT, PLAN);
  const late = await record("late", PLAN, { at });
  await restart();
  assert.deepEqual(await commit(), [["A late", `R100 ${PLAN} ${MOVED}`], [`R100 ${DRAFT} ${PLAN}`]]);
  await meet();
  await everywhere([[late, MOVED]]);
});

for (const [when, op, count, stage] of [["its second commit is made", "git commit-tree", 2, "before"], ["the branch moves", "git update-ref", 1, "before"], ["the branch has moved", "git update-ref", 1, "after"]]) {
  test(`Obsidian may end when ${when}: the team never sees a part of it, and the comments are still with their pages`, async t => {
    const { team, lab, alice, rename, record, restart, meet, everywhere, news } = await teamOf(t), tip = lab.tip(), before = await record("before", PLAN);
    await rename(PLAN, MOVED);
    await rename(DRAFT, PLAN);
    const after = await record("after", PLAN);
    let seen = 0;
    const ended = new Promise(resolve => alice.gate.program.endings.add(resolve));
    alice.gate.cutWith(entry => (entry.op === op && ++seen === count ? stage : null));
    void alice.engine.cycle("change").catch(() => {});
    await team.clock.until(ended);
    alice.gate.cutWith(null);
    assert.equal(lab.tip(), tip);
    await restart();
    await team.clock.advance(65_000);
    await alice.sync("startup");
    assert.deepEqual(news(), [["A before", `R100 ${PLAN} ${MOVED}`], [`R100 ${DRAFT} ${PLAN}`], ["A after"]]);
    await meet();
    await everywhere([[before, MOVED], [after, PLAN]]);
  });
}

test("when the key signs the first commit and refuses the second, the same commits go out, the last one unsigned, and the comments are still with their pages", async t => {
  const { alice, rename, record, commit, meet, everywhere } = await teamOf(t, { hooks: { signingRequired: () => false } }), folder = mkdtempSync(join(tmpdir(), "orbit-sync-key-")), [key, calls, program] = ["key", "calls", "program"].map(name => join(folder, name));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key]);
  writeFileSync(calls, "");
  writeFileSync(program, `#!/bin/sh\necho sign >> "${calls}"\nif [ "$(wc -l < "${calls}")" -gt 1 ]; then echo "agent refused operation" >&2; exit 1; fi\nexec ssh-keygen "$@"\n`, { mode: 0o755 });
  for (const [option, value] of [["gpg.format", "ssh"], ["user.signingkey", `${key}.pub`], ["gpg.ssh.program", program]]) alice.git("config", option, value);
  alice.git("config", "commit.gpgsign", "true");
  const before = await record("before", PLAN);
  await rename(PLAN, MOVED);
  await rename(DRAFT, PLAN);
  const after = await record("after", PLAN);
  assert.deepEqual(await commit(), [["A before", `R100 ${PLAN} ${MOVED}`], [`R100 ${DRAFT} ${PLAN}`], ["A after"]]);
  assert.deepEqual([readFileSync(calls, "utf8"), alice.git("cat-file", "commit", "HEAD").includes("gpgsig")], ["sign\nsign\n", false]);
  await meet();
  await everywhere([[before, MOVED], [after, PLAN]]);
});

for (const order of [["alice", "bob"], ["bob", "alice"]]) test(`a page that a colleague begins under the name in between stays his, and what he writes in the renamed page follows it (${order.join(", then ")})`, async t => {
  const { team, alice, bob, rename, record, meet, everywhere } = await teamOf(t);
  await rename(PLAN, BETWEEN);
  const between = await record("between", BETWEEN);
  await rename(BETWEEN, MOVED);
  bob.write(BETWEEN, lines("the colleague's page"));
  bob.edit(PLAN, edited);
  await team.run(order, "change");
  await meet();
  assert.deepEqual([alice.text(BETWEEN), alice.text(MOVED), alice.text(PLAN)], [lines("the colleague's page"), edited(lines("the plan")), null]);
  await everywhere([[between, MOVED]]);
});

for (const [where, folder, options] of [["in the private folder", "Private", { hooks: { privateFolder: () => "Private" } }], ["that Git ignores", "Scratch", { files: { ".gitignore": "Scratch/\n" } }]]) {
  test(`a name ${where} never reaches the team, although a comment was written about the page while it was there`, async t => {
    const HERE = `${folder}/plan.md`, { alice, rename, record, commit } = await teamOf(t, options);
    await rename(PLAN, HERE);
    await record("about it", HERE);
    await rename(HERE, MOVED);
    assert.deepEqual(await commit(), [["A about it", `R100 ${PLAN} ${MOVED}`]]);
    assert.ok(!alice.git("log", "--name-only", "--format=").includes(`${folder}/`));
  });
}

for (const [what, from, to] of [["a page", PLAN, "notes/Plan.md"], ["its folder", "notes", "Notes"]]) {
  const NEW = PLAN.replace(from, to);
  test(`a comment written right before ${what} gets another letter case goes out first, and the new letter case with the next commit`, async t => {
    const { alice, rename, record, commit, meet, everywhere } = await teamOf(t), before = await record("before", PLAN);
    if (from === PLAN) await rename(from, to);
    else {
      alice.rename(from, to);
      alice.engine.noteRenames([PLAN, DRAFT, OTHER].map(path => [path, path.replace(from, to)]));
    }
    const after = await record("after", NEW);
    assert.deepEqual([await commit(), alice.status().skipped, alice.engine.dirty], [[["A after", "A before"]], [], true]);
    assert.ok((await commit()).flat().includes(`R100 ${PLAN} ${NEW}`));
    await meet();
    await everywhere([[before, NEW], [after, NEW]]);
  });
}

test("a comment that cannot go out holds the new letter case of its page back for one step only", async t => {
  const NEW = "notes/Plan.md", { alice, rename, record, commit } = await teamOf(t, { hooks: { filterCommit: async list => ({ stage: list.map(({ path }) => path).filter(path => !path.includes("/log/events/")), revert: [] }) } });
  await record("held", PLAN);
  await rename(PLAN, NEW);
  assert.deepEqual([await commit(), await commit(), alice.status().skipped], [[], [[`R100 ${PLAN} ${NEW}`]], []]);
});

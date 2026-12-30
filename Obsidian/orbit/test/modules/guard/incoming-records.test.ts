import assert from "node:assert/strict";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { enforceRules, updateRule } from "../../../src/contracts/access.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { trustDevice } from "../../../src/contracts/identity.ts";
import { files, Orbit, updateSettings } from "../../../src/kernel/index.ts";
import { merge } from "../../../src/shared/merge/index.ts";
import { openTeamWorld, setupTeam, kept, assertWaits } from "./incoming-world.ts";

test("a change that no commit on the main line explains waits, also after a restart", {
  tags: ["access.enforce", "sync.skipped-files"],
}, async t => {
  const older = "Finance/Budget.md", newer = "Finance/Plan.md";
  const { world, alice } = await setupTeam(t, { [older]: "First draft\n" });
  await world.warmFolders(alice, "Finance");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();
  const fork = (await alice.git("ls-remote", "origin", "refs/heads/main")).split("\t")[0]!;
  await alice.write(older, kept);
  await alice.write(newer, kept);
  await alice.sync();
  assert.equal(await world.there(newer), kept.trim());

  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async (dir, runGit) => {
    await runGit("branch", "-m", "main", "theirs");
    await runGit("checkout", "-q", "-b", "main", fork);
    await writeFile(join(dir, "Side.md"), "Written beside it\n", "utf8");
    await runGit("add", "-A");
    await runGit("commit", "-qm", "side");
    await runGit("merge", "-q", "--no-ff", "--no-commit", "theirs");
    await runGit("checkout", "-q", fork, "--", older);
    await runGit("rm", "-qf", newer);
  });
  assert.equal(await world.there(newer), null);
  await alice.sync();
  for (const path of [older, newer]) await assertWaits(alice, path, "rights-unread");
  await alice.restart();
  await alice.sync();
  for (const path of [older, newer]) await assertWaits(alice, path, "rights-unread");
});

for (const [state, spoil] of [
  ["missing", (file: string) => rm(file)],
  ["too large to read", async (file: string) => writeFile(file, await readFile(file, "utf8") + " ".repeat(5_000_000) + "\n")],
  ["not text", (file: string) => writeFile(file, Uint8Array.of(0xff, 0xfe, 0xff))],
] as const) test("an arriving edit waits while the record of the rules at its commit is " + state, {
  tags: ["access.enforce", "sync.skipped-files"],
}, async t => {
  const path = "Finance/Budget.md";
  const { world, alice } = await setupTeam(t, { [path]: kept });
  await world.warmFolders(alice, "Finance");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();
  const intact = (await alice.git("ls-remote", "origin", "refs/heads/main")).split("\t")[0]!;
  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
    for (const file of await readdir(join(dir, "Orbit-Ob/log"), { recursive: true }))
      if (file.endsWith(".jsonl") && (state === "missing" || (await readFile(join(dir, "Orbit-Ob/log", file), "utf8")).includes('"in":"access.places"')))
        await spoil(join(dir, "Orbit-Ob/log", file));
  });
  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
    await writeFile(join(dir, path), "Arrived\n", "utf8");
  });
  await alice.sync();
  await assertWaits(alice, path, "incoming-rights");
  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async (_dir, runGit) => {
    await runGit("checkout", "-q", intact, "--", "Orbit-Ob/log");
  });
  await alice.sync();
  await assertWaits(alice, path, "incoming-rights");
  await alice.restart();
  await alice.sync();
  await assertWaits(alice, path, "rights-unread");
});

for (const timing of ["in the same push", "in an earlier push", "before a restart"] as const)
  test("incoming edits respect the available rules when a damaged log arrived " + timing, {
    tags: ["access.enforce", "sync.skipped-files"],
  }, async t => {
    const budget = "Finance/Budget.md", plan = "Plans/Next.md", open = "Open/Note.md";
    const { world, alice } = await setupTeam(t, { [budget]: kept, [plan]: kept, [open]: kept });
    await world.warmFolders(alice, "Finance", "Plans");
    for (const path of ["Plans", "Finance"]) {
      await alice.press(updateRule, { path, owners: { add: ["alice"] }, edits: "owners" });
      await alice.sync();
    }

    const together = timing === "in the same push";
    const writeEdits = async (dir: string) => {
      for (const path of [budget, plan, open]) await writeFile(join(dir, path), "Arrived\n");
    };
    let damaged = "";
    await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
      const logs = join(dir, "Orbit-Ob/log");
      for (const name of await readdir(logs, { recursive: true })) {
        if (!name.endsWith(".jsonl")) continue;
        const file = join(logs, name), text = await readFile(file, "utf8");
        if (!text.includes('"in":"access.places"') || !text.includes('"Finance"')) continue;
        damaged = join("Orbit-Ob/log", name);
        await writeFile(file, "{\n");
        if (together) await writeFile(file + ".conflict.jsonl", "Conflict copy\n");
      }
      assert.ok(damaged);
      if (together) await writeEdits(dir);
    });
    const seat = together ? alice : await world.addSeat("Tablet", "dana");
    if (!together) {
      assert.equal(await seat.read(damaged), "{\n");
      await seat.press(trustDevice, { key: alice.key, person: alice.person });
      await seat.sync();
      if (timing === "before a restart") await seat.restart();
      await world.rawPush("Bob", "2+bob@users.noreply.github.com", writeEdits);
    }
    await seat.sync();

    await assertWaits(seat, plan, "incoming-rights");
    await assertWaits(seat, budget, together ? "incoming-rights" : "rights-unread");
    if (together) assert.equal(await seat.read(open), "Arrived\n");
    else await assertWaits(seat, open, "rights-unread");
  });

test("an arriving edit is judged by the rules that a former maintainer switched on, though his part can't be proven any more", {
  tags: ["access.enforce", "sync.skipped-files"],
}, async t => {
  const path = "Finance/Budget.md", open = "Open/Note.md";
  const world = await openTeamWorld(t, { [path]: kept, [open]: "Before\n" }, { maintainers: ["alice", "carol"] });
  const alice = await world.addSeat("Alice", "alice");
  await world.waitRole(alice, "maintainer");
  await alice.press(updateSettings, { for: "team", set: { [privateFolder.id]: "", [enforceRules.id]: true } });
  await alice.sync();
  const carol = await world.addSeat("Carol", "carol"), dana = await world.addSeat("Dana", "dana");
  await world.connectAndTrust([alice, carol, dana]);
  await world.warmFolders(alice, "Finance");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();
  await carol.sync();
  await dana.sync();
  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async dir => {
    await writeFile(join(dir, path), "Arrived\n", "utf8");
    await writeFile(join(dir, open), "After\n", "utf8");
  });
  const left = await world.rawPush("Carol", "1+carol@users.noreply.github.com", async dir => {
    await writeFile(join(dir, "Handover.md"), "Alice hands over to Carol\n", "utf8");
  });
  const roster = { verified: true, genesis: null, maintainers: ["carol"], diverged: false, terms: [{ commit: left, roles: { alice: true } }] };
  await carol.sync();
  carol.prove(roster);
  await carol.restart();
  await world.waitRole(carol, "maintainer");
  await carol.press(updateSettings, { for: "team", set: { [enforceRules.id]: true } });
  await carol.sync();
  await dana.sync();
  await assertWaits(dana, path, "incoming-rights");
  dana.prove(roster);
  await dana.restart();
  await dana.sync();
  assert.equal(dana.orbit.me.setting(enforceRules), true);
  await assertWaits(dana, path, "incoming-rights");
  assert.equal(await dana.read(open), "After\n");
});

test("an edit from before the team kept any record doesn't wait, though it arrives after the rules", {
  tags: ["access.enforce", "sync.skipped-files"],
}, async t => {
  const path = "Finance/Budget.md";
  const { world, alice } = await setupTeam(t, { [path]: "Before\n" });
  await world.warmFolders(alice, "Finance");
  await alice.press(updateRule, { path: "Finance", owners: { add: ["alice"] }, edits: "owners" });
  await alice.sync();
  const first = (await alice.git("rev-list", "--max-parents=0", "HEAD")).trim();
  await world.rawPush("Bob", "2+bob@users.noreply.github.com", async (dir, runGit) => {
    await runGit("branch", "-m", "main", "theirs");
    await runGit("checkout", "-q", "-b", "main", first);
    await writeFile(join(dir, path), "After\n", "utf8");
    await runGit("commit", "-qam", "early edit");
    await runGit("merge", "-q", "--no-ff", "--no-commit", "theirs");
  });
  await alice.sync();
  assert.equal(await alice.read(path), "After\n");
});

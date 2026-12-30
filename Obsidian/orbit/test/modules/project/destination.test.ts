import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { connectProject, createProject, getDestination, getHome, moveFolder, projects, sameDestination, updateProject } from "../../../src/contracts/project.ts";
import type { OldSource } from "../../../src/contracts/old-records.ts";
import { oldProjects } from "../../../src/modules/project/old/import.ts";
import { recordProof } from "../../../src/shared/record-proof.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";
import { World } from "../../kit/world/world.ts";
import { meet, open, sync, trust } from "./fixture.ts";

const sha20 = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 20);
function forgedLog(deviceId: string, acts: readonly Record<string, unknown>[], seal: { readonly seal: string; readonly sig?: string } = { seal: "" }): [string, string] {
  const body = acts.map(act => JSON.stringify(act) + "\n").join("");
  const footer = JSON.stringify({ seal: seal.seal, of: acts.length, sum: sha20(body), ...(seal.sig !== undefined && { sig: seal.sig }) }) + "\n";
  const full = body + footer;
  const first = acts[0]! as { act: string; n: number }, last = acts.at(-1)! as { n: number };
  return [`log/${deviceId}/${first.act.split(".")[0]}-${first.n}-${last.n}.${sha20(full)}.jsonl`, full];
}

test("only a project's own repositories accept destinations; removing one keeps its notes and every other destination", { tags: ["project.binding"] }, async t => {
  const path = "Book/Intro.md", at = await open({ notes: { "Book/": 0, [path]: 1 } });
  t.after(() => at.device.close());
  const { project } = (await at.call(createProject, { name: "Book", folders: ["Book"], repositories: ["Lab/One", "Lab/Two"] })).out;
  const row = () => at.me.get(projects, project)!;
  await at.call(connectProject, { project, branches: { "LAB/One": "release/v1" }, targets: { "Lab/One": "Docs", "lab/two": "guides/New" } });
  assert.deepEqual(row().branches, { "lab/one": "release/v1" });
  for (const target of ["a/../b", ".", ".git", "a/.hidden", "a\\.private", "a/./b"]) {
    await assert.rejects(at.call(connectProject, { project, targets: { "lab/one": target } }), { code: "invalid" });
  }
  await assert.rejects(at.call(connectProject, { project, branches: { "else/where": "main" } }), { code: "invalid" });
  await at.call(connectProject, { project, targets: { "LAB/TWO": null } });
  assert.deepEqual(row().targets, { "lab/one": "Docs" });
  await at.call(connectProject, { project, targets: { "lab/two": "guides" } });
  await at.call(updateProject, { project, set: { repositories: { remove: ["LAB/ONE"] } } });
  assert.deepEqual([row().repositories, row().branches, row().targets, Object.values(row().folders)], [["Lab/Two"], {}, { "lab/two": "guides" }, ["Book"]]);
  assert.equal(at.vault.service.get(path)?.folder, false);
});

test("creating a project at the vault root requires approval and a refused call leaves the root free", { tags: ["project.binding"] }, async t => {
  const at = await open({});
  t.after(() => at.device.close());
  const agent = at.orbit.as({ person: "ada", agent: { id: "writer" } }, "agent");
  const input = { name: "Whole vault", folders: [""] };
  await assert.rejects(at.world.finish(agent.call(createProject, input)), { code: "ask-first" });
  assert.equal([...at.me.all(projects)].length, 0);
  const { project } = (await at.call(createProject, input)).out;
  assert.deepEqual(Object.values(at.me.get(projects, project)!.folders), [""]);
});

test("the deepest project wins, a personal root supplies defaults, and an agent proposes rather than changing the branch", { tags: ["project.binding"] }, async t => {
  const path = "Book/Chapter/Intro.md", at = await open({ notes: { "Book/": 0, "Book/Chapter/": 0, [path]: 1, "Other.md": 1 } });
  t.after(() => at.device.close());
  const find = async (path: string, repository?: string) => (await at.call(getDestination, { path, ...repository && { repository } })).out;
  await assert.rejects(find(path), { code: "no-destination" });
  const root = (await at.call(createProject, { name: "Root", folders: [""], repositories: ["lab/root"] })).out.project;
  await at.call(createProject, { name: "Book", folders: ["Book"], repositories: ["lab/outer"] });
  const { project } = (await at.call(createProject, { name: "Chapter", folders: ["Book/Chapter"], repositories: ["lab/one", "lab/two"] })).out;
  await at.call(connectProject, { project, branches: { "lab/two": "next" }, targets: { "lab/two": "docs/Pages" } });
  assert.deepEqual(await find(path, "Lab/TWO"), { project, repository: "lab/two", branch: "next", path: "docs/Pages/Intro.md" });
  const shown = await find(path);
  assert.deepEqual(shown, { project, repository: "lab/one", branch: null, path: null });
  assert.ok(sameDestination(shown, await find(path)));
  for (const change of [{ project: root }, { repository: "lab/two" }, { branch: "other" }, { path: "other.md" }]) {
    assert.ok(!sameDestination(shown, { ...shown, ...change }));
  }
  assert.deepEqual(await find("Other.md"), { project: root, repository: "lab/root", branch: null, path: null });
  await assert.rejects(find(path, "lab/root"), { code: "no-destination" });
  await assert.rejects(find(".hidden/Intro.md"), { code: "hidden" });
  const agent = at.orbit.as({ person: "ada", agent: { id: "alphaino" } }, "agent");
  await assert.rejects(at.world.finish(agent.call(connectProject, { project, branches: { "lab/two": null } }, { expect: at.me.get(projects, project)!.$.revision })), { code: "ask-first" });
  assert.equal((await find(path, "lab/two")).branch, "next");
  at.vault.moveFolder("Book/Chapter", "New");
  await at.world.run();
  assert.ok(!sameDestination(shown, await find(path)));
});

test("both devices recheck the current rights of the deciding writers, including a branch cleared offline", { tags: ["project.binding"] }, async t => {
  const world = new SigningWorld(42), path = "Notes/Start.md", notes = { "Notes/": 0, [path]: 1 };
  const verified = new Set(["ada", "bob"]);
  const a = await open({ team: true, world, notes, verified }), b = await open({ team: true, world, notes, verified, person: "bob" });
  t.after(async () => { await a.device.close(); await b.device.close(); });
  for (const at of [a, b]) at.orbit.setRole("maintainer");
  const { project } = (await a.call(createProject, { name: "Guide", folders: ["Notes"], repositories: ["lab/docs", "lab/other"] })).out;
  await a.call(connectProject, { project, branches: { "lab/docs": "v1" } });
  await meet(a, b);
  assert.equal((await b.call(getDestination, { path })).out.branch, "v1");
  await b.call(connectProject, { project, branches: { "lab/docs": null } });
  await b.call(updateProject, { project, set: { repositories: { add: ["lab/bob"] } } });
  verified.delete("bob");
  await meet(a, b);
  assert.equal(a.identity()?.isCurrent?.(), true, "device cards have been checked before testing the writers' current roles");
  await assert.rejects(a.call(getDestination, { path }), { code: "unconfirmed" });
  await assert.rejects(a.call(getDestination, { path, repository: "lab/bob" }), { code: "unconfirmed" });
  assert.equal((await a.call(getDestination, { path, repository: "lab/other" })).out.branch, null);
  verified.add("bob");
  assert.equal((await a.call(getDestination, { path })).out.branch, null);
  verified.delete("ada");
  await assert.rejects(b.call(getDestination, { path }), { code: "unconfirmed" });
  await assert.rejects(a.call(getDestination, { path: "Notes/Private/Secret.md" }), { code: "private" });
});

test("a project lead without maintainer rights cannot change even the default repositories", { tags: ["project.binding"] }, async t => {
  const path = "Work/Public.md", at = await open({ team: true, notes: { "Work/": 0, [path]: 1 }, verified: new Set(["ada"]) });
  t.after(() => at.device.close());
  at.orbit.setRole("maintainer");
  const { project } = (await at.call(createProject, { name: "Book", folders: ["Work"], repositories: ["Lab/Primary", "Lab/Secondary"] })).out;
  at.orbit.setRole(null);
  await at.call(updateProject, { project, set: { about: "Still editable" } });
  for (const repositories of [{ remove: ["Lab/Primary"] }, { add: ["Lab/Other"] }, { order: ["Lab/Secondary", "Lab/Primary"] }]) {
    await assert.rejects(at.call(updateProject, { project, set: { repositories } }), { code: "not-allowed" });
  }
  await assert.rejects(at.call(createProject, { name: "Other", repositories: ["Lab/Other"] }), { code: "not-allowed" });
  assert.equal((await at.call(getDestination, { path })).out.repository, "Lab/Primary");
});

for (const team of [true, false]) test(`${team ? "Team" : "Solo"}: agents ask before replacing repositories or shadowing a shared folder`, { tags: ["project.binding"] }, async t => {
  const at = await open({ team, notes: { "Work/": 0, "Work/Sub/": 0, "Free/": 0 } });
  t.after(() => at.device.close());
  if (team) at.orbit.setRole("maintainer");
  const { project } = (await at.call(createProject, { name: "Book", folders: ["Work"], repositories: ["Lab/Primary"] })).out;
  await at.call(connectProject, { project, branches: { "Lab/Primary": "release" } });
  const expect = at.me.get(projects, project)!.$.revision;
  const agent = at.orbit.as({ person: "ada", agent: { id: "writer" } }, "agent");
  const repositories = { remove: ["Lab/Primary"], add: ["Other/Repo"] };
  await assert.rejects(at.world.finish(agent.call(updateProject, { project, set: { repositories } }, { expect })), { code: "ask-first" });
  for (const binding of [{ folders: ["Work/Sub"] }, { repositories: ["Other/Repo"] }]) {
    await assert.rejects(at.world.finish(agent.call(createProject, { name: "Shadow", ...binding })), { code: "ask-first" });
  }
  await assert.rejects(at.world.finish(agent.call(moveFolder, { from: "Work", to: "Free" }, { expect })), { code: "ask-first" });
  assert.equal(at.me.get(projects, project)!.$.revision, expect);
  assert.equal([...at.me.all(projects)].length, 1);
});

test("two offline claims for the same folder cannot pick a publishing project by key", { tags: ["project.binding"] }, async t => {
  const world = new World(), notes = { "Book/": 0, "Book/Intro.md": 1 };
  const a = await open({ world, notes }), b = await open({ world, notes });
  t.after(async () => { await a.device.close(); await b.device.close(); });
  for (const [at, name] of [[a, "One"], [b, "Two"]] as const) {
    await at.call(createProject, { name, folders: ["Book"], repositories: ["Lab/" + name] });
  }
  await meet(a, b);
  const path = "Book/Intro.md";
  assert.equal((await a.call(getHome, { path })).out.rivals.length, 1);
  await assert.rejects(a.call(getDestination, { path }), { code: "unconfirmed" });
});

test("unresolved branches and targets block only the affected destinations", { tags: ["project.binding"] }, async t => {
  const world = new World(), path = "Book/Intro.md", notes = { "Book/": 0, [path]: 1 };
  const a = await open({ world, notes }), b = await open({ world, notes });
  t.after(async () => { await a.device.close(); await b.device.close(); });
  const { project } = (await a.call(createProject, { name: "Book", folders: ["Book"], repositories: ["lab/a", "lab/b", "lab/c"] })).out;
  await meet(a, b);
  for (const [at, value] of [[a, "staging"], [b, "production"]] as const) {
    await at.call(connectProject, { project, branches: { "lab/a": value }, targets: { "lab/b": value } });
  }
  await meet(a, b);
  await assert.rejects(a.call(getDestination, { path }), { code: "unconfirmed" });
  await assert.rejects(b.call(getDestination, { path, repository: "LAB/B" }), { code: "unconfirmed" });
  assert.equal((await a.call(getDestination, { path, repository: "lab/c" })).out.repository, "lab/c");
});

test("a GitHub destination migrates once, while a different server stays in the import remarks", { tags: ["project.legacy-records", "project.binding"] }, async t => {
  const at = await open();
  t.after(() => at.device.close());
  const reader = oldProjects(at.me);
  const source: OldSource = {
    edition: "team", roster: [], async pause() {}, file: () => null, project: () => null, person: () => null, isHere: () => true, private: () => false,
    async *files() {
      yield { path: "Tools/obsidian/projects.json", text: JSON.stringify({ schema: 1, projects: {
        one: { name: "One", repo: "Lab/Guide", branch: "next", docs: "docs/Pages" },
        two: { name: "Two", repo: "Lab/Other", host: "git.example.org", branch: "offline" },
      } }) };
    },
  };
  const lookup = await reader.projects!(source, new Set()), remarks: string[] = [], destinations = [];
  for await (const item of reader.read({ ...source, project: lookup })) {
    if ("remark" in item) { if (item.remark.is === "later") remarks.push(item.remark.words!); continue; }
    const values = item.record.values!;
    destinations.push([values.repositories, values.branches, values.targets]);
  }
  assert.deepEqual(destinations, [[["Lab/Guide"], { "lab/guide": "next" }, { "lab/guide": "docs/Pages" }], [[], {}, {}]]);
  assert.equal(remarks.length, 1);
  assert.match(remarks[0]!, /git\.example\.org\/Lab\/Other.*offline/);
});

test("core-185: unsigned or bad-signature acts naming a maintainer never alter project bindings or pass getDestination; signed changes work and ordinary edits stay readable", { tags: ["project.binding"] }, async t => {
  const world = new SigningWorld(85), path = "Notes/Start.md", notes = { "Notes/": 0, [path]: 1, "Other/": 0, "Other/Trap.md": 1 };
  const verified = new Set(["ada", "bob"]);
  const a = await open({ team: true, world, notes, verified, person: "ada" });
  const b = await open({ team: true, world, notes, verified, person: "bob" });
  const c = await open({ team: true, world, notes, verified, person: "carol", unsigned: true });
  t.after(async () => { await a.device.close(); await b.device.close(); await c.device.close(); });
  for (const at of [a, b]) at.orbit.setRole("maintainer");

  const { project } = (await a.call(createProject, { name: "Guide", folders: ["Notes"], repositories: ["lab/docs"] })).out;
  await a.call(connectProject, { project, branches: { "lab/docs": "main" }, targets: { "lab/docs": "docs" } });
  await meet(a, b);
  assert.deepEqual((await b.call(getDestination, { path })).out, { project, repository: "lab/docs", branch: "main", path: "docs/Start.md" });

  const stamp = b.me.wrote(projects, project, "branches", "lab/docs")!;
  const [run] = stamp.act.split(".");
  const base = { v: 1, at: "2026-12-29T10:00:00.000Z", device: a.host!.id, by: { person: "ada" }, via: "window", op: "project.connect" };
  const n = stamp.n + 50;
  const seen = b.orbit.store.table(projects).lastChanges(project);
  const forgedActs = [
    { ...base, act: `${run}.${n}`, n, do: [{ in: projects.id, id: project, seen, set: { "branches/lab/docs": "evil", "targets/lab/docs": "hijack" } }] },
    { ...base, act: `${run}.${n + 1}`, n: n + 1, do: [{ in: projects.id, id: project, seen, set: { "repositories/evil/repo": "evil/repo", "$order/repositories": ["evil/repo", "lab/docs"] } }] },
    { ...base, act: `${run}.${n + 2}`, n: n + 2, do: [{ in: projects.id, id: project, seen, set: { "folders/f-evil": "Other", "files/file:evil": true } }] },
    { ...base, act: `${run}.${n + 3}`, n: n + 3, do: [{ in: projects.id, id: project, seen, set: { $gone: true }, for: { $gone: { "*": seen } } }] },
    { ...base, act: `${run}.${n + 4}`, n: n + 4, op: "project.update", do: [{ in: projects.id, id: project, seen, set: { name: "Guide (unsigned note)", about: "Kept readable without proof" } }] },
  ];
  const [forgedPath, forgedBody] = forgedLog(a.host!.id, forgedActs);
  const [badSigPath, badSigBody] = forgedLog(
    a.host!.id,
    [{ ...base, act: `${run}.${n + 5}`, n: n + 5, do: [{ in: projects.id, id: project, seen, set: { "branches/lab/docs": "bad-sig" } }] }],
    { seal: a.host!.key!, sig: "A".repeat(86) },
  );
  b.device.disk.put(forgedPath, forgedBody);
  b.device.disk.put(badSigPath, badSigBody);
  await world.finish(b.orbit.still());
  await world.run();

  const row = b.me.get(projects, project)!;
  assert.ok(row, "unsigned delete never hides the project");
  assert.deepEqual(row.branches, { "lab/docs": "main" });
  assert.deepEqual(row.targets, { "lab/docs": "docs" });
  assert.deepEqual(row.repositories, ["lab/docs"]);
  assert.deepEqual(Object.values(row.folders), ["Notes"]);
  assert.deepEqual(row.files, []);
  const held = new Map(b.orbit.store.unconfirmed().map(one => [one.act.act, one.reason]));
  for (const offset of [0, 1, 2, 3, 5]) assert.equal(held.get(`${run}.${n + offset}`), "signature", `forged binding act +${offset} is held`);
  assert.ok(!held.has(`${run}.${n + 4}`), "ordinary project edit is not held");
  assert.equal(row.name, "Guide (unsigned note)");
  assert.equal((await world.finish(b.me.text(projects, project, "about"))).text, "Kept readable without proof");
  const nameProof = recordProof(b.me.wrote(projects, project, "name"), { workspace: "team", identity: b.identity() });
  assert.equal(nameProof.state, "unproven");
  assert.equal(nameProof.why, "unsigned");
  assert.deepEqual((await b.call(getDestination, { path })).out, { project, repository: "lab/docs", branch: "main", path: "docs/Start.md" });

  // Defense in depth: even on an unsigned device where Store does not filter foreign logs, getDestination refuses unsigned bindings naming a maintainer.
  const [unsignedProjectPath, unsignedProjectBody] = forgedLog(a.host!.id, [{
    ...base,
    act: "forgedwriter01.1",
    n: 1,
    op: "project.create",
    do: [{
      in: projects.id,
      id: "project:forged",
      made: true,
      seen: [],
      set: {
        name: "Forged",
        about: "",
        note: null,
        archived: false,
        "folders/f0": "Notes",
        "repositories/evil/repo": "evil/repo",
        "$order/repositories": ["evil/repo"],
        "branches/evil/repo": "evil",
        "targets/evil/repo": "docs",
      },
    }],
  }]);
  c.device.disk.put(unsignedProjectPath, unsignedProjectBody);
  await world.finish(c.orbit.still());
  await world.run();
  assert.equal(c.me.get(projects, "project:forged")?.branches["evil/repo"], "evil");
  await assert.rejects(c.call(getDestination, { path }), { code: "unconfirmed" });
  // An unsigned device in a team cannot commit project binding fields itself either.
  c.orbit.setRole("maintainer");
  await assert.rejects(c.call(createProject, { name: "Unsigned", folders: ["Other"], repositories: ["lab/unsigned"] }), { code: "not-allowed" });

  // Signed maintainer update succeeds and propagates cleanly.
  await b.call(connectProject, { project, branches: { "lab/docs": "release/v2" }, targets: { "lab/docs": "site" } });
  await meet(a, b);
  assert.deepEqual((await a.call(getDestination, { path })).out, { project, repository: "lab/docs", branch: "release/v2", path: "site/Start.md" });
});

test("core-185: a signed destination from an unconfirmed device waits until that device is confirmed", { tags: ["project.binding"] }, async t => {
  const world = new SigningWorld(86), path = "Notes/Start.md", notes = { "Notes/": 0, [path]: 1 };
  const verified = new Set(["ada", "bob"]);
  const a = await open({ team: true, world, notes, verified, person: "ada" });
  const b = await open({ team: true, world, notes, verified, person: "bob" });
  t.after(async () => { await a.device.close(); await b.device.close(); });
  a.orbit.setRole("maintainer");

  const { project } = (await a.call(createProject, { name: "Guide", folders: ["Notes"], repositories: ["lab/docs"] })).out;
  await a.call(connectProject, { project, branches: { "lab/docs": "v1" } });
  await sync(a, b);

  assert.ok(b.orbit.store.unconfirmed().some(one => one.reason === "device"), "binding acts from unconfirmed device wait in unconfirmed");
  await assert.rejects(b.call(getDestination, { path }), { code: "no-destination" });

  await trust(b, a);
  assert.deepEqual((await b.call(getDestination, { path })).out, { project, repository: "lab/docs", branch: "v1", path: null });
});

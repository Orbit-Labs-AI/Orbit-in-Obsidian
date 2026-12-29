import assert from "node:assert/strict";
import test from "node:test";
import { checkName, createNote, nameProblems } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { getProperties, updatePeople, type About } from "../../../src/contracts/property.ts";
import { contract, implement, Refusal, updateSettings, type Setup } from "../../../src/kernel/index.ts";
import { World } from "../../kit/world/world.ts";
import { Desk, desk } from "../docmodel/desk.ts";

test("checking and making a note share every filename rule, including Windows and Unicode collisions", { tags: ["document.agent-create-update"] }, async () => {
  const one = await desk({ "Café.md": "still here", "Work/Here.md": "", "Templates/Sample.md": "" });
  const cases: [string, keyof typeof nameProblems, string?][] = [
    ["", "empty"], ["   ", "empty"], [".md", "empty"], ["Bad.", "ending"], ["Bad ", "ending"],
    ["NUL", "reserved"], ["aux.notes", "reserved"], ["Lpt9", "reserved"], ["COM¹", "reserved"],
    ["海".repeat(85), "long"], ["x".repeat(253), "long"], ["Cafe\u0301", "taken"], ["CAFÉ.md", "taken"],
    ["Here", "taken", "Work/Here.md"], ["Plan", "no-folder", "Missing"], ["Plan", "no-folder", "../Work"],
    ["Plan", "left-alone", "Templates/Sample.md"],
  ];
  for (const char of '\\/:*?"<>|\u0001') cases.push(["A" + char + "B", "character"]);
  assert.deepEqual(new Set(cases.map(([, why]) => why)), new Set(Object.keys(nameProblems)));
  for (const [title, problem, path] of cases) {
    const input = { title, ...(path && { path }) };
    assert.deepEqual(await one.finish(one.orbit.me.call(checkName, input)), { path: null, problem }, JSON.stringify(input));
    await assert.rejects(one.finish(one.orbit.me.call(createNote, input)), { code: problem }, JSON.stringify(input));
  }
  assert.deepEqual(await one.finish(one.orbit.me.call(checkName, { title: "Photo.MD", path: "Work/Here.md" })), { path: "Work/Photo.md", problem: null });
  assert.equal(one.pages.files.get("Café.md"), "still here");
  assert.equal(one.pages.files.size, 3);
});

test("two callers racing for one portable name leave one body and one refusal", { tags: ["document.agent-create-update"] }, async () => {
  for (const other of ["Café", "CAFE\u0301"]) {
    const one = await desk({});
    const result = await one.world.finish(Promise.allSettled(["Café", other].map((title, n) =>
      one.orbit.me.call(createNote, { title, text: "body " + n }))));
    assert.equal(result.filter(item => item.status === "fulfilled").length, 1);
    assert.equal(result.find(item => item.status === "rejected")?.reason.code, "taken");
    assert.equal(one.pages.files.size, 1);
    assert.equal([...one.pages.files.values()][0], "body " + result.findIndex(item => item.status === "fulfilled"));
  }
});

test("one agent key creates once and returns a version for the next guarded edit", { tags: ["document.agent-create-update"] }, async () => {
  const one = await desk({});
  const input = { title: "Harbour", text: "Draft", key: "first" };
  const make = () => one.agent.call(createNote, input);
  const [a, b] = await one.world.finish(Promise.all([make(), make()]));
  assert.deepEqual(a.out, b.out);
  assert.equal(a.out.path, "Harbour.md");
  assert.equal(one.pages.files.get(a.out.path), "Draft");
  assert.equal((await one.read({ file: a.out.path })).version, a.out.version);
  await assert.rejects(one.finish(one.agent.call(createNote, { ...input, text: "Replacement" })), { code: "reused" });
  assert.equal(one.pages.files.get(a.out.path), "Draft");
  assert.deepEqual(await one.finish(make()), a.out);
});

test("co-authors are tried as the caller, and replay reads the current authors without adding them again", { tags: ["document.agent-create-update", "property.change-authors"] }, async t => {
  const added: string[] = [];
  const about = (path: string): About => ({
    path, people: { authors: [...added], owner: "ada", reviewers: null }, agents: null, types: null, added: null, updated: null, unclear: [],
  });
  const property = contract({ id: "property", name: updatePeople.name, what: updatePeople.what, operations: { getProperties, updatePeople } });
  class Team extends Desk {
    override setup(): Setup { return { ...super.setup(), workspace: { kind: "team", name: "Harbour" } }; }
  }
  const one = new Team(new World(), undefined, true, [
    { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
    { of: property, load: async () => ({ default: implement(property, () => ({
      operations: {
        getProperties: ({ path }) => about(path),
        updatePeople: { async run({ path, authors }, turn) {
          assert.equal(turn.by.person, "ada");
          assert.ok(authors && "add" in authors);
          if (authors.add.includes("missing")) throw new Refusal("no-person", updatePeople.refuses!["no-person"]!);
          added.push(...authors.add);
          return about(path);
        } },
      },
    })) }) },
  ]);
  await one.open();
  t.after(() => one.close());
  await one.finish(one.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  const make = () => one.finish(one.orbit.me.call(createNote, { title: "Launch", key: "launch", authors: ["bo", "missing", "cy", "bo", "ada"] }));
  assert.deepEqual((await make()).missed, ["missing"]);
  assert.deepEqual((await make()).missed, ["missing"]);
  assert.deepEqual(added, ["bo", "cy"]);
  assert.equal(one.pages.files.size, 1);
});

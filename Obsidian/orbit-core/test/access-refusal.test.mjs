import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const access = require("../collab/access.js");
const { editRefusal, can, EDIT_REFUSAL_REASONS } = access;

const refused = (reason, owners = []) => ({ reason, owners, pending: false });
const waiting = (reason, owners = []) => ({ reason, owners, pending: true });

describe("editRefusal: one reading of an edit verdict for every writer", () => {
  const table = [
    ["an allowed verdict", { ok: true, reason: "", owners: [], enforced: true }, {}, null],
    ["an allowed verdict in a managed vault", { ok: true, reason: "", owners: [], enforced: false }, { managed: true }, null],
    ["rules that only remind", { ok: false, reason: "folder", owners: ["alice"], enforced: false }, {}, null],
    ["enforced folder rules name the people in charge", { ok: false, reason: "folder", owners: ["alice", "bob"], enforced: true }, {}, refused("folder", ["alice", "bob"])],
    ["a document policy", { ok: false, reason: "document", owners: ["carol"], enforced: true }, {}, refused("document", ["carol"])],
    ["a protected path is refused even when the rules only remind", { ok: false, reason: "protected", owners: ["maint"], enforced: false }, {}, refused("protected", ["maint"])],
    ["managing the rules is for admins only", { ok: false, reason: "manage", owners: ["maint"], enforced: false }, {}, refused("manage", ["maint"])],
    ["rules still loading wait, whatever enforced says", { ok: false, reason: "loading", owners: ["maint"], enforced: false }, {}, waiting("loading", ["maint"])],
    ["an unknown account waits where rules apply", { ok: false, reason: "unknown", owners: ["maint"], enforced: true }, {}, waiting("unknown", ["maint"])],
    ["an unknown account in a vault without rules writes", { ok: false, reason: "unknown", owners: [], enforced: false }, {}, null],
    ["a verdict without enforced fails closed", { ok: false, reason: "folder", owners: ["alice"] }, {}, refused("folder", ["alice"])],
    ["an unknown reason fails closed as a folder refusal", { ok: false, reason: "no-actor", owners: [], enforced: true }, {}, refused("folder")],
    ["owners that are not logins are left out", { ok: false, reason: "folder", owners: ["alice", "Not A Login", 7, "alice"], enforced: true }, {}, refused("folder", ["alice"])],
    ["no answer in a vault without rules writes", null, {}, null],
    ["no answer in a managed vault waits", null, { managed: true }, waiting("loading")],
    ["a promise is no answer", Promise.resolve({ ok: true }), { managed: true }, waiting("loading")],
    ["an object without a boolean ok is no answer", { reason: "folder", enforced: true }, {}, null],
  ];
  for (const [title, verdict, options, expected] of table) {
    it(title, () => {
      assert.deepEqual(editRefusal(verdict, options), expected);
    });
  }

  it("names every reason that can's verdicts carry", () => {
    assert.deepEqual([...EDIT_REFUSAL_REASONS].sort(), ["document", "folder", "loading", "manage", "protected", "unknown"]);
  });

  it("reads can's own verdicts: loading waits, an enforced folder refuses with its owners, an admin writes", () => {
    const rules = { "Team/": { owners: ["alice"], editors: [] } };
    const context = { rules, enforce: true, protection: null, admins: ["maint"] };
    assert.deepEqual(editRefusal(can({ ...context, loading: true }, "bob", "edit", "Team/a.md")), waiting("loading", ["maint"]));
    assert.deepEqual(editRefusal(can(context, "bob", "edit", "Team/a.md")), refused("folder", ["alice"]));
    assert.equal(editRefusal(can(context, "maint", "edit", "Team/a.md")), null);
    assert.equal(editRefusal(can({ ...context, enforce: false }, "bob", "edit", "Team/a.md")), null);
    assert.deepEqual(editRefusal(can({ ...context, managed: true }, "", "edit", "Team/a.md")), waiting("unknown", ["maint"]));
    assert.equal(editRefusal(can({ rules: {}, enforce: false, admins: [] }, "", "edit", "Notes/a.md")), null);
  });

  it("returns a fresh object, so a caller's change never reaches another caller", () => {
    const verdict = { ok: false, reason: "folder", owners: ["alice"], enforced: true };
    const first = editRefusal(verdict);
    first.owners.push("mallory");
    assert.deepEqual(editRefusal(verdict).owners, ["alice"]);
    assert.deepEqual(verdict.owners, ["alice"]);
  });
});

describe("one vault path for each permission check", () => {
  const context = { admins: ["maint"], protection: { paths: ["Tools/"], allow: [] } };
  it("refuses ambiguous paths even outside a managed vault and on either side of a move", () => {
    for (const p of ["./Tools/a.md", "/Tools/a.md", "Docs/../Tools/a.md", "Tools\\a.md", "Tools//a.md", "C:/Tools/a.md", "Tools/a.md\0", undefined, 12]) {
      for (const v of [can(context, "bob", "edit", p), can(context, "bob", "move", "Notes/a.md", { to: p ?? "" })]) {
        assert.deepEqual([v.ok, v.reason, v.enforced], [false, "unknown", true], String(p));
      }
    }
  });
  it("answers for the vault root, the empty path, which no rule covers, so the answer there tells whether permissions are known", () => {
    for (const action of ["edit", "create", "rename", "move", "delete"]) {
      assert.deepEqual(can({ ...context, managed: true, enforce: true }, "bob", action, ""), { ok: true, reason: "", owners: [], enforced: true }, action);
      assert.equal(can({ ...context, loading: true }, "bob", action, "").reason, "loading", action);
      assert.equal(can(context, null, action, "").reason, "unknown", action);
    }
  });
  it("judges a name that only a Mac can hold by the rules, so that people can go on with the file and give it a name for every device", () => {
    for (const p of ["Acme Inc./Plan.md", "Minutes /a.md", "Notes/a.md.", "A:B test.md", "Work/Icon\r"]) assert.equal(can(context, "bob", "edit", p).ok, true, p);
    assert.equal(can(context, "bob", "rename", "Acme Inc./", { to: "Acme Inc/" }).ok, true);
    assert.equal(can(context, "maint", "manage", "Acme Inc./").ok, true);
    const ruled = { ...context, enforce: true, rules: { "Acme Inc./": { owners: ["ann"], editors: [] } } };
    assert.deepEqual(can(ruled, "bob", "edit", "Acme Inc./Plan.md").owners, ["ann"]);
    assert.equal(can(ruled, "ann", "edit", "Acme Inc./Plan.md").ok, true);
  });
  it("applies the rules of the name that Windows stores to a name with dots or spaces behind it, on either side of a move", () => {
    const ruled = { ...context, enforce: true, rules: { "Finance/": { owners: ["ann"], editors: [] } } };
    for (const [folder, reason, owners] of [["Tools", "protected", ["maint"]], ["Finance", "folder", ["ann"]]]) {
      for (const p of [folder + "./a.md", folder + " /a.md", folder + ". ./a.md"]) {
        for (const v of [can(ruled, "bob", "edit", p), can(ruled, "bob", "move", "Notes/a.md", { to: p })]) assert.deepEqual([v.ok, v.reason, v.owners, v.enforced], [false, reason, owners, true], p);
      }
    }
    assert.equal(can(context, "bob", "edit", "Docs/. ./a.md").reason, "unknown", "Windows stores no name of dots and spaces alone");
  });
  it("preserves folder checks, hidden entries, ordinary files and the internal administrator check", () => {
    assert.equal(can(context, "bob", "edit", "Tools/").reason, "protected");
    for (const file of [".obsidian/app.json", "Images/a #1.png", "资料/", "Café".normalize("NFD")]) assert.equal(can(context, "bob", "edit", file).ok, true);
    assert.equal(can(context, "maint", "manage", "").ok, true);
    assert.equal(can(context, "bob", "manage", "").reason, "manage");
  });
});

describe("protectedFor: the one reading of protection.json's paths and allow entries", () => {
  const { protectedFor } = access;
  const protection = { paths: ["Guides/", "Tools/obsidian/", "README.md"], allow: ["Guides/Drafts/", "Tools/obsidian/members/{login}/"] };
  const table = [
    ["a folder entry protects everything below it", "Guides/Setup.md", "bob", true],
    ["a folder entry protects the folder itself", "Guides", "bob", true],
    ["a folder entry protects the folder itself written with its slash", "Guides/", "bob", true],
    ["a folder entry does not reach a sibling that shares its prefix", "Guides-old/Setup.md", "bob", false],
    ["a file entry protects that file only", "README.md", "bob", true],
    ["a file entry does not protect a longer name", "README.md.bak", "bob", false],
    ["ASCII case does not matter", "guides/setup.md", "bob", true],
    ["Unicode case and composition do not matter", "Guides/Café.md", "bob", true],
    ["an allow entry opens a protected subfolder", "Guides/Drafts/Idea.md", "bob", false],
    ["{login} in an allow entry is the actor", "Tools/obsidian/members/bob/prefs.json", "bob", false],
    ["{login} opens only the actor's own folder", "Tools/obsidian/members/carol/prefs.json", "bob", true],
    ["without an actor, {login} entries open nothing", "Tools/obsidian/members/bob/prefs.json", "", true],
    ["paths outside every entry are free", "Notes/a.md", "bob", false],
  ];
  for (const [title, path, actor, expected] of table) {
    it(title, () => { assert.equal(protectedFor(protection, actor, path), expected); });
  }

  it("an entry matches a path written in the other Unicode normal form, also with {login}", () => {
    const composed = { paths: ["Caf\u00e9/"], allow: ["Caf\u00e9/{login}/"] };
    assert.equal(protectedFor(composed, "", "Cafe\u0301/menu.md"), true);
    assert.equal(protectedFor(composed, "bob", "Cafe\u0301/bob/menu.md"), false);
    assert.equal(protectedFor(composed, "bob", "Cafe\u0301/eve/menu.md"), true);
  });

  it("no protection, or one without paths, protects nothing", () => {
    assert.equal(protectedFor(null, "bob", "Guides/a.md"), false);
    assert.equal(protectedFor({ allow: ["Guides/"] }, "bob", "Guides/a.md"), false);
  });
});

describe("renamedKey: a rule key after a folder rename", () => {
  const { renamedKey } = access;
  it("keeps every segment below the renamed folder, also when lowercasing changes a name's length", () => {
    assert.equal(renamedKey("İstanbul/Notes/x/", "i̇stanbul/", "New/"), "New/Notes/x/");
    assert.equal(renamedKey("Team/Plan.md", "team/", "Group/"), "Group/Plan.md");
    assert.equal(renamedKey("Team/", "Team/", "Group/"), "Group/");
    assert.equal(renamedKey("Teams/Plan.md", "Team/", "Group/"), null);
    assert.equal(renamedKey("Plan.md", "plan.md", "Plans.md"), "Plans.md");
  });
});

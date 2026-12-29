import assert from "node:assert/strict";
import { test } from "node:test";
import type { Edits, PlaceMay, Touch } from "../../../src/contracts/access.ts";
import { Judge, type Asker, type Facts, type People, type Word, type Writer } from "../../../src/modules/access/judge.ts";

const maint: Writer = { person: "maint", maintained: true }, member = (person: string): Writer => ({ person, maintained: false });
interface Rule { readonly owners?: readonly string[]; readonly editors?: readonly string[]; readonly edits?: Edits; readonly by?: Writer | null; readonly old?: boolean; readonly locked?: boolean; readonly agents?: "may" | "never" }
/** A path that ends in / is a folder. Without `edits` the names say it, as in the rules of dev.23: nobody listed means only whoever is in charge. */
const word = (path: string, { owners = [], editors, edits, by = maint, old = false, locked = false, agents }: Rule): Word => {
  const says = edits ?? (editors && (editors.length ? "chosen" : "owners"));
  return {
    path: path.replace(/\/$/, ""), folder: path.endsWith("/"), locked, agents: agents ?? null, duty: "", priority: null, waits: old,
    edits: says ? { is: says, by, old } : null, owners: owners.map(person => ({ person, by })), editors: (editors ?? []).map(person => ({ person, by })),
  };
};
const nobody: People = { owner: null, unclear: false, authors: [] };
const judge = (rules: Readonly<Record<string, Rule | readonly Rule[]>>, { enforced = true, notes = {} }: { enforced?: boolean; notes?: Readonly<Record<string, Partial<People>>> } = {}) => {
  const facts: Facts = { enforced, people: path => ({ ...nobody, ...notes[path] }), maintainers: () => ["maint"], nameOf: person => ({ zh: person, en: person }) };
  return new Judge(Object.entries(rules).flatMap(([path, some]) => [some].flat().map(rule => word(path, rule as Rule))), facts);
};
const as = (person: string, more: Partial<Asker> = {}): Asker => ({ person, solo: false, maintains: person === "maint", ...more });
const agentOf = (person: string, more: Partial<Asker> = {}) => as(person, { agent: { id: "alphaino" } as NonNullable<Asker["agent"]>, ...more });
const said = (may: PlaceMay) => may.yes ? may.reminds ? "reminds" : "yes" : may.code;
const edit = (path: string): Touch => ({ does: "edit", path });

const RULES = { "Finance/": { owners: ["alice"], editors: [] }, "Legal/": { owners: ["carol"], editors: ["carol"] }, "Projects/Old/": { owners: ["maint"], editors: [] } };

test("the folder rules of dev.23 let in and keep out the same people", { tags: ["access.check", "access.rules"] }, () => {
  const rules = judge(RULES), may = (path: string, who = "bob") => said(rules.may(edit(path), as(who)));
  assert.deepEqual([may("Finance/a.md"), may("Legal/a.md"), may("Legal/a.md", "carol"), may("Finance/a.md", "alice"), may("Notes/a.md"), may("Finance/a.md", "maint")], ["in-charge", "in-charge", "yes", "yes", "yes", "yes"]);
  const why = rules.may(edit("Finance/a.md"), as("bob"));
  assert.ok(!why.yes);
  assert.deepEqual([why.ask, why.from, why.says.en], [["alice"], "Finance", "alice is in charge of “Finance”. Ask for the right to edit it."]);
  const free = judge(RULES, { enforced: false }).may(edit("Finance/a.md"), as("bob"));
  assert.deepEqual([said(free), free.yes && free.reminds?.from], ["reminds", "Finance"]);
});

test("people in charge add up along the path, and the nearest word on who can edit counts", { tags: ["access.rules"] }, () => {
  const rules = judge({ "Finance/": { owners: ["alice"], editors: [] }, "Finance/Open/": { edits: "everyone" }, "Finance/Open/Tax/": { owners: ["dan"], editors: ["eve"] }, "Finance/Travel.md": { edits: "everyone" } });
  const may = (path: string, who: string) => said(rules.may(edit(path), as(who)));
  assert.deepEqual(["alice", "bob", "dan", "eve"].map(who => may("Finance/Open/Tax/a.md", who)), ["yes", "in-charge", "yes", "yes"]);
  assert.deepEqual([may("Finance/Open/a.md", "bob"), may("Finance/Travel.md", "bob"), may("Finance/Other.md", "bob"), may("Finance/Openly.md", "bob")], ["yes", "yes", "in-charge", "in-charge"]);
  const about = rules.about("Finance/Open/Tax/a.md")!;
  assert.deepEqual([about.owners, about.edits, about.editors], [[{ person: "dan", from: "Finance/Open/Tax" }, { person: "alice", from: "Finance" }], { is: "chosen", from: "Finance/Open/Tax" }, ["eve"]]);
});

test("a note's own rule goes before the folder's, for its owner, whoever is in charge of it and the chosen", { tags: ["access.check", "access.rules", "access.note-policy"] }, () => {
  const notes = { "Finance/Plan.md": { owner: "ann" }, "Notes/Plan.md": { owner: "ann" } };
  const at = (path: string, edits: Edits | undefined, who: string) => said(judge({ "Finance/": { owners: ["alice"], editors: [] }, [path]: { owners: ["dan"], editors: ["eve"], ...(edits && { edits }), by: member("ann") } }, { notes }).may(edit(path), as(who)));
  const people = ["ann", "dan", "eve", "bob", "alice"];
  assert.deepEqual(people.map(who => at("Notes/Plan.md", "owners", who)), ["yes", "yes", "in-charge", "in-charge", "in-charge"]);
  assert.deepEqual(people.map(who => at("Notes/Plan.md", "chosen", who)), ["yes", "yes", "yes", "in-charge", "in-charge"]);
  assert.deepEqual(people.map(who => at("Finance/Plan.md", "chosen", who)), ["yes", "yes", "yes", "in-charge", "yes"]);
  assert.equal(at("Finance/Plan.md", "everyone", "bob"), "in-charge", "its owner alone can't open a note where the folder is closed");
  assert.equal(said(judge({ "Finance/": { owners: ["alice"], editors: [] }, "Finance/Plan.md": { edits: "everyone", by: member("alice") } }, { notes }).may(edit("Finance/Plan.md"), as("bob"))), "yes");
});

test("a name gives a right only if somebody entered it who may", { tags: ["access.rules", "access.previous-assignments"] }, () => {
  const may = (rule: Rule, who: string, path = "Finance/a.md") => said(judge({ "Finance/": rule }).may(edit(path), as(who)));
  assert.equal(may({ owners: ["bob"], editors: ["bob"], by: member("bob") }, "bob"), "nobody", "a name that somebody entered for himself");
  assert.deepEqual([may({ editors: ["bob"], by: member("carol") }, "bob"), may({ editors: ["bob"], by: null }, "bob"), may({ editors: ["bob"], by: null, old: true }, "bob"), may({ editors: ["bob"] }, "bob")], ["nobody", "nobody", "nobody", "yes"]);
  assert.deepEqual([may({ edits: "everyone", by: member("carol") }, "dan"), may({ edits: "everyone", by: null, old: true }, "dan")], ["nobody", "yes"], "an older version's open folder closed nothing");
  assert.equal(may({ owners: ["bob"], by: member("carol") }, "bob"), "yes", "a name alone closes nothing");
  const note = (by: Writer, owner: string) => said(judge({ "Notes/a.md": { editors: ["bob"], by } }, { notes: { "Notes/a.md": { owner } } }).may(edit("Notes/a.md"), as("bob")));
  assert.deepEqual([note(member("ann"), "ann"), note(member("ann"), "eve"), note(maint, "eve"), note(member("bob"), "ann")], ["yes", "in-charge", "yes", "in-charge"], "whom an earlier owner let in waits for the new one");
  assert.equal(judge({ "Finance/": { editors: ["bob"], by: null, old: true } }).about("Finance/a.md")!.unconfirmed, true);
});

test("of two records for one folder the stricter counts", { tags: ["access.rules"] }, () => {
  const may = (rules: readonly Rule[], who: string) => said(judge({ "Finance/": rules }).may(edit("Finance/a.md"), as(who)));
  const rules = [{ owners: ["alice"], editors: ["bob", "eve"] }, { owners: ["alice", "dan"], editors: ["bob"] }];
  for (const order of [rules, rules.toReversed()]) assert.deepEqual(["alice", "bob", "dan", "eve"].map(who => may(order, who)), ["yes", "yes", "in-charge", "in-charge"]);
  assert.equal(may([{ edits: "everyone" }, { locked: true }], "maint"), "locked");
});

test("a lock holds for everybody and everything in it, but the locked thing can be moved as a whole", { tags: ["access.protect", "access.explorer-changes"] }, () => {
  const rules = judge({ "Box/Safe/": { locked: true }, "Notes/a.md": { locked: true } }), may = (touch: Touch) => said(rules.may(touch, as("me", { solo: true })));
  assert.deepEqual([
    may(edit("Box/Safe/x.md")), may({ does: "create", path: "Box/Safe/new.md" }), may({ does: "delete", path: "Box/Safe/x.md" }), may({ does: "delete", path: "Box" }), may({ does: "hand-over", path: "Notes/a.md" }), may(edit("Notes")),
    may({ does: "move", path: "Box/Safe/x.md", into: "Notes" }), may({ does: "move", path: "Notes/b.md", into: "Box/Safe" }), may({ does: "copy", path: "Notes/b.md", into: "Box/Safe" }),
  ], Array(9).fill("locked"));
  assert.deepEqual([
    may({ does: "move", path: "Box/Safe", into: "Notes" }), may({ does: "move", path: "Box", into: "" }), may({ does: "move", path: "Notes/a.md", into: "Box" }), may({ does: "move", path: "Notes/a.md", into: "Notes" }),
    may({ does: "copy", path: "Box/Safe/x.md", into: "Notes" }), may({ does: "create", path: "Box/new.md" }), may(edit("Notes/b.md")),
  ], Array(7).fill("yes"));
});

test("the nearest word on agents counts, for the agents of a maintainer too, and a folder is asked with all that lies in it", { tags: ["access.protect", "access.explorer-changes"] }, () => {
  const rules = judge({ "Diary/": { agents: "never" }, "Diary/Shared/": { agents: "may" }, "Diary/Shared/mine.md": { agents: "never" } }), may = (touch: Touch, by = agentOf("maint")) => said(rules.may(touch, by));
  assert.deepEqual([may(edit("Diary/a.md")), may(edit("Diary/Shared/a.md")), may(edit("Diary/Shared/mine.md")), may({ does: "move", path: "Diary", into: "Old" }), may({ does: "delete", path: "Diary/Shared" }), may({ does: "copy", path: "x.md", into: "Diary" }), may(edit(""))],
    ["agents", "yes", "agents", "agents", "agents", "agents", "agents"]);
  assert.equal(may({ does: "move", path: "Diary", into: "Old" }, as("maint")), "yes");
});

test("a folder is refused for what is closed inside it, and a move is asked at both ends", { tags: ["access.explorer-changes", "access.lifecycle-right"] }, () => {
  const rules = judge({ "Team/Secret/": { owners: ["alice"], editors: [] }, "Team/mine.md": { edits: "owners", by: member("ann") } }, { notes: { "Team/mine.md": { owner: "ann" } } });
  const may = (touch: Touch, who: string) => said(rules.may(touch, as(who)));
  assert.deepEqual([may({ does: "delete", path: "Team" }, "bob"), may({ does: "move", path: "Team", into: "Old" }, "alice"), may({ does: "delete", path: "Team/Secret" }, "alice"), may({ does: "delete", path: "Team/other.md" }, "bob")], ["in-charge", "in-charge", "yes", "yes"]);
  assert.deepEqual([may({ does: "move", path: "b.md", into: "Team/Secret" }, "bob"), may({ does: "copy", path: "Team/Secret/a.md", into: "Mine" }, "bob"), may({ does: "copy", path: "b.md", into: "Team/Secret" }, "bob"), may({ does: "move", path: "Team/Secret/a.md", into: "Mine" }, "bob")], ["in-charge", "yes", "in-charge", "in-charge"]);
});

test("something new in a closed folder doesn't profit from a note that is open there", { tags: ["access.explorer-changes"] }, () => {
  const rules = judge({ "Team/": { owners: ["alice"], editors: [] }, "Team/open.md": { editors: ["bob"] }, "Free/shut.md": { edits: "owners" } }), may = (touch: Touch) => said(rules.may(touch, as("bob")));
  assert.deepEqual([may(edit("Team/open.md")), may({ does: "create", path: "Team/open.md" }), may({ does: "move", path: "Notes/open.md", into: "Team" }), may({ does: "copy", path: "Notes/open.md", into: "Team" }), may({ does: "move", path: "Notes/shut.md", into: "Free" })],
    ["yes", "in-charge", "in-charge", "in-charge", "nobody"]);
});

test("a path that leads out of the vault is refused, and one that Windows writes elsewhere is asked there too", { tags: ["access.check"] }, () => {
  const rules = judge({ "Acme Inc/": { owners: ["ann"], editors: [] } }), may = (path: string) => said(rules.may(edit(path), as("bob")));
  for (const path of ["../a.md", "Notes/../Acme Inc/a.md", "a/./b.md", "C:/a.md", "Docs/. ./a.md", "..", "a\0.md"]) assert.equal(said(rules.may(edit(path), as("maint"))), "outside", path);
  for (const path of ["Acme Inc./Plan.md", "Acme Inc /Plan.md", "acme inc\\plan.md", "/Acme Inc//Plan.md"]) assert.equal(may(path), "in-charge", path);
  for (const path of ["Minutes /a.md", "Notes/a.md.", "A:B test.md", "Work/Icon\r", ".obsidian/app.json", "Images/a #1.png", "资料/", "Café".normalize("NFD"), "Acme Incorporated/a.md", "...a.md"]) assert.equal(may(path), "yes", path);
  assert.equal(said(rules.may({ does: "move", path: "b.md", into: "../Out" }, as("maint"))), "outside");
});

test("handing over is for the owner or a maintainer, for an author only while nobody owns the note", { tags: ["access.check"] }, () => {
  const may = (people: Partial<People>, who: string) => said(judge({}, { notes: { "a.md": people } }).may({ does: "hand-over", path: "a.md" }, as(who)));
  assert.deepEqual([may({ owner: "ann" }, "ann"), may({ owner: "ann" }, "maint"), may({ owner: "ann", authors: ["bob"] }, "bob"), may({ authors: ["bob"] }, "bob"), may({ authors: ["bob"] }, "dan"), may({ unclear: true, authors: ["bob"] }, "bob")],
    ["yes", "yes", "hand-over", "yes", "hand-over", "hand-over"]);
});

test("what a team leaves to its maintainers is theirs, and who works alone does it himself", { tags: ["access.team-admin-tasks", "access.maintainers"] }, () => {
  const may = (by: Asker) => said(judge({}).may({ does: "look-after" }, by));
  assert.deepEqual([may(as("maint")), may(agentOf("maint")), may(as("bob")), may(as("me", { solo: true }))], ["yes", "yes", "maintainers", "yes"]);
});

test("who sets a rule: maintainers for a folder, for a note also its owner and whoever is in charge above", { tags: ["access.change-rule", "access.protect"] }, () => {
  const rules = judge({ "Finance/": { owners: ["alice"] }, "Finance/a.md": { owners: ["dan"], editors: ["eve"] } }, { notes: { "Finance/a.md": { owner: "ann" } } });
  assert.deepEqual(["maint", "alice", "ann", "dan", "eve"].map(who => said(rules.sets("Finance/a.md", false, as(who)))), ["yes", "yes", "yes", "owner-only", "owner-only"]);
  assert.deepEqual(["maint", "alice"].map(who => said(rules.sets("Finance", true, as(who)))), ["yes", "maintainers"]);
});

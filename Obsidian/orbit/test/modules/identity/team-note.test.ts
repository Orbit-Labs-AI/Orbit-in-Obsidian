import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createMember, identityModule, members, rosterNote, type Members } from "../../../src/contracts/identity.ts";
import { updateSettings, type Module, type Setup } from "../../../src/kernel/index.ts";
import { namesIn, noteAt } from "../../../src/modules/identity/team/members/note.ts";
import { World } from "../../kit/world/world.ts";
import { Desk } from "../docmodel/desk.ts";

const table = (...rows: string[]) => ["| 账号 | 角色 |", "| --- | --- |", ...rows.map(row => `| ${row} | 成员 |`), ""].join("\n");
const keys = (text: string) => namesIn(text).map(({ key, name }) => [key, name]);

test("usernames in backticks in the first column of every table are names, as in dev.23", { tags: ["identity.expected-members"] }, () => {
  assert.deepEqual(keys(`# 名单\n\n${table("`Maint`", "`bob`", "`bob`", "Alice", "`not a login`")}\nMore\n\n${table("`cem-d`")}`), [["gh-maint", "Maint"], ["gh-bob", "bob"], ["gh-cem-d", "cem-d"]]);
  assert.deepEqual(keys("```\n" + table("`bob`") + "```\n"), [], "a table that is only shown as code names nobody");
});

test("without a username the first table gives the names, in the words that a reader sees", { tags: ["identity.expected-members"] }, () => {
  const note = `${table("**陈东**", "[[People/Lin\\|Lin Wei]]", "[Ömer](https://example.org)", "Bob Miller", "bob miller", "", "-", "所有人")}\n${table("Week 1")}`;
  assert.deepEqual(keys(note), [["name:陈东", "陈东"], ["name:lin wei", "Lin Wei"], ["name:ömer", "Ömer"], ["name:bob miller", "Bob Miller"]]);
  assert.deepEqual(keys("No table here, only `bob`."), []);
});

test("a note may be named with or without its ending", { tags: ["identity.expected-members"] }, () => {
  assert.deepEqual([" Team/Roster ", "Team/Roster.md", ""].map(noteAt), ["Team/Roster.md", "Team/Roster.md", ""]);
});

const identity: Module = { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") };
class TeamDesk extends Desk {
  readonly kind: "team" | "solo";
  readonly read_: string[] = [];
  constructor(kind: "team" | "solo") {
    super(new World(), undefined, true, [identity]);
    this.kind = kind;
    const { files } = this.pages, get = files.get.bind(files);
    files.get = path => { this.read_.push(path); return get(path); };
  }
  override setup(): Setup { return { ...super.setup(), workspace: { kind: this.kind, name: "Harbour" } }; }
}
const ROSTER = "Team/Roster.md";

test("names from a note can be chosen before those people join; they are read again when the note changes and never written down", { tags: ["identity.expected-members", "identity.members"] }, async () => {
  const one = new TeamDesk("team");
  one.pages.files.set(ROSTER, table("`bob`", "`cem`"));
  const { me } = await one.open();
  let list: Members | undefined;
  me.items(members, ([item]) => { list = item?.code; });
  await one.world.run();
  const shown = () => list!.list().map(({ key, name, stands }) => [key, name, stands]);
  assert.deepEqual([shown(), one.read_.includes(ROSTER)], [[], false], "no note is read before the team has named one");

  await one.world.finish(me.call(updateSettings, { for: "team", set: { [rosterNote.id]: "Team/Roster" } }));
  await one.world.run();
  assert.deepEqual(shown(), [["gh-bob", "bob", "in-a-note"], ["gh-cem", "cem", "in-a-note"]]);
  await one.world.finish(me.call(createMember, { members: [{ name: "Bob Miller", username: "bob" }] }));
  assert.deepEqual(shown(), [["gh-bob", "Bob Miller", "nobody"], ["gh-cem", "cem", "in-a-note"]], "who is in the list isn't shown twice");

  const hue = list!.of("gh-cem")!.hue;
  one.pages.files.set(ROSTER, table("`cem`", "`dana`"));
  await one.fileChanged(ROSTER);
  assert.deepEqual(shown(), [["gh-bob", "Bob Miller", "nobody"], ["gh-cem", "cem", "in-a-note"], ["gh-dana", "dana", "in-a-note"]]);
  assert.equal(list!.of("gh-cem")!.hue, hue);
  await one.world.run();
  const written = one.disk.names("").map(name => one.disk.peek(name) ?? "");
  assert.ok(written.some(text => text.includes("gh-bob")) && !written.some(text => text.includes("gh-dana") || text.includes("gh-cem")), "the note stays the only source");

  await one.move(ROSTER, "Team/Old.md");
  assert.deepEqual(shown(), [["gh-bob", "Bob Miller", "nobody"]]);
  await one.move("Team/Old.md", ROSTER);
  assert.equal(shown().length, 3);
  await one.world.finish(me.call(updateSettings, { for: "team", set: { [rosterNote.id]: "" } }));
  await one.world.run();
  assert.deepEqual(shown(), [["gh-bob", "Bob Miller", "nobody"]]);
  await one.world.finish(one.orbit.close());
});

test("alone no note is read for names, whatever a setting says", { tags: ["identity.expected-members"] }, async () => {
  const one = new TeamDesk("solo");
  one.pages.files.set(ROSTER, table("`bob`"));
  const { me } = await one.open();
  await one.world.run();
  await one.world.finish(Promise.resolve(me.call(updateSettings, { for: "team", set: { [rosterNote.id]: ROSTER } })).catch(() => null));
  await one.fileChanged(ROSTER);
  assert.ok(!one.read_.includes(ROSTER));
  await one.world.finish(one.orbit.close());
});

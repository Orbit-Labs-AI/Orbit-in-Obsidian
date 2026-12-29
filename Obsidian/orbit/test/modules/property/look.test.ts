import assert from "node:assert/strict";
import test from "node:test";
import { agentEntry, contract, implement, type AgentEntry } from "../../../src/kernel/index.ts";
import { World } from "../../kit/world/world.ts";
import { getRun, listChanges, listRuns, tidyAll, undoTidy } from "../../../src/contracts/property.ts";
import { tagsNamed } from "../../../src/shared/markdown/tags.ts";
import { codeOf, TidyDesk } from "./tidying.ts";

const note = (tags: string, body = "# Note\n", more = "") => `---\nadded: 2026-12-28\nupdated: 2026-12-28\ntags:\n${tags.split(" ").map(tag => `  - ${tag}\n`).join("")}${more}---\n${body}`;
const suggested = (look: { readonly tags: readonly { readonly tag: string; readonly suggested: boolean }[] }) => look.tags.filter(one => one.suggested).map(({ tag }) => tag).sort();

test("a shared answer sees no private paths, counts, examples, queries, cached choices or runs; own chat still can", { tags: ["property.normalize-all", "property.undo"] }, async t => {
  const of = contract({ id: "agent", name: { en: "Agent", zh: "智能体" }, what: { en: "Runs agents.", zh: "运行智能体。" }, uses: [agentEntry] });
  let entry!: AgentEntry;
  const desk = await new TidyDesk("solo", new World(), [{ of, load: async () => ({ default: implement(of, context => { entry = context.use(agentEntry); return {}; }) }) }]).start({
    "Public/Sea.md": "---\ncreated: 2026-12-28\ntags: [sea]\n---\nOcean\n",
    "Private/Diary.md": "---\ncreated: 2026-12-28\nsalary: 999999 USD\ntags: [confidential]\n---\nDiary\n",
    "Private/Find.base": "filters: file.hasTag('sea')\n",
  });
  const stop = new AbortController();
  t.after(() => { stop.abort(); return desk.close(); });
  await desk.world.finish(desk.orbit.part("agent").start());
  const run = { from: desk.orbit.me, agent: { id: "ao" }, signal: stop.signal, bounds: () => ({ yes: true } as const) };
  const shared = entry.open(run), own = entry.open({ ...run, answer: { at: "own-chat" } });
  const both = await desk.done(own.call(listChanges, {})), publicOnly = await desk.done(shared.call(listChanges, {}));
  assert.equal(both.notes, 2);
  assert.equal(both.properties[0]!.examples[0], "999999 USD");
  assert.equal(both.tags.find(({ tag }) => tag === "sea")!.suggested, false);
  assert.equal(publicOnly.notes, 1);
  assert.deepEqual(publicOnly.rows.map(({ path }) => path), ["Public/Sea.md"]);
  assert.deepEqual(publicOnly.properties, []);
  assert.deepEqual(publicOnly.tags, [{ tag: "sea", notes: 1, suggested: true }]);
  assert.equal(await codeOf(desk, shared.call(listChanges, { look: both.choice.look })), "look-again");
  assert.equal(await codeOf(desk, shared.call(tidyAll, both.choice, { key: "not-for-you" })), "look-again");
  const { run: key } = await desk.done(desk.orbit.me.call(tidyAll, both.choice));
  assert.deepEqual((await desk.done(shared.call(listRuns, {}))).runs, []);
  assert.equal((await desk.done(own.call(listRuns, {}))).runs[0]!.run, key);
  assert.equal(await codeOf(desk, shared.call(getRun, { run: key })), "no-run");
  assert.equal(await codeOf(desk, shared.call(undoTidy, { run: key }, { key: "undo" })), "no-run");
});

test("a tag goes from the start only where title, folder or another property says it in every note, and no text, query or base asks for it or for what it stands under", { tags: ["property.tidy-choices"] }, async () => {
  const desk = await new TidyDesk().start({
    "River/Delta.md": note("delta river sea/delta coast"),
    "River/Coast.md": note("coast river"), "River/Dam.md": note("river dam", "# Dam\n\nSee #dam.\n"), "River/Mud.md": note("mud silt", "```dataview\nLIST FROM \"Notes\" WHERE contains(tags, \"mud\")\n```\n"),
    "River/Silt.md": note("silt"), "River/Sand.md": note("sand"), "River/Salt.md": note("salt"), "River/Tide.md": note("tide"),
    "Sea.base": "filters:\n  and:\n    - \"file.hasTag(\\\"sand\\\")\"\n", "Templates/Week.md": "```query\ntag:salt\n```\n", "Notes/Sea.md": "Everything about #sea is here, and `#tide` too.\n",
  });
  const look = await desk.look();
  assert.deepEqual(suggested(look), ["delta", "river"], "coast isn't said by Delta.md, and #sea asks for sea/delta");
  assert.deepEqual(look.tags.find(({ tag }) => tag === "river"), { tag: "river", notes: 3, suggested: true });
  assert.deepEqual([look.choice.removeTags, look.choice.notes, look.rows.filter(({ changes }) => changes.some(({ what, name }) => what === "tag" && name === "river")).length], [["river", "delta"], 3, 3]);
  await desk.close();
});

test("a tag that repeats the kind of the note or an agent is suggested, and the properties of a note outside the folder are no text that asks for it", { tags: ["property.tidy-choices"] }, async () => {
  const kinds = "Types:\n  - Plan\nAgent:\n  - Pi · Opus 5.6\n", desk = await new TidyDesk().start({ "River/Delta.md": note("plan pi mud", "# Delta\n", kinds), "Notes/Sea.md": "---\ntags:\n  - \"#plan\"\n---\n# Sea\n" });
  assert.deepEqual(suggested(await desk.look({ folder: "River" })), ["pi", "plan"]);
  await desk.close();
});

test("a note whose properties are never closed is named with the line, not passed over; three dashes at the very end count as the next head", { tags: ["property.normalize-all"] }, async () => {
  const desk = await new TidyDesk().start({ "A/Open.md": "---\ncreated: 2026-12-28\nNo end\n", "A/Dashes.md": "---\nproject: Estuary\n---\n---" }), look = await desk.look({ removeProperties: ["project"] });
  assert.deepEqual(look.rows.map(({ path, refused, stands }) => [path, refused, stands?.line]), [["A/Dashes.md", null, undefined], ["A/Open.md", "unreadable", 1]]);
  await desk.done(desk.orbit.me.call(tidyAll, look.choice));
  assert.equal(desk.text("A/Dashes.md"), "---\n---\n---");
  await desk.close();
});

test("another choice is another look on the same reading: only what the notes have goes into it, and exactly that goes from the notes", { tags: ["property.tidy-choices", "property.normalize-all"] }, async () => {
  const texts = { "River/Delta.md": note("river mud", "# Delta\n", "project: Estuary\ncost: 120\n"), "River/Coast.md": note("mud", "# Coast\n", "project: Shore\n") }, desk = await new TidyDesk().start(texts), first = await desk.look();
  assert.deepEqual(first.properties, [{ name: "project", notes: 2, examples: ["Shore", "Estuary"] }, { name: "cost", notes: 1, examples: ["120"] }]);
  let reads = 0;
  const { pages } = desk, get = pages.files.get.bind(pages.files);
  pages.files.get = path => { reads += 1; return get(path); };
  const { look } = first.choice, next = await desk.look({ look, removeTags: ["#Mud", "none"], removeProperties: ["cost", "added", "Owner"] });
  assert.deepEqual([reads, next.choice.removeTags, next.choice.removeProperties], [0, ["mud"], ["cost"]]);
  assert.notEqual(next.choice.look, look);
  assert.equal((await desk.look({ look: next.choice.look })).choice.look, next.choice.look);
  assert.equal((await desk.look({ look })).choice.look, look, "the first one still stands");
  assert.deepEqual([await codeOf(desk, desk.orbit.me.call(listChanges, { look: "none" })), await codeOf(desk, desk.orbit.me.call(listChanges, { look, folder: "River" }))], ["look-again", "look-again"]);
  const { run } = await desk.done(desk.orbit.me.call(tidyAll, next.choice));
  assert.deepEqual([...pages.files.values()], [note("river", "# Delta\n", "project: Estuary\n"), "---\nadded: 2026-12-28\nupdated: 2026-12-28\nproject: Shore\n---\n# Coast\n"]);
  await desk.done(desk.orbit.me.call(undoTidy, { run }));
  assert.deepEqual(Object.fromEntries(pages.files), texts);
  await desk.close();
});

test("a look names what it leaves and why, never touches a note of which nothing would be left, and reads on where it stopped", { tags: ["property.normalize-all"] }, async () => {
  const many = Object.fromEntries(Array.from({ length: 520 }, (_, i) => [`Notes/${String(i).padStart(3, "0")}.md`, "---\ncreated: 2026-12-28\n---\n# N\n"])), desk = await new TidyDesk().start({
    ...many, "A/Twice.md": "---\ncreated: 2026-12-28\ncreated: 2026-12-27\n---\n", "A/Bare.md": "---\nproject: Estuary\n---\n\n", "A/Drawing.md": "---\nexcalidraw-plugin: parsed\ncreated: 2026-12-28\n---\n", "Templates/Week.md": "---\ncreated: 2026-12-28\n---\n# W\n",
  });
  const look = await desk.look({ removeProperties: ["project"] }), { rows, next } = await desk.look({ look: look.choice.look, after: look.next! });
  assert.deepEqual([look.choice.notes, look.rows.length, look.next, rows.length, next], [520, 500, 500, 22, null]);
  assert.deepEqual(rows.slice(-2).map(({ path, refused, changes }) => [path, refused, changes.length]), [["A/Bare.md", "empty", 0], ["A/Twice.md", "duplicate", 0]]);
  await desk.close();
});

test("a text speaks of a tag also in code and in a query, with quotes of any kind; the anchor of an address is none", { tags: ["property.tidy-choices"] }, () => {
  assert.deepEqual(tagsNamed("#a, (#b/c) `#d` https://e.org/#f [[G#h]] \"#i\"\n"), ["a", "b/c", "d", "i"]);
  assert.deepEqual(tagsNamed("> ```dataviewjs\n> dv.pages('#j').where(p => p.tags.includes(\\\"k\\\"))\n> ```\n").filter(tag => ["j", "k"].includes(tag)), ["j", "j", "k"]);
});

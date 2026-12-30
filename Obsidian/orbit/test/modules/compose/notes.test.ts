import assert from "node:assert/strict";
import test from "node:test";
import { editThrough, joinNotes, listWorks, moves, showElsewhere, splitNote } from "../../../src/contracts/compose.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { editYaml } from "../../../src/shared/markdown/yaml.ts";
import { MoveDesk, old, target, third } from "./desk.ts";

const note = "# Notebook\n\nOpening.\n\n## Water\n\nA river.[^a] ^flow\n\n## Land\n\nA hill.[^a]\n\n[^a]: Survey.\n";
const original = { [old]: note, [third]: "Read [[Source#^flow]] and [[Source#Land]].\n" };
const twins = {
  [old]: "---\nproject: Delta\ntags: [water, silt]\naliases: [Main]\n---\n# A\n\nFirst.[^n]\n\n[^n]: Ice.\n",
  [target]: "\uFEFF---\r\ntags: [silt, soil]\r\naliases: [Site]\r\n---\r\n# B\r\n\r\nSecond.[^n] ^hill\r\n\r\n###### Detail\r\n\r\n[^n]: Mud.\r\n",
  [third]: "See [[Destination]] and [details](Destination.md#^hill).\n",
};
const host = async (texts: Readonly<Record<string, string>>) => {
  const desk = await new MoveDesk().begin(texts);
  desk.backlinks.set(target, [third]);
  return desk;
};

test("a split uses one work, rewrites every incoming reference, shares a needed definition and undoes the whole operation", { tags: ["compose.split", "compose.links", "compose.undo"] }, async t => {
  const desk = await host(original);
  t.after(() => desk.close());
  const split = () => desk.finish(desk.orbit.me.call(splitNote, { file: old }, { key: "divide" }));
  const answer = await split();
  assert.equal(answer.twice, false);
  assert.deepEqual(answer.made.map(it => it.path), ["Water.md", "Land.md"]);
  assert.equal((await desk.list()).works.length, 1);
  assert.equal([...desk.orbit.me.all(moves)].length, 2);
  assert.match(desk.texts()[old]!, /Opening\.[\s\S]*\[\[Water[\s\S]*\[\[Land/);
  assert.doesNotMatch(desk.texts()[old]!, /A river|A hill/);
  assert.match(desk.texts()["Water.md"]!, /A river[\s\S]*Survey/);
  assert.match(desk.texts()["Land.md"]!, /A hill[\s\S]*Survey/);
  assert.match(desk.texts()[third]!, /Water#\^flow[\s\S]*Land#Land/);
  assert.deepEqual(await split(), answer);
  assert.deepEqual((await desk.undo(answer.work)).stayed, []);
  assert.deepEqual(desk.texts(), original);
  assert.ok([...desk.orbit.me.all(moves)].every(move => move.back));
});

test("cross-section links follow the split and joining the untouched sections back restores the original", { tags: ["compose.split", "compose.join", "compose.links"] }, async t => {
  const source = { ...original, [old]: note.replace("A river.", "A river. See [[#Land]].") };
  const desk = await host(source);
  t.after(() => desk.close());
  const split = await desk.finish(desk.orbit.me.call(splitNote, { file: old }));
  assert.match(desk.texts()["Water.md"]!, /\[\[Land#Land\]\]/);
  for (const item of split.made) desk.backlinks.set(item.path, [old, third]);
  const separated = desk.texts();
  const joined = await desk.finish(desk.orbit.me.call(joinNotes, { files: split.made.map(item => item.path), into: old, headings: false }));
  assert.equal(joined.twice, false);
  assert.deepEqual(desk.texts(), source);
  await desk.undo(joined.work);
  assert.deepEqual(desk.texts(), separated);
});

test("a split refuses colliding titles before writing and never removes a changed source", { tags: ["compose.split", "compose.recover"] }, async t => {
  const desk = await host({ ...original, "LAND.md": "Existing.\n" });
  t.after(() => desk.close());
  await assert.rejects(desk.finish(desk.orbit.me.call(splitNote, { file: old })), { code: "taken" });
  assert.equal(desk.texts()["Water.md"], undefined);
  assert.equal(desk.texts()[old], note);
  desk.pages.files.set(old, note.replace("Land", "Hills"));
  desk.pages.meanwhile = (at, path) => { if (at === "replaced" && path === "Water.md") desk.pages.outside(old, "An edit from another device.\n"); };
  const answer = await desk.finish(desk.orbit.me.call(splitNote, { file: old }));
  assert.equal(answer.twice, true);
  assert.equal(desk.texts()[old], "An edit from another device.\n");
  await desk.undo(answer.work);
  assert.match(desk.texts()["Water.md"]!, /A river/);
});

test("join preserves the first properties, combines tags and aliases, deepens headings up to six, renames footnotes and restores trashed bytes on restart", { tags: ["compose.join", "compose.undo"] }, async t => {
  const desk = await host(twins);
  t.after(() => desk.close());
  const out = await desk.finish(desk.orbit.me.call(joinNotes, { files: [old, target] }));
  const text = desk.texts()[old]!;
  const head = editYaml(text, []);
  assert.ok(head.ok);
  assert.deepEqual(head.values.tags, ["water", "silt", "soil"]);
  assert.deepEqual(head.values.aliases, ["Main", "Site"]);
  assert.equal(head.values.project, "Delta");
  assert.match(text, /# Source\n+## A[\s\S]*# Destination\n+## B[\s\S]*Second\.\[\^n-2\][\s\S]*\n###### Detail/);
  assert.match(text, /\[\^n-2\]: Mud/);
  assert.equal(desk.texts()[target], undefined);
  assert.match(desk.texts()[third]!, /\[\[Source#Destination\]\].*Source\.md#\^hill/);
  await desk.close();
  await desk.begin({});
  await desk.undo(out.work);
  assert.deepEqual(desk.texts(), twins);
  assert.ok([...desk.orbit.me.all(moves)].some(move => move.back));
});

test("a restart just after trash restores the exact note through one undo", { tags: ["compose.join", "compose.recover", "compose.undo"] }, async t => {
  const desk = await host(twins);
  t.after(() => desk.close());
  let cut = false;
  desk.trashed = () => {
    cut = true;
    desk.cut("power");
    throw new Error("app ended");
  };
  const call = desk.orbit.me.call(joinNotes, { files: [old, target] });
  call.then(() => {}, () => {});
  await desk.world.run(desk.world.now + 60_000);
  assert.ok(cut);
  assert.match(desk.texts()[old]!, /Second/);
  await desk.begin({});
  const [row] = (await desk.list()).works;
  assert.equal(row!.state, "done");
  await desk.undo(row!.work);
  assert.deepEqual(desk.texts(), twins);
});

test("join rejects an unclosed fence before trash and a corrected source is restorable on undo", { tags: ["compose.join", "compose.undo"] }, async t => {
  const broken = "# Title\n\n```js\nconst a = 1\n";
  const valid = "First.md";
  const initial = { [old]: "# Existing\n", [valid]: "First.\n", [target]: broken, [third]: "```\n" };
  const desk = await new MoveDesk().begin(initial);
  t.after(() => desk.close());
  desk.incoming = [];
  const trashed: string[] = [];
  desk.trashed = path => { trashed.push(path); };
  const join = () => desk.finish(desk.orbit.me.call(joinNotes, { files: [old, valid, target, third], keep: false }));
  await assert.rejects(join(), { code: "broken" });
  assert.deepEqual(trashed, []);
  assert.deepEqual(desk.texts(), initial);
  assert.equal((await desk.list()).works.length, 0);
  const corrected = { ...initial, [target]: broken + "```\n", [third]: "Another note.\n" };
  for (const [path, text] of Object.entries(corrected)) desk.pages.outside(path, text);
  const answer = await join();
  assert.deepEqual(trashed, [valid, target, third]);
  await desk.undo(answer.work);
  assert.deepEqual(desk.texts(), corrected);
});

test("join never removes a new occupant of a name it trashed", { tags: ["compose.join", "compose.undo"] }, async t => {
  const desk = await host(twins);
  t.after(() => desk.close());
  const out = await desk.finish(desk.orbit.me.call(joinNotes, { files: [old, target] }));
  desk.pages.files.set(target, "A different note.");
  const back = await desk.undo(out.work);
  assert.ok(back.stayed.includes(target));
  assert.equal(desk.texts()[target], "A different note.");
  assert.match(desk.texts()[old]!, /Second/);
});

test("show live makes an ID only once, editing through the embed changes the source, and both actions can be taken back", { tags: ["compose.show", "compose.edit-through", "compose.undo"] }, async t => {
  const texts = { [old]: "Three waves.\n", [target]: "# View\n" };
  const desk = await host(texts);
  t.after(() => desk.close());
  const { blocks, version } = await desk.finish(desk.orbit.me.call(getBlocks, { file: old }));
  const shown = await desk.finish(desk.orbit.me.call(showElsewhere, { file: old, since: version, block: blocks[0]!.at, to: target, as: "live" }));
  const mark = /\^([\w-]+)/.exec(desk.texts()[old]!)?.[1];
  assert.ok(mark);
  assert.ok(desk.texts()[target]!.includes("![[Source#^" + mark + "]]"));
  const view = await desk.finish(desk.orbit.me.call(getBlocks, { file: target }));
  const changed = await desk.finish(desk.orbit.me.call(editThrough, { file: target, at: view.blocks.at(-1)!.at, since: view.version, text: "Four waves." }));
  assert.equal(desk.texts()[old], "Four waves. ^" + mark + "\n");
  await desk.undo(changed.work);
  assert.equal(desk.texts()[old], "Three waves. ^" + mark + "\n");
  await desk.undo(shown.work);
  assert.deepEqual(desk.texts(), texts);
});

test("a link resolving to another source with the same version cannot redirect an edit", { tags: ["compose.edit-through"] }, async t => {
  const passage = "Three waves. ^coast\n";
  const texts = { [old]: passage, [third]: passage, [target]: "![[Source#^coast]]\n" };
  const desk = await host(texts);
  t.after(() => desk.close());
  const view = await desk.finish(desk.orbit.me.call(getBlocks, { file: target }));
  const previous = await desk.finish(desk.orbit.me.call(getBlocks, { file: third }));
  const current = await desk.finish(desk.orbit.me.call(getBlocks, { file: old }));
  assert.equal(previous.version, current.version);
  await assert.rejects(desk.finish(desk.orbit.me.call(editThrough, {
    file: target, at: view.blocks[0]!.at, since: view.version, source: third, sourceSince: previous.version, text: "Four waves.",
  })), { code: "changed" });
  assert.deepEqual(desk.texts(), texts);
});

test("a copy is a dated callout with a link; it cannot be edited as the live source", { tags: ["compose.show", "compose.edit-through"] }, async t => {
  const texts = { [old]: "An observation.\n", [target]: "Collected:\n" };
  const desk = await host(texts);
  t.after(() => desk.close());
  const source = await desk.finish(desk.orbit.me.call(getBlocks, { file: old }));
  const shown = await desk.finish(desk.orbit.me.call(showElsewhere, { file: old, since: source.version, block: source.blocks[0]!.at, to: target, as: "copy" }));
  assert.equal(desk.texts()[old], texts[old]);
  assert.match(desk.texts()[target]!, /> \[!\w+\].*\[\[Source.*\d{4}-\d\d-\d\d[\s\S]*> An observation\./);
  const view = await desk.finish(desk.orbit.me.call(getBlocks, { file: target }));
  await assert.rejects(desk.finish(desk.orbit.me.call(editThrough, { file: target, at: view.blocks.at(-1)!.at, since: view.version, text: "Changed." })));
  await desk.undo(shown.work);
  assert.deepEqual(desk.texts(), texts);
  assert.equal((await desk.finish(desk.orbit.me.call(listWorks, {}))).works.length, 1);
});

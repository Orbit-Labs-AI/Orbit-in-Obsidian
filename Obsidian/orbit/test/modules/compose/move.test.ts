import assert from "node:assert/strict";
import test from "node:test";
import { composeModule, listWorks, moveBlocks, moves, takeOut, tellMoved, undoWork } from "../../../src/contracts/compose.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { noteLinks, type NoteLinks } from "../../../src/contracts/lifecycle.ts";
import { offer, type Of, type Setup } from "../../../src/kernel/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { find, spanOf, type Place } from "../../../src/shared/markdown/place.ts";
import { World } from "../../kit/world/world.ts";
import { Desk } from "../docmodel/desk.ts";

const old = "Source.md", target = "Destination.md", third = "Another.md";
const passage = "Sediment and waves. ^coast";
const initial = { [old]: "# Field notes\n\n" + passage + "\n\nAfter.\n", [target]: "# Report\n\nEnd.\n", [third]: "[[Source#^coast|See here]]\n" };
const module = { of: composeModule, load: () => import("../../../src/modules/compose/index.ts") };

class MoveDesk extends Desk {
  constructor() { super(new World(), undefined, true, [module]); }
  incoming: string[] = [third];
  complete = true;
  override setup(): Setup {
    const base = super.setup(), desk = this;
    const links: NoteLinks = {
      get complete() { return desk.complete; },
      leads: link => [link, link + ".md"].find(path => this.pages.files.has(path)) ?? null,
      write: path => this.pages.files.has(path) ? "[[" + path.replace(/\.md$/, "") + "]]" : null,
      usedBy: path => path === old ? this.incoming : [], uses: () => [], watch: () => () => {},
    };
    return { ...base, services: [...base.services!, offer(noteLinks, links)] };
  }
  async begin(files: Readonly<Record<string, string>> = initial) {
    for (const [path, text] of Object.entries(files)) this.pages.files.set(path, text);
    await this.open();
    await this.world.finish(this.orbit.part("compose").start());
    await this.world.run();
    return this;
  }
  async selection(word = "Sediment"): Promise<Of<typeof moveBlocks.input>> {
    const { version, blocks } = await this.finish(this.orbit.me.call(getBlocks, { file: old }));
    return { file: old, blocks: [blocks.find(block => block.text.includes(word))!.at], since: version, to: target, leave: "nothing" };
  }
  transfer(input: Of<typeof moveBlocks.input>, key = "one") { return this.finish(this.orbit.me.call(moveBlocks, input, { key })); }
  texts() { return Object.fromEntries(this.pages.files); }
  list() { return this.finish(this.orbit.me.call(listWorks, {})); }
  undo(work: Of<typeof undoWork.input>["work"]) { return this.finish(this.orbit.me.call(undoWork, { work })); }
}

test("a move is durable before removal; the same key moves once, incoming references follow, and one undo restores every byte", { tags: ["compose.move", "compose.links", "compose.undo", "compose.follow"] }, async t => {
  const desk = await new MoveDesk().begin();
  t.after(() => desk.close());
  const input = await desk.selection(), written: string[] = [];
  desk.pages.meanwhile = (when, path) => {
    if (when !== "replaced") return;
    written.push(path);
    assert.ok([old, target].some(file => desk.pages.files.get(file)!.includes(passage)));
  };
  const result = await desk.transfer(input);
  assert.equal(result.twice, false);
  assert.equal(result.along.links, 1);
  assert.deepEqual(written, [target, third, old]);
  assert.equal(desk.pages.files.get(old), "# Field notes\n\nAfter.\n");
  assert.equal(desk.pages.files.get(third), "[[Destination#^coast|See here]]\n");
  assert.deepEqual(await desk.transfer(input), result);
  assert.equal(written.length, 3);
  await assert.rejects(desk.transfer({ ...input, leave: "live" }), { code: "reused" });
  const [move] = desk.orbit.me.all(moves);
  assert.equal(move!.version, input.since);
  const [pair] = move!.blocks;
  assert.equal(pair!.was, input.blocks[0]);
  const tree = parse(desk.pages.files.get(target)!);
  const at = find(tree, pair!.is as Place, true);
  assert.ok("at" in at);
  const { from, to } = spanOf(tree, at.at);
  assert.equal(tree.text.slice(from, to), passage);
  assert.deepEqual((await desk.undo(result.work)).stayed, []);
  assert.deepEqual(desk.texts(), initial);
  assert.equal(desk.orbit.me.get(moves, move!.move)?.back, true);
  await desk.undo(result.work);
  assert.equal(written.length, 6);
  assert.deepEqual(desk.texts(), initial);
});

test("a second writer between the copy and removal keeps both texts; undo never discards the only copy", { tags: ["compose.move", "compose.undo"] }, async t => {
  const desk = await new MoveDesk().begin();
  t.after(() => desk.close());
  const input = await desk.selection();
  desk.pages.meanwhile = (when, path) => {
    if (when === "replaced" && path === target) desk.pages.outside(old, "Their edit.\n");
  };
  const out = await desk.transfer(input);
  assert.equal(out.twice, true);
  assert.equal(desk.pages.files.get(old), "Their edit.\n");
  assert.ok(desk.pages.files.get(target)!.includes(passage));
  assert.ok((await desk.undo(out.work)).stayed.includes(old));
  assert.ok(desk.pages.files.get(target)!.includes(passage));
  assert.equal([...desk.orbit.me.all(moves)].length, 0);
});

test("a partial index or an inaccessible reference keeps a link at the old block without naming private notes", { tags: ["compose.links"] }, async () => {
  for (const partial of [true, false]) {
    const secret = "Private/Budget.md", desk = await new MoveDesk().begin({ ...initial, [secret]: "[[Source#^coast]]" });
    desk.incoming = partial ? [] : [secret];
    desk.complete = !partial;
    const moved = await desk.transfer(await desk.selection());
    assert.match(desk.pages.files.get(old)!, /\[\[Destination/);
    assert.equal(desk.pages.files.get(secret), "[[Source#^coast]]");
    assert.equal(moved.along.links, 0);
    assert.ok(!JSON.stringify([moved, await desk.list()]).includes(secret));
    await desk.undo(moved.work);
    assert.equal(desk.pages.files.get(old), initial[old]);
    await desk.close();
  }
});

test("a new note does not overwrite another spelling of its name or accept a reserved Windows name", { tags: ["compose.take-out"] }, async t => {
  const desk = await new MoveDesk().begin();
  t.after(() => desk.close());
  const { file, blocks, since } = await desk.selection();
  const take = (title: string) => desk.finish(desk.orbit.me.call(takeOut, { file, blocks, title, ...(since && { since }) }));
  await assert.rejects(take("CON"), { code: "reserved" });
  await assert.rejects(take("destination"), { code: "taken" });
  assert.deepEqual(desk.texts(), initial);
  const made = await take("Waves");
  assert.deepEqual(made.made, [{ path: "Waves.md", title: "Waves" }]);
  assert.ok(desk.pages.files.get("Waves.md")!.includes(passage));
  assert.match(desk.pages.files.get(old)!, /\[\[Waves/);
  await desk.undo(made.work);
  assert.equal(desk.pages.files.get(old), initial[old]);
});

test("a caller cannot invent an event to move somebody else's discussion", { tags: ["compose.follow"] }, async t => {
  const desk = await new MoveDesk().begin();
  t.after(() => desk.close());
  await assert.rejects(desk.finish(desk.orbit.me.call(tellMoved, { from: "file:x", to: "file:y", move: "move:fake", blocks: [], version: "forged" })), { code: "not-prepared" });
  assert.equal([...desk.orbit.me.all(moves)].length, 0);
});

import assert from "node:assert/strict";
import test from "node:test";
import { composeModule, listWorks, moveBlocks, moves, takeOut, tellMoved, undoWork } from "../../../src/contracts/compose.ts";
import { getBlocks, patchNote } from "../../../src/contracts/docmodel.ts";
import { noteLinks, type NoteLinks } from "../../../src/contracts/lifecycle.ts";
import { agentEntry, contract, files, implement, offer, type AgentEntry, type Files, type Module, type Of, type Setup } from "../../../src/kernel/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { find, spanOf, type Place } from "../../../src/shared/markdown/place.ts";
import { World } from "../../kit/world/world.ts";
import { Desk } from "../docmodel/desk.ts";

const old = "Source.md", target = "Destination.md", third = "Another.md";
const passage = "Sediment and waves. ^coast";
const initial = { [old]: "# Field notes\n\n" + passage + "\n\nAfter.\n", [target]: "# Report\n\nEnd.\n", [third]: "[[Source#^coast|See here]]\n" };
const module = { of: composeModule, load: () => import("../../../src/modules/compose/index.ts") };

class MoveDesk extends Desk {
  constructor(extra: readonly Module[] = []) { super(new World(), undefined, true, [module, ...extra]); }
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
    const vault = (base.services!.find(([service]) => service === files)![1] as { for(): Files }).for();
    const withTrash = offer(files, { for: () => ({ ...vault, trash: async (path: string) => { this.pages.files.delete(path); } }) });
    return { ...base, services: [...base.services!.filter(([service]) => service !== files), withTrash, offer(noteLinks, links)] };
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
  assert.deepEqual(desk.texts(), initial);
  assert.equal([...desk.orbit.me.all(moves)][0]?.back, true);
});

test("a removed or renamed source after the copy stops the move and never publishes a pair", { tags: ["compose.move", "compose.recover"] }, async () => {
  for (const rename of [false, true]) {
    const desk = await new MoveDesk().begin();
    desk.pages.meanwhile = (when, path) => {
      if (when !== "replaced" || path !== target) return;
      if (rename) desk.pages.files.set("Renamed.md", initial[old]);
      desk.pages.files.delete(old);
    };
    const out = await desk.transfer(await desk.selection());
    assert.equal(out.twice, true);
    assert.equal((await desk.list()).works[0]!.state, "twice");
    assert.equal([...desk.orbit.me.all(moves)].length, 0);
    assert.ok(desk.texts()[target]!.includes(passage));
    await desk.close();
  }
});

test("a destination deleted after the backlink write never causes removal from the source", { tags: ["compose.move", "compose.links"] }, async t => {
  const desk = await new MoveDesk().begin();
  t.after(() => desk.close());
  desk.pages.meanwhile = (when, path) => {
    if (when === "replaced" && path === third) desk.pages.files.delete(target);
  };
  const out = await desk.transfer(await desk.selection());
  assert.equal(out.twice, true);
  assert.equal(desk.texts()[old], initial[old]);
  assert.equal([...desk.orbit.me.all(moves)].length, 0);
});

test("two open editors each get exactly one native undo, and a subsequent move undo leaves both notes alone", { tags: ["compose.move", "compose.undo"] }, async t => {
  const desk = await new MoveDesk().begin();
  t.after(() => desk.close());
  const a = desk.pages.open(old), b = desk.pages.open(target);
  const result = await desk.transfer(await desk.selection());
  assert.deepEqual([a.steps, b.steps], [1, 1]);
  a.undo();
  b.undo();
  assert.deepEqual([a.text, b.text], [initial[old], initial[target]]);
  await desk.undo(result.work);
  assert.deepEqual(desk.texts(), initial);
  assert.deepEqual([a.steps, b.steps], [0, 0]);
});

test("one editor undo or an edit in the other note cannot remove the last copy", { tags: ["compose.undo"] }, async () => {
  for (const which of ["old", "new", "edited"] as const) {
    const desk = await new MoveDesk().begin(), a = desk.pages.open(old), b = desk.pages.open(target);
    const result = await desk.transfer(await desk.selection());
    if (which === "old") a.undo();
    if (which === "new") b.undo();
    if (which === "edited") b.type({ from: b.text.length, to: b.text.length, insert: "Later.\n" });
    const { stayed } = await desk.undo(result.work);
    assert.equal(a.text, initial[old]);
    if (which === "edited") { assert.ok(stayed.includes(target)); assert.match(b.text, /Later\./); }
    else assert.equal(b.text, initial[target]);
    await desk.close();
  }
});

test("a section takes renamed footnotes, link definitions and its references along, with the byte order mark and CRLF restored", { tags: ["compose.move", "compose.carry", "compose.undo"] }, async t => {
  const texts = {
    [old]: "\uFEFF# Main\r\n\r\n## Samples\r\n\r\nA sample[^n] and [a book][ref].\r\n\r\n## Keep\r\n\r\nHere.\r\n\r\n[^n]: Mud.\r\n\r\n[ref]: https://a.example/\r\n",
    [target]: "\uFEFF# Report\r\n\r\nPrior[^n] [link][ref].\r\n\r\n[^n]: Ice.\r\n\r\n[ref]: https://b.example/\r\n",
    [third]: "See [[Source#Samples]] and [more](Source.md#Samples).\n",
  };
  const desk = await new MoveDesk().begin(texts);
  t.after(() => desk.close());
  const input = await desk.selection("Samples"), out = await desk.transfer(input);
  assert.doesNotMatch(desk.texts()[old]!, /Mud|Samples/);
  assert.match(desk.texts()[old]!, /Here/);
  assert.match(desk.texts()[target]!, /sample\[\^n-2\]/);
  assert.match(desk.texts()[target]!, /\[ref-2\]: https:\/\/a.example\//);
  assert.equal(desk.texts()[third], "See [[Destination#Samples]] and [more](Destination.md#Samples).\n");
  assert.ok(out.along.footnotes > 0);
  await desk.undo(out.work);
  assert.deepEqual(desk.texts(), texts);
});

for (const mode of ["move", "undo"] as const) for (const how of ["power", "killed"] as const)
  test(mode + " survives " + how + " just before or after every note write without losing a word", { tags: ["compose.recover", "compose.undo"] }, async () => {
    for (const moment of ["decided", "replaced"] as const) for (const stop of [1, 2, 3]) {
      const desk = await new MoveDesk().begin();
      const input = await desk.selection(), done = mode === "undo" ? await desk.transfer(input) : null;
      let at = 0, cut = false;
      desk.pages.meanwhile = when => {
        if (when === moment && ++at === stop) {
          cut = true;
          desk.cut(how);
          throw new Error("app ended");
        }
      };
      const call = done ? desk.orbit.me.call(undoWork, { work: done.work }) : desk.orbit.me.call(moveBlocks, input, { key: "go" });
      call.then(() => {}, () => {});
      await desk.world.run(desk.world.now + 60_000);
      assert.ok(cut);
      assert.ok([old, target].some(path => desk.texts()[path]!.includes(passage)));
      desk.pages.meanwhile = () => {};
      await desk.begin({});
      const [row] = (await desk.list()).works;
      assert.equal(row!.state, done ? "undone" : moment === "decided" && stop === 1 ? "stopped" : "done", mode + " " + moment + " " + stop);
      if (row!.state === "done") {
        assert.ok(desk.texts()[target]!.includes(passage));
        assert.equal([...desk.orbit.me.all(moves)].length, 1);
        await desk.undo(row!.work);
      }
      assert.deepEqual(desk.texts(), initial);
      await desk.close();
    }
  });

test("after restart Undo restores the original line endings even when a BOM was the only byte left", { tags: ["compose.recover", "compose.undo"] }, async t => {
  const before = { [old]: "\uFEFFSediment.\r\nAnother line.\r\n", [target]: "\uFEFF# Out\r\n\r\nOld text.\n" };
  const desk = await new MoveDesk().begin(before);
  t.after(() => desk.close());
  desk.incoming = [];
  const out = await desk.transfer(await desk.selection());
  assert.equal(desk.pages.files.get(old), "\uFEFF");
  await desk.close();
  await desk.begin({});
  await desk.undo(out.work);
  assert.deepEqual(desk.texts(), before);
});

test("two blocks in reverse order land in source order before a named block and live references use their own IDs", { tags: ["compose.move", "compose.links"] }, async t => {
  const before = { [old]: "First.\n\nSecond.\n\nOther.\n", [target]: "# Place\n\nBefore me.\n" };
  const desk = await new MoveDesk().begin(before);
  t.after(() => desk.close());
  desk.incoming = [];
  const [source, dest] = await Promise.all([desk.finish(desk.orbit.me.call(getBlocks, { file: old })), desk.finish(desk.orbit.me.call(getBlocks, { file: target }))]);
  const result = await desk.transfer({
    file: old, blocks: [source.blocks[1]!.at, source.blocks[0]!.at], since: source.version,
    to: target, at: dest.blocks[1]!.at, toSince: dest.version, where: "before", leave: "live",
  });
  const now = desk.texts();
  assert.match(now[target]!, /First\. \^orbit-[\w-]+\n\nSecond\. \^orbit-[\w-]+\n\nBefore me\./);
  const ids = [...now[old]!.matchAll(/!\[\[Destination#\^([^\]]+)\]\]/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, 2);
  for (const id of ids) assert.ok(now[target]!.includes("^" + id));
  await desk.undo(result.work);
  assert.deepEqual(desk.texts(), before);
});

test("a private source cannot move through a public answer or be copied into a public note by an agent who read it", { tags: ["compose.move", "compose.recover"] }, async t => {
  const of = contract({ id: "agent", name: { en: "Agent", zh: "智能体" }, what: { en: "Run an agent.", zh: "运行智能体。" }, uses: [agentEntry] });
  let entry!: AgentEntry;
  const secret = "Private/Field.md";
  const desk = await new MoveDesk([{ of, load: async () => ({ default: implement(of, context => { entry = context.use(agentEntry); return {}; }) }) }]).begin({ ...initial, [secret]: initial[old] });
  const stop = new AbortController();
  t.after(() => { stop.abort(); return desk.close(); });
  await desk.world.finish(desk.orbit.part("agent").start());
  const run = { from: desk.orbit.me, agent: { id: "ao" }, signal: stop.signal, bounds: () => ({ yes: true } as const) };
  const own = entry.open({ ...run, answer: { at: "own-chat" } }), shared = entry.open(run);
  const input = { ...await desk.selection(), file: secret };
  await assert.rejects(desk.finish(shared.call(moveBlocks, input, { key: "public" })), { code: "no-note" });
  await assert.rejects(desk.finish(own.call(moveBlocks, input, { key: "private" })), { code: "private" });
  assert.deepEqual((await desk.finish(shared.call(listWorks, {}))).works, []);
  assert.deepEqual(desk.texts(), { ...initial, [secret]: initial[old] });
  const bounded = entry.open({ ...run, bounds: asked => asked.operation === patchNote && (asked.input as { file: string }).file === third
    ? { yes: false, code: "not-allowed", says: { en: "Not allowed.", zh: "不能修改。" } } : { yes: true } });
  await desk.finish(bounded.call(moveBlocks, await desk.selection(), { key: "bounded" }));
  assert.equal(desk.texts()[third], initial[third]);
  assert.match(desk.texts()[old]!, /\[\[Destination/);
});

test("a caller cannot invent an event to move somebody else's discussion", { tags: ["compose.follow"] }, async t => {
  const desk = await new MoveDesk().begin();
  t.after(() => desk.close());
  await assert.rejects(desk.finish(desk.orbit.me.call(tellMoved, { from: "file:x", to: "file:y", move: "move:fake", blocks: [], version: "forged" })), { code: "not-prepared" });
  assert.equal([...desk.orbit.me.all(moves)].length, 0);
});

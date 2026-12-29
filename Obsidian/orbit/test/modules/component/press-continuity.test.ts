import assert from "node:assert/strict";
import { test } from "node:test";
import { blockDrafts, dropDraft, keepDraft } from "../../../src/contracts/component.ts";
import { agentEntry, contract, implement, Refusal, type AgentEntry } from "../../../src/kernel/index.ts";
import { Bench, bench, count, hands, PAGE, publish, published, row, TEXT } from "./press-desk.ts";

const drafts = { tags: ["component.drafts"] }, presses = { tags: ["component.add-row"] };

async function interrupt(one: Bench, moment: "decided" | "replaced") {
  const form = await one.form(), how = await one.ready();
  await one.type(form);
  one.dies(moment);
  let returned = false;
  void Promise.allSettled([one.send(how, form, one.aim())]).then(() => { returned = true; });
  await one.world.run(one.world.now + 200);
  assert.equal(returned, false);
  assert.deepEqual(one.left, [[row.Species, "sent"]]);
}

const next = { Species: "Sandpiper", Count: "3" };
const swapped = TEXT.replace("| Species | Count |", "| Count | Species |").replace("| Godwit | 1 |", "| 1 | Godwit |");

test("a second drawing's newer words survive submitting the first drawing of the same form", drafts, async () => {
  const one = await bench(), first = await one.form(), table = one.aim();
  await one.type(first);
  const second = await one.form();
  await one.type(second, next);
  assert.ok(one.left.some(([word]) => word === next.Species));
  await one.submit(first, table);
  await one.reopen();
  assert.ok(one.left.some(([word]) => word === next.Species));
  assert.equal(count(one.file, next.Species), 0);
  assert.ok(count(one.file) <= 1);
});

test("a stale press cannot replace words still waiting for the next draft write", drafts, async () => {
  const one = await bench(), presses = await one.ready(), first = await one.form();
  await one.type(first);
  const second = await one.form();
  second.keep(next);
  const outcome = await one.world.finish(one.send(presses, first, one.aim()));
  assert.deepEqual([outcome.done || outcome.why, one.file], ["stale", TEXT]);
  await one.world.run();
  await one.reopen();
  const fresh = await one.form();
  assert.deepEqual(fresh.draft.values, next);
  assert.ok((await one.submit(fresh, one.aim(), next)).done);
  assert.deepEqual([count(one.file, next.Species), one.left], [1, []]);
  await one.close();
});

test("changing only a form's purpose while the app is closed offers its words without filling either form", drafts, async () => {
  const one = await bench();
  await one.type(await one.form());
  one.pages.files.set(PAGE, TEXT.replace("form: Seen", "form: Planned"));
  await one.reopen();
  const changed = await one.form(), unchanged = await one.form(1);
  assert.equal(changed.draft.values.Species, undefined);
  assert.equal(unchanged.draft.values.Species, undefined);
  assert.equal(changed.draft.lost?.values.Species, row.Species);
});

test("an agent cannot see, replace or dismiss a person's device draft even if it knows the key", drafts, async () => {
  const name = { en: "Agent", zh: "智能体" };
  const of = contract({ id: "agent", name, what: name, uses: [agentEntry] });
  let entry!: AgentEntry;
  const one = new Bench(undefined, [{ of, load: async () => ({ default: implement(of, context => {
    entry = context.use(agentEntry);
    return {};
  }) }) }]);
  one.pages.files.set(PAGE, TEXT);
  await one.open();
  const form = await one.form(), draft = form.id;
  await one.type(form);
  await one.world.finish(one.orbit.part("agent").start());
  const stop = new AbortController();
  const agent = entry.open({ from: one.orbit.me, agent: { id: "alphaino" }, signal: stop.signal, bounds: () => ({ yes: true }) });
  const saved = one.orbit.me.get(blockDrafts, draft)!;
  assert.equal(saved.values.Species, row.Species);
  await assert.rejects(one.world.finish(agent.call(keepDraft, { ...form.spot, draft, values: next, sent: null }, { expect: saved.$.revision })), Refusal);
  await assert.rejects(one.world.finish(agent.call(dropDraft, { draft }, { expect: saved.$.revision })), Refusal);
  const own = entry.open({ from: one.orbit.me, agent: { id: "alphaino" }, answer: { at: "own-chat" }, signal: stop.signal, bounds: () => ({ yes: true }) });
  assert.deepEqual([agent, own].map(run => entry.get(run, blockDrafts, draft)), [undefined, undefined]);
  stop.abort();
  await one.reopen();
  assert.equal((await one.form()).draft.values.Species, row.Species);
});

test("a block changed during the person's look cannot publish the obsolete act", presses, async () => {
  const one = await bench(), presses = await one.ready(), words = "Send the count";
  let current = true;
  const outcome = await one.world.finish(presses.press(one.act(publish, { words }), one.press(), null, hands({
    stands: async () => current,
    look: async () => { current = false; return true; },
  })));
  assert.equal(current, false);
  assert.equal(published.includes(words), false);
  assert.equal(outcome.done, false);
});

test("a second device can submit after swapping the columns without taking the first device's draft", presses, async () => {
  const first = await bench(), presses = await first.ready(), form = await first.form(), table = first.aim();
  await first.type(form);
  const second = await bench(swapped), fresh = await second.form();
  assert.equal(fresh.draft.values.Species, undefined);
  assert.ok((await second.submit(fresh, second.aim(), next)).done);
  assert.equal(count(second.file, "| 3 | Sandpiper |"), 1);
  first.pages.files.set(PAGE, second.file);
  const result = await first.world.finish(first.send(presses, form, table));
  assert.equal(result.done, false);
  assert.equal(first.file, second.file);
  await first.reopen();
  assert.deepEqual(first.left, [[row.Species, "typing"]]);
});

test("after a stop before the file write, changed columns keep the words and allow a fresh attempt", presses, async () => {
  const one = await bench();
  await interrupt(one, "decided");
  assert.equal(count(one.file), 0);
  one.pages.files.set(PAGE, swapped);
  await one.reopen();
  assert.equal(one.file, swapped);
  assert.deepEqual(one.left, [[row.Species, "typing"]]);
  one.pages.files.set(PAGE, TEXT);
  await one.reopen();
  const restored = await one.form();
  assert.equal(restored.draft.values.Species, row.Species);
  assert.ok((await one.submit(restored, one.aim())).done);
  assert.equal(count(one.file), 1);
});

test("ending after replacement and then renaming columns never adds a second row or declares the first unsent", presses, async () => {
  const one = await bench();
  await interrupt(one, "replaced");
  assert.equal(count(one.file), 1);
  const edited = one.file.replace("| Species | Count |", "| Bird | Number |");
  one.pages.files.set(PAGE, edited);
  await one.reopen();
  await one.fileChanged(PAGE);
  await one.reopen();
  assert.equal(one.file, edited);
  assert.ok(!one.left.some(([, state]) => state === "typing"));
});

test("an editor-only row lost on restart is recovered once, even if another note save happened first", presses, async () => {
  const one = await bench();
  one.pages.open(PAGE);
  let edition = 0;
  one.pages.meanwhile = moment => {
    if (moment === "decided") one.pages.files.set(PAGE, TEXT.replace("# Birds", "# Birds " + ++edition));
  };
  const form = await one.form();
  await one.type(form);
  const result = await one.submit(form, one.aim());
  assert.ok(!result.done && result.why === "pending");
  assert.equal(count(one.now()), 1);
  assert.equal(count(one.file), 0);
  one.pages.files.set(PAGE, TEXT + "\nNew field notes.\n");
  await one.reopen();
  assert.ok(one.file.endsWith("New field notes.\n"));
  await one.fileChanged(PAGE);
  assert.ok(count(one.file) <= 1);
  assert.ok(count(one.file) === 1 || one.left.some(([word]) => word === row.Species));
});

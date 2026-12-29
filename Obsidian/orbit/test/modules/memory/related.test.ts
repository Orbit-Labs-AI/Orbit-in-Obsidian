import assert from "node:assert/strict";
import { test } from "node:test";
import { checkForget, createEntry, forgetEntries, forgotten, listFitting, type MemoryKey } from "../../../src/contracts/memory.ts";
import { asking, desk, memory, refused } from "./fixture.ts";

test("automatic memory requires the current owner's request and verbatim words the caller can still read", { tags: ["memory.by-itself"] }, async () => {
  const { agent, write, read, close } = await desk({ of: [asking, memory] });
  try {
    const at = await write("I prefer tea."), input = (words: string) => ({ text: "Tea", sources: [{ at, title: "Drinks", words }] });
    await assert.rejects(agent("other")(createEntry, input("tea")), refused("not-asked"));
    await assert.rejects(agent("run:1")(createEntry, input("coffee")), refused("not-there"));
    const made = (await agent("run:1")(createEntry, input("tea"))).out;
    assert.ok((await read(made.entry)).agent);
  } finally { await close(); }
});

test("forget follows summaries transitively through a merge and a cycle, rejects new dependants and supports Undo", { tags: ["memory.forget"] }, async () => {
  const { call, write, merge, correct, row, revision, orbit, undo, me, close } = await desk();
  try {
    const source = await write("Invoice"), seed = await write("Letter");
    const summary = (text: string, at: MemoryKey) => write({ text, sources: [{ at, title: "Source", words: "a quote" }] });
    const first = await summary("Total", source), second = await summary("Summary", first);
    await merge([seed, source], { text: "Invoices" });
    await correct(seed, { sources: { add: [{ at: second, title: "Summary" }] } });
    const preview = async () => (await call(checkForget, { entries: [seed] })).out.goes;
    const forget = (entries: MemoryKey[]) => call(forgetEntries, { entries }, { expect: revision(...entries), press: orbit.press() });
    const shown = await preview();
    assert.deepEqual(shown.map(one => [one.entry, one.chosen]), [[seed, true], [first, false], [second, false]]);
    const last = await summary("New", second);
    await assert.rejects(forget(shown.map(one => one.entry)), refused("more"));
    assert.ok(row(seed) && row(last));
    const all = await preview(), keys = all.map(one => one.entry);
    await assert.rejects(call(forgetEntries, { entries: keys }, { press: orbit.press() }), refused("unseen"));
    await correct(first, { text: "Changed" });
    await assert.rejects(call(forgetEntries, { entries: keys }, { expect: all.map(one => one.revision), press: orbit.press() }), refused("changed"));
    const done = await forget(keys);
    assert.ok(keys.every(key => !row(key)));
    assert.ok([...me.all(forgotten)].length >= keys.length);
    await undo(done.act!);
    assert.ok(keys.every(key => row(key)));
  } finally { await close(); }
});

test("a question takes only current memories, first always and near, then the same source and two telling words", { tags: ["memory.along"] }, async () => {
  const { call, write, close } = await desk();
  try {
    await write({ text: "Be brief", always: true });
    await write({ text: "Not this project", always: true, about: ["people/Ana"] });
    await write({ text: "Not now", always: true, until: "2020-01-01" });
    await write({ text: "Not yet", always: true, since: "2090-01-01" });
    await write({ text: "Has a key", about: ["people/Lin"] });
    await write({ text: "Print here", sources: [{ at: "file:paper/^cost", title: "Paper" }] });
    await write("The blue invitation is ready");
    await write("Invitation alone");
    const input = { words: "Does Lin have the blue invitation?", near: ["file:paper"] };
    const answer = (await call(listFitting, input)).out;
    assert.deepEqual(answer.entries.map(one => one.text), ["Be brief", "Has a key", "Print here", "The blue invitation is ready"]);
    const limited = (await call(listFitting, { ...input, most: 2 })).out;
    assert.equal(limited.left, 2);
    assert.deepEqual(limited.entries.map(one => one.text), ["Be brief", "Has a key"]);
  } finally { await close(); }
});

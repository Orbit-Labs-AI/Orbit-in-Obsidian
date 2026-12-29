import assert from "node:assert/strict";
import { test } from "node:test";
import { signal } from "@preact/signals";
import type { DraftKey, DraftRecord, EditorDraftPort } from "../../../src/contracts/editor.ts";
import { Draft } from "../../../src/ui/draft.ts";
import { DeviceWords, keepWords } from "../../../src/ui/unsent.ts";
import { Writer } from "../../../src/ui/writer.ts";
import { fakeClock, fakeKeep } from "../../ui/fakes.ts";
import { deferred } from "../../ui/rich-field/test-standins.ts";

const clock = fakeClock(), key: DraftKey = ["config", "lifecycle.archive-folder", "lin"];
function device() {
  const disk = new Map<string, DraftRecord>(), writes: string[] = [];
  let next: Promise<void> | undefined, full = false, reads = 0;
  const port: EditorDraftPort = {
    list: async () => { reads++; return [...disk.values()]; },
    get: async key => disk.get(JSON.stringify(key)),
    async put(row, options) {
      assert.equal(options?.replace, false);
      writes.push(row.text);
      const wait = next;
      next = undefined;
      if (wait) await wait;
      if (full) throw new Error("full");
      disk.set(JSON.stringify(row.key), row);
    },
    async delete(key) {
      writes.push("delete");
      if (full) throw new Error("full");
      disk.delete(JSON.stringify(key));
    },
  };
  return {
    open: async () => { const unsent = new DeviceWords(port, clock); await unsent.ready; return unsent; },
    hold() { const gate = deferred(); next = gate.promise; return gate.resolve; },
    refuse(value: boolean) { full = value; }, writes, disk, reads: () => reads,
  };
}

test("only one write per key is outstanding, including a deletion; after a kill only acknowledged text returns", async () => {
  const dev = device(), words = await dev.open(), release = dev.hold();
  const sent = ["a", "ab", "abc"].map(text => words.write(key, { text }));
  assert.deepEqual(dev.writes, ["a"]);
  assert.equal(words.read(key)?.text, "abc");
  assert.equal((await dev.open()).read(key), undefined);
  release();
  await Promise.all(sent);
  assert.deepEqual(dev.writes, ["a", "abc"]);
  assert.equal((await dev.open()).read(key)?.text, "abc");
  const finish = dev.hold(), late = words.write(key, { text: "abcd" }), cleared = words.write(key, null);
  finish();
  await Promise.all([late, cleared]);
  assert.equal((await dev.open()).read(key), undefined);
  assert.equal(dev.reads(), 4);
});

test("killing a setting, list entry or decision during composition leaves the confirmed value alone at 0, 50 and 300 ms", async () => {
  for (const place of [key, ["config", "document.watched-folders", "lin"], ["decision", "option", "item", "id"]] as const) {
    for (const delay of [0, 50, 300]) {
      const dev = device(), keep = fakeKeep(), unsent = await dev.open(), value = signal("before"), sent: string[] = [];
      const way = { save: (text: string) => sent.push(text), may: () => true, left() {} };
      const field = Writer.open(value, way, keepWords({ keep, unsent }, place), clock);
      field.type("未确认", 0, {});
      clock.pass(delay);
      if (delay === 300) { field.putAway(); field.close({}); }
      await unsent.flush();
      const newWindow = await dev.open(), again = Writer.open(signal("before"), way, keepWords({ keep, unsent: newWindow }, place), clock);
      assert.equal(again.words.peek(), "未确认");
      assert.equal(newWindow.read(place)?.base?.text, "before");
      assert.equal(newWindow.read(["config", place[1]!, "someone else"]), undefined);
      again.close({});
      assert.deepEqual([value.peek(), sent, keep.writes], ["before", [], 0]);
    }
  }
});

test("migration removes the old copy only after acceptance, never copies a secret, and two windows keep distinct changes", async () => {
  const dev = device(), keep = fakeKeep(), unsent = await dev.open(), host = { keep, unsent };
  const legacy = "draft:task:1", where: DraftKey = ["ui", "dialog", "task:1"];
  keep.write(legacy, { values: { title: "A", secret: "never-keep" }, since: { title: "", secret: "old-secret" }, sent: {} });
  const open = () => new Draft("task:1", { title: "", note: "", secret: "" }, keepWords(host, where, { dialog: true, legacy, secret: ["secret"] }), clock);
  const release = dev.hold(), first = open();
  assert.deepEqual(first.changes(), { title: "A" });
  assert.ok(keep.read(legacy));
  assert.equal(JSON.stringify(unsent.read(where)).includes("secret"), false);
  release();
  await unsent.flush();
  assert.ok(!keep.read(legacy));
  const second = open();
  first.fields.note.value = "One";
  second.fields.title.value = "Two";
  first.fields.secret.value = "another-secret";
  await unsent.flush();
  assert.deepEqual(open().changes(), { title: "Two", note: "One" });
  assert.equal(JSON.stringify([...dev.disk.values()]).includes("secret"), false);
});

for (const change of ["typed title", "excluded title", "deleted last field"] as const) {
  test(`a failed draft survives refresh and retry: ${change}`, async () => {
    const dev = device(), unsent = await dev.open(), dialog: DraftKey = ["ui", "dialog", "account"];
    const open = (store: DeviceWords, secret: string[] = []) => new Draft("account", { title: "", note: "" },
      keepWords({ unsent: store, keep: fakeKeep() }, dialog, { dialog: true, secret }), clock);
    const typing = change === "typed title";
    if (!typing) {
      const saved = open(unsent);
      saved.fields.title.value = "old secret";
      if (change === "excluded title") saved.fields.note.value = "retained";
      await saved.receipt!.wait();
    }
    dev.refuse(true);
    const draft = open(unsent, typing ? [] : ["title"]);
    if (typing) draft.fields.title.value = "new words";
    const receipt = draft.receipt!;
    await receipt.wait();
    assert.equal(receipt.state.peek(), "failed");
    const pending = unsent.read(dialog);
    dev.refuse(false);
    await unsent.write(key, { text: "another draft" });
    await unsent.sync();
    const refreshed = unsent.read(dialog);
    const release = dev.hold();
    draft.flush();
    const warned = receipt.state.peek();
    release();
    await receipt.wait();
    const reader = await dev.open();
    assert.deepEqual(open(reader).changes(), typing ? { title: "new words" } : change === "excluded title" ? { note: "retained" } : {});
    assert.deepEqual(refreshed, pending);
    assert.equal(warned, "failed");
    assert.equal(receipt.state.peek(), "kept");
    if (!typing) assert.doesNotMatch(JSON.stringify(reader.read(dialog) ?? null), /title|old secret/);
    if (change === "deleted last field") assert.equal(reader.read(dialog), undefined);
  });
}

test("a full device refuses the draft without claiming it is safe, and the next edit tries again", async () => {
  const dev = device(), unsent = await dev.open(), keep = keepWords({ unsent, keep: fakeKeep() }, key);
  const draft = new Draft("plain", { value: "old" }, keep, clock);
  dev.refuse(true);
  draft.fields.value.value = "first";
  await keep.receipt!.wait();
  assert.deepEqual([draft.unkept.value, draft.fields.value.peek(), dev.disk.size], [true, "first", 0]);
  dev.refuse(false);
  draft.flush();
  await keep.receipt!.wait();
  assert.equal((await dev.open()).read(key)?.text, "first");
  draft.fields.value.value = "second";
  await keep.receipt!.wait();
  assert.deepEqual([draft.unkept.value, (await dev.open()).read(key)?.text], [false, "second"]);
});

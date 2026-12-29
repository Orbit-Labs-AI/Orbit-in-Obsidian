import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { Writing, Writings } from "../../../src/ui/rich-field/drafts.ts";
import type { Draft, DraftKey } from "../../../src/ui/rich-field/types.ts";
import { deferred, FakeClock, FileDraftStore, MemoryDraftStore } from "./test-standins.ts";
import { assertForcedKill } from "../kit/procs.ts";

test("Writing writes each touch without a timer pause, coalesces edits while a write is in flight, and flushes on demand", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const key: DraftKey = ["comment", "immediate"];
  const writing = new Writing(store, key, clock);
  await writing.load(() => {});

  writing.text = "H";
  writing.touch();
  await clock.flushMicrotasks();
  assert.equal((await store.get(key))?.text, "H");
  assert.equal(store.events.filter(event => event.startsWith("put:end:")).length, 1);
  assert.equal(clock.pendingCount, 0);

  writing.text = "Hi";
  writing.touch();
  await clock.flushMicrotasks();
  assert.equal((await store.get(key))?.text, "Hi");
  assert.equal(store.events.filter(event => event.startsWith("put:end:")).length, 2);
  assert.equal(clock.pendingCount, 0);

  const held = store.holdNextPut();
  writing.text = "He";
  writing.touch();
  await clock.flushMicrotasks();
  writing.text = "Hel";
  writing.touch();
  writing.text = "Hello";
  writing.touch();
  assert.equal(store.events.filter(event => event.startsWith("put:end:")).length, 2);
  assert.equal(clock.pendingCount, 0);

  held.resolve();
  await clock.flushMicrotasks();
  assert.equal(store.events.filter(event => event.startsWith("put:end:")).length, 4);
  assert.equal((await store.get(key))?.text, "Hello");
  assert.equal(clock.pendingCount, 0);

  writing.text = "Hello world";
  writing.touch();
  await writing.flush();
  assert.equal((await store.get(key))?.text, "Hello world");
  assert.equal(clock.pendingCount, 0);
});

test("editor.composer: late acknowledgement never confirms later typing, even on the same clock tick", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock(), store = new MemoryDraftStore();
  const writings = new Writings(store, clock), key: DraftKey = ["comment", "slow"];
  const { writing, leave } = writings.take(key);
  const held = store.holdNextPut();
  writing.text = "First";
  writing.touch();
  await clock.flushMicrotasks();
  writing.text = "Later";
  writing.touch();
  const edited = clock.now();
  const heldNext = store.holdNextPut();
  held.resolve();
  await clock.flushMicrotasks();
  assert.notEqual(writing.kept, "kept");
  assert.equal((await store.get(key))?.text, "First");
  store.failPuts("device full");
  heldNext.resolve();
  await clock.flushMicrotasks();
  await assert.rejects(writings.flush());
  assert.equal(writing.kept, "only here");
  store.failPuts(null);
  await writings.flush();
  assert.equal((await store.get(key))?.at, new Date(edited).toISOString());
  assert.equal((await store.get(key))?.text, "Later");
  await leave();
  assert.equal(store.events.filter(e => e.startsWith("put:end")).length, 2, "close is not another edit");
});

test("editor.composer: flush answers only here if later typing is pending when the write finishes", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock(), store = new MemoryDraftStore(), key: DraftKey = ["comment", "pending"];
  const writing = new Writing(store, key, clock);
  writing.text = "First";
  writing.touch();
  await clock.flushMicrotasks();
  const held = store.holdNextPut();
  writing.text = "Second";
  const result = writing.flush();
  await clock.flushMicrotasks();
  const heldNext = store.holdNextPut();
  writing.text = "Third";
  writing.touch();
  held.resolve();
  assert.equal(await result, "only here");
  assert.equal((await store.get(key))?.text, "Second");
  heldNext.resolve();
  assert.equal(await writing.flush(), "kept");
  assert.equal((await store.get(key))?.text, "Third");
});

test("editor.composer: fields that open while a refused read is repeated share one read and join its words once", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock(), store = new MemoryDraftStore(), key: DraftKey = ["comment", "read-again"];
  store.seed({ key, text: "earlier words", at: new Date(clock.now()).toISOString() });
  const writing = new Writing(store, key, clock);
  const join = (found: Draft) => {
    const typed = writing.mine ? writing.read() : "";
    writing.adopt(found);
    if (!typed) return;
    writing.text = found.text + "\n" + typed;
    writing.touch();
  };
  store.failNextGet();
  await writing.load(join);
  assert.equal(writing.unread, true);

  const slow = store.holdNextGet(), slower = store.holdNextGet();
  const second = writing.load(join), third = writing.load(join);
  slow.resolve();
  await second;
  writing.text += " and later ones";
  writing.touch();
  slower.resolve();
  await third;
  await writing.flush();
  assert.equal(writing.read(), "earlier words and later ones");
  assert.equal((await store.get(key))?.text, "earlier words and later ones");
});

test("editor.composer: an answer never confirms words that came after its write, also when a draft was taken over meanwhile", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock(), store = new MemoryDraftStore(), key: DraftKey = ["comment", "taken-over"];
  const writing = new Writing(store, key, clock);
  const held = store.holdNextPut();
  writing.text = "First";
  writing.touch();
  await clock.flushMicrotasks();

  writing.adopt({ key, text: "Found", at: new Date(clock.now()).toISOString() });
  const next = store.holdNextPut();
  writing.text = "Found and typed";
  writing.touch();
  held.resolve();
  await clock.flushMicrotasks();
  assert.equal((await store.get(key))?.text, "First");
  assert.notEqual(writing.kept, "kept", "the disk holds other words than the field");

  next.resolve();
  assert.equal(await writing.flush(), "kept");
  assert.equal((await store.get(key))?.text, "Found and typed");
});

test("editor.composer: words that the disk refused go again when the field is left, without another key", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock(), store = new MemoryDraftStore(), key: DraftKey = ["comment", "refused"];
  let held = 0;
  const writings = new Writings(store, clock, undefined, () => { held++; return () => { held--; }; });
  const { writing, leave } = writings.take(key);
  store.failPuts("device full");
  writing.text = "Last words";
  writing.touch();
  assert.equal(held, 1);
  await clock.flushMicrotasks();
  assert.equal(writing.kept, "only here");
  assert.equal(held, 1, "refused text still holds a restart after focus leaves the field");
  store.failPuts(null);

  writing.save();
  await clock.flushMicrotasks();
  assert.equal(writing.kept, "kept");
  assert.equal(held, 0);
  assert.equal((await store.get(key))?.text, "Last words");
  const puts = () => store.events.filter(event => event.startsWith("put:start:")).length, before = puts();
  writing.save();
  await clock.flushMicrotasks();
  assert.equal(puts(), before, "what is kept is not written again");
  await leave();
});

test("editor.composer: an undated draft stays undated after an offline send", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock(), store = new MemoryDraftStore(), key: DraftKey = ["comment", "undated"];
  store.seed({ key, text: "Old words", at: "" });
  const { writing, leave } = new Writings(store, clock).take(key);
  await writing.load(found => writing.adopt(found));
  writing.sending = "send-key";
  assert.equal(await writing.flush(), "kept");
  const saved = await store.get(key);
  assert.equal(saved?.sending, "send-key");
  await leave();
  assert.equal(saved?.at, "");
});

test("editor.composer: a refused deletion is retried, not reported as a clean flush", { tags: ["editor.composer"] }, async () => {
  const clock = new FakeClock(), store = new MemoryDraftStore(), key: DraftKey = ["comment", "clear"];
  const writings = new Writings(store, clock);
  const { writing, leave } = writings.take(key);
  writing.text = "To be discarded";
  writing.touch();
  await clock.flushMicrotasks();
  store.failDeletes("device full");
  await writing.forget();
  await assert.rejects(writings.flush());
  assert.equal((await store.get(key))?.text, "To be discarded");
  store.failDeletes(null);
  await writings.flush();
  assert.equal(await store.get(key), null);
  await leave();
});

test("B2.11: slow store.put cannot resurrect a draft after forget() and kept settles to nothing", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const key: DraftKey = ["atk", "race"];
  const writing = new Writing(store, key, clock);
  await writing.load(() => {});

  const putGate = store.holdNextPut();
  writing.text = "should be deleted";
  writing.touch();
  await clock.flushMicrotasks();

  const forgetPromise = writing.forget();
  await clock.flushMicrotasks();
  putGate.resolve();
  await forgetPromise;

  assert.equal(await store.get(key), null);
  assert.equal(writing.kept, "nothing");
  assert.equal(writing.mine, false);
  const putEndIdx = store.events.indexOf(`put:end:${JSON.stringify(key)}`);
  const delEndIdx = store.events.indexOf(`delete:end:${JSON.stringify(key)}`);
  assert.ok(putEndIdx >= 0 && delEndIdx > putEndIdx, JSON.stringify(store.events));
});

test("B2.4: failed store.get prevents clobbering while typing and forget() clears only-here status", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const key: DraftKey = ["atk", "unread"];
  store.seed({ key, text: "older on disk", at: new Date(clock.now()).toISOString() });
  store.failGets("IDB busy");

  const writing = new Writing(store, key, clock);
  await writing.load(() => {});

  writing.text = "sent ok";
  writing.touch();
  await writing.flush();
  assert.equal(writing.kept, "only here");
  assert.equal(store.data.get(JSON.stringify(key))?.text, "older on disk");

  await writing.forget();
  assert.equal(writing.mine, false);
  assert.equal(writing.text, "");
  assert.equal(writing.kept, "nothing");
});

test("earlier forget() wins over both a slow in-flight load() and a tick-0 unstarted load()", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const key1: DraftKey = ["withdraw", "slow-load"];
  store.seed({ key: key1, text: "old draft", at: new Date(clock.now()).toISOString() });
  const getGate = store.holdNextGet();

  let joined = 0;
  const w1 = new Writing(store, key1, clock);
  const loadPromise = w1.load(() => {
    joined++;
  });
  await clock.flushMicrotasks();
  await w1.forget(undefined, { withdraw: true });
  getGate.resolve();
  await loadPromise;

  assert.equal(joined, 0);
  assert.equal(w1.mine, false);
  assert.equal(await store.get(key1), null);

  const key2: DraftKey = ["withdraw", "tick-zero"];
  store.seed({ key: key2, text: "old draft 2", at: new Date(clock.now()).toISOString() });
  const w2 = new Writing(store, key2, clock);
  const delGate = store.holdNextDelete();
  const forget2 = w2.forget(undefined, { withdraw: true });
  await w2.load(() => {
    joined++;
  });
  delGate.resolve();
  await forget2;

  assert.equal(joined, 0);
  assert.equal(w2.loaded, true);
  assert.equal(await store.get(key2), null);
});

test("typing immediately after forget() while delete() is in flight persists the new text in FIFO order", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const key: DraftKey = ["fifo", "next"];
  const writing = new Writing(store, key, clock);
  await writing.load(() => {});

  writing.text = "first message";
  writing.touch();
  await writing.flush();

  const delGate = store.holdNextDelete();
  const forgetPromise = writing.forget();
  await clock.flushMicrotasks();

  writing.text = "and the next one";
  writing.touch();
  delGate.resolve();
  await forgetPromise;
  await writing.flush();

  assert.equal((await store.get(key))?.text, "and the next one");
  assert.equal(writing.kept, "kept");
});

test("Writing.settled increments synchronously in forget() after updating base and sendEmpty persists sending metadata", async () => {
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const key: DraftKey = ["settled", "k1"];
  const writing = new Writing(store, key, clock);
  await writing.load(() => {});

  writing.mine = true;
  writing.text = "";
  writing.sending = "send-empty-key";
  writing.sendingQuestion = "agreed";
  await writing.flush();
  const onDisk = await store.get(key);
  assert.equal(onDisk?.sending, "send-empty-key");
  assert.equal(onDisk?.question, "agreed");

  assert.equal(writing.settled, 0);
  const delGate = store.holdNextDelete();
  const forgetPromise = writing.forget({ text: "Saved title", revision: "2" });
  assert.equal(writing.settled, 1);
  assert.deepEqual(writing.base, { text: "Saved title", revision: "2" });
  delGate.resolve();
  await forgetPromise;
  assert.equal(await store.get(key), null);
});

test("Writings shares one Writing across windows and waits for away before flushing on leave", async () => {
  const clock = new FakeClock(Date.parse("2026-12-29T00:00:00.000Z"));
  const store = new MemoryDraftStore();
  const writings = new Writings(store, clock);

  const key: DraftKey = ["shared", "two-windows"];
  const first = writings.take(key);
  const second = writings.take(key);
  assert.equal(first.first, true);
  assert.equal(second.first, false);
  assert.equal(first.writing, second.writing);

  const awayGate = deferred<void>();
  first.writing.mine = true;
  first.writing.text = "before send";
  first.writing.away = awayGate.promise;

  const leave1 = first.leave();
  const leave1Again = first.leave();
  await clock.flushMicrotasks();
  assert.equal(store.events.filter(e => e.startsWith("put:")).length, 0);

  first.writing.text = "merged while away";
  first.writing.away = undefined;
  awayGate.resolve();
  await Promise.all([leave1, leave1Again]);
  assert.equal((await store.get(key))?.text, "merged while away");

  const third = writings.take(key);
  assert.equal(third.first, false);
  assert.equal(third.writing, first.writing);
  await second.leave();
  await third.leave();
  assert.equal(writings.isOpen(key), false);
});

test("real-file stand-in DraftStore survives SIGKILL mid-process and preserves sending key, picks, and question", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "orbit-drafts-kill-"));
  const store = new FileDraftStore(dir);
  const standinsUrl = pathToFileURL(path.join(import.meta.dirname, "test-standins.ts")).href;
  const draftsUrl = pathToFileURL(path.join(import.meta.dirname, "../../../src/ui/rich-field/drafts.ts")).href;
  try {
    const script = `
      import { Writing } from ${JSON.stringify(draftsUrl)};
      import { FileDraftStore, systemClock } from ${JSON.stringify(standinsUrl)};
      const store = new FileDraftStore(${JSON.stringify(dir)});
      const writing = new Writing(store, ["crash", "sigkill"], systemClock);
      await writing.load(() => {});
      writing.mine = true;
      writing.text = "Hello @AlphainO before kill";
      writing.picks = [{ id: "p1", trigger: "mention.name", value: "agent:AlphainO", text: "@AlphainO", from: 6, to: 15 }];
      writing.sending = "idem-kill-key-1";
      writing.sendingQuestion = "agreed";
      await writing.flush();
      process.stdout.write("READY\\n");
      setInterval(() => {}, 1000);
    `;

    const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", chunk => {
      stderr += String(chunk);
    });
    await new Promise<void>((resolve, reject) => {
      child.once("exit", code => reject(new Error(`child exited early (${code}): ${stderr}`)));
      child.stdout.on("data", chunk => {
        if (String(chunk).includes("READY")) resolve();
      });
    });
    child.kill("SIGKILL");
    const [code, signal] = await new Promise<[number | null, NodeJS.Signals | null]>(resolve => {
      child.once("exit", (exitCode, exitSignal) => resolve([exitCode, exitSignal]));
    });
    assertForcedKill(code, signal);

    const recovered: Draft | null = await store.get(["crash", "sigkill"]);
    assert.ok(recovered);
    assert.equal(recovered.text, "Hello @AlphainO before kill");
    assert.equal(recovered.sending, "idem-kill-key-1");
    assert.equal(recovered.question, "agreed");
    assert.equal(recovered.picks?.length, 1);
    assert.equal(recovered.picks?.[0]?.value, "agent:AlphainO");
  } finally {
    await store.dispose();
  }
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isolateHistory } from "@codemirror/commands";
import { Transaction } from "@codemirror/state";
import { minimalChanges, type Origin, type PageNow } from "../../../src/platform/pages/index.ts";
import { MemoryPages } from "../../kit/pages/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { random } from "../../shared/markdown/samples.ts";

const path = "Judge.md";
const worlds = Number(process.env.WORLDS ?? 400), seed = Number(process.env.SEED ?? 1);
const orbit: Origin = { is: "orbit", by: { person: "ada" }, module: "docmodel" };

function open(raw: string) {
  const world = new World(1);
  const kit = new MemoryPages({ clock: new Device(world, []).clock, restMs: 100, composePollMs: 10 });
  kit.seed(path, raw);
  return { world, kit };
}

const put = (find: string, by: string) => (now: PageNow) => ({ write: now.raw.replace(find, by), then: (saved: boolean) => saved });
const never = () => new AbortController().signal;

const utf8 = (text: string) => new TextEncoder().encode(text);
const sees = (raw: string | null) => (now: Uint8Array | null) => raw === null ? now === null : now !== null && Buffer.from(now).equals(utf8(raw));

describe("what a carrier brings through the queue", () => {
  for (const isOpen of [true, false]) {
    it("waits for the turn that is writing and never replaces what it hasn't seen, " + (isOpen ? "open" : "closed"), async () => {
      const { kit } = open("one\n\ntwo\n");
      if (isOpen) kit.openPane(path);
      let brought: Promise<boolean> | undefined;
      kit.beforeProcess = () => {
        kit.beforeProcess = null;
        brought = kit.engine.note(path, sees("one\n\ntwo\n"), utf8("one\n\ntwo NEW FROM GIT\n"));
      };
      assert.equal(await kit.service.turn(path, orbit, put("one", "one ORBIT"), never()), true);
      assert.equal(await brought, false);
      assert.equal(kit.readRaw(path), "one ORBIT\n\ntwo\n");
      assert.equal(await kit.engine.note(path, sees("one ORBIT\n\ntwo\n"), utf8("one ORBIT\n\ntwo NEW FROM GIT\n")), true);
      assert.equal(kit.readRaw(path), "one ORBIT\n\ntwo NEW FROM GIT\n");
    });
  }

  it("joins into unsaved words, refuses a clash with them and never deletes under them", async () => {
    const { world, kit } = open("one\n\ntwo\n");
    const pane = kit.openPane(path);
    pane.type(" typed", 3);
    assert.equal(await kit.engine.note(path, sees("one\n\ntwo\n"), null), false);
    assert.equal(await kit.engine.note(path, sees("one\n\ntwo\n"), utf8("one GIT\n\ntwo\n")), false);
    assert.equal(kit.readRaw(path), "one\n\ntwo\n");
    assert.equal(await kit.engine.note(path, sees("one\n\ntwo\n"), utf8("one\n\ntwo GIT\n")), true);
    assert.equal(pane.text, "one typed\n\ntwo GIT\n");
    await kit.save(path);
    assert.equal(kit.readRaw(path), "one typed\n\ntwo GIT\n");
    await world.run(world.now + 1000);
    assert.deepEqual(kit.events.map(event => event.origin.is), ["typed", "carrier"]);
    assert.equal(await kit.engine.note(path, sees("one typed\n\ntwo GIT\n"), null), true);
    assert.equal(kit.readRaw(path), undefined);
    assert.deepEqual(kit.outlived, []);
  });

  it("a crash during installation leaves unsaved words in device storage until a successful save", { tags: ["sync.delivery-status"] }, async () => {
    const { kit } = open("one\n\ntwo\n");
    const pane = kit.openPane(path);
    pane.type(" typed", 3);
    const kept = () => [...kit.files].filter(([name]) => name.startsWith("device:private/conflicts/")).map(([, raw]) => JSON.parse(raw).ours);
    await assert.rejects(kit.engine.note(path, sees("one\n\ntwo\n"), utf8("one\n\ntwo remote\n"), {
      guard: { async beforeWrite() {} },
      async install() { throw new Error("interrupted"); },
    }), /interrupted/);
    assert.deepEqual(kept(), ["one typed\n\ntwo\n"]);
    assert.equal(kit.readRaw(path), "one\n\ntwo\n");
    await kit.save(path);
    assert.equal(kit.readRaw(path), "one typed\n\ntwo\n");
    assert.deepEqual(kept(), []);
  });

  it("creates only where nothing is, and keeps a byte order mark", async () => {
    const { world, kit } = open("one\n");
    assert.equal(await kit.engine.note(path, sees(null), utf8("two\n")), false);
    assert.equal(await kit.engine.note("New.md", sees(null), utf8("\uFEFFnew\n")), true);
    assert.equal(kit.readRaw("New.md"), "\uFEFFnew\n");
    await world.run(world.now + 1000);
    assert.deepEqual(kit.events.map(({ origin, before, after }) => [origin.is, before, after]), [["carrier", null, "new\n"]]);
  });
});

describe("judge of the one door into notes", () => {
  it("never calls Orbit's words typed when a person types while the turn writes", async () => {
    const { world, kit } = open("one\n\ntwo\n");
    const pane = kit.openPane(path);
    kit.beforeProcess = () => { kit.beforeProcess = null; pane.type("!", pane.text.indexOf("two") + 3); };
    await kit.service.turn(path, orbit, put("one", "one ORBIT"), never());
    await world.run(world.now + 1000);
    const typed = kit.events.filter(e => e.origin.is === "typed");
    assert.deepEqual(typed.filter(e => !(e.before ?? "").includes("ORBIT") && e.after.includes("ORBIT")), []);
    for (let i = 1; i < kit.events.length; i++) assert.equal(kit.events[i]!.before, kit.events[i - 1]!.after, "chain " + i);
    assert.equal(kit.events.at(-1)?.after, pane.text);
  });

  it("keeps words typed while a turn that is cancelled was writing", async () => {
    const { world, kit } = open("one\n\ntwo\n");
    const pane = kit.openPane(path);
    const stop = new AbortController();
    kit.beforeProcess = () => { kit.beforeProcess = null; pane.type(" typed", pane.text.indexOf("two") + 3); stop.abort(); };
    assert.equal(await kit.service.turn(path, orbit, put("one", "one ORBIT"), stop.signal), null);
    await world.run(world.now + 1000);
    assert.ok(pane.text.includes("two typed"), JSON.stringify(pane.text));
  });

  it("does not leave its text in the editor and later call it typed when docmodel dispatched and the signal ended", async () => {
    const { world, kit } = open("one\n\ntwo\n");
    const pane = kit.openPane(path);
    const stop = new AbortController();
    kit.beforeProcess = () => { kit.beforeProcess = null; stop.abort(); };
    const out = await kit.service.turn(path, orbit, now => {
      const write = now.raw.replace("one", "one ORBIT");
      for (const p of now.panes) p.dispatch({ changes: minimalChanges(now.raw, write) });
      return { write, then: saved => saved };
    }, stop.signal);
    assert.equal(out, null);
    pane.type("!", pane.text.indexOf("two") + 3);
    await world.run(world.now + 1000);
    assert.deepEqual(kit.events.filter(e => e.origin.is === "typed" && e.after.includes("ORBIT") && !e.before?.includes("ORBIT")), []);
  });

  const LINES = "# Boats\n\n- one\n- two\n\nEnd.\n";
  const LAST = LINES.length;
  for (const [what, change] of [
    ["a line before another", { from: LINES.indexOf("- two"), insert: "- ORBIT\n" }],
    ["a line behind another", { from: LINES.indexOf("\n- two"), insert: "\n- ORBIT" }],
    ["a paragraph before another", { from: LINES.indexOf("End."), insert: "ORBIT\n\n" }],
    ["a paragraph behind another", { from: LINES.indexOf("\n\nEnd."), insert: "\n\nORBIT" }],
    ["a paragraph at the end", { from: LAST, insert: "\nORBIT\n" }],
    ["a line like the one before it", { from: LINES.indexOf("- two"), insert: "- one\n" }],
    ["other words in place of a line", { from: LINES.indexOf("- one"), to: LINES.indexOf("- two"), insert: "- one\n- ORBIT\n" }],
    ["nothing in place of a line", { from: LINES.indexOf("- one"), to: LINES.indexOf("- two"), insert: "" }],
  ] as const) for (const how of ["cancelled", "refused by the disk"]) for (const when of ["never", "before", "after", "before and after"]) {
    it(`forgets ${what} when the turn is ${how} and the person types ${when}: undo and redo know the person's steps and no other letter`, async () => {
      const { kit } = open(LINES);
      const pane = kit.openPane(path);
      const other = kit.openPane(path, "second");
      const stop = new AbortController();
      const texts = [LINES];
      const type = (words: string, behind: string) => { pane.type(words, pane.text.indexOf(behind) + behind.length); };
      pane.type(" of them", pane.text.indexOf("Boats") + 5);
      texts.push(LINES.replace("Boats", "Boats of them"));
      kit.beforeProcess = () => {
        kit.beforeProcess = null;
        if (when.startsWith("before")) { type("!", "End."); texts.push(texts.at(-1)!.replace("End.", "End.!")); }
        if (how === "cancelled") stop.abort();
        else kit.fault = "write";
      };
      const turn = kit.service.turn(path, orbit, now => {
        const changes = { ...change, from: change.from + 8, ...("to" in change && { to: change.to + 8 }) };
        const write = now.raw.slice(0, changes.from) + changes.insert + now.raw.slice(changes.to ?? changes.from);
        now.panes.forEach((p, i) => p.dispatch({ changes, annotations: i ? Transaction.addToHistory.of(false) : isolateHistory.of("full") }));
        return { write, then: saved => saved };
      }, stop.signal);
      if (how === "cancelled") assert.equal(await turn, null);
      else await assert.rejects(turn);
      assert.equal(pane.text, texts.at(-1));
      assert.equal(pane.text.slice(0, pane.cursor).split("\n").at(-1), when.startsWith("before") ? "End.!" : "# Boats of them", "the cursor stands where the person typed");
      assert.equal(other.text, texts[1]);
      assert.equal(pane.redo(), false, "nothing to redo");
      if (when.endsWith("after")) { type(" more", "# Boats"); texts.push(texts.at(-1)!.replace("Boats", "Boats more")); }
      for (const text of texts.slice(0, -1).reverse()) { assert.ok(pane.undo()); assert.equal(pane.text, text); }
      assert.equal(pane.undo(), false);
      for (const text of texts.slice(1)) { assert.ok(pane.redo()); assert.equal(pane.text, text); }
      assert.equal(pane.redo(), false);
    });
  }

  it("puts back what it took away behind what was typed there meanwhile, and the cursor stays between them", async () => {
    const { kit } = open("one\ntwo\n");
    const pane = kit.openPane(path);
    const stop = new AbortController();
    kit.beforeProcess = () => { kit.beforeProcess = null; pane.type("my ", 4); stop.abort(); };
    assert.equal(await kit.service.turn(path, orbit, now => {
      for (const p of now.panes) p.dispatch({ changes: { from: 4, to: 8 }, annotations: isolateHistory.of("full") });
      return { write: "one\n", then: saved => saved };
    }, stop.signal), null);
    assert.deepEqual([pane.text.slice(0, pane.cursor), pane.text.slice(pane.cursor)], ["one\nmy ", "two\n"]);
  });

  it("is forgotten when it is cancelled, whatever it wrote and whatever the person did before, meanwhile and after: every step of undo and redo shows only the person's text", async () => {
    for (let world = 0; world < worlds; world++) {
      const next = random(seed + world);
      const pick = (...from: string[]) => from[next(from.length)]!;
      const start = Array.from({ length: 2 + next(8) }, () => pick("a", "a", "", "", "- b", "- b", "c d c", "> e")).join("\n") + "\n";
      const { kit } = open(start);
      const pane = kit.openPane(path);
      const stop = new AbortController();
      const person = () => { for (let i = next(3); i > 0; i--) { const from = next(pane.text.length + 1); pane.replace(from, Math.min(pane.text.length, from + next(4)), pick("", "x", "\n", "yz", "x\n")); } };
      person();
      let wrote = "";
      kit.beforeProcess = () => { kit.beforeProcess = null; person(); stop.abort(); };
      const out: boolean | null = await kit.service.turn(path, orbit, () => {
        const { length } = pane.text;
        const at = Array.from({ length: 1 + next(3) }, () => next(length + 1)).sort((a, b) => a - b).filter((one, i, all) => one !== all[i - 1]);
        pane.dispatch({ changes: at.map((from, i) => ({ from, to: Math.min(at[i + 1] ?? length, from + next(2) * next(6)), insert: pick("", "X", "X\n", "\nX", "\n\nX", "X\n\n") })), annotations: isolateHistory.of("full") });
        wrote = pane.text;
        return { write: wrote, then: saved => saved };
      }, stop.signal);
      assert.equal(out, null);
      person();
      const last = pane.text;
      const say = JSON.stringify({ seed: seed + world, start, wrote, last });
      const steps = [last];
      while (pane.undo()) steps.push(pane.text);
      assert.equal(pane.text, start, say);
      while (pane.redo()) steps.push(pane.text);
      assert.equal(pane.text, last, say);
      assert.deepEqual(steps.filter(text => text.includes("X")), [], say);
    }
  });

  for (const how of ["cancelled", "refused by the disk"]) it(`waits until a composed character is done before a turn that was ${how} takes its words out, and nothing of them is saved`, async () => {
    const { world, kit } = open("one\n\ntwo\n");
    const pane = kit.openPane(path);
    const stop = new AbortController();
    kit.beforeProcess = () => {
      kit.beforeProcess = null;
      pane.setComposing(true);
      pane.type("b", pane.text.indexOf("two") + 3);
      if (how === "cancelled") stop.abort();
      else kit.fault = "write";
    };
    let isOver = false;
    const turn = kit.service.turn(path, orbit, now => {
      for (const p of now.panes) p.dispatch({ changes: { from: 0, insert: "ORBIT\n\n" }, annotations: isolateHistory.of("full") });
      return { write: "ORBIT\n\n" + now.raw, then: saved => saved };
    }, stop.signal).catch(() => null).finally(() => { isOver = true; });
    await world.run(world.now + 1000);
    assert.equal(isOver, false);
    pane.replace(pane.text.indexOf("twob") + 3, pane.text.indexOf("twob") + 4, "博");
    pane.setComposing(false);
    assert.equal(await turn, null);
    assert.equal(pane.text, "one\n\ntwo博\n");
    assert.ok(await kit.engine.saveOpen(path));
    assert.equal(kit.readRaw(path), "one\n\ntwo博\n");
    while (pane.undo()) assert.ok(!pane.text.includes("ORBIT"));
    assert.equal(pane.text, "one\n\ntwo\n");
  });

  it("takes its words out by the texts if an editor was changed and nobody told", async () => {
    const { kit } = open("one\n\ntwo\n");
    const pane = kit.openPane(path);
    const stop = new AbortController();
    kit.beforeProcess = () => { kit.beforeProcess = null; pane.state = pane.state.update({ changes: { from: pane.text.length, insert: "three\n" } }).state; stop.abort(); };
    assert.equal(await kit.service.turn(path, orbit, now => {
      for (const p of now.panes) p.dispatch({ changes: { from: 0, insert: "ORBIT\n\n" } });
      return { write: "ORBIT\n\n" + now.raw, then: saved => saved };
    }, stop.signal), null);
    assert.equal(pane.text, "one\n\ntwo\nthree\n");
  });

  it("does not keep the write in the editor when the disk refused and the turn failed", async () => {
    const { world, kit } = open("one\n");
    const pane = kit.openPane(path);
    kit.fault = "write";
    await assert.rejects(kit.service.turn(path, orbit, put("one", "one ORBIT"), never()));
    await world.run(world.now + 1000);
    assert.equal(pane.text, "one\n");
  });

  it("keeps what Git brought when the note cannot be read for a moment under unsaved words", async () => {
    const { world, kit } = open("one\n\ntwo\n");
    const pane = kit.openPane(path);
    pane.type(" typed", pane.text.indexOf("two") + 3);
    kit.files.delete(path);
    await kit.engine.onExternalDiskChange(path);
    await kit.externalWrite(path, "one PULLED\n\ntwo\n");
    await kit.save(path);
    await world.run(world.now + 1000);
    assert.equal(kit.readRaw(path), "one PULLED\n\ntwo typed\n");
  });

  const records = (kit: MemoryPages) => [...kit.files].filter(([key]) => key.startsWith("device:private/conflicts/"))
    .map(([, record]) => JSON.parse(record) as { path: string; ours: string; theirs: string });

  it("keeps the person's words from before a turn, once, when another program deletes the note mid-turn", async () => {
    for (const [eventDuringTurn, closeDuringTurn, writeTo] of [
      [true, false, "orbit-words"], [false, false, "orbit-words"],
      [true, true, "orbit-words"], [true, false, "base line\n"],
    ] as const) {
      const { world, kit } = open("base line\n");
      const pane = kit.openPane(path);
      pane.type("mine-", 0);
      kit.beforeProcess = async target => {
        kit.beforeProcess = null;
        if (closeDuringTurn) void kit.detachPane(pane);
        kit.files.delete(target);
        if (eventDuringTurn) await kit.engine.onFileDeleted(target);
      };
      assert.equal(await kit.service.turn(path, orbit, () => ({ write: writeTo, then: saved => saved }), never()), null);
      if (!eventDuringTurn) {
        kit.delete(path);
        await kit.engine.settled();
      }
      await kit.engine.settled();
      await world.run(world.now + 500);
      assert.deepEqual(records(kit).map(record => record.ours), ["mine-base line\n"], JSON.stringify({ eventDuringTurn, closeDuringTurn, writeTo }));
      assert.deepEqual(kit.outlived, [path], JSON.stringify({ eventDuringTurn, closeDuringTurn, writeTo }));
      kit.dispose();
    }
  });

  for (const close of ["closePane", "detachPane"] as const) {
    it(`deletion does not undo a turn in a pane that started to ${close} before the edit`, async () => {
      const { kit } = open("base\n");
      const leaving = kit.openPane(path);
      leaving.type("A", 0);
      kit.openPane(path, "other");
      kit.beforeProcess = () => { kit.beforeProcess = null; kit.delete(path); };
      const writing = kit.service.turn(path, orbit, put("A", "X"), never());
      const closing = kit[close](leaving);
      assert.equal(await writing, null);
      await closing;
      await kit.engine.settled();
      assert.deepEqual(records(kit).map(row => row.ours), ["Abase\n"]);
      assert.deepEqual(kit.outlived, [path]);
      kit.dispose();
    });
  }

  for (const late of [false, true]) {
    it(`a closed replacement accepts its own turn after a ${late ? "late" : "mid-turn"} deletion`, async () => {
      const { kit, world } = open("base\n");
      kit.openPane(path).type("A", 0);
      let next: Promise<boolean | null> | undefined;
      const replace = () => {
        kit.seed(path, "new\n");
        next = kit.service.turn(path, orbit, put("new", "finished"), never());
      };
      kit.beforeProcess = async () => {
        kit.beforeProcess = null;
        if (late) kit.files.delete(path);
        else {
          kit.delete(path);
          replace();
          await world.run(world.now + 1);
        }
      };
      assert.equal(await kit.service.turn(path, orbit, put("A", "X"), never()), null);
      if (late) {
        kit.delete(path);
        await kit.engine.settled();
        await world.run(world.now + 500);
        replace();
      }
      assert.equal(await next, true);
      assert.equal(kit.readRaw(path), "finished\n");
      assert.deepEqual(records(kit).map(row => row.ours), ["Abase\n"]);
      assert.deepEqual(kit.outlived, [path]);
      kit.dispose();
    });
  }

  it("a transient missing file does not prevent later saves from its still-open pane", async () => {
    const { kit } = open("base\n");
    const pane = kit.openPane(path);
    pane.type("mine-", 0);
    kit.beforeProcess = target => { kit.beforeProcess = null; kit.files.delete(target); };
    assert.equal(await kit.service.turn(path, orbit, put("mine-", "orbit"), never()), null);
    kit.seed(path, "base\n");
    pane.type(" more", pane.text.length);
    assert.equal(await kit.save(path), true);
    assert.equal(kit.readRaw(path), "mine-base\n more");
    await kit.closePane(pane);
    assert.equal(kit.readRaw(path), "mine-base\n more");
    kit.dispose();
  });

  for (const remove of [true, false]) {
    it(`an untouched closing section is not reversed when the turn ${remove ? "loses the file" : "is cancelled"}`, async () => {
      const { kit } = open("base\n"), stop = new AbortController();
      kit.openPane(path).type("A", 0);
      let closing: Promise<boolean> | undefined;
      kit.beforeProcess = () => {
        kit.beforeProcess = null;
        closing = kit.engine.onPaneClosing(path, "Abase\n", "base\n");
        if (remove) kit.delete(path);
        else stop.abort();
      };
      assert.equal(await kit.service.turn(path, orbit, put("A", "X"), stop.signal), null);
      await closing;
      await kit.engine.settled();
      if (remove) {
        assert.deepEqual(records(kit).map(row => row.ours), ["Abase\n"]);
        assert.deepEqual(kit.outlived, [path]);
      } else assert.equal(kit.readRaw(path), "Abase\n");
      kit.dispose();
    });
  }

  it("deleting during a two-pane turn keeps the later typing once, without the earlier pane snapshot", async () => {
    const { kit } = open("base\n");
    const pane = kit.openPane(path);
    pane.type("A", 0);
    kit.openPane(path, "other");
    kit.beforeProcess = () => {
      kit.beforeProcess = null;
      pane.type("!", pane.text.indexOf("\n"));
      kit.delete(path);
    };
    assert.equal(await kit.service.turn(path, orbit, put("A", "X"), never()), null);
    await kit.engine.settled();
    assert.deepEqual(records(kit).map(row => row.ours), ["Abase!\n"]);
    assert.deepEqual(kit.outlived, [path]);
    kit.dispose();
  });

  it("a recreated note waits for the deleted note's turn without giving it the new draft", async () => {
    const { kit, world } = open("base\n");
    kit.openPane(path).type("A", 0);
    let second: Promise<boolean | null> | undefined, inside = false, overlap = false;
    kit.beforeProcess = async () => {
      kit.beforeProcess = null;
      kit.delete(path);
      kit.seed(path, "new\n");
      kit.openPane(path).type("typed ", 0);
      inside = true;
      second = kit.service.turn(path, orbit, now => {
        overlap = inside;
        return put("new", "finished")(now);
      }, never());
      await world.run(world.now + 1);
      inside = false;
    };
    assert.equal(await kit.service.turn(path, orbit, put("A", "X"), never()), null);
    assert.equal(await second, true);
    assert.equal(overlap, false);
    await kit.engine.settled();
    assert.equal(kit.readRaw(path), "typed finished\n");
    assert.deepEqual(records(kit).map(row => row.ours), ["Abase\n"]);
    assert.deepEqual(kit.outlived, [path]);
    kit.dispose();
  });

  it("keeps unsaved words on the disk when their note is deleted, and tells the person once", async () => {
    const { kit } = open("one\n\ntwo\n");
    const pane = kit.openPane(path);
    const other = kit.openPane(path, "second");
    pane.type(" typed", 3);
    kit.delete(path);
    await kit.closePane(pane);
    await kit.closePane(other);
    assert.deepEqual(records(kit).map(record => record.ours), ["one typed\n\ntwo\n"]);
    assert.deepEqual(kit.outlived, [path]);
    assert.equal(kit.readRaw(path), undefined);
    kit.seed(path, "another note\n");
    const next = kit.openPane(path);
    await kit.save(path);
    assert.equal(next.text, "another note\n");
    assert.equal(kit.readRaw(path), "another note\n");
  });

  for (const [close, when] of [["closePane", "waits"], ["detachPane", "waits"], ["closePane", "is being written"], ["detachPane", "is being written"]] as const) {
    it(`never writes the words of a deleted note into its successor when its save ${when}, with ${close}`, async () => {
      const { world, kit } = open("one\n\ntwo\n");
      const pane = kit.openPane(path);
      pane.type(" typed", 8);
      const replace = () => {
        kit.beforeProcess = null;
        kit.delete(path);
        kit.seed(path, "another\n\ntwo\n");
      };
      if (when !== "waits") kit.beforeProcess = replace;
      const closed = kit[close](pane);
      if (when === "waits") replace();
      await closed;
      const next = kit.openPane(path);
      assert.equal(await kit.service.turn(path, orbit, put("another", "another ORBIT"), never()), true);
      await kit.engine.settled();
      await world.run(world.now + 1000);
      assert.equal(kit.readRaw(path), "another ORBIT\n\ntwo\n");
      assert.equal(next.text, "another ORBIT\n\ntwo\n");
      assert.deepEqual(records(kit).map(record => record.ours), ["one\n\ntwo typed\n"]);
      assert.deepEqual(kit.outlived, [path]);
      assert.deepEqual(kit.events.map(event => event.origin.is), ["orbit"]);
    });
  }

  it("ends a turn on a note that is deleted and replaced while it writes", async () => {
    for (const isOpen of [true, false]) {
      const { kit } = open("one\n\ntwo\n");
      if (isOpen) kit.openPane(path);
      kit.beforeProcess = () => {
        kit.beforeProcess = null;
        kit.delete(path);
        kit.seed(path, "one\n\ntwo\n");
      };
      assert.equal(await kit.service.turn(path, orbit, put("one", "one ORBIT"), never()), null);
      assert.equal(kit.readRaw(path), "one\n\ntwo\n");
    }
  });

  it("keeps the unsaved words of a card that shows one section when the note is deleted", async () => {
    const { kit } = open("# A\n\none\n\n# B\n\ntwo\n");
    kit.openSection(path).type("two", "two typed");
    kit.delete(path);
    await kit.engine.settled();
    assert.deepEqual(records(kit).map(record => record.ours), ["# A\n\none\n\n# B\n\ntwo typed\n"]);
  });

  it("keeps nothing and says nothing when a note without unsaved words is deleted", async () => {
    const { kit } = open("one\n");
    const pane = kit.openPane(path);
    pane.type(" typed", 3);
    await kit.save(path);
    kit.delete(path);
    await kit.closePane(pane);
    assert.deepEqual([records(kit), kit.outlived], [[], []]);
  });

  it("keeps the words of a closing note on the disk when it cannot be written, until a later save holds them", async () => {
    const { kit } = open("one\n");
    const pane = kit.openPane(path);
    pane.type(" typed", 3);
    kit.fault = "write";
    await assert.rejects(kit.closePane(pane), /EBUSY/);
    assert.deepEqual(records(kit).map(record => record.ours), ["one typed\n"]);
    kit.openPane(path);
    await kit.save(path);
    assert.equal(kit.readRaw(path), "one typed\n");
    assert.deepEqual(records(kit), []);
  });

  it("moves the kept versions with their note, and gives none to a new note at the old path", async () => {
    const { kit } = open("one\n");
    const pane = kit.openPane(path);
    pane.replace(0, 3, "TYPED");
    await kit.externalWrite(path, "SYNCED\n");
    await kit.save(path);
    await kit.closePane(pane);
    kit.rename(path, "Moved.md");
    kit.seed(path, "another note\n");
    kit.openPane(path);
    await kit.engine.settled();
    assert.deepEqual(records(kit).map(record => [record.path, record.theirs]), [["Moved.md", "SYNCED\n"]]);
  });

  for (const [after, close] of [["cancel", "closePane"], ["disk", "closePane"], ["cancel", "detachPane"], ["disk", "detachPane"]] as const) {
    it("takes only its own words out of a note that closes while a turn ends by " + after + ", with " + close, async () => {
      const { kit } = open("one\n\ntwo\n");
      const pane = kit.openPane(path);
      const stop = new AbortController();
      let closed: Promise<boolean> | undefined;
      kit.beforeProcess = () => {
        kit.beforeProcess = null;
        pane.type(" typed", pane.text.indexOf("two") + 3);
        closed = kit[close](pane);
        if (after === "cancel") stop.abort();
        else kit.fault = "write";
      };
      const turn = kit.service.turn(path, orbit, put("one", "one ORBIT"), stop.signal);
      if (after === "cancel") assert.equal(await turn, null);
      else await assert.rejects(turn, /EBUSY/);
      assert.equal(await closed, true);
      assert.equal(kit.readRaw(path), "one\n\ntwo typed\n");
    });
  }

  it("tells a composed word once, after its end, and a cancelled one never", async () => {
    const { world, kit } = open("@\n");
    const pane = kit.openPane(path);
    pane.setComposing(true);
    pane.type("bo", 1);
    await world.run(world.now + 1000);
    await kit.save(path);
    pane.replace(1, 3, "bot");
    await world.run(world.now + 1000);
    assert.equal(kit.events.length, 0);
    pane.replace(1, 4, "博");
    pane.setComposing(false);
    await world.run(world.now + 1000);
    assert.deepEqual(kit.events.map(({ origin, before, after }) => [origin.is, before, after]), [["typed", "@\n", "@博\n"]]);
    pane.setComposing(true);
    pane.type("ni", 2);
    pane.replace(2, 4, "");
    pane.setComposing(false);
    await world.run(world.now + 1000);
    assert.equal(kit.events.length, 1);
  });

  it("tells a change of a closed note once and doesn't keep its text", async () => {
    const { world, kit } = open("one\n");
    assert.equal(await kit.service.turn(path, orbit, put("one", "one ORBIT"), never()), true);
    await kit.engine.onExternalDiskChange(path);
    await kit.externalWrite(path, "one SYNCED\n");
    await world.run(world.now + 1000);
    await kit.engine.onExternalDiskChange(path);
    await world.run(world.now + 1000);
    assert.deepEqual(kit.events.map(({ origin, before, after }) => [origin.is, before, after]), [
      ["orbit", "one\n", "one ORBIT\n"],
      ["other", null, "one SYNCED\n"],
    ]);
  });

  it("keeps both versions somewhere durable when the same line was typed and synced and the note is closed", async () => {
    const { world, kit } = open("one\n");
    const pane = kit.openPane(path);
    pane.replace(0, 3, "TYPED");
    await kit.externalWrite(path, "SYNCED\n");
    const saved = await kit.save(path);
    const closed = await kit.closePane(pane);
    await world.run(world.now + 5000);
    kit.dispose();
    const disk = [...kit.files.values()].join("");
    assert.ok(disk.includes("TYPED") && disk.includes("SYNCED"), JSON.stringify({ saved, closed, disk }));
  });
});

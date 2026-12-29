import assert from "node:assert/strict";
import { test } from "node:test";
import { dropAnswer } from "../../../src/contracts/answer.ts";
import { deleteComment, threads } from "../../../src/contracts/comment.ts";
import { TASK } from "./bench.ts";
import { Desk, refused, SECRET, TEXT } from "./desk.ts";
import { DONE, LINE, NOTE, NOW, NoteDesk } from "./note-desk.ts";

const places = ["comment", "task", "below", "instead"] as const;

async function ready(place: typeof places[number], undo: boolean) {
  const desk = await new NoteDesk().open(), note = place === "below" || place === "instead";
  const sent = note ? await desk.askNote(place) : await desk.ask(place === "comment" ? await desk.question() : TASK);
  let act: () => Promise<unknown> = () => desk.go();
  if (place === "instead") {
    await act();
    const { seen } = await desk.look(sent);
    assert.ok(seen);
    act = () => desk.place(sent, seen);
  }
  if (undo) {
    await act();
    const takeBack = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
    assert.ok(takeBack);
    act = () => desk.soon(takeBack(desk.orbit.press()));
  }
  const count = () => note ? desk.notes.files.get(NOTE)!.split(TEXT).length - 1 : desk.by(TEXT).length;
  const check = (when: string) => {
    const row = desk.became(sent), n = count();
    assert.ok(n === 0 || n === 1, when);
    assert.deepEqual([row?.state, row?.text], n ? ["placed", ""] : undo ? ["undone", ""] : ["kept", TEXT], when);
    if (n && !note) assert.equal(row?.answer, desk.by(TEXT)[0]!.comment, when);
    if (!n && note) assert.equal(desk.text, NOW, when);
    if (n) assert.equal(desk.state(sent)[0], "answered", when);
  };
  return { desk, sent, act, count, check };
}

for (const place of places) for (const undo of [false, true]) {
  const label = (undo ? "Undo" : "place") + " " + place;
  test(`${label}: cut power after each step from the first durable write`, { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
    for (let left = !undo && place !== "instead" ? 4 : 0; left < 80; left++) {
      const { desk, sent, act, count, check } = await ready(place, undo);
      desk.device.fuse.left = left;
      await act().catch(error => assert.ok(desk.device.fuse.dead, String(error)));
      if (!desk.device.fuse.dead) { check("complete"); assert.equal(count(), undo ? 0 : 1); return; }
      desk.device.cut("power");
      await desk.open();
      await desk.pass();
      check("after " + left);
      if (!count() && !undo) {
        const { seen } = await desk.look(sent);
        assert.ok(seen, "after " + left);
        await desk.place(sent, seen);
        assert.equal(count(), 1);
      }
    }
    assert.fail("the walk did not finish");
  });

  test(`${label}: fail each disk step once, without restarting`, { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
    for (let step = 1; step < 80; step++) {
      const { desk, act, count, check } = await ready(place, undo);
      const { disk, local, fuse } = desk.device, at = fuse.used + step;
      for (const target of [disk, local]) Object.defineProperty(target, "fails", {
        get: () => Number(fuse.used === at), set: () => {},
      });
      await act().catch(error => assert.ok(fuse.used >= at, String(error)));
      await desk.pass(70_000);
      check("live at " + step);
      if (fuse.used < at) { assert.equal(count(), undo ? 0 : 1); return; }
      desk.device.cut("power");
      await desk.open();
      await desk.pass();
      check("reopened at " + step);
    }
    assert.fail("the walk did not finish");
  });
}

for (const record of ["requests", "answers"]) test(`a failed ${record} receipt cannot give a second press or discard`, { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const { desk, sent, act, count, check } = await ready("below", false), disk = desk.device.local, write = disk.write.bind(disk);
  let failed = false;
  disk.write = async (path, text) => {
    if (!failed && count() && path.includes("device.agent." + record)) { failed = true; throw new Error("one write failed"); }
    return write(path, text);
  };
  await act();
  await desk.pass(40_000);
  assert.ok(failed);
  check("after a lost receipt");
  await assert.rejects(desk.look(sent), refused("no-answer"));
  await assert.rejects(desk.soon(desk.orbit.me.call(dropAnswer, { request: sent.ask.request })), refused("no-answer"));
  assert.equal(count(), 1);
});

for (const place of ["below", "instead"] as const) for (const undo of [false, true]) {
  for (const moment of ["decided", "replaced"] as const) for (const power of [false, true]) {
    test(`${undo ? "Undo" : "place"} ${place}: ${power ? "power cut" : "write failed"} at the page's ${moment} step`, { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
      const { desk, act, check } = await ready(place, undo);
      let hit = false;
      desk.notes.meanwhile = step => {
        if (step !== moment || hit) return;
        hit = true;
        if (power) desk.device.cut("power");
        throw new Error("the file was interrupted");
      };
      await act().catch(error => assert.ok(hit, String(error)));
      assert.ok(hit);
      if (!power) { await desk.pass(); check("live"); desk.device.cut("power"); }
      await desk.open();
      await desk.pass();
      check("reopened");
    });
  }
}

test("an old Undo refuses to claim a comment that another action already removed", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const desk = await new Desk().open(), sent = await desk.ask(await desk.question());
  const old = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me)), [answer] = desk.by(TEXT);
  assert.ok(old && answer);
  await desk.soon(desk.orbit.me.call(deleteComment, { comment: answer.comment }, { expect: [answer.$.revision, desk.orbit.me.get(threads, answer.thread!)!.$.revision], press: desk.orbit.press() }));
  await assert.rejects(desk.soon(old(desk.orbit.press())));
  assert.equal(await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me)), null);
});

for (const undo of [false, true]) test(`a closed pane does not prove an unsaved ${undo ? "Undo" : "answer"}`, { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open();
  desk.notes.open(NOTE);
  const sent = await desk.askNote();
  if (undo) await desk.go();
  const takeBack = undo && await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  let closed = false;
  desk.notes.meanwhile = moment => {
    if (closed || moment !== "decided") return;
    closed = true;
    desk.notes.files.set(NOTE, (undo ? DONE : NOW).replace("Nobody", "Somebody"));
    desk.notes.panes = () => [];
  };
  if (takeBack) await assert.rejects(desk.soon(takeBack(desk.orbit.press()), 30_000));
  else await desk.go();
  await desk.pass(40_000);
  assert.ok(closed);
  assert.equal(desk.count(), Number(undo));
  assert.deepEqual([desk.became(sent)?.state, desk.became(sent)?.why], [undo ? "undoing" : "writing", "unclear"]);
  assert.deepEqual([(await desk.look(sent)).text, (await desk.look(sent)).seen], [TEXT, null]);
});

test("Undo cannot claim a removal that only the editor accepted", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open();
  desk.notes.open(NOTE);
  const sent = await desk.askNote();
  await desk.go();
  const undo = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  let once = true;
  desk.notes.meanwhile = moment => {
    if (moment === "decided" && once) { once = false; desk.notes.files.set(NOTE, DONE.replace("Nobody", "Somebody")); }
  };
  await desk.soon(undo!(desk.orbit.press())).catch(error => assert.ok(refused("uncertain")(error), String(error)));
  assert.equal(desk.became(sent)?.state === "undone", !desk.notes.files.get(NOTE)!.includes(TEXT));
  desk.device.cut("power");
  desk.notes.panes = () => [];
  await desk.open();
  await desk.pass();
  assert.equal(desk.became(sent)?.state, desk.count() ? "placed" : "undone");
  assert.match(desk.text, /Somebody/);
});

for (const how of ["below", "instead"] as const) for (const pane of [false, true]) test(`Undo never follows a pre-existing twin (${how}, open: ${pane})`, { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open();
  desk.words = "Approved.";
  desk.notes.files.set(NOTE, NOW + "\n# Another\n\nApproved.\n\nNobody has paid yet.\n");
  if (pane) desk.notes.open(NOTE);
  const sent = await desk.askNote(how);
  await desk.go();
  if (how === "instead") await desk.place(sent, (await desk.look(sent)).seen!);
  const undo = () => desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me)), old = await undo();
  assert.ok(old);
  const changed = desk.text.replace("Approved.", "Not approved.");
  if (pane) desk.type("Approved.", "Not approved.");
  else desk.notes.files.set(NOTE, changed);
  await assert.rejects(desk.soon(old(desk.orbit.press())), refused("changed"));
  assert.equal(desk.text, changed);
  assert.equal(await undo(), null);
});

test("an existing paragraph cannot stand in for the last block of a longer answer", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const desk = await new NoteDesk().open();
  desk.words = "Approved.\n\nNo objections.";
  desk.notes.files.set(NOTE, NOW + "\n## Another\n\nNo objections.\n\nThe other record.\n");
  const sent = await desk.askNote();
  await desk.go();
  const undo = await desk.soon(desk.answering.undoing(sent.ask.request, desk.orbit.me));
  assert.ok(undo);
  const changed = desk.text.replace("No objections.\n\nNobody has paid yet.\n\n## Another\n\n", "");
  assert.notEqual(changed, desk.text);
  desk.notes.files.set(NOTE, changed);
  await assert.rejects(desk.soon(undo(desk.orbit.press())), refused("changed"));
  assert.equal(desk.text, changed);
});

test("a private replacement interrupted during a press always has just one warning", { tags: ["agent.once", "agent.answer-in-note"] }, async () => {
  const outcomes = new Set<string>();
  for (let left = 0; left < 60; left++) {
    const desk = await new NoteDesk(undefined, true).open(), read = await desk.secret();
    desk.program.work = async handoff => { const draft = desk.begin(handoff); draft.say(await read(handoff)); return desk.end(draft); };
    const sent = await desk.askNote("instead"), { seen } = await desk.look(sent);
    desk.device.fuse.left = left;
    await desk.place(sent, seen!).catch(error => assert.ok(desk.device.fuse.dead, String(error)));
    if (!desk.device.fuse.dead) break;
    desk.device.cut("power");
    await desk.open();
    const row = desk.became(sent);
    outcomes.add(row?.why ?? "written");
    if (row?.state !== "placed") {
      assert.equal(row?.text, SECRET);
      assert.equal(row?.says?.en.match(/private/g)?.length, 1);
      assert.ok(desk.text.includes(LINE));
    } else assert.equal(desk.text, NOW.replace(LINE, SECRET));
  }
  assert.deepEqual([...outcomes].sort(), ["asks", "interrupted", "written"]);
});

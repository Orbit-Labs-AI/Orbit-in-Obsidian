import assert from "node:assert/strict";
import { test } from "node:test";
import type { Why } from "../../../src/contracts/agent.ts";
import { getBlocks, growingAnswers, type GrowingAnswers } from "../../../src/contracts/docmodel.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { fields, type FieldsService } from "../../../src/contracts/editor.ts";
import { pageChanged } from "../../../src/contracts/services.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { offer, Refusal, updateSettings } from "../../../src/kernel/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { placeOf, spotOf, type FileKey } from "../../../src/shared/markdown/place.ts";
import { growingIn, noteEditorLife } from "../../../src/ui/note-layer/index.ts";
import { aboutLine, harbour, LINE as HARBOUR_LINE, NOTE as HARBOUR_NOTE, NOW as HARBOUR_NOW, parts } from "../alphaino/harbour.ts";
import { Lab } from "../alphaino/lab.ts";
import { MemoryPages, type TestPane } from "../docmodel/pages.ts";
import { no, SECRET, TEXT } from "./desk.ts";
import { DONE, LINE, NOTE, NOW, NoteDesk } from "./note-desk.ts";

function fakeFields(): { readonly service: FieldsService; readonly mounted: Map<object, string[]> } {
  const mounted = new Map<object, string[]>();
  const service = (() => ({
    show(parent: HTMLElement, input: { readonly text: string }) {
      const list = mounted.get(parent) ?? [];
      mounted.set(parent, list);
      list.push(input.text);
      const index = list.length - 1;
      return {
        async update(text: string) {
          list[index] = text;
        },
        unload() {
          list.splice(index, 1);
        },
      };
    },
  })) as unknown as FieldsService;
  return { service, mounted };
}

function readOverlayBlocks(pane: TestPane, mounted: Map<object, string[]>): string[] {
  const entries = growingIn(pane);
  if (!entries.length) return [];
  const box = {} as HTMLElement;
  const end = entries[0]!.mount(box, () => {});
  const blocks = [...(mounted.get(box) ?? [])];
  end();
  mounted.delete(box);
  return blocks;
}

class StreamNoteDesk extends NoteDesk {
  readonly fields = fakeFields();
  constructor(notes = new MemoryPages(), hasSecret = false) {
    super(notes, hasSecret);
    const setup = this.device.setup.bind(this.device);
    this.device.setup = () => {
      const base = setup();
      return { ...base, services: [...base.services!, offer(fields, this.fields.service)] };
    };
  }
  blocksIn(pane: TestPane): string[] {
    return readOverlayBlocks(pane, this.fields.mounted);
  }
  async askNoteKey(key: string, answer: "below" | "instead" = "below", words = LINE) {
    const { out: { file } } = await this.soon(this.orbit.me.call(ensureFile, { path: NOTE }));
    const { out } = await this.soon(this.orbit.me.call(getBlocks, { file }));
    const block = out.blocks.find(({ text }) => text.includes(words))!;
    const sent = await this.send(this.request({ key, answer, about: [{ on: { to: "place", place: file + block.at }, seen: out.version, words, why: "here" }] }));
    await this.pass();
    return sent;
  }
}

test("live chunks stream into docmodel.growing overlay without touching the file, then drop and write once on finish with undo intact", { tags: ["alphaino.live-answer", "docmodel.drafts", "agent.answer-in-note"] }, async () => {
  const desk = await new StreamNoteDesk().open();
  const pane = desk.notes.open(NOTE);
  const gate = Promise.withResolvers<void>();
  let say!: (whole: string) => void;
  desk.program.work = async handoff => {
    const draft = desk.begin(handoff);
    say = whole => draft.say(whole);
    await gate.promise;
    return desk.end(draft);
  };

  const sent = await desk.askNote();
  assert.equal(growingIn(pane).length, 0, "no empty overlay before first token");
  assert.equal(pane.text, NOW);
  assert.equal(desk.notes.files.get(NOTE), NOW);

  say("Twelve ");
  await desk.pass();
  assert.equal(growingIn(pane).length, 1, "overlay appears on first chunk");
  assert.deepEqual(desk.blocksIn(pane), ["Twelve "]);
  assert.equal(pane.text, NOW, "editor text stays untouched while streaming");
  assert.equal(desk.notes.files.get(NOTE), NOW, "file stays untouched while streaming");

  say(TEXT);
  await desk.pass();
  assert.equal(growingIn(pane).length, 1);
  assert.deepEqual(desk.blocksIn(pane), [TEXT]);
  assert.equal(pane.text, NOW);
  assert.equal(desk.notes.files.get(NOTE), NOW);

  gate.resolve();
  await desk.pass();

  assert.equal(growingIn(pane).length, 0, "overlay drops when finished");
  assert.equal(pane.text, DONE, "finished answer written once");
  assert.equal(desk.notes.files.get(NOTE), DONE);
  assert.deepEqual(desk.state(sent), ["answered", null]);

  pane.undo();
  assert.equal(pane.text, NOW, "existing single-step undo stays intact");
});

test("multi-block instead placements (with seen: null and character limits) stream cleanly and still require confirmation", { tags: ["alphaino.live-answer", "docmodel.drafts", "agent.answer-in-note"] }, async () => {
  const desk = await new StreamNoteDesk().open();
  const pane = desk.notes.open(NOTE);
  const { out: { file } } = await desk.soon(desk.orbit.me.call(ensureFile, { path: NOTE }));
  const tree = parse(NOW);
  const first = tree.roots[1]!;
  const second = tree.roots[2]!;
  const fullSpan = { from: tree.locate(first).from, to: tree.locate(second).to };
  const fullPlace = placeOf(tree, file as FileKey, spotOf([first, second], false, fullSpan));

  const gate = Promise.withResolvers<void>();
  let say!: (whole: string) => void;
  desk.program.work = async handoff => {
    const draft = desk.begin(handoff);
    say = whole => draft.say(whole);
    await gate.promise;
    return desk.end(draft);
  };

  const sent = await desk.send(desk.request({
    key: "multi-instead",
    answer: "instead",
    about: [{ on: { to: "place", place: fullPlace }, seen: null, words: NOW.slice(fullSpan.from, fullSpan.to), why: "here" }],
  }));
  await desk.pass();

  say("Replacement part 1");
  await desk.pass();
  assert.equal(growingIn(pane).length, 1, "multi-block instead with seen:null streams without refusal");
  assert.deepEqual(desk.blocksIn(pane), ["Replacement part 1"]);
  assert.equal(pane.text, NOW);

  say("Replacement part 1 and 2.");
  await desk.pass();
  assert.deepEqual(desk.blocksIn(pane), ["Replacement part 1 and 2."]);
  assert.equal(pane.text, NOW);

  gate.resolve();
  await desk.pass();
  assert.equal(growingIn(pane).length, 0, "overlay drops when instead answer finishes");
  assert.equal(pane.text, NOW, "instead waits for user confirmation without touching file");
  assert.equal(desk.kept(sent)?.why, "asks");

  const view = await desk.look(sent);
  await desk.place(sent, view.seen!);
  assert.ok(pane.text.includes("Replacement part 1 and 2."));
});

test("partial character-limited selection with limitOf streams cleanly without false cut refusal", { tags: ["alphaino.live-answer", "docmodel.drafts"] }, async () => {
  const desk = await new StreamNoteDesk().open();
  const pane = desk.notes.open(NOTE);
  const { out: { file } } = await desk.soon(desk.orbit.me.call(ensureFile, { path: NOTE }));
  const tree = parse(NOW);
  const first = tree.roots[1]!;
  const partialSpan = { from: tree.locate(first).from + 4, to: tree.locate(first).to - 1 };
  const partialPlace = placeOf(tree, file as FileKey, spotOf([first], false, partialSpan));
  const gate = Promise.withResolvers<void>();
  desk.program.work = async handoff => {
    const draft = desk.begin(handoff);
    draft.say("Limited selection answer");
    await gate.promise;
    return desk.end(draft);
  };

  await desk.send(desk.request({
    key: "limited-instead",
    answer: "instead",
    about: [{ on: { to: "place", place: partialPlace }, seen: null, words: NOW.slice(partialSpan.from, partialSpan.to), why: "here" }],
  }));
  await desk.pass();
  assert.equal(growingIn(pane).length, 1, "limitOf place anchors to target block without false cut refusal");
  assert.deepEqual(desk.blocksIn(pane), ["Limited selection answer"]);
  gate.resolve();
  await desk.pass();
  assert.equal(growingIn(pane).length, 0);
  assert.equal(pane.text, NOW);
});

test("whole-note placement streams at the end of the note and writes once on finish", { tags: ["alphaino.live-answer", "docmodel.drafts"] }, async () => {
  const desk = await new StreamNoteDesk().open();
  const pane = desk.notes.open(NOTE);
  const { out: { file } } = await desk.soon(desk.orbit.me.call(ensureFile, { path: NOTE }));
  const gate = Promise.withResolvers<void>();
  let say!: (whole: string) => void;
  desk.program.work = async handoff => {
    const draft = desk.begin(handoff);
    say = whole => draft.say(whole);
    await gate.promise;
    return desk.end(draft);
  };

  const sent = await desk.send(desk.request({
    key: "whole-note",
    answer: "below",
    about: [{ on: { to: "file", file }, seen: null, words: null, why: "here" }],
  }));
  await desk.pass();

  say("Summary at the end.");
  await desk.pass();
  assert.equal(growingIn(pane).length, 1);
  assert.deepEqual(desk.blocksIn(pane), ["Summary at the end."]);
  assert.equal(pane.text, NOW);

  gate.resolve();
  await desk.pass();
  assert.equal(growingIn(pane).length, 0);
  assert.equal(pane.text, NOW + "\nSummary at the end.\n");
  assert.deepEqual(desk.state(sent), ["answered", null]);
});

test("editing the target block while streaming drops overlay on finish and keeps conflict protection intact", { tags: ["alphaino.live-answer", "docmodel.drafts", "agent.answer-in-note"] }, async () => {
  const desk = await new StreamNoteDesk().open();
  const pane = desk.notes.open(NOTE);
  const gate = Promise.withResolvers<void>();
  desk.program.work = async handoff => {
    const draft = desk.begin(handoff);
    draft.say("Draft answer");
    await gate.promise;
    return desk.end(draft);
  };

  const sent = await desk.askNoteKey("conflict-check", "below");
  assert.equal(growingIn(pane).length, 1);
  desk.type("30", "31");
  gate.resolve();
  await desk.pass();

  assert.equal(growingIn(pane).length, 0, "overlay drops even when finish keeps answer as changed");
  assert.equal(desk.kept(sent)?.why, "changed");
  assert.equal(pane.text, NOW.replace("30", "31"));
});

test("a paragraph cut while streaming drops the homeless overlay and the staying panel keeps the words", { tags: ["alphaino.live-answer", "docmodel.drafts", "agent.answer-in-note"] }, async () => {
  const desk = await new StreamNoteDesk().open();
  const pane = desk.notes.open(NOTE);
  const gate = Promise.withResolvers<void>();
  let say!: (whole: string) => void;
  desk.program.work = async handoff => {
    const draft = desk.begin(handoff);
    say = whole => draft.say(whole);
    await gate.promise;
    return desk.end(draft);
  };

  const sent = await desk.askNoteKey("cut-paragraph", "below");
  const shown: boolean[] = [];
  const live = desk.answering as typeof desk.answering & { watchOverlay(request: Parameters<typeof desk.answering.follow>[0], show: (active: boolean) => void): () => void };
  const stop = live.watchOverlay(sent.ask.request, active => shown.push(active));
  say("Nine of the");
  await desk.pass();
  assert.equal(growingIn(pane).length, 1);
  assert.equal(shown.at(-1), true, "the overlay stands beside the paragraph, the panel is quiet");

  await desk.soon(desk.orbit.part(desk.bridge.module.of.id).start());
  const before = pane.text;
  desk.type(LINE, "");
  desk.pageChanged({ path: NOTE, origin: { is: "typed" }, before, after: pane.text, saved: false });
  await desk.pass();
  assert.equal(growingIn(pane).length, 0, "no lost overlay stays beside the note");
  assert.equal(shown.at(-1), false, "the staying panel shows the growing words again");

  gate.resolve();
  await desk.pass();
  assert.equal(growingIn(pane).length, 0);
  assert.equal(desk.kept(sent)?.text, "Nine of the", "the words stay in the panel after the paragraph is gone");
  stop();
});

test("stop, error, non-monotonic updates, and subsequent requests leave zero overlays and never collide on key", { tags: ["alphaino.live-answer", "docmodel.drafts", "agent.stop"] }, async () => {
  const desk = await new StreamNoteDesk().open();
  const pane = desk.notes.open(NOTE);
  const gate = Promise.withResolvers<Why | null>();
  let say!: (whole: string) => void;
  desk.program.work = async handoff => {
    const draft = desk.begin(handoff);
    say = whole => draft.say(whole);
    return gate.promise;
  };

  const sent = await desk.askNoteKey("stop-1", "instead");
  say("Draft with trailing space ");
  await desk.pass();
  assert.deepEqual(desk.blocksIn(pane), ["Draft with trailing space "]);

  say("Draft with trailing space.");
  await desk.pass();
  assert.equal(growingIn(pane).length, 1, "non-monotonic update swaps cleanly with one overlay");
  assert.deepEqual(desk.blocksIn(pane), ["Draft with trailing space."]);

  await desk.soon(desk.port().stop(sent.ask.request));
  await desk.pass();
  assert.equal(growingIn(pane).length, 0, "stop immediately drops overlay");
  assert.equal(pane.text, NOW, "file untouched after stopping instead request");
  assert.equal(desk.notes.files.get(NOTE), NOW);

  const errGate = Promise.withResolvers<Why | null>();
  desk.program.work = async handoff => {
    const draft = desk.begin(handoff);
    draft.say("Partial before failure");
    return errGate.promise;
  };
  await desk.askNoteKey("err-2", "below");
  assert.equal(growingIn(pane).length, 1, "subsequent request never collides on key");
  assert.deepEqual(desk.blocksIn(pane), ["Partial before failure"]);

  errGate.resolve("stream-cut");
  await desk.pass();
  assert.equal(growingIn(pane).length, 0, "error drops overlay cleanly");
});

test("second pane and close/reopen while streaming show live text and leave zero overlays when stopped or finished", { tags: ["alphaino.live-answer", "docmodel.drafts"] }, async () => {
  const desk = await new StreamNoteDesk().open();
  const pane1 = desk.notes.open(NOTE);
  const life1 = noteEditorLife(pane1);
  const gate = Promise.withResolvers<void>();
  let say!: (whole: string) => void;
  desk.program.work = async handoff => {
    const draft = desk.begin(handoff);
    say = whole => draft.say(whole);
    await gate.promise;
    return desk.end(draft);
  };

  await desk.askNoteKey("panes-1", "instead");
  say("Part one. ");
  await desk.pass();
  assert.equal(growingIn(pane1).length, 1);

  const pane2 = desk.notes.open(NOTE);
  const life2 = noteEditorLife(pane2);
  await desk.pass(100);
  assert.equal(growingIn(pane1).length, 1);
  assert.equal(growingIn(pane2).length, 1, "second pane receives active overlay");
  assert.deepEqual(desk.blocksIn(pane2), ["Part one. "]);

  say("Part one. Part two.");
  await desk.pass();
  assert.deepEqual(desk.blocksIn(pane1), ["Part one. Part two."]);
  assert.deepEqual(desk.blocksIn(pane2), ["Part one. Part two."]);

  desk.notes.close(pane1);
  life1.destroy();
  desk.notes.close(pane2);
  life2.destroy();
  say("Part one. Part two. Part three.");
  await desk.pass();

  const reopened = desk.notes.open(NOTE);
  const reopenedLife = noteEditorLife(reopened);
  await desk.pass(100);
  assert.equal(growingIn(reopened).length, 1, "reopening while streaming restores overlay");
  assert.deepEqual(desk.blocksIn(reopened), ["Part one. Part two. Part three."]);

  desk.notes.close(reopened);
  reopenedLife.destroy();
  gate.resolve();
  await desk.pass();

  const afterFinish = desk.notes.open(NOTE);
  const afterLife = noteEditorLife(afterFinish);
  await desk.pass(100);
  assert.equal(growingIn(afterFinish).length, 0, "reopening after finish leaves zero leftover overlay");
  assert.equal(afterFinish.text, NOW);
  afterLife.destroy();
});

test("private read on non-private note, read-only refusal, or failing docmodel.growing never breaks answer generation", { tags: ["alphaino.live-answer", "agent.answer-in-note"] }, async () => {
  const privDesk = await new StreamNoteDesk(undefined, true).open();
  const privPane = privDesk.notes.open(NOTE);
  const readSecret = await privDesk.secret();
  const privGate = Promise.withResolvers<void>();
  privDesk.program.work = async handoff => {
    const text = await readSecret(handoff);
    const draft = privDesk.begin(handoff);
    draft.say(text);
    await privGate.promise;
    return privDesk.end(draft);
  };
  const privSent = await privDesk.askNoteKey("priv-1", "below");
  assert.equal(growingIn(privPane).length, 0, "private-tainted run does not open overlay on non-private note");
  privGate.resolve();
  await privDesk.pass();
  assert.equal(privDesk.kept(privSent)?.why, "private");
  assert.equal(privPane.text, NOW);

  const roDesk = await new StreamNoteDesk().open();
  const roPane = roDesk.notes.open(NOTE);
  roDesk.gate.may = no;
  const roSent = await roDesk.askNoteKey("ro-1", "below");
  assert.equal(growingIn(roPane).length, 0, "read-only note does not open overlay");
  await roDesk.go();
  assert.equal(roDesk.kept(roSent)?.why, "refused");
  assert.equal(roPane.text, NOW);

  const brokenOverlayDesk = await new StreamNoteDesk().open();
  const okPane = brokenOverlayDesk.notes.open(NOTE);
  brokenOverlayDesk.notes.files.delete(NOTE);
  const missingSent = await brokenOverlayDesk.send(brokenOverlayDesk.request({
    key: "missing-note",
    answer: "below",
    about: [{ on: { to: "file", file: "file:missing" }, seen: null, words: null, why: "here" }],
  }));
  await brokenOverlayDesk.pass();
  assert.equal(growingIn(okPane).length, 0);
  await brokenOverlayDesk.go();
  assert.equal(brokenOverlayDesk.kept(missingSent)?.why, "gone");

  let refusedCalls = 0;
  const headless = await new StreamNoteDesk().open();
  const origBegin = await new Promise<GrowingAnswers>(resolve => {
    headless.orbit.me.items(growingAnswers, items => { if (items[0]?.code) resolve(items[0].code); });
  });
  const savedBegin = origBegin.begin;
  (origBegin as { begin: GrowingAnswers["begin"] }).begin = async () => {
    refusedCalls += 1;
    throw new Refusal("off", { en: "No editor", zh: "没有编辑器" });
  };
  try {
    const headlessPane = headless.notes.open(NOTE);
    const headlessSent = await headless.askNoteKey("refuse-growing", "below");
    await headless.go();
    assert.equal(refusedCalls, 1, "refused growing overlay is attempted once and skipped gracefully");
    assert.equal(growingIn(headlessPane).length, 0);
    assert.equal(headlessPane.text, DONE, "answer still writes cleanly when docmodel.growing refuses");
    assert.deepEqual(headless.state(headlessSent), ["answered", null]);
  } finally {
    (origBegin as { begin: GrowingAnswers["begin"] }).begin = savedBegin;
  }
});

test("team shared note: stop drops overlay immediately and keeps file untouched", { tags: ["alphaino.live-answer", "agent.stop", "docmodel.drafts"] }, async t => {
  const notes = new MemoryPages();
  notes.files.set(HARBOUR_NOTE, HARBOUR_NOW);
  const lab = Object.assign(
    new Lab({ notes, more: [...parts, { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") }] }),
    { notes },
  );
  const setup = lab.device.setup.bind(lab.device), host = lab.device.host.bind(lab.device);
  lab.device.setup = () => ({ ...setup(), workspace: { kind: "team", name: "Harbour" } });
  lab.device.host = () => ({ ...host(), privacy: { tell: () => {} } });
  await lab.open();
  t.after(async () => { await lab.device.close(); lab.workers.dispose(); });
  for (const id of ["guard", "document"]) await lab.soon(lab.orbit.part(id).start());
  await lab.soon(lab.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));

  lab.door.play = () => {};
  const { pane, request } = await aboutLine(lab, "team-stop");
  await lab.send(request);
  await lab.until("request reaches provider", () => lab.door.sent.length === 1);
  lab.door.sent[0]!.say("Twelve boats ");
  await lab.until("overlay opens while streaming", () => growingIn(pane).length === 1);
  assert.equal(pane.text, HARBOUR_NOW);

  await lab.soon(lab.port().stop(request.ask.request));
  await lab.pass();
  assert.equal(growingIn(pane).length, 0, "stop immediately clears overlay in shared team note");
  assert.equal(pane.text, HARBOUR_NOW, "shared team note stays untouched after stop");
  assert.equal(lab.notes.files.get(HARBOUR_NOTE), HARBOUR_NOW);
});

test("end-to-end AlphainO live streaming into open note shows chunks in overlay, drops on finish, and writes once", { tags: ["alphaino.live-answer", "docmodel.drafts", "agent.answer-in-note"] }, async t => {
  const lab = await harbour();
  t.after(async () => { await lab.device.close(); lab.workers.dispose(); });
  const { pane, request } = await aboutLine(lab, "live-e2e");

  let stream!: (typeof lab.door.sent)[number];
  lab.door.play = sent => { stream = sent; };
  await lab.send(request);
  await lab.until("request reaches provider", () => Boolean(stream));

  stream.say("Three boats ");
  await lab.until("overlay opens on first token", () => growingIn(pane).length === 1);
  assert.equal(pane.text, HARBOUR_NOW, "note stays unmodified while AlphainO streams");
  assert.equal(lab.notes.files.get(HARBOUR_NOTE), HARBOUR_NOW);

  stream.say("do not pay.");
  stream.end();
  await lab.ends(request);
  assert.equal(growingIn(pane).length, 0, "overlay drops after AlphainO finishes");
  assert.equal(pane.text, HARBOUR_NOW.replace(HARBOUR_LINE, HARBOUR_LINE + "\n\nThree boats do not pay."));
  assert.deepEqual(lab.state(request), ["answered", null]);
});

test("leaving / module unload drops active overlays cleanly without touching the file", { tags: ["alphaino.live-answer", "docmodel.drafts"] }, async () => {
  const desk = await new StreamNoteDesk().open();
  const pane = desk.notes.open(NOTE);
  const never = Promise.withResolvers<Why | null>();
  desk.program.work = async handoff => {
    const draft = desk.begin(handoff);
    draft.say("Growing when closing");
    return never.promise;
  };
  await desk.askNoteKey("leaving-1", "instead");
  assert.equal(growingIn(pane).length, 1);

  await desk.soon(desk.orbit.leaving());
  assert.equal(growingIn(pane).length, 0, "leaving drops active overlay cleanly");
  assert.equal(pane.text, NOW);
});

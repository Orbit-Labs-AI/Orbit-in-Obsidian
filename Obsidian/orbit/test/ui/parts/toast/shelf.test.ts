import assert from "node:assert/strict";
import { test } from "node:test";
import { Life } from "../../../../src/ui/life.ts";
import { act, Shelf, type ToastSpec } from "../../../../src/ui/parts/toast/shelf.ts";
import { fakeClock } from "../../fakes.ts";
import { state } from "../../../../src/ui/component.ts";

function makeShelf() {
  const clock = fakeClock();
  const doc = { hidden: false, addEventListener() {}, removeEventListener() {} };
  const win = state({ document: doc, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
  const life = new Life({ win, clock, report: (e: unknown) => { throw e; } } as never);
  const ground = { clock, win } as never;
  const shelf = new Shelf(ground, () => ({ fits: state(true), open: () => life, close: () => {} }));
  return { shelf, clock, life };
}

const undoSpec = (onPress: () => unknown = () => {}): ToastSpec => ({
  key: "board:task:T-1", text: ["已改为明天到期", "Moved to tomorrow"],
  action: { label: ["撤销", "Undo"], onPress },
});

test("an Undo toast stands within its window and pressing its action runs it once and closes it", async () => {
  const { shelf, clock } = makeShelf();
  let ran = 0;
  const undo = shelf.add(undoSpec(() => { ran++; }));
  clock.pass(5_000);
  assert.equal(undo.shelf, shelf);
  assert.equal(shelf.current.peek(), undo);
  const from = { event: new Event("click") };
  await act(undo, () => undo.spec.action!.onPress(from as never), e => { throw e; });
  assert.deepEqual([ran, undo.shelf, shelf.notes.peek().length], [1, null, 0]);
});

test("a newer message about the same key replaces the older one", () => {
  const { shelf } = makeShelf();
  const first = shelf.add(undoSpec());
  const second = shelf.add({ ...undoSpec(), text: ["已改到周五", "Moved to Friday"] });
  assert.deepEqual([first.shelf, shelf.notes.peek().length, shelf.current.peek()], [null, 1, second]);
});

test("an arriving notification toast does not drop a standing Undo toast inside its 10 s window", () => {
  const { shelf, clock } = makeShelf();
  const undo = shelf.add(undoSpec());
  clock.pass(1_000);
  shelf.add({ key: "notify:alphaino-message-1", text: ["AlphainO 给你留了消息", "AlphainO left you a message"], action: { label: ["打开", "Open"], onPress() {} } });
  assert.equal(undo.shelf, shelf, "Undo toast was dropped from the corner shelf");
});

test("a refreshing lasting calendar.day reminder toast does not drop a newer Undo toast", () => {
  const { shelf, clock } = makeShelf();
  shelf.add({ key: "calendar.day", text: ["1 项已逾期", "1 overdue"], lasting: true, action: { label: ["查看", "Show"], onPress() {} } });
  const undo = shelf.add(undoSpec());
  clock.pass(500);
  shelf.add({ key: "calendar.day", text: ["1 项已逾期 · 1 项今天到期", "1 overdue · 1 due today"], lasting: true, action: { label: ["查看", "Show"], onPress() {} } });
  assert.equal(undo.shelf, shelf, "Undo toast was dropped by refreshing calendar.day toast");
});

test("an answer without a key stands at once before a standing Undo, which returns with its remaining time and still runs", async () => {
  const { shelf, clock } = makeShelf();
  let ran = 0;
  const undo = shelf.add(undoSpec(() => { ran++; }));
  clock.pass(3_000);
  const answer = shelf.add({ text: ["这篇笔记保持原样。", "This note stays as it is."] });
  assert.equal(shelf.current.peek()?.id, answer.id, "the answer to the press stands at once");
  assert.equal(undo.shelf, shelf, "the standing Undo is kept behind the answer");
  assert.equal(undo.left, 7_000, "the Undo keeps the time it had left");
  clock.pass(2_000);
  assert.equal(shelf.current.peek()?.id, answer.id);
  assert.equal(undo.left, 7_000, "Undo time stands still while hidden");
  clock.pass(2_000);
  assert.equal(answer.shelf, null);
  assert.equal(shelf.current.peek()?.id, undo.id, "the Undo returns once the answer expires");
  clock.pass(6_000);
  assert.equal(shelf.current.peek()?.id, undo.id, "the Undo keeps its remaining 7 s");
  const from = { event: new Event("click") };
  await act(undo, () => undo.spec.action!.onPress(from as never), e => { throw e; });
  assert.deepEqual([ran, undo.shelf, shelf.notes.peek().length], [1, null, 0]);

  const undo2 = shelf.add(undoSpec());
  clock.pass(4_000);
  const answer2 = shelf.add({ text: ["已复制", "Copied"] });
  assert.equal(shelf.current.peek()?.id, answer2.id);
  clock.pass(1_000);
  shelf.close(answer2);
  assert.equal(shelf.current.peek()?.id, undo2.id, "closing the answer brings the Undo back");
  clock.pass(5_999);
  assert.equal(shelf.current.peek()?.id, undo2.id);
  clock.pass(1);
  assert.equal(undo2.shelf, null, "the Undo expires after its remaining 6 s");
});

test("a reminder or note notice that arrives by itself waits behind a standing Undo with its time paused", () => {
  const { shelf, clock } = makeShelf();
  const undo = shelf.add(undoSpec());
  clock.pass(3_000);
  const reminder = shelf.add({ key: "calendar.day", text: ["1 项今天到期", "1 due today"], arrives: true, action: { label: ["查看", "Show"], onPress() {} } });
  assert.equal(shelf.current.peek()?.id, undo.id, "the Undo stands before a reminder");
  assert.equal(reminder.shelf, shelf);
  clock.pass(6_999);
  assert.equal(shelf.current.peek()?.id, undo.id);
  assert.equal(reminder.left, 10_000, "the waiting reminder keeps its full time");
  clock.pass(1);
  assert.equal(undo.shelf, null);
  assert.equal(shelf.current.peek()?.id, reminder.id);
  clock.pass(9_999);
  assert.equal(shelf.current.peek()?.id, reminder.id);
  clock.pass(1);
  assert.equal(reminder.shelf, null);

  const undo2 = shelf.add(undoSpec());
  const noteNotice = shelf.add({ text: ["已恢复笔记。", "Note recovered."], note: { title: "A.md", onOpen: async () => {} } });
  assert.equal(shelf.current.peek()?.id, undo2.id, "a notice with spec.note waits behind an Undo");
  assert.equal(noteNotice.shelf, shelf);
});

test("a failure or warning stands first, and a second Undo replaces the first", () => {
  const { shelf } = makeShelf();
  const undo1 = shelf.add(undoSpec());
  const answer = shelf.add({ text: ["已复制", "Copied"] });
  assert.equal(shelf.current.peek()?.id, answer.id);
  const warn = shelf.add({ text: ["无法操作", "Cannot do that"], tone: "warn", lasting: true });
  assert.equal(shelf.current.peek()?.id, warn.id);
  const crit = shelf.add({ text: ["没有保存", "Not saved"], tone: "crit" });
  assert.equal(shelf.current.peek()?.id, crit.id);
  shelf.close(crit);
  assert.equal(shelf.current.peek()?.id, warn.id);
  shelf.close(warn);
  assert.equal(shelf.current.peek()?.id, undo1.id);
  const undo2 = shelf.add({ ...undoSpec(), key: "other", text: ["已删除", "Deleted"] });
  assert.deepEqual([undo1.shelf, shelf.current.peek()?.id], [null, undo2.id]);
});

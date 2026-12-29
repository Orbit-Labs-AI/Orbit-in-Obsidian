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

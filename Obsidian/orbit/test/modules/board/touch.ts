import assert from "node:assert/strict";
import type { Touch, TouchStep } from "../../e2e/touch.ts";

const line = '.orbit-list-line[data-kind="row"]';
const row = line + " .orbit-list-words";
const menu = '.orbit-toolbar[aria-orientation="vertical"]';
const today = '.orbit-page button[role="radio"]:has([data-words="Today"])';
const list = '.orbit-page button[role="radio"]:has([data-words="List"])';
const foot = ".orbit-page-foot .orbit-button";

/** The view radio stands inline when the page has room for it, and in the More menu when the page folds it. */
async function switchView(hand: Touch, id: "today" | "list", radio: string, label: string) {
  if (await hand.run(selector => Boolean(document.querySelector(selector)?.getClientRects().length), radio)) {
    await hand.action(radio, label, selector => document.querySelector(selector)?.getAttribute("aria-checked") === "true", radio);
    return;
  }
  await hand.tap(".orbit-page-more button");
  await hand.action(`[data-line="page.view.${id}"]`, label, selector => document.querySelector(selector)?.getAttribute("aria-checked") === "true", radio);
}

/** A tablet shows the finished foot in place; a phone keeps it in the More menu. */
async function showFinished(hand: Touch, label: string) {
  if (await hand.run(selector => Boolean(document.querySelector(selector)?.getClientRects().length), foot)) {
    await hand.target(label, foot);
    return;
  }
  await hand.tap(".orbit-page-more button");
  await hand.target(label, '[data-line="board.extra"]');
  await hand.dismiss(".orbit-menu");
}

export const board: TouchStep = ["a tap opens a task, a long press opens only its menu, and a swipe scrolls the list", async hand => {
  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    for (let n = 1; n <= 28; n++) await orbit.me.call(orbit.named("task.create"), { title: "Check route " + n });
    await orbit.me.call(orbit.named("task.create"), { title: "Finished route", status: "done" });
  });
  await hand.command("board.open");
  await hand.until("the board has a task", selector => document.querySelector(selector), row);
  await hand.visible("board choices", ".orbit-page-more button");
  const title = await hand.run(selector => document.querySelector<HTMLElement>(selector)!.innerText.trim(), row);
  await hand.target("board row", line);
  await hand.tap(row);
  await hand.until("the tapped task opens", title => document.querySelector(".orbit-dialog")?.textContent?.includes(title), title);
  await hand.dismiss(".orbit-dialog");
  await hand.longPress(row);
  await hand.until("a row menu", selector => document.querySelector(selector), menu);
  const result = await hand.run(() => ({ selection: getSelection()?.toString(), opened: !!document.querySelector(".orbit-dialog") }));
  await hand.dismiss(menu);
  await switchView(hand, "list", list, "switch to List");
  await showFinished(hand, "board show finished button on List");
  await switchView(hand, "today", today, "switch back to Today");
  await switchView(hand, "list", list, "switch to List again");
  await showFinished(hand, "board show finished button after Today to List");
  await hand.until("the list fills more than one screen", () => {
    const body = document.querySelector(".orbit-page-body")!;
    return body.scrollHeight > body.clientHeight;
  });
  const before = await hand.run(() => document.querySelector(".orbit-page-body")!.scrollTop);
  await hand.swipe(".orbit-page-body", 0, -140);
  await hand.until("a swipe scrolls the board", start => document.querySelector(".orbit-page-body")!.scrollTop > start, before);
  assert.deepEqual(result, { selection: "", opened: false });
}];

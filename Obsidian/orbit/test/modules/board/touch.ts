import assert from "node:assert/strict";
import type { TouchStep } from "../../e2e/touch.ts";

const line = '.orbit-list-line[data-kind="row"]';
const row = line + " .orbit-list-words";
const menu = '.orbit-toolbar[aria-orientation="vertical"]';
const list = '.orbit-page button[role="radio"]:has([data-words="List"])';

export const board: TouchStep = ["a tap opens a task, a long press opens only its menu, and a swipe scrolls the list", async hand => {
  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    for (let n = 1; n <= 28; n++) await orbit.me.call(orbit.named("task.create"), { title: "Check route " + n });
  });
  await hand.command("board.open");
  await hand.until("the board has a task", selector => document.querySelector(selector), row);
  await hand.visible("board last line", ".orbit-page-foot .orbit-foot-line");
  const title = await hand.run(selector => document.querySelector<HTMLElement>(selector)!.innerText.trim(), row);
  await hand.target("board row", line);
  await hand.tap(row);
  await hand.until("the tapped task opens", title => document.querySelector(".orbit-dialog")?.textContent?.includes(title), title);
  await hand.dismiss(".orbit-dialog");
  await hand.longPress(row);
  await hand.until("a row menu", selector => document.querySelector(selector), menu);
  const result = await hand.run(() => ({ selection: getSelection()?.toString(), opened: !!document.querySelector(".orbit-dialog") }));
  await hand.dismiss(menu);
  await hand.action(list, "switch to List", selector => document.querySelector(selector)?.getAttribute("aria-checked") === "true", list);
  await hand.until("the list fills more than one screen", () => {
    const body = document.querySelector(".orbit-page-body")!;
    return body.scrollHeight > body.clientHeight;
  });
  const before = await hand.run(() => document.querySelector(".orbit-page-body")!.scrollTop);
  await hand.swipe(".orbit-page-body", 0, -140);
  await hand.until("a swipe scrolls the board", start => document.querySelector(".orbit-page-body")!.scrollTop > start, before);
  assert.deepEqual(result, { selection: "", opened: false });
}];

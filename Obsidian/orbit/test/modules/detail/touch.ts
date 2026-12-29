import assert from "node:assert/strict";
import type { TouchStep } from "../../e2e/touch.ts";

const title = ".orbit-dialog [data-first]";
const create = '.orbit-action-row button[data-tone="main"]';

export const task: TouchStep = ["a task keeps its title through rotation and Create saves it once", async hand => {
  const words = "Count the rings 清点足环";
  await hand.command("task.new");
  await hand.write(title, words);
  await hand.visible("title above the keyboard", title + " .cm-line");
  await hand.target("Create above the keyboard", create);
  await hand.keyboard(0);
  await hand.target("task Close", ".orbit-dialog-controls > button");
  await hand.turn();
  await hand.until("the title after turning", (selector, text) => document.querySelector(selector)?.textContent === text, title, words);
  await hand.visible("title after turning", title + " .cm-line");
  await hand.turn();
  await hand.action(create, "Create closes the task", () => !document.querySelector(".orbit-dialog"));
  const titles = await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return (await orbit.me.call(orbit.named("task.list"), { in: "all" })).out.tasks.map((task: { title: string }) => task.title);
  });
  assert.equal(titles.filter((title: string) => title === words).length, 1, "one matching task was saved");
  await hand.action(".orbit-toast-actions > button:last-child", "close the creation notice", () => !document.querySelector(".orbit-toast-card"));
}];

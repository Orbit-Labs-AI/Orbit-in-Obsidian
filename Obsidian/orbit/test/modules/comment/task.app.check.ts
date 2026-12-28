import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, shows, walk } from "../../e2e/hand.ts";

const [shots, scenario] = process.argv.slice(2);
const session = await openOrbitApp({ name: "task-discussion", deadlineMs: 120_000 });
if (scenario === "agent") await installWith(session.pluginDir, resolve(import.meta.dirname, "../agent/stand-in.modules.ts"));
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "task-"));
const ready = () => hand.until("the kernel runs", () => !!(window as any).app.plugins.plugins.orbit?.running);
const call = (name: string, input: unknown) => hand.run(async (name, input) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(name), input)).out;
}, name, input);
const box = ".orbit-dialog .orbit-composer .cm-content";
const focus = async () => {
  await hand.until("the task composer", selector => !!document.querySelector(selector), box);
  await hand.run(selector => document.querySelector(selector)!.scrollIntoView({ block: "center" }), box);
  await hand.clickOn(box);
  await hand.until("the caret", selector => document.activeElement?.matches(selector), box);
};
const entry = (text: string) => hand.until(text, text => [...document.querySelectorAll<HTMLElement>(".orbit-dialog [data-entry]")].some(row => row.innerText.includes(text)), text);
let item: string;
const steps: [string, () => Promise<void>][] = [
  ["start a thread on the task and reply without a second dialog", async () => {
    [item] = (await call("task.create", { title: "Count the boats" })).tasks;
    await call("detail.open", { item });
    await focus();
    await hand.type("Which boats?");
    await hand.press("post", "Comment");
    await entry("Which boats?");
    await focus();
    await hand.type("All nine in the harbour.");
    await hand.press("reply", "Reply");
    await entry("All nine in the harbour.");
    assert.equal(await hand.run(() => document.querySelectorAll(".orbit-dialog").length), 1);
    await hand.picture("conversation");
  }],
];
if (scenario === "agent") steps.push(
  ["ask AlphainO on the task and read the answer in that same thread", async () => {
    await hand.press("back", "All threads");
    await focus();
    for (const letter of "@al") await hand.type(letter);
    await hand.until("AlphainO in the picker", () => document.querySelector<HTMLElement>(".suggestion-container .suggestion-item")?.innerText.includes("AlphainO"));
    await hand.key("Enter", "Enter", 13);
    await hand.type(" which boats pay?");
    await hand.until("the mention is active", shows, "Asks AlphainO");
    await hand.picture("mention");
    await hand.press("ask", "Comment");
    await hand.until("a request", () => (window as any).standIn?.asked.length === 1);
    const about = await hand.run(() => (window as any).standIn.asked[0].ask.about.map((handle: any) => handle.on.item));
    assert.match(about[0], /^comment:/);
    assert.equal(about[1], item);
    await hand.run(() => {
      const { standIn } = window as any;
      standIn.say("Nine boats pay the harbour fee.");
      standIn.finish();
    });
    await entry("Nine boats pay the harbour fee.");
    await entry("which boats pay?");
    assert.equal(await hand.run(() => document.querySelectorAll(".orbit-dialog [data-entry]").length), 2);
    await hand.picture("answer");
  }],
);
else steps.push(
  ["a draft survives Escape and restarting Obsidian; a click outside closes the dialog", async () => {
    await hand.press("back", "All threads");
    await focus();
    await hand.type("Leave this for later");
    await hand.key("Escape", "Escape", 27);
    await hand.until("closed", () => !document.querySelector(".orbit-dialog"));
    await session.relaunch();
    await ready();
    await call("detail.open", { item });
    await hand.until("the draft after restart", selector => document.querySelector(selector)?.textContent?.includes("Leave this for later"), box);
    await hand.picture("restored");
    await hand.click(12, 260);
    await hand.until("outside closes", () => !document.querySelector(".orbit-dialog"));
  }],
);
await walk(session, hand, "task discussion", ready, steps);

// Task discussion in the real Obsidian: node test/modules/comment/task.app.check.ts [default|acts|long|looks|agent] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts"
import { pressThreadBack } from "./surfaces.ts";;
import { Hand, installWith, shows, walk } from "../../e2e/hand.ts";

export const appParts = ["default", "acts", "long", "looks", "agent"] as const;
const { part: scenario, shots } = appCheckArgs(appParts);
const session = await openOrbitApp({ name: "task-discussion", deadlineMs: 120_000 });
if (scenario === "agent") await installWith(session.pluginDir, resolve(import.meta.dirname, "../agent/stand-in.modules.ts"));
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "task-"));
const ready = () => hand.until("the kernel runs", () => !!(window as any).app.plugins.plugins.orbit?.running);
const call = (name: string, input: unknown) => hand.run(async (name, input) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(name), input)).out;
}, name, input);
const box = ".orbit-dialog .orbit-composer .cm-content";
const openDiscussion = async () => {
  await call("detail.open", { item });
  await hand.until("discussion or its disclosure", selector => document.querySelector(selector) || [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].some(button => button.innerText.trim() === "Comments"), box);
  if (!await hand.run(selector => Boolean(document.querySelector(selector)), box)) await hand.press("open comments", "Comments");
};
const focus = async () => {
  await hand.until("the task composer", selector => !!document.querySelector(selector), box);
  await hand.run(selector => document.querySelector(selector)!.scrollIntoView({ block: "center" }), box);
  await hand.clickOn(box);
  await hand.until("the caret", selector => document.activeElement?.matches(selector), box);
};
const entry = (text: string) => hand.until(text, text => [...document.querySelectorAll<HTMLElement>(".orbit-dialog [data-entry]")].some(row => row.innerText.includes(text)), text);
const size = async (width: number) => {
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 780, deviceScaleFactor: 1, mobile: false });
};
const frame = () => hand.run(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
const visuals = async () => {
  const reply = await hand.run(() => document.querySelectorAll<HTMLElement>(".orbit-dialog [data-entry]")[1]!.dataset.entry);
  for (const lang of ["en", "zh"]) {
    if (lang === "zh") {
      await hand.run(() => { localStorage.setItem("language", "zh"); });
      await session.relaunch();
      await ready();
      await call("detail.open", { item, at: "comments/" + reply });
      await entry("All nine in the harbour.");
      await hand.until("the Chinese reply action", shows, "回复");
    }
    for (const width of [1100, 360]) for (const dark of [false, true]) {
      await size(width);
      await hand.run(dark => (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"), dark);
      await hand.until("the theme", dark => document.body.classList.contains(dark ? "theme-dark" : "theme-light"), dark);
      await frame();
      await hand.run(() => document.querySelector(".orbit-thread-composer")!.scrollIntoView({ block: "nearest" }));
      await frame();
      const name = [width, lang, dark ? "dark" : "light"].join("-");
      await hand.picture(name);
      const sideways = await hand.run(() => {
        const box = document.querySelector<HTMLElement>(".orbit-dialog")!, body = box.querySelector<HTMLElement>(".orbit-dialog-body")!;
        const rect = box.getBoundingClientRect(), issues: string[] = [];
        if (body.scrollWidth > body.clientWidth + 1) issues.push(`discussion body scrolls sideways: ${body.scrollWidth} > ${body.clientWidth}`);
        for (const el of box.querySelectorAll<HTMLElement>(".orbit-thread, .orbit-thread *")) {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.right > rect.right + 2) issues.push(`${el.className} overflows the dialog by ${Math.round(r.right - rect.right)}px`);
        }
        return issues.slice(0, 6);
      });
      assert.deepEqual(sideways, [], name);
    }
  }
};
let item: string;
const steps: [string, () => Promise<void>][] = [
  ["start a thread on the task and reply without a second dialog", async () => {
    [item] = (await call("task.create", { title: "Count the boats" })).tasks;
    await openDiscussion();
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
if (scenario === "acts") steps.push(
  ["making a task from a comment opens a draft with a link and writes no new task", async () => {
    const point = await hand.run(() => {
      const first = document.querySelector<HTMLElement>(".orbit-dialog [data-entry]")!;
      first.scrollIntoView({ block: "nearest" });
      const rect = first.getBoundingClientRect();
      return { x: rect.left + 20, y: rect.top + 12 };
    });
    await session.host.cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
    await hand.reach("task from comment", () => {
      const entry = document.querySelector<HTMLElement>(".orbit-dialog [data-entry]")!;
      return [...entry.querySelectorAll<HTMLElement>("button")].find(btn =>
        btn.getClientRects().length && getComputedStyle(btn).visibility === "visible"
        && [btn.getAttribute("aria-label"), btn.textContent?.trim(), btn.innerText.trim()].includes("Make a task of it"));
    });
    await hand.until("task title and a link to this comment", () => {
      const fields = [...document.querySelectorAll<HTMLElement>(".orbit-dialog .cm-content")];
      return fields.some(field => field.textContent === "Which boats?") && fields.some(field => field.textContent?.includes("Original comment"));
    });
    await hand.picture("new-task");
    assert.deepEqual(await hand.run(() => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const [tasks] = orbit.part("task").of.collections;
      return [...orbit.me.all(tasks)].map((row: any) => row.key);
    }), [item]);
  }],
);
else if (scenario === "long") steps.push(
  ["a narrow dialog opens at a comment among 200 without drawing the entire discussion", async () => {
    await hand.press("close", "Close");
    await size(360);
    const target = await hand.run(async (item: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const post = async (name: string, input: unknown) => (await orbit.me.call(orbit.named(name), input)).out;
      const { thread } = await post("comment.create", { on: { item }, text: "Survey of the harbour" });
      let target = "";
      for (let i = 2; i <= 200; i++) {
        const { comment } = await post("comment.reply", { thread, text: "Boat " + i + " checked in." });
        if (i === 100) target = comment;
      }
      return target;
    }, item);
    await call("detail.open", { item, at: "comments/" + target });
    await entry("Boat 100 checked in.");
    await frame();
    const initial = await hand.run(() => document.querySelector(".orbit-thread-composer")!.getBoundingClientRect().bottom);
    await hand.run(() => document.querySelector(".orbit-thread")!.scrollIntoView({ block: "nearest" }));
    await frame();
    const metrics = await hand.run(() => {
      const stream = document.querySelector<HTMLElement>(".orbit-thread-stream")!;
      const body = stream.closest<HTMLElement>(".orbit-dialog-body")!;
      const rect = document.querySelector<HTMLElement>(".orbit-thread-composer")!.getBoundingClientRect();
      const reply = [...document.querySelectorAll<HTMLElement>(".orbit-thread-composer button")].find(button => button.innerText.trim() === "Reply" || button.getAttribute("aria-label") === "Reply")!;
      const button = reply.getBoundingClientRect();
      return { drawn: stream.querySelectorAll("[data-entry]").length, stream: stream.clientHeight, full: stream.scrollHeight, body: body.clientHeight, scroll: body.scrollHeight, composer: rect.bottom, height: innerHeight, reply: reply.contains(document.elementFromPoint(button.left + button.width / 2, button.top + button.height / 2)) };
    });
    console.log({ initial, ...metrics });
    await hand.picture("200");
    assert.ok(metrics.drawn > 0 && metrics.drawn < 200 && metrics.stream === metrics.full && metrics.body < metrics.scroll && metrics.composer <= metrics.height && metrics.reply);
  }],
);
else if (scenario === "looks") steps.push(["read the same conversation in both languages and themes", visuals]);
else if (scenario === "agent") steps.push(
  ["ask AlphainO on the task and read the answer in that same thread", async () => {
    await pressThreadBack(session);
    await focus();
    for (const letter of "@al") await hand.type(letter);
    await hand.until("AlphainO in the picker", () => document.querySelector<HTMLElement>(".suggestion-container .suggestion-item")?.innerText.includes("AlphainO"));
    await hand.key("Enter", "Enter", 13);
    await hand.type(" which boats pay?");
    await hand.until("the mention is active", () => {
      const text = document.body.innerText;
      return text.includes("AlphainO") && text.includes("stand-in") && text.includes("Model default")
        && text.includes("on the account nobody") && text.includes("The words go to nowhere.example.");
    });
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
    await hand.until("the answer is a second comment, not just a preview", () => {
      const rows = document.querySelectorAll<HTMLElement>(".orbit-dialog [data-entry]");
      return rows.length === 2 && rows[0]?.innerText.includes("which boats pay?") && rows[1]?.innerText.includes("Nine boats pay the harbour fee.");
    });
    const answer = await hand.run(() => document.querySelectorAll<HTMLElement>(".orbit-dialog [data-entry]")[1]!.innerText);
    assert.match(answer, /AlphainO/, "the answer names the agent: " + answer);
    assert.match(answer, /stand[- ]?in/i, "the answer names the model: " + answer);
    await hand.picture("answer");
  }],
);
else steps.push(
  ["a draft survives Escape and restarting Obsidian; a click outside closes the dialog", async () => {
    await pressThreadBack(session);
    await focus();
    await hand.type("Leave this for later");
    await hand.key("Escape", "Escape", 27);
    await hand.until("closed", () => !document.querySelector(".orbit-dialog"));
    await session.relaunch();
    await ready();
    await openDiscussion();
    await hand.until("the draft after restart", selector => document.querySelector(selector)?.textContent?.includes("Leave this for later"), box);
    await hand.picture("restored");
    await hand.click(12, 260);
    await hand.until("outside closes", () => !document.querySelector(".orbit-dialog"));
  }],
  ["a deleted task still opens at its reply and explains why writing is unavailable", async () => {
    const comment = await hand.run(async (item: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const [tasks] = orbit.part("task").of.collections;
      const comments = orbit.part("comment").of.collections.find((one: any) => one.id === "comment.comments");
      const reply = [...orbit.me.all(comments)].find(one => one.said.text.startsWith("All nine"));
      await orbit.me.call(orbit.named("task.delete"), { tasks: [item] }, { expect: orbit.me.get(tasks, item).$.revision });
      return reply.comment;
    }, item);
    await call("detail.open", { item, at: "comments/" + comment });
    await entry("All nine in the harbour.");
    await hand.until("the reason", shows, "You can still read the discussion.");
    assert.equal(await hand.run(selector => !!document.querySelector(selector), box), false);
    await hand.picture("deleted");
  }],
);
await walk(session, hand, "task discussion", ready, steps);

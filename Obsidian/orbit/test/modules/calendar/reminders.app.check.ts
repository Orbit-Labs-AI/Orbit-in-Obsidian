import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const session = await openOrbitApp({ name: "calendar-reminders", deadlineMs: 55_000 });
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const { shots } = appCheckArgs();
const hand = new Hand(send, shots && join(shots, "calendar-"));
const out = join(session.vault, "..", "exported");
const answerSave = (file: string) => hand.run(file => {
  (window as any).require("@electron/remote").require("vm").runInThisContext(`(() => {
    const { dialog } = process.mainModule.require("electron");
    globalThis.__calendarSaved = [];
    dialog.showSaveDialog = async (_over, options) => {
      globalThis.__calendarSaved.push(options?.defaultPath || "");
      return { canceled: false, filePath: ${JSON.stringify(file)} };
    };
  })()`);
}, file);
const ready = () => hand.until("the command is registered", () => !!(window as any).app?.commands.commands["orbit:calendar.open-reminders"]);
const status = '[data-status-id="calendar.reminders"]';
const notice = ".orbit-toast-card:has(.orbit-button)";
const create = (title: string) => hand.run(async title => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const { day } = (await orbit.me.call(orbit.named("calendar.list-reminders"), {})).out;
  await orbit.me.call(orbit.named("task.create"), { title, due: day });
}, title);
const read = () => hand.until("the day is read", (status, notice) => !document.querySelector(status) && !document.querySelector(notice), status, notice);

await walk(session, hand, "calendar-reminders", ready, [
  ["an agent offers My reminders without opening the Inbox", async () => {
    await hand.run(() => { (window as any).app.workspace.rightSplit.collapse(); });
    const shown = await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const agent = orbit.as({ person: orbit.me.me, agent: { id: "AlphainO" } }, "agent");
      return (await agent.call(orbit.named("calendar.open-reminders"), {})).out.shown;
    });
    assert.equal(shown, "offered");
    await hand.until("an offer with one action", selector => !!document.querySelector(selector), notice);
    assert.ok(await hand.run(() => (window as any).app.workspace.rightSplit.collapsed));
    await hand.reach("dismiss the offer", selector => document.querySelector(selector), notice + " .orbit-unfolding-action");
    await read();
  }],
  ["a single due task is named, Show opens it and removes the bell", async () => {
    await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
    await create("Read the proofs");
    await hand.until("one numberless bell naming one unread reminder", (status, notice) => {
      const bell = document.querySelector<HTMLElement>(status);
      return !!bell && bell.innerText.trim() === "" && !bell.querySelector(".orbit-status-item-text") && !!bell.querySelector(".orbit-status-item-icon")
        && /(1 unread reminder|1 条未读提醒)/.test(bell.getAttribute("aria-label") ?? "")
        && !!document.querySelector(notice)?.textContent?.includes("Read the proofs");
    }, status, notice);
    await hand.picture("today");
    const same = await hand.run(async selector => {
      const first = document.querySelector(selector), { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("task.create"), { title: "Undated draft", due: null });
      await orbit.caughtUp();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return first === document.querySelector(selector);
    }, notice);
    await hand.reach("Show", selector => document.querySelector(selector), notice + " .orbit-button");
    await hand.until("the task is open", () => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes("Read the proofs"));
    await read();
    await hand.key("Escape", "Escape", 27);
    await hand.until("back in the workspace", () => !document.querySelector(".orbit-dialog"));
    assert.ok(same, "an unrelated edit must not repeat the notice");
  }],
  ["the bell opens the Inbox; closing the single combined notice marks both as read", async () => {
    await create("Call the printer");
    await create("Order the maps");
    await hand.until("one message and a bell naming two unread reminders", (status, notice) => {
      const bell = document.querySelector<HTMLElement>(status);
      return !!bell && bell.innerText.trim() === "" && !bell.querySelector(".orbit-status-item-text") && !!bell.querySelector(".orbit-status-item-icon")
        && /(2 unread reminders|2 条未读提醒)/.test(bell.getAttribute("aria-label") ?? "")
        && document.querySelectorAll(notice).length === 1 && !!document.querySelector(notice)?.textContent?.includes("2");
    }, status, notice);
    await hand.reach("the reminder bell", selector => document.querySelector(selector), status);
    await hand.until("the Inbox is open", () => !(window as any).app.workspace.rightSplit.collapsed
      && [...document.querySelectorAll<HTMLElement>(".workspace-leaf-content[data-type='orbit-inbox.main']")].some(el => el.getClientRects().length && el.innerText.includes("Order the maps")));
    await hand.reach("close the notice", selector => document.querySelector(selector), notice + " .orbit-unfolding-action");
    await read();
    assert.equal(await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("calendar.list-reminders"), {})).out.unread;
    }), 0);
  }],
  ["the calendar file keeps the three dated tasks after their reminders are read", async () => {
    const target = join(out, "orbit-calendar.ics");
    await mkdir(out, { recursive: true });
    await answerSave(target);
    await hand.until("the export command is registered", () => !!(window as any).app?.commands.commands["orbit:calendar.export"]);
    assert.ok(await hand.run(() => (window as any).app.commands.executeCommandById("orbit:calendar.export")), "the export command runs");
    await hand.until("the export dialog counts the three dated tasks", () => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes("Saves 3 dated items"));
    await hand.press("save calendar", "Save as .ics…");
    await hand.until("the export dialog has closed", () => !document.querySelector(".orbit-dialog"));
    assert.deepEqual(JSON.parse(await hand.run(() => (window as any).require("@electron/remote").require("vm").runInThisContext("JSON.stringify(globalThis.__calendarSaved)"))), ["orbit-calendar.ics"]);
    assert.equal(await hand.run(async () => (window as any).app.vault.adapter.exists("orbit-calendar.ics")), false);
    const text = await readFile(target, "utf8");
    assert.match(text, /^BEGIN:VCALENDAR\r\n/);
    assert.match(text, /END:VCALENDAR\r\n$/);
    assert.deepEqual(text.split("\r\n").filter(line => line.startsWith("SUMMARY:")).sort(), [
      "SUMMARY:Call the printer", "SUMMARY:Order the maps", "SUMMARY:Read the proofs",
    ]);
  }],
]);

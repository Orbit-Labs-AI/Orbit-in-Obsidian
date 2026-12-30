import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const session = await openOrbitApp({ name: "notify", deadlineMs: 90_000, seedFiles: { "Harbour guide.md": "# Harbour guide\n\nThe fees.\n" } });
const { shots } = appCheckArgs();
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "notify-"));
const ready = () => hand.until("notify runs", () => (window as any).app.plugins.plugins.orbit?.running?.orbit.parts().some((part: any) => part.id === "notify" && part.state === "running"));
const settle = () => hand.run(async () => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.still();
  return orbit.problems.map((one: any) => [one.where, String(one.error)]);
});
const restart = async () => {
  await hand.run(async () => {
    const { plugins } = (window as any).app;
    await plugins.disablePlugin("orbit");
    await plugins.enablePlugin("orbit");
  });
  await ready();
  assert.deepEqual(await settle(), []);
};
const call = (id: string, input: object, agent = false) => hand.run(async (id, input, agent) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const speaker = agent ? orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent") : orbit.me;
  return (await speaker.call(orbit.named(id), input)).out;
}, id, input, agent);
const front = (value: boolean) => hand.run(value => { (window as any).inFront = value; }, value);
const notices = () => hand.run(() => (window as any).notes.map((note: any) => [note.title, note.options.body]));
const settingsHelp = process.platform === "win32"
  ? "Open Settings → System → Notifications and enable Obsidian. Check Do not disturb as well."
  : process.platform === "darwin"
    ? "Open System Settings → Notifications → Obsidian, turn on Allow notifications and choose Banners. Check Focus as well."
    : "Allow Obsidian in system notification settings and check Do not disturb.";
const answer = async (item: string, text: string) => {
  await hand.run(() => { const w = window as any; w.previous = w.notes.length; });
  const result = await call("comment.create", { on: { item }, text }, true);
  assert.deepEqual(await settle(), []);
  await hand.until("the answer was processed", () => {
    const w = window as any, orbit = w.app.plugins.plugins.orbit.running.orbit;
    return orbit.problems.length || w.inFront || w.Notification.permission !== "granted" || w.notes.length > w.previous;
  });
  return result;
};
await walk(session, hand, "notify", ready, [["Inbox, foreground toast, background submissions, click and restart", async () => {
  await hand.run(async () => {
    const w = window as any;
    w.notes = [];
    w.inFront = false;
    document.hasFocus = () => w.inFront;
    w.Notification = class {
      static permission = "granted";
      constructor(title: string, options: NotificationOptions) {
        Object.assign(this, { title, options });
        w.notes.push(this);
        queueMicrotask(() => (this as any).onshow?.());
      }
      close() { (this as any).closed = true; }
    };
    await w.app.workspace.openLinkText("Harbour guide.md", "");
  });
  await restart();
  const { file } = await call("document.ensure-key", { path: "Harbour guide.md" });
  await answer(file, "Is the harbour open?");
  assert.equal((await notices()).length, 1);
  assert.doesNotMatch(JSON.stringify(await notices()), /Is the harbour open/);
  await front(true);
  await hand.run(() => (window as any).notes[0].onclick());
  await hand.until("the actual discussion", () => document.body.innerText.includes("Is the harbour open?"));
  await hand.picture("discussion");
  await hand.key("Escape");
  await answer(file, "Are ships arriving?");
  await hand.until("message inside", () => !!document.querySelector("[data-note]"));
  await hand.picture("inside");
  await call("inbox.open", {});
  await hand.until("Inbox visible", () => !!document.querySelector(".workspace-leaf-content[data-type='orbit-inbox.main']"));
  await answer(file, "The cost of a ticket?");
  assert.equal((await notices()).length, 1);
  await hand.picture("inbox");
  await front(false);
  await hand.run(async () => {
    const w = window as any, leaf = w.app.workspace.openPopoutLeaf();
    await leaf.openFile(w.app.vault.getAbstractFileByPath("Harbour guide.md"));
    leaf.view.containerEl.ownerDocument.hasFocus = () => false;
    w.secondLeaf = leaf;
  });
  await answer(file, "From either window");
  assert.equal((await notices()).length, 2);
  await hand.run(() => { (window as any).secondLeaf.detach(); });
  await restart();
  assert.equal((await notices()).length, 2);
  await hand.run(() => { (window as any).Notification.permission = "denied"; });
  await answer(file, "Try again later");
  assert.equal((await notices()).length, 2);
  await hand.until("the reason for refusal", () => document.body.innerText.includes("showed no banner"));
  await hand.picture("denied");
  await hand.run(() => { (window as any).Notification.permission = "granted"; });
  await restart();
  assert.equal((await notices()).length, 3);
  await restart();
  assert.equal((await notices()).length, 3);
}], ["the test page, the person's answer and platform help", async () => {
  await front(true);
  await call("config.open", { page: "notify" });
  await hand.until("send a test banner", () => document.body.innerText.includes("Send a test banner"));
  await hand.press("test banner", "Send a test banner");
  await hand.until("acknowledge", () => document.body.innerText.includes("I didn’t see it"));
  assert.equal((await call("notify.check", {})).state, "sent");
  await hand.picture("acknowledge");
  await hand.press("missed", "I didn’t see it");
  await hand.until("notification settings", text => document.body.innerText.includes(text), "You didn’t see the test banner. " + settingsHelp);
  await hand.until("system notification settings button", () => [...document.querySelectorAll<HTMLButtonElement>("button")].some(button => button.innerText.trim() === "Open the notification settings of the system" && !button.disabled));
  const missed = await call("notify.check", {});
  assert.equal(missed.state, "missed");
  assert.equal(missed.helps, settingsHelp);
  for (const [width, dark] of [[1100, false], [390, true]] as const) {
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: false });
    await hand.run(dark => {
      document.body.classList.toggle("theme-dark", dark);
      document.body.classList.toggle("theme-light", !dark);
    }, dark);
    await hand.picture("settings-" + width);
  }
}]]);

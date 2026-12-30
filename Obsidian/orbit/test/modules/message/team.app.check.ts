import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";
import { appCheckArgs } from "../../kit/app-parts.ts";

const { shots } = appCheckArgs();
const session = await openOrbitApp({
  name: "message-team", deadlineMs: 110_000,
  seedFiles: { "Orbit-Ob/team.json": '{"schema":1}\n' },
});
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const hand = new Hand(send, shots && join(shots, "messages-"));
const ready = () => hand.until("team workspace", () => (window as any).app?.plugins.plugins.orbit?.running?.orbit.me.workspace.kind === "team");
const call = (id: string, input: object = {}) => hand.run(async (id, input) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const { out } = await orbit.me.call(orbit.named(id), input, { press: orbit.press() });
  await orbit.still();
  return out;
}, id, input);
const press = (label: string) => hand.press(label, label);
const escape = () => hand.key("Escape", "Escape", 27);
const closed = () => hand.until("dialog closed", () => !document.querySelector(".orbit-dialog"));
const open = async () => {
  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:message.create"));
  await hand.until("editor", () => !!document.querySelector(".orbit-dialog .orbit-composer .cm-content"));
};
const choose = (name: string) => hand.reach("choose " + name, name => [...document.querySelectorAll<HTMLElement>(".orbit-picker-list [role=option]")].find(one => one.innerText.includes(name)), name);
const clearDefault = async () => {
  if (await hand.run(() => !!document.querySelector(".orbit-dialog .orbit-filter-chip"))) {
    await hand.reach("remove the default agent", () => document.querySelector(".orbit-dialog .orbit-filter-chip"));
  }
};
const add = () => hand.reach("add person", () => [...document.querySelectorAll(".orbit-dialog .orbit-picker-add")].at(-1));
const write = async (text: string) => {
  await hand.reach("message body", () => document.querySelector(".orbit-composer .cm-content"));
  await hand.type(text);
};
const read = async (words: string) => {
  const { messages } = await call("message.list", { words });
  assert.equal(messages.length, 1);
  return call("message.get", { message: messages[0].message });
};

await walk(session, hand, "message-team", ready, [["Requests and invitations are separate from delivery and mentions; reopening restores the draft, not the invitations", async () => {
  await hand.run(async () => {
    const { app } = window as any;
    document.body.classList.remove("theme-dark");
    document.body.classList.add("theme-light");
    app.workspace.leftSplit.collapse();
    app.workspace.rightSplit.collapse();
    await app.plugins.plugins.orbit.running.orbit.part("orbit").start();
  });
  if (!(await call("guard.team-status")).verified) await call("guard.begin-team", { folder: "" });
  await call("identity.join", { name: "Ada" });
  const { added: [lin, marta] } = await call("identity.create-member", { members: [{ name: "Lin" }, { name: "Marta" }, { name: "Nora" }] });
  const size = (width: number) => send("Emulation.setDeviceMetricsOverride", { width, height: width === 390 ? 844 : 800, deviceScaleFactor: 1, mobile: width === 390 });
  const body = "Check the tide table with @Nora.";
  for (const language of ["en", "zh"] as const) {
    const zh = language === "zh";
    const ask = zh ? "请人回复" : "Ask for a reply", invite = zh ? "邀请共同发送" : "Invite co-senders", done = zh ? "完成" : "Done";
    await call("config.update", { for: "person", set: { "ui.language": zh ? "zh-CN" : "en" } });
    await size(1100);
    await open();
    if (!zh) {
      await clearDefault();
      await add();
      await choose("Lin");
      await press(done);
      await write(body);
      await press(invite);
      await choose("Marta");
      await escape();
      await hand.until("invitation cancelled", () => !document.querySelector(".orbit-picker-list"));
      assert.doesNotMatch(await hand.run(() => document.querySelector<HTMLElement>(".orbit-composer-under")!.innerText), /Marta/);
    } else {
      await hand.until("the base draft survives closing", text => document.querySelector(".orbit-composer .cm-content")?.textContent?.includes(text), body);
      assert.doesNotMatch(await hand.run(() => document.querySelector<HTMLElement>(".orbit-composer-under")!.innerText), /Marta/);
    }
    await press(ask);
    await hand.until("named people only", () => !!document.querySelector(".orbit-picker-list [role=option]"));
    assert.doesNotMatch(await hand.run(() => document.querySelector<HTMLElement>(".orbit-picker-list")!.innerText), /AlphainO|Everyone|所有成员/);
    await choose("Lin");
    await press(done);
    await press(invite);
    await choose("Marta");
    await press(done);
    await hand.until("invited readers are named before sending", () => document.querySelector(".orbit-composer-under")?.textContent?.includes("Marta"));
    for (const width of [1100, 390]) {
      await size(width);
      await hand.until("composer fits the pane", width => {
        const body = document.querySelector<HTMLElement>(".orbit-dialog-body")!;
        const inside = document.querySelector<HTMLElement>(".orbit-dialog-inside")!;
        const rect = inside.getBoundingClientRect();
        return rect.left >= -1 && rect.right <= width + 1 && [body, inside, document.documentElement].every(el => el.scrollWidth <= el.clientWidth + 1);
      }, width);
      await hand.picture(language + "-light-" + width);
    }
    if (!zh) {
      await escape();
      await closed();
      assert.equal((await call("message.list", { words: "tide" })).messages.length, 0);
    }
  }
  await press("发送");
  await closed();
  const sent = await read("tide");
  assert.deepEqual(sent.message.to, [{ to: "person", person: lin }]);
  assert.deepEqual(sent.waitingPeople, [{ person: lin, status: "waiting" }]);
  assert.deepEqual(sent.coSenders, [{ sender: { to: "person", person: marta }, confirmed: false }]);
  await size(1100);
  await call("config.update", { for: "person", set: { "ui.language": "en" } });
  await open();
  await clearDefault();
  await add();
  await choose("Lin");
  await press("Done");
  await write("Plain message about tomorrow.");
  await press("Send");
  await closed();
  const plain = await read("Plain message");
  assert.deepEqual(plain.waitingPeople, []);
  assert.deepEqual(plain.coSenders, []);
  const message = plain.message.message;
  await call("detail.open", { item: message });
  for (const cancel of [true, false]) {
    await press("More");
    await press("Ask for a reply");
    await add();
    await choose("Lin");
    await press("Done");
    if (cancel) {
      await escape();
      await hand.until("cancelled request returns to the message", () => document.querySelectorAll(".orbit-dialog").length === 1);
      assert.deepEqual((await call("message.get", { message })).waitingPeople, []);
    } else {
      await press("Ask for a reply");
    }
  }
  await hand.until("the item shows the pending request", () => document.querySelector(".orbit-dialog")?.textContent?.includes("Waiting for reply:"));
  assert.deepEqual((await call("message.get", { message })).waitingPeople, [{ person: lin, status: "waiting" }]);
}]]);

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

let colleagues: readonly string[] = [];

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
  colleagues = (await call("identity.create-member", { members: [{ name: "Lin" }, { name: "Marta" }, { name: "Nora" }] })).added;
  const [lin, marta] = colleagues;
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
}], ["the request for a reply and the list of what one follows fit both languages at 1100 and 390 px, also with nobody left to ask", async () => {
  const size = (width: number) => send("Emulation.setDeviceMetricsOverride", { width, height: width === 390 ? 844 : 800, deviceScaleFactor: 1, mobile: width === 390 });
  const long = "把观测塔上的旧雷达拆下来，登记编号后运到新址 · Move the old radar from the observation tower to the new site before the April migration";
  const { tasks: [task] } = await call("task.create", { title: long });
  await call("notify.subscribe", { item: task, mode: "follow" });
  await hand.run(async path => { const { vault } = (window as any).app; await vault.createFolder("Fieldwork"); await vault.create(path, "# 潮汐\n"); }, "Fieldwork/潮汐观测记录与候鸟迁徙核对表.md");
  await call("document.ensure-key", { path: "Fieldwork/潮汐观测记录与候鸟迁徙核对表.md" });
  await call("notify.subscribe", { path: "Fieldwork/潮汐观测记录与候鸟迁徙核对表.md", mode: "mute" });
  const { messages: [{ message }] } = await call("message.list", { words: "Plain message" });
  const shut = async () => {
    for (let turn = 0; turn < 4 && await hand.run(() => !!document.querySelector(".orbit-dialog")); turn += 1) { await escape(); await new Promise(done => setTimeout(done, 150)); }
    await closed();
  };
  const look = async (name: string, words: readonly string[]) => {
    await hand.until(name + " says what it should", words => words.every(one => [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].at(-1)?.innerText.includes(one)), words);
    await hand.picture(name);
    assert.deepEqual(await hand.run(() => {
      const dialog = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].at(-1)!, box = dialog.getBoundingClientRect();
      const out = [...dialog.querySelectorAll<HTMLElement>("button, input, p, a")].filter(one => one.getClientRects().length && !one.closest("[data-unseen]")).filter(one => {
        const { left, right } = one.getBoundingClientRect();
        return left < box.left - 1 || right > box.right + 1;
      }).map(one => one.innerText || one.className);
      return { left: box.left >= -1, right: box.right <= innerWidth + 1, out };
    }), { left: true, right: true, out: [] }, name);
  };
  const request = async (zh: boolean) => {
    await call("detail.open", { item: message });
    await press(zh ? "更多" : "More");
    await press(zh ? "请人回复" : "Ask for a reply");
  };
  const everywhere = async (work: (zh: boolean, name: string) => Promise<void>) => {
    for (const language of ["en", "zh"] as const) {
      await call("config.update", { for: "person", set: { "ui.language": language === "zh" ? "zh-CN" : "en" } });
      for (const width of [1100, 390]) { await size(width); await work(language === "zh", language + "-" + width); await shut(); }
    }
  };
  await everywhere(async (zh, name) => {
    await request(zh);
    await look("ask-" + name, [zh ? "请谁回复" : "Who should reply?"]);
    await shut();
    await hand.run(async () => {
      const plugin = (window as any).app.plugins.plugins.orbit;
      await plugin.shell.open(plugin.running.orbit.part("notify").of.gives.find((one: { id: string }) => one.id === "notify.followed"), {});
    });
    await look("followed-" + name, [long, "潮汐观测记录", ...zh ? ["取消关注", "取消静音"] : ["Unfollow", "Unmute"]]);
  });
  await call("message.ask-people", { message, people: colleagues.slice(1) });
  await everywhere(async (zh, name) => {
    await request(zh);
    await look("ask-nobody-" + name, [zh ? "没有其他成员可以请" : "There is nobody else to ask"]);
  });
}]]);

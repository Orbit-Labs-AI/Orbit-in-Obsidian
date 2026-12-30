// Two-device identity in the real Obsidian: node test/modules/identity/two.app.check.ts [en|zh] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { trustDevice, updateAgent } from "../../../src/contracts/identity.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts";
import { Seat } from "./seats.ts";
import { deliver } from "./deliver.ts";

export const appParts = ["en", "zh"] as const;
const { part: language, shots } = appCheckArgs(appParts), zh = language === "zh";
const L = zh
  ? { mine: "是我的", allow: "开始接受", rename: "改名", remove: "移除", removing: "移除设备", wrote: "是我写的", takeBack: "收回", advanced: "高级", agents: "这里的 Agent", devices: "我的设备",
      asks: "“iPad”是你的吗？", phoneAsks: "“iPhone”是你的吗？", oneAsks: "“iPad”也在用它，是你的吗？", step: "还差一步：在“iPad”上点一下", also: "还要在上面按“开始接受”", then: "同步后就能从“iPad”请这里的“AlphainO”做事", both: "已互相确认", asked: "“iPad”可以请它做事", elsewhere: "在“iPad”上，可以从这里请它做事",
      still: "“iPhone”还接受“iPad”", isNew: "当作新设备", earlier: "这台设备被识别为新设备之前", failed: "未能保存", name: "书桌", first: "白", rest: "鹭" }
  : { mine: "It’s mine", allow: "Allow requests", rename: "Rename", remove: "Remove", removing: "Remove device", wrote: "I wrote that", takeBack: "Take it back", advanced: "Advanced", agents: "Agents here", devices: "My devices",
      asks: "Is iPad yours?", phoneAsks: "Is iPhone yours?", oneAsks: "iPad uses it too. Is it yours?", step: "One step left: press once on iPad", also: "also press “Allow requests” above", then: "Once it has synced, you can ask AlphainO here from iPad", both: "Confirmed both ways", asked: "iPad can ask it", elsewhere: "On iPad, and you can ask it from here",
      still: "iPhone still lets iPad in", isNew: "counts this device as a new one", earlier: "before this device was treated as a new one", failed: "Could not save", name: "Study", first: "Har", rest: "bour" };

const session = await openOrbitApp({ name: "identity-two-" + language, deadlineMs: 170_000, seedFiles: { "Notes/Welcome.md": "# Welcome\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots ? join(shots, language + "-") : undefined);
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
const ready = () => hand.until("the kernel and the page's command stand", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running) && "orbit:identity.open" in ((window as any).app?.commands?.commands ?? {}));
const open = async () => {
  await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:identity.open"); });
  await hand.until("the page", () => document.querySelectorAll(".orbit-page .orbit-setting-item").length > 1);
};
const page = () => hand.run(() => document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "");
const has = (words: string, label = words) => hand.until(`the page says "${label}"`, words => (document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes(words), words);
const inboxHas = (words: string) => hand.until(`Inbox waiting has "${words}"`, async (expected: string) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const { entries } = (await orbit.me.call(orbit.named("inbox.list"), { of: "waiting" })).out as { entries: readonly { title: string }[] };
  return entries.some(one => one.title === expected);
}, words);
const statusHidden = () => hand.run(() => {
  const item = document.querySelector<HTMLElement>("[data-status-id='identity.status']");
  return !item || item.style.display === "none" || item.textContent?.trim() === "";
});
const press = (row: string, words: string) => hand.reach(`${words} of ${row}`, (row, words) => {
  const place = [...document.querySelectorAll<HTMLElement>(".orbit-page .orbit-setting-item")].find(one => one.innerText.startsWith(row));
  return [...place?.querySelectorAll<HTMLElement>("button") ?? []].find(one => one.innerText.trim() === words || one.getAttribute("aria-label") === words);
}, row, words);
const look = async (name: string) => {
  for (const [width, theme] of [[1100, "moonstone"], [360, "obsidian"]] as const) {
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 820, deviceScaleFactor: 1, mobile: false });
    await hand.run((theme: string, narrow: boolean) => { const { app } = window as any; app.changeTheme(theme); for (const side of [app.workspace.leftSplit, app.workspace.rightSplit]) if (narrow) side?.collapse(); }, theme, width < 500);
    await pause(300);
    const wide = await hand.run(() => { const at = document.querySelector<HTMLElement>(".orbit-page")!; return at.scrollWidth - at.clientWidth; });
    assert.ok(wide <= 1, `${name} at ${width}: ${wide} px too wide`);
    await hand.picture(`${name}-${width}`);
  }
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 820, deviceScaleFactor: 1, mobile: false });
  await hand.run(() => { (window as any).app.changeTheme("moonstone"); });
};

const give = (seat: Seat) => deliver(hand, seat);
const feed = async (seat: Seat) => {
  const files = await hand.run(async () => {
    const { adapter } = (window as any).app.vault, root = "Orbit-Ob", found: [string, string][] = [];
    const walk = async (folder: string) => { const { files, folders } = await adapter.list(folder); for (const file of files) found.push([file.slice(root.length + 1), await adapter.read(file)]); for (const one of folders) await walk(one); };
    await walk(root);
    return found;
  });
  for (const [path, text] of files) if ((seat.disk.data.get(path)?.length ?? -1) < text.length) seat.disk.data.set(path, text);
  seat.disk.notify();
  await seat.rest();
  await seat.rest();
};
const copy = (from: string, to: string) => hand.run(async (from: string, to: string) => {
  const done = <T>(ask: IDBRequest<T>) => new Promise<T>((yes, no) => { ask.onsuccess = () => yes(ask.result); ask.onerror = () => no(ask.error); });
  const source = await done(indexedDB.open(from)), names = [...source.objectStoreNames], asking = indexedDB.open(to, 1);
  asking.onupgradeneeded = () => { for (const name of names) asking.result.createObjectStore(name); };
  const target = await done(asking);
  for (const name of names) {
    const store = source.transaction(name).objectStore(name), [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
    const into = target.transaction(name, "readwrite"), ends = new Promise<void>((yes, no) => { into.oncomplete = () => yes(); into.onabort = () => no(into.error); });
    into.objectStore(name).clear();
    keys.forEach((key, at) => { into.objectStore(name).put(values[at], key); });
    await ends;
  }
  source.close();
  target.close();
}, from, to);
const here = () => hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("identity.get"), {})).out as { key: string; code: string }; });
const meet = async (seat: Seat) => { await feed(seat); await give(seat); };
const trusted = async (seat: Seat) => { await feed(seat); await seat.press(trustDevice, { key: (await here()).key }); await give(seat); };

const [pad, phone] = await Promise.all([Seat.at("iPad", { form: "tablet", language: zh ? "zh" : "en", signedLog: true }), Seat.at("iPhone", { form: "phone", language: zh ? "zh" : "en", signedLog: true })]);
const steps: [string, () => Promise<void>][] = [
  ["alone nothing speaks of another device; then the tablet asks, and a yes by keyboard leaves the focus on its row", async () => {
    if (zh) {
      await hand.run(() => { localStorage.setItem("language", "zh"); });
      await session.relaunch();
      await ready();
      await pastFirstPage(hand);
    }
    await open();
    assert.doesNotMatch(await page(), /iPad|核对码|Code [0-9A-Z]{4}/);
    await give(pad);
    await has(L.oneAsks);
    await inboxHas(L.asks);
    assert.equal(await statusHidden(), true, "waiting device does not duplicate into status bar");
    await has(pad.identity.here().code!, "the code of the iPad");
    await look("asked");
    await hand.run(() => { document.querySelector<HTMLElement>(".orbit-page button")!.focus(); });
    const words = () => hand.run(() => (document.activeElement as HTMLElement).innerText.trim());
    for (let turn = 0; turn < 20 && await words() !== L.mine; turn += 1) await hand.key("Tab", "Tab", 9);
    assert.equal(await words(), L.mine);
    await hand.key("Enter", "Enter", 13);
    await has(L.step);
    assert.equal(await hand.run(() => { const at = document.activeElement as HTMLElement; return at.matches(".orbit-setting-item") && at.innerText.startsWith("iPad"); }), true);
  }],
  ["the row of the tablet names what is missing, with the code of this device; done in that order, both ends say so", async () => {
    const { code } = await here();
    for (const words of [code, L.also]) await has(words);
    await look("half");
    await press("AlphainO", L.allow);
    await has(L.then);
    await trusted(pad);
    await pad.press(updateAgent, { agent: "alphaino", answers: true });
    await meet(pad);
    for (const words of [L.both, L.asked, L.elsewhere]) await has(words);
    assert.equal((await page()).includes(L.step), false);
    await look("both");
  }],
  ["a name that the device did not take is stored by the next Enter, and typing goes on during a slow save", async () => {
    const field = '[role="dialog"] input', slip = () => hand.run((field: string) => document.querySelector<HTMLInputElement>(field)?.value ?? null, field);
    const once = (how: "refuses" | "waits") => hand.run((how: string) => {
      const { local } = (window as any).app.plugins.plugins.orbit.running.host, write = local.write;
      local.write = async function (put: Map<string, unknown>, ...rest: unknown[]) {
        if (![...put.keys()].some(key => key.includes("identity.known"))) return write.call(this, put, ...rest);
        local.write = write;
        if (how === "refuses") throw new Error("The device takes nothing now");
        await new Promise(done => setTimeout(done, 1200));
        return write.call(this, put, ...rest);
      };
    }, how);
    const start = async (row: string, name: string) => { await press(row, L.rename); await hand.until("the slip", (field: string) => document.querySelector(field) !== null, field); await hand.run((field: string) => { document.querySelector<HTMLInputElement>(field)!.select(); }, field); await hand.type(name); };
    const own = await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("identity.get"), {})).out.name as string; });
    await once("refuses");
    await start(own, L.name);
    await hand.key("Enter", "Enter", 13);
    await hand.until("the slip says that it was not stored", words => document.querySelector<HTMLElement>('[role="dialog"]')?.innerText.includes(words), L.failed);
    await hand.picture("refused");
    await hand.key("Enter", "Enter", 13);
    await hand.until("the slip closes", () => !document.querySelector('[role="dialog"]'));
    await has(L.name);
    await once("waits");
    await start("AlphainO", L.first);
    await hand.key("Enter", "Enter", 13);
    await hand.key("End", "End", 35);
    await hand.type(L.rest);
    await pause(1700);
    assert.equal(await slip(), L.first + L.rest);
    await hand.key("Enter", "Enter", 13);
    await hand.until("the slip closes", () => !document.querySelector('[role="dialog"]'));
    await has(L.first + L.rest);
    assert.equal(await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-toast [data-note]")].filter(el => !/Orbit has a look of its own\.|Orbit 有一套自己的外观。|Something private waits for you|有一条私密内容等你处理/.test(el.innerText)).length), 0);
  }],
  ["a removed tablet has one row, and below it stands the phone only as long as it lets the tablet in", async () => {
    await give(phone);
    await press("iPhone", L.mine);
    await trusted(phone);
    await feed(phone);
    await phone.press(trustDevice, { key: pad.host.key! });
    await meet(phone);
    await copy("orbit:profile", "backup:profile");
    await press("iPad", L.remove);
    await hand.press("remove it", L.removing);
    await has(L.still);
    await look("removed");
    await meet(phone);
    await hand.until("nothing is left to do", words => !(document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes(words), L.still);
  }],
  ["after a backup of the whole device is put back, it counts as a new one, asks once whose the words of before are, and a yes gives no right", async () => {
    const before = await here();
    await hand.run(async () => { await (window as any).app.plugins.disablePlugin("orbit"); });
    await pause(800);
    await copy("backup:profile", "orbit:profile");
    await hand.run(async () => { await (window as any).app.plugins.enablePlugin("orbit"); });
    await ready();
    await pause(1500);
    await ready();
    await open();
    await has(L.isNew);
    await inboxHas(L.phoneAsks);
    assert.equal(await statusHidden(), true, "new-device waiting stays in page and Inbox, not status bar");
    assert.notEqual((await here()).code, before.code);
    await look("new");
    await hand.press("the words were mine", L.wrote);
    await hand.until("it asks once", words => !(document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes(words), L.isNew);
    const rows = await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("identity.list-devices"), {})).out as { source: string; is: string }[]; });
    assert.equal(rows.find(row => row.source === before.key)?.is, "was-mine");
    await session.relaunch();
    await ready();
    await open();
    assert.equal((await page()).includes(L.isNew), false);
    await hand.reach("Advanced", words => [...document.querySelectorAll<HTMLElement>(".orbit-page button[aria-expanded]")].find(one => one.innerText.includes(words)), L.advanced);
    await has(L.earlier);
    await has(L.takeBack);
    await look("answered");
    await Promise.all([pad.orbit.close(), phone.orbit.close()]);
  }],
];
await walk(session, hand, "identity-two-" + language, ready, steps);

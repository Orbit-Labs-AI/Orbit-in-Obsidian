import assert from "node:assert/strict";
import { once } from "node:events";
import { join } from "node:path";
import { test } from "node:test";
import { compileBundle, receiver, writePlugin } from "../../../scripts/build.ts";
import { serve } from "../../../server/telemetry/server.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand } from "../../e2e/hand.ts";
import { linesOf, newStore, scratch } from "../../server/telemetry/kit.ts";

test("the first page and Maintenance control the sender and the receipt shows exactly what reached loopback", { timeout: 150_000 }, async t => {
  const { files, usage } = await compileBundle(undefined, true);
  assert.ok(usage);
  const { store, place } = await newStore(t);
  await store.addBuild(JSON.stringify(usage.build), Buffer.from(usage.map).toString());
  const server = serve({ store, phrase: async () => undefined, log: () => {} });
  server.listen(Number(new URL(receiver).port), "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const dir = await scratch(t);
  process.env.ORBIT_APP_BUILD = dir;
  writePlugin(dir, files);
  const session = await openOrbitApp({ name: "usage", deadlineMs: 140_000, seedFiles: { "Synthetic.md": "# Synthetic\n" } });
  const hand = new Hand((method, params) => session.host.cdp!.send(method, params), join(process.env.ORBIT_GATE_OUT ?? dir, "usage-"));
  try {
    await session.launch({ enableOrbit: true });
    const resize = (width: number) => session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 780, deviceScaleFactor: 1, mobile: false });
    await hand.until("the usage disclosure on the first page", () => {
      const sheet = document.querySelector<HTMLElement>(".orbit-setting-sheet")?.innerText ?? "";
      return /off by default/i.test(sheet) && /sends its makers/.test(sheet) || sheet.includes("默认关闭") && sheet.includes("会向开发者发送");
    });
    assert.equal(await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.part("telemetry").state), "running");
    await resize(360);
    await hand.picture("first");
    const zh = await hand.run(() => document.body.innerText.includes("默认关闭"));
    const sheet = await hand.run(() => document.querySelector<HTMLElement>(".orbit-setting-sheet")!.innerText);
    assert.ok(zh
      ? sheet.includes("会向开发者发送") && sheet.includes("从不包含笔记内容、标题、路径和姓名") && sheet.includes("打开或关闭开关")
      : /sends its makers/.test(sheet) && /never note text, titles, paths or names/.test(sheet) && /turn it on or off/i.test(sheet));
    const usageSwitch = (want: "true" | "false") => hand.until(`the usage switch is ${want}`, (want: string) => {
      const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")].find(one => ["Send usage data", "发送使用数据"].includes(one.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() ?? ""));
      return row?.querySelector<HTMLElement>("[role=switch]")?.getAttribute("aria-checked") === want;
    }, want);
    const toggleUsage = () => hand.reach("the usage switch", () => {
      const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")].find(one => ["Send usage data", "发送使用数据"].includes(one.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() ?? ""));
      return row?.querySelector<HTMLElement>("[role=switch]");
    });
    await usageSwitch("false");
    await toggleUsage();
    await usageSwitch("true");
    await hand.press("back to the default", zh ? "恢复为“关”" : "Back to “Off”");
    await usageSwitch("false");
    assert.equal((await linesOf(place.folder)).length, 0);
    await toggleUsage();
    await usageSwitch("true");
    await hand.press("start", zh ? "开始使用" : "Start");
    await hand.until("the first page has gone", () => !document.querySelector(".orbit-setting-sheet, .orbit-dialog"));
    await hand.until("the first page was recorded and the sender began counting", async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const started = orbit.part("config").of.collections.find((one: any) => one.id === "config.start");
      if (orbit.me.get(started, "here")?.told?.includes("telemetry.send") !== true) return false;
      await orbit.me.call(orbit.named("telemetry.save"), {});
      const journal = orbit.part("telemetry").of.collections[0];
      return (orbit.me.get(journal, "here")?.days.length ?? 0) > 0;
    });
    await hand.run(async () => {
      const { app } = window as any;
      app.vault.setConfig("settingsPopoutWindow", false);
      const { orbit } = app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("inbox.list"), {});
      orbit.report("inbox.list", new TypeError("synthetic failure"));
    });
    await hand.until("the inbox failure was counted on this day", () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const journal = orbit.part("telemetry").of.collections[0];
      return orbit.me.get(journal, "here")?.days.some((row: any) => Object.keys(row.sums?.errors ?? {}).some(key => key.startsWith("inbox.list ")));
    });
    await hand.run(async () => {
      const { orbit, host } = (window as any).app.plugins.plugins.orbit.running;
      host.clock.now = () => Date.now() + 86_400_000;
      await orbit.caughtUp();
    });
    const delivery = new Hand((method, params) => session.host.cdp!.send(method, params), undefined, 70_000);
    await delivery.until("one day was sent", () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const journal = orbit.part("telemetry").of.collections[0];
      return orbit.me.get(journal, "here")?.days.some((row: any) => row.state === "sent");
    });
    const received = await linesOf(place.folder);
    assert.equal(received.length, 1);
    await resize(940);
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("config.open"), { page: "maintenance" });
    });
    await hand.until("the usage disclosure beside the switch in Settings", (words: string) => document.body.innerText.includes(words), zh ? "从不包含笔记内容、标题、路径和姓名" : "never note text, titles, paths or names");
    const maintenance = await hand.run(() => document.body.innerText);
    assert.ok(zh ? maintenance.includes("打开或关闭开关") : /turn it on or off/i.test(maintenance));
    const see = zh ? "看看发送过什么" : "See what was sent";
    await hand.until("the Maintenance action is fully on the page", text => {
      const action = [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(button => button.innerText.trim() === text);
      if (!action) return false;
      const { left, right, top, height } = action.getBoundingClientRect();
      return left > 0 && right < innerWidth && action.contains(document.elementFromPoint(right - 5, top + height / 2));
    }, see);
    await hand.picture("maintenance");
    await hand.press("open the receipts", see);
    await resize(360);
    await hand.until("the day in the list", () => !!document.querySelector('.orbit-dialog .orbit-list [data-id="1"]'));
    await hand.picture("days");
    await hand.run(() => document.querySelector<HTMLElement>('.orbit-dialog .orbit-list [data-id="0"]')!.focus());
    await hand.key("ArrowDown", "ArrowDown", 40);
    await hand.key("Enter", "Enter", 13);
    await hand.until("a summary of the message", () => !!document.querySelector(".orbit-dialog .orbit-disclosure"));
    const summary = await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText);
    const inbox = await hand.run(zh => (window as any).app.plugins.plugins.orbit.running.orbit.named("inbox.list").name[zh ? "zh" : "en"], zh);
    assert.ok(summary.includes(inbox));
    assert.doesNotMatch(summary, /inbox\.list|\bsolo\b|obsidian-sync|TypeError|synthetic failure/);
    await hand.picture("summary");
    await hand.clickOn(".orbit-dialog .orbit-disclosure button");
    await hand.until("the raw message", () => !!document.querySelector(".orbit-dialog textarea"));
    const value = await hand.run(() => document.querySelector<HTMLTextAreaElement>(".orbit-dialog textarea")!.value);
    assert.equal(value, received[0]);
    assert.match(value, /"in":"inbox\.list"/);
    for (const dark of [false, true]) {
      await hand.run(dark => (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"), dark);
      await hand.until("theme", dark => document.body.classList.contains("theme-dark") === dark, dark);
      await hand.run(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      assert.ok(await hand.run(() => [...document.querySelectorAll(".orbit-dialog")].every(el => el.scrollWidth <= el.clientWidth + 1)));
      await hand.picture(dark ? "dark" : "light");
    }
    await hand.key("Escape", "Escape", 27);
    await hand.until("back to days", () => !!document.querySelector(".orbit-dialog .orbit-list"));
    console.log("One day received; exact selectable message: " + value.length + " bytes; Escape returned to the list.");
  } catch (error) {
    await hand.picture("failure");
    console.error(await hand.run(() => {
      const orbit = (window as any).app?.plugins?.plugins?.orbit?.running?.orbit;
      return [document.body.innerText.slice(-500), orbit?.me.get(orbit.part("config").of.collections[0], "here")?.told, orbit?.me.get(orbit.part("telemetry").of.collections[0], "here")?.days.map((r: any) => [r.day, r.state, r.tries]), orbit?.problems?.filter((p: any) => p.where !== "inbox.waiting").slice(-4).map((p: any) => [p.where, String(p.error)]), orbit?.parts()?.find((p: any) => p.id === "telemetry")];
    }));
    throw error;
  } finally { await session.close(); }
});

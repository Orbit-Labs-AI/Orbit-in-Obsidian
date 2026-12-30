// Logs in the real Obsidian: node test/modules/logs/logs.app.check.ts [en|zh] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

export const appParts = ["en", "zh"] as const;
const { part: language, shots } = appCheckArgs(appParts);
const say = (zh: string, en: string) => language === "zh" ? zh : en;
const session = await openOrbitApp({ name: "logs", deadlineMs: 55_000, seedFiles: { "Harbour guide.md": "# Harbour guide\n\nThe fees.\n" } });
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const hand = new Hand(send, shots && join(shots, language + "-"));
const ready = () => hand.until("kernel and commands", () => !!(window as any).app?.plugins?.plugins?.orbit?.running && !!(window as any).app.commands.commands["orbit:logs.open"]);
const view = ".workspace-leaf-content[data-type='orbit-logs.page']";
const command = (id: string) => hand.run(id => { (window as any).app.commands.executeCommandById("orbit:" + id); }, id);
const shows = (words: string, within = view) => hand.until(words, (within, words) => [...document.querySelectorAll<HTMLElement>(within)].some(el => el.getClientRects().length && el.innerText.includes(words)), within, words);

await walk(session, hand, "logs", ready, [["opened by command it is calm; a record that can't be read stands first, and its one button leads to the reason", async () => {
  if (language === "zh") { await hand.run(() => localStorage.setItem("language", "zh")); await session.relaunch(); await ready(); }
  await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  await hand.run(() => { const { app } = window as any; app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse(); return app.workspace.openLinkText("Harbour guide.md", ""); });
  await command("logs.open");
  await shows(say("日志与状态", "Logs and state"));
  await hand.press("day picker", say("今天", "Today"));
  await hand.until("day picker opens", () => !!document.querySelector(".orbit-popover"));
  await hand.key("Escape", "Escape", 27);
  await hand.until("day picker closes", () => !document.querySelector(".orbit-popover"));
  await command("logs.open-state");
  await shows(say("没有什么停着", "Nothing stands still"));
  await hand.picture("calm");
  const path = "log/stranger/joined.00000000000000000000.jsonl", raw = "unreadable harbour journal";
  await hand.run(async (path, raw) => {
    const { host, orbit } = (window as any).app.plugins.plugins.orbit.running;
    await host.disk.write(path, raw + "\n");
    await orbit.caughtUp();
  }, path, raw);
  await hand.until("the store has isolated the damaged log", async path => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return (await orbit.health()).aside.some((row: any) => row.path === path && row.why === "altered");
  }, path);
  const blocked = await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return (await orbit.me.call(orbit.named("logs.state"), { module: "store", bucket: "blocked" })).out.items;
  });
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0].action.target, "store.diagnostics");
  assert.ok(!JSON.stringify(blocked).includes(raw));
  await hand.run(() => { const { workspace } = (window as any).app; for (const leaf of workspace.getLeavesOfType("orbit-logs.page")) leaf.detach(); });
  await command("logs.open-state");
  await shows(say("无法继续", "Blocked"));
  await shows(say("存储与记录", "Store and records"));
  await hand.picture("blocked");
  const seeWhy = say("查看原因", "See why");
  assert.equal(await hand.run((view, words) => [...document.querySelectorAll<HTMLElement>(view + " button")].filter(one => one.getClientRects().length && one.innerText.trim() === words).length, view, seeWhy), 1);
  await hand.press("see why the record was isolated", seeWhy);
  const dialog = ".modal, .orbit-dialog";
  await shows(say("存储与记录", "Store and records"), dialog);
  await shows(say("不完整或校验不一致", "is incomplete or failed verification"), dialog);
  assert.ok(!await hand.run(raw => document.body.innerText.includes(raw), raw));
  await hand.picture("reason");
}]]);

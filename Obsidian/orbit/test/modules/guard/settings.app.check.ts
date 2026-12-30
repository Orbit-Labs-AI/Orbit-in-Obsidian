import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";

const session = await openOrbitApp({ name: "guard-settings", deadlineMs: 155_000, seedFiles: { "Collaboration/team/marker.json": "{}" } });
const { shots } = appCheckArgs();
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "guard-"));
const stored = (value: string | null) => hand.until("the selected value is saved", expected => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return orbit.me.setting(orbit.part("guard").of.settings.find((one: any) => one.id === "guard.private-folder")) === expected;
}, value);
const settled = () => hand.until("the slip is visible", () => !document.getAnimations().some(animation =>
  animation.playState === "running" && animation.effect?.getTiming().iterations !== Infinity));
const clearsGuide = () => hand.run(() => new Promise<boolean>(resolve => {
  const end = performance.now() + 2500;
  const buttons = () => [...document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover'] button")];
  const look = () => {
    const all = buttons();
    const done = all.find(node => /^(Done|完成)$/.test((node.textContent ?? "").trim()));
    if (done) {
      done.click();
      setTimeout(() => resolve(true), 120);
      return;
    }
    const next = all.find(node => /^(Next|下一步)$/.test((node.textContent ?? "").trim()));
    if (next) next.click();
    if (performance.now() >= end) {
      resolve(false);
      return;
    }
    requestAnimationFrame(look);
  };
  look();
}));
try {
  await session.launch({ enableOrbit: true });
  for (const zh of [false, true]) {
    const language = zh ? "zh" : "en";
    const rowName = zh ? "额外的私有文件夹" : "Additional private folder";
    const none = zh ? "没有额外的私有文件夹" : "No additional private folders";
    if (zh) {
      await hand.run(() => { localStorage.setItem("language", "zh"); });
      await session.relaunch();
    }
    await pastFirstPage(hand);
    await hand.run(async () => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("config.open"), { page: "sync", setting: "guard.private-folder" });
    });
    await hand.until("page introduction", word => document.body.innerText.includes(word), zh ? "批量删除时的保护规则" : "protection rules for mass deletions");
    await hand.until("the guard runs", () => (window as any).app.plugins.plugins.orbit.running.orbit.parts()
      .some((part: { id: string; state: string }) => part.id === "guard" && part.state === "running"));
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.part("orbit").start();
      await orbit.still();
      const team = await orbit.me.call(orbit.named("guard.team-status"), {});
      if (team.out?.verified !== true) await orbit.me.call(orbit.named("guard.begin-team"), { folder: "" }, { press: orbit.press() });
      await orbit.still();
    });
    await hand.until("the maintainer is verified", () => (window as any).app.plugins.plugins.orbit.running.orbit.me.role() === "maintainer");
    await hand.until("the folder row", name => [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")]
      .some(row => row.getClientRects().length > 0 && row.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() === name), rowName);
    if (await clearsGuide()) await settled();
    await hand.until("folder row defaults to none", (name, placeholder) => {
      const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")]
        .find(node => node.getClientRects().length > 0 && node.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() === name);
      const input = row?.querySelector<HTMLInputElement>("input");
      return Boolean(input && input.value === "" && input.placeholder === placeholder);
    }, rowName, none);
    await stored("");
    await hand.reach("the folder field", name => {
      const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")]
        .find(node => node.getClientRects().length > 0 && node.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() === name);
      return row?.querySelector<HTMLInputElement>("input") ?? null;
    }, rowName);
    await hand.until("field focused", name => {
      const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")]
        .find(node => node.getClientRects().length > 0 && node.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() === name);
      return document.activeElement === row?.querySelector("input");
    }, rowName);
    for (const dark of [false, true]) {
      await hand.run(dark => (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"), dark);
      await settled();
      await hand.picture(language + (dark ? "-dark" : "-light"));
    }
    await hand.type("../Wrong");
    await hand.key("Enter", "Enter", 13);
    await hand.until("invalid folder refused", word => document.body.innerText.includes(word), zh ? "请只填一个文件夹名" : "Enter a single folder name");
    await stored("");
    assert.equal(await hand.run(() => (document.activeElement as HTMLInputElement).value), "../Wrong");
    await hand.run(() => (document.activeElement as HTMLInputElement).select());
    await hand.type("Diary");
    await hand.key("Enter", "Enter", 13);
    await stored("Diary");
    await hand.until("name was saved", name => {
      const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")]
        .find(node => node.getClientRects().length > 0 && node.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() === name);
      return row?.querySelector<HTMLInputElement>("input")?.value === "Diary";
    }, rowName);
    await hand.reach("reset to none", name => {
      const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")]
        .find(node => node.getClientRects().length > 0 && node.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() === name);
      return row?.querySelector<HTMLElement>(".orbit-setting-row-head button") ?? null;
    }, rowName);
    await stored("");
    await hand.until("reset back to none without pause", (name, placeholder) => {
      const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")]
        .find(node => node.getClientRects().length > 0 && node.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() === name);
      const input = row?.querySelector<HTMLInputElement>("input");
      return Boolean(input && input.value === "" && input.placeholder === placeholder);
    }, rowName, none);
    await settled();
    await hand.picture(language + "-reset");
    console.log(language + ": default none, invalid name, Diary, reset passed");
  }
  assert.equal(session.host.consoleErrors.length, 0, session.host.consoleErrors.slice(0, 3).join("\n"));
} catch (error) {
  await hand.picture("failed");
  throw error;
} finally {
  const clean = await session.close();
  assert.ok(clean.allPidsGone && clean.dirGone && clean.allPortsClosed);
}

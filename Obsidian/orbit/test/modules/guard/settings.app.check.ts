import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";

const session = await openOrbitApp({ name: "guard-settings", deadlineMs: 155_000, seedFiles: { "Collaboration/team/marker.json": "{}" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), process.argv[2] && join(process.argv[2], "guard-"));
const stored = (value: string | null) => hand.until("the selected value is saved", expected => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return orbit.me.setting(orbit.part("guard").of.settings.find((one: any) => one.id === "guard.private-folder")) === expected;
}, value);
const settled = () => hand.until("the slip is visible", () => !document.getAnimations().some(animation =>
  animation.playState === "running" && animation.effect?.getTiming().iterations !== Infinity));
const shown = (word: string) => [...document.querySelectorAll<HTMLElement>("[role=button]")].some(el => el.innerText.trim() === word);
try {
  await session.launch({ enableOrbit: true });
  for (const zh of [false, true]) {
    const language = zh ? "zh" : "en", undecided = zh ? "尚未决定" : "not decided";
    const none = zh ? "没有额外的私有文件夹" : "No additional private folders";
    if (zh) {
      await hand.run(() => { localStorage.setItem("language", "zh"); });
      await session.relaunch();
    }
    await pastFirstPage(hand);
    await hand.run(async () => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      app.vault.setConfig("settingsPopoutWindow", false);
      await orbit.me.call(orbit.named("config.open"), { page: "sync", setting: "guard.private-folder" });
    });
    await hand.until("folder row", shown, undecided);
    await hand.until("page introduction", word => document.body.innerText.includes(word), zh ? "哪些文件保持私有" : "files stay private");
    await hand.press("choose", undecided);
    const choice = (label: string, picked: boolean) => [...document.querySelectorAll("button")].some(button =>
      button.innerText.trim() === label && !!button.querySelector("svg") && !!button.querySelector("svg circle") !== picked);
    await hand.until("undecided is not checked", choice, none, false);
    for (const dark of [false, true]) {
      await hand.run(dark => (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"), dark);
      await settled();
      await hand.picture(language + (dark ? "-dark" : "-light"));
    }
    await hand.press("none", none);
    await stored("");
    await hand.until("none was saved", shown, none);
    await hand.press("enter name", none);
    await hand.until("the stored empty value is checked", choice, none, true);
    await settled();
    await hand.picture(language + "-empty");
    await hand.until("field focused", () => document.activeElement?.tagName === "INPUT");
    await hand.type("../Wrong");
    await hand.until("invalid folder refused", word => document.body.innerText.includes(word), zh ? "请只填一个文件夹名" : "Enter a single folder name");
    await stored("");
    assert.equal(await hand.run(() => (document.activeElement as HTMLInputElement).value), "../Wrong");
    await hand.run(() => (document.activeElement as HTMLInputElement).select());
    await hand.type("Diary");
    await hand.key("Enter", "Enter", 13);
    await stored("Diary");
    await hand.key("Escape", "Escape", 27);
    await hand.until("name was saved", shown, "Diary");
    await hand.press("choose reset", "Diary");
    await hand.until("reset warns about upload pause", word => document.body.innerText.includes(word), zh ? "重置会暂停团队发送" : "Reset pauses team uploads");
    await settled();
    await hand.picture(language + "-reset");
    await hand.press("reset", zh ? "恢复默认" : "Use default");
    await stored(null);
    await hand.until("decision cleared", shown, undecided);
    console.log(language + ": none, invalid name, Diary, reset passed");
  }
  assert.equal(session.host.consoleErrors.length, 0, session.host.consoleErrors.slice(0, 3).join("\n"));
} catch (error) {
  await hand.picture("failed");
  throw error;
} finally {
  const clean = await session.close();
  assert.ok(clean.allPidsGone && clean.dirGone && clean.allPortsClosed);
}

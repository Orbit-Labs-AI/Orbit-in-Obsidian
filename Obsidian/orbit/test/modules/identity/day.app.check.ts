import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts";
import { Seat } from "./seats.ts";

const shots = process.env.ORBIT_APP_PICTURES ?? process.argv[2];
const session = await openOrbitApp({
  name: "identity-day",
  deadlineMs: 150_000,
  seedFiles: { "Notes/Welcome.md": "# Welcome\n\nSolo identity day note.\n" },
});
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "identity-"));
const MOD = process.platform === "darwin" ? 4 : 2;
const FORBIDDEN_SOLO = /\b(?:members?|colleagues?|sign[- ]?in|log[- ]?in|teams?)\b|成员|同事|团队|登录/i;

async function peerFiles(name: string, form: "tablet" | "phone", language: "zh" | "en"): Promise<readonly (readonly [string, string])[]> {
  const seat = await Seat.at(name, { form, language });
  const files = [...seat.disk.data.entries()];
  await seat.orbit.close();
  return files;
}

const [ipadFiles, iphoneFiles] = await Promise.all([peerFiles("iPad", "tablet", "zh"), peerFiles("iPhone", "phone", "zh")]);

const ready = async () => {
  await hand.until("the kernel and identity command stand", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running) && "orbit:identity.open" in ((window as any).app?.commands?.commands ?? {}));
};
const pageText = () => hand.run(() => document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "");
const pageHas = (label: string, words: string) => hand.until(label, text => (document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes(text), words);
const openIdentity = async () => {
  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:identity.open"));
  await hand.until("the identity page", () => Boolean(document.querySelector(".orbit-page .orbit-setting-item")));
};
const slipOpens = () => hand.until("the name slip opens", () => Boolean(document.querySelector('[role="dialog"] input')));
const slipCloses = () => hand.until("the name slip closes", () => !document.querySelector('[role="dialog"]'));
const typeOver = async (words: string) => {
  const all = { key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: MOD, commands: ["selectAll"] };
  for (const type of ["keyDown", "keyUp"]) await session.host.cdp!.send("Input.dispatchKeyEvent", { type, ...all });
  await hand.type(words);
};
const clickRowAction = async (rowName: string, actionLabel: string) => {
  const pos = await hand.run(async (name: string, label: string) => {
    const rows = [...document.querySelectorAll<HTMLElement>(".orbit-setting-item, .orbit-setting-item-row")];
    const row = rows.find(el => el.innerText.includes(name));
    if (!row) return null;
    const btn = [...row.querySelectorAll<HTMLElement>("button")].find(b => b.innerText.trim() === label || b.getAttribute("aria-label") === label);
    if (!btn) return null;
    btn.scrollIntoView({ block: "center" });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const rect = btn.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, rowName, actionLabel);
  assert.ok(pos, "missing button " + actionLabel + " in row " + rowName);
  await hand.click(pos.x, pos.y);
};
const injectVaultFiles = async (files: readonly (readonly [string, string])[]) => {
  await hand.run(async (entries: readonly (readonly [string, string])[]) => {
    const { vault } = (window as any).app;
    for (const [rel, body] of entries) {
      const full = "Orbit-Ob/" + rel, parts = full.split("/");
      for (let i = 1; i < parts.length; i++) {
        const dir = parts.slice(0, i).join("/");
        if (!(await vault.adapter.exists(dir))) await vault.createFolder(dir).catch(() => {});
      }
      if (await vault.adapter.exists(full)) {
        const existing = vault.getAbstractFileByPath(full);
        if (existing) await vault.modify(existing, body);
        else await vault.adapter.write(full, body);
      } else {
        await vault.create(full, body);
      }
    }
    await (window as any).app.plugins.plugins.orbit.running.orbit.still();
  }, files);
};
const openAdvanced = () => hand.reach("open Advanced", () => [...document.querySelectorAll<HTMLElement>(".orbit-page button[aria-expanded=false]")].find(el => el.innerText.trim().startsWith("高级")));
const openRemoved = async (words: string) => {
  await hand.until("removed fold stands", (label: string) =>
    [...document.querySelectorAll<HTMLElement>('.orbit-page button[data-fold="removed"]')]
      .some(el => el.getClientRects().length > 0 && el.innerText.trim().includes(label)), words);
  if (await hand.run(() => document.querySelector('.orbit-page button[data-fold="removed"]')?.getAttribute("aria-expanded") !== "true")) {
    await hand.reach("open removed devices", (label: string) =>
      [...document.querySelectorAll<HTMLElement>('.orbit-page button[data-fold="removed"][aria-expanded="false"]')]
        .find(el => el.getClientRects().length > 0 && el.innerText.trim().includes(label)), words);
  }
  await hand.until("removed fold open", () =>
    document.querySelector('.orbit-page button[data-fold="removed"]')?.getAttribute("aria-expanded") === "true");
};
const clickSilentRemove = async (name: string) => {
  const pos = await hand.run(async (name: string) => {
    const rows = [...document.querySelectorAll<HTMLElement>(".orbit-setting-item, .orbit-setting-item-row")];
    const row = rows.find(el => el.textContent?.includes(name) && el.textContent?.includes("已超过 180 天未更新记录"));
    const btn = row && [...row.querySelectorAll<HTMLElement>("button")].find(b => b.innerText.trim() === "移除");
    if (!btn) return null;
    btn.scrollIntoView({ block: "center" });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const rect = btn.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, name);
  assert.ok(pos, "no silent cleanup row for " + name);
  await hand.click(pos.x, pos.y);
};

await walk(session, hand, "identity day", ready, [
  ["my own name, my agent and the overview on the page", async () => {
    await hand.run(() => localStorage.setItem("language", "zh"));
    await session.relaunch();
    await ready();
    await pastFirstPage(hand);
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
    await hand.run(() => (window as any).app.changeTheme("moonstone"));
    await openIdentity();
    const first = await pageText();
    assert.ok(first.includes("这台设备") && first.includes("AlphainO"), first);
    assert.ok(/只有你|在这台设备|台设备/.test(first), first);
    assert.doesNotMatch(first, FORBIDDEN_SOLO);
    await hand.picture("01-overview-zh-light-1100");

    await clickRowAction("这台设备", "改名");
    await slipOpens();
    await typeOver("工作室 Mac");
    await hand.key("Enter", "Enter", 13);
    await slipCloses();
    await pageHas("renamed device", "工作室 Mac");
    await hand.picture("02-my-name-zh-light-1100");

    await clickRowAction("AlphainO", "改名");
    await slipOpens();
    await typeOver("港口 AlphainO");
    await hand.key("Enter", "Enter", 13);
    await slipCloses();
    await pageHas("renamed agent", "港口 AlphainO");
    await hand.picture("03-agent-zh-light-1100");
  }],
  ["trust another device by its comparison code, then see it in the silent cleanup", async () => {
    await injectVaultFiles(ipadFiles);
    await pageHas("waiting iPad", "iPad");
    assert.ok((await pageText()).includes("是你的吗"), await pageText());
    await hand.press("trust iPad", "是我的");
    await hand.until("iPad trusted", () => [...document.querySelectorAll<HTMLElement>(".orbit-setting-item, .orbit-setting-item-row")].some(el => el.textContent?.includes("iPad") && /已确认|已互相确认|只在这里确认过/.test(el.textContent ?? "")));
    const allowed = () => hand.until("agent allowed again", () => {
      const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-item, .orbit-setting-item-row")]
        .find(el => el.querySelector<HTMLElement>(".orbit-setting-item-name")?.innerText.trim() === "港口 AlphainO");
      return Boolean(row && /已允许|可以请它做事/.test(row.innerText));
    });
    const toggleAt = () => hand.run(async () => {
      const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-item, .orbit-setting-item-row")]
        .find(el => el.querySelector<HTMLElement>(".orbit-setting-item-name")?.innerText.trim() === "港口 AlphainO");
      const btn = row && [...row.querySelectorAll<HTMLElement>("button")].find(b => ["停止接受", "开始接受"].includes(b.innerText.trim()));
      if (!btn) return null;
      btn.scrollIntoView({ block: "center" });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const rect = btn.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, label: btn.innerText.trim() };
    });
    const toggle = await toggleAt();
    assert.ok(toggle, "agent has an answering toggle beside a trusted device");
    await hand.click(toggle.x, toggle.y);
    if (toggle.label === "开始接受") await allowed();
    else {
      await pageHas("agent turned off", "只在这台设备上使用");
      const again = await toggleAt();
      assert.ok(again && again.label === "开始接受");
      await hand.click(again.x, again.y);
      await allowed();
    }
    await hand.picture("04-trusted-ipad-zh-light-1100");

    await injectVaultFiles(iphoneFiles);
    await pageHas("waiting iPhone", "iPhone");
    await hand.press("trust iPhone", "是我的");
    await hand.until("iPhone trusted", () => [...document.querySelectorAll<HTMLElement>(".orbit-setting-item, .orbit-setting-item-row")].some(el => el.textContent?.includes("iPhone") && /已确认|已互相确认|只在这里确认过/.test(el.textContent ?? "")));

    await openAdvanced();
    await hand.until("silent devices offered", () => {
      const text = document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "";
      return text.includes("已超过 180 天未更新记录");
    });
    const advancedText = await pageText();
    assert.ok(advancedText.includes("iPad") && advancedText.includes("iPhone"));
    await hand.picture("05-silent-cleanup-zh-light-1100");

    await clickSilentRemove("iPad");
    await hand.until("remove confirmation", () => document.body.innerText.includes("移除设备"));
    await hand.press("confirm remove", "移除设备");
    await openRemoved("已移除");
    await hand.until("iPad gone and iPhone named", () => {
      const text = document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "";
      return text.includes("已移除，不能恢复") && text.includes("iPhone");
    });
    const afterRemove = await pageText();
    assert.ok(afterRemove.includes("iPad") && afterRemove.includes("iPhone"), afterRemove);
    await hand.picture("06-removed-device-zh-light-1100");
  }],
  ["name, agent and removed device are as before after a restart, and the settings overview shows them", async () => {
    await session.relaunch();
    await ready();
    await openIdentity();
    await pageHas("renamed device after restart", "工作室 Mac");
    await pageHas("renamed agent after restart", "港口 AlphainO");
    await openRemoved("已移除");
    await hand.until("removed device after restart", () => {
      const text = document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "";
      return text.includes("已移除") && text.includes("iPad");
    });
    await hand.picture("07-after-restart-zh-light-1100");

    await hand.run(async () => {
      const { app } = (window as any);
      app.vault.setConfig("settingsPopoutWindow", false);
      const { orbit } = app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("config.open"), { page: "identity" });
    });
    await hand.until("settings overview", () => (document.querySelector<HTMLElement>(".vertical-tab-content-container")?.innerText ?? "").includes("工作室 Mac"));
    const settingsText = await hand.run(() => document.querySelector<HTMLElement>(".vertical-tab-content-container")?.innerText ?? "");
    assert.ok(settingsText.includes("港口 AlphainO") && settingsText.includes("工作室 Mac"), settingsText);
    assert.doesNotMatch(settingsText, FORBIDDEN_SOLO);
    await new Promise(done => setTimeout(done, 300));
    await hand.picture("08-settings-overview-zh-light-1100");
    await hand.run(() => { (window as any).app.setting?.close(); });
  }],
  ["the overview once more in English, dark, at 390 by 844", async () => {
    await hand.run(() => localStorage.setItem("language", "en"));
    await session.relaunch();
    await ready();
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: false });
    await hand.run(() => (window as any).app.changeTheme("obsidian"));
    await openIdentity();
    await pageHas("English overview", "Identity and devices");
    await openRemoved("Removed");
    const photo = await hand.run(() => {
      const el = document.querySelector<HTMLElement>(".orbit-page");
      return el ? { scroll: el.scrollWidth - el.clientWidth, text: el.innerText } : null;
    });
    assert.ok(photo && photo.text.includes("Identity and devices") && photo.text.includes("工作室 Mac") && photo.text.includes("Removed for good") && photo.text.includes("iPad"), JSON.stringify(photo));
    await hand.picture("09-overview-en-dark-390");
  }],
]);

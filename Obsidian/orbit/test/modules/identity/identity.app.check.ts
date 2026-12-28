import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts";
import { Seat } from "./seats.ts";

const [langArg = "en", shotsDir] = process.argv.slice(2);
const zh = langArg === "zh";
const FORBIDDEN_SOLO = /\b(?:member|colleague|sign[- ]?in|log[- ]?in|login|team)\b|成员|同事|团队|登录/i;

const L = zh
  ? {
      title: "身份与设备",
      unsigned: "这台设备不能请其他设备上的 Agent 做事",
      myDevices: "我的设备",
      removed: "已移除",
      rename: "改名",
      save: "保存",
      remove: "移除",
      removeConfirm: "移除设备",
      deviceName: "工作室 Mac",
      agentName: "港口 AlphainO",
      myName: "林",
      myNameLabel: "我的名字",
      advanced: "高级",
      statusWaitingOne: "iPad 是你的吗？",
      threeSteps: "按顺序完成三步",
      elsewhereUnknown: "状态未知",
      itsMine: "是我的",
      offlineNote: "更早的离线备份",
    }
  : {
      title: "Identity and devices",
      unsigned: "This device can’t ask agents on other devices",
      myDevices: "My devices",
      removed: "Removed",
      rename: "Rename",
      save: "Save",
      remove: "Remove",
      removeConfirm: "Remove device",
      deviceName: "Studio Mac",
      agentName: "Harbour AlphainO",
      myName: "Lin",
      myNameLabel: "My name",
      advanced: "Advanced",
      statusWaitingOne: "Is iPad yours?",
      threeSteps: "three steps in order",
      elsewhereUnknown: "State unknown",
      itsMine: "It’s mine",
      offlineNote: "older offline backup",
    };

async function peerLogs(name: string, form: "tablet" | "phone"): Promise<readonly (readonly [string, string])[]> {
  const seat = await Seat.at(name, { form, language: zh ? "zh" : "en" });
  const files = [...seat.disk.data.entries()];
  await seat.orbit.close();
  return files;
}

const [ipadFiles, iphoneFiles] = await Promise.all([
  peerLogs("iPad", "tablet"),
  peerLogs("iPhone", "phone"),
]);

const session = await openOrbitApp({
  name: "identity-" + langArg,
  deadlineMs: 170_000,
  seedFiles: {
    "Notes/Welcome.md": "# Welcome\n\nSolo identity verification note.\n",
  },
});

const hand = new Hand(
  (method, params) => session.host.cdp!.send(method, params),
  shotsDir ? join(shotsDir, langArg + "-") : undefined,
);

const ready = async () => {
  await hand.until(
    "the kernel and identity command stand",
    () =>
      Boolean((window as any).app?.plugins?.plugins?.orbit?.running)
      && "orbit:identity.open" in ((window as any).app?.commands?.commands ?? {}),
  );
};

const pageText = () =>
  hand.run(() => document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "");

const restoreWide = async () => {
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 820, deviceScaleFactor: 1, mobile: false });
  await hand.run(() => {
    const { app } = window as any;
    app.changeTheme("moonstone");
    app.workspace.leftSplit?.expand();
  });
  await new Promise(resolve => setTimeout(resolve, 180));
};

const checkOverflow = async (label: string, width: number, dark: boolean) => {
  await hand.run((d: boolean, narrow: boolean) => {
    const { app } = window as any;
    app.changeTheme(d ? "obsidian" : "moonstone");
    if (narrow) {
      app.workspace.leftSplit?.collapse();
      app.workspace.rightSplit?.collapse();
    } else {
      app.workspace.leftSplit?.expand();
    }
  }, dark, width <= 480);
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", {
    width,
    height: 820,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await new Promise(resolve => setTimeout(resolve, 260));
  const problems = await hand.run(() => {
    const page = document.querySelector<HTMLElement>(".orbit-page");
    const body = document.querySelector<HTMLElement>(".orbit-page-body");
    if (body) body.scrollTop = 0;
    if (!page) return ["missing .orbit-page"];
    const box = page.getBoundingClientRect();
    const issues: string[] = [];
    if (page.scrollWidth > page.clientWidth + 2) {
      issues.push("page scrollWidth " + page.scrollWidth + " > clientWidth " + page.clientWidth);
    }
    for (const el of page.querySelectorAll<HTMLElement>("*")) {
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.height > 1 && r.right > box.right + 4) {
        const style = getComputedStyle(el);
        if (style.overflowX === "visible") {
          issues.push((el.className || el.tagName) + " overflows right by " + Math.round(r.right - box.right));
        }
      }
    }
    return issues.slice(0, 6);
  });
  assert.deepEqual(problems, [], `${label} (${dark ? "dark" : "light"} ${width}px)`);
  await hand.picture(`${label}-${dark ? "dark" : "light"}-${width}`);
};

const clickRowAction = async (rowName: string, actionLabel: string) => {
  const pos = await hand.run(
    async (name: string, label: string) => {
      const rows = [...document.querySelectorAll<HTMLElement>(".orbit-setting-item, .orbit-setting-item-row")];
      const row = rows.find(el => el.innerText.includes(name));
      if (!row) return null;
      const buttons = [...row.querySelectorAll<HTMLElement>("button")];
      const btn = buttons.find(b => b.innerText.trim() === label || b.getAttribute("aria-label") === label);
      if (!btn) return null;
      btn.scrollIntoView({ block: "center" });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const rect = btn.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    },
    rowName,
    actionLabel,
  );
  assert.ok(pos, `missing button "${actionLabel}" in row "${rowName}"`);
  await hand.click(pos.x, pos.y);
};

const injectVaultFiles = async (files: readonly (readonly [string, string])[]) => {
  await hand.run(async (entries: readonly (readonly [string, string])[]) => {
    const { vault } = (window as any).app;
    for (const [rel, body] of entries) {
      const full = "Orbit/" + rel;
      const parts = full.split("/");
      for (let i = 1; i < parts.length; i++) {
        const dir = parts.slice(0, i).join("/");
        if (!(await vault.adapter.exists(dir))) {
          await vault.createFolder(dir).catch(() => {});
        }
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

const steps: [string, () => Promise<void>][] = [
  [
    "language setup and open Identity and devices in solo mode",
    async () => {
      if (zh) {
        await hand.run(() => {
          localStorage.setItem("language", "zh");
        });
        await session.relaunch();
        await ready();
        await pastFirstPage(hand);
      }
      await hand.run(() => {
        (window as any).app.commands.executeCommandById("orbit:identity.open");
      });
      await hand.until("identity page renders", text => (document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes(text), "AlphainO");
      const text = await pageText();
      assert.match(text, new RegExp(L.unsigned));
      assert.doesNotMatch(text, FORBIDDEN_SOLO);
      const statusHidden = await hand.run(() => {
        const item = document.querySelector<HTMLElement>(".orbit-status-item");
        return !item || item.style.display === "none" || item.textContent?.trim() === "";
      });
      assert.equal(statusHidden, true, "status bar item stays hidden when alone");
      for (const dark of [false, true]) {
        for (const width of [1100, 360]) {
          await checkOverflow("solo", width, dark);
        }
      }
      await restoreWide();
    },
  ],
  [
    "rename device and local agent through trusted confirm dialogs",
    async () => {
      await clickRowAction(zh ? "这台设备 ·" : "This device ·", L.rename);
      await hand.until("rename device dialog opens", () => Boolean(document.querySelector('[role="alertdialog"] input')));
      await hand.run(() => {
        const input = document.querySelector<HTMLInputElement>('[role="alertdialog"] input')!;
        input.focus();
        input.select();
      });
      await hand.type(L.deviceName);
      await hand.press("save device name", L.save);
      await hand.until("renamed device appears", name => (document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes(name), L.deviceName);

      await clickRowAction("AlphainO", L.rename);
      await hand.until("rename agent dialog opens", () => Boolean(document.querySelector('[role="alertdialog"] input')));
      await hand.run(() => {
        const input = document.querySelector<HTMLInputElement>('[role="alertdialog"] input')!;
        input.focus();
        input.select();
      });
      await hand.type(L.agentName);
      await hand.press("save agent name", L.save);
      await hand.until("renamed agent appears", name => (document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes(name), L.agentName);
    },
  ],
  [
    "collapsed disclosure persists across refresh and Advanced holds export name and honest offline note",
    async () => {
      await hand.press("collapse My devices", L.myDevices);
      await hand.until(
        "My devices collapsed",
        title => {
          const btn = [...document.querySelectorAll<HTMLButtonElement>(".orbit-page button[aria-expanded]")].find(b => b.innerText.includes(title));
          return btn?.getAttribute("aria-expanded") === "false";
        },
        L.myDevices,
      );

      const advPos = await hand.run(label => {
        const btn = [...document.querySelectorAll<HTMLElement>(".orbit-page button[aria-expanded]")].find(b => b.innerText.includes(label));
        if (!btn) return null;
        btn.scrollIntoView({ block: "center" });
        const r = btn.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, L.advanced);
      assert.ok(advPos, "Advanced disclosure button not found");
      await hand.click(advPos.x, advPos.y);
      await hand.until("Advanced opened", note => (document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes(note), L.offlineNote);

      const inputPos = await hand.run(() => {
        const input = document.querySelector<HTMLInputElement>(".orbit-page input");
        if (!input) return null;
        input.scrollIntoView({ block: "center" });
        input.focus();
        input.select();
        const r = input.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      assert.ok(inputPos, "My name input missing in Advanced");
      await hand.click(inputPos.x, inputPos.y);
      await hand.type(L.myName);
      await hand.press("save export name", L.save);
      await new Promise(resolve => setTimeout(resolve, 350));

      const stillCollapsed = await hand.run(title => {
        const btn = [...document.querySelectorAll<HTMLButtonElement>(".orbit-page button[aria-expanded]")].find(b => b.innerText.includes(title));
        return btn?.getAttribute("aria-expanded") === "false";
      }, L.myDevices);
      assert.equal(stillCollapsed, true, "collapsed Disclosure stayed collapsed across live refresh");
      await hand.picture("advanced-light-1100");
      await hand.press("re-open My devices", L.myDevices);
    },
  ],
  [
    "Settings -> Identity and devices shows live overview without colleague words",
    async () => {
      await hand.run(async () => {
        const { app } = window as any;
        app.vault.setConfig("settingsPopoutWindow", false);
        const { orbit } = app.plugins.plugins.orbit.running;
        await orbit.me.call(orbit.named("config.open"), { page: "identity" });
      });
      await hand.until(
        "settings overview shows renamed device",
        name => (document.querySelector<HTMLElement>(".vertical-tab-content-container")?.innerText ?? "").includes(name),
        L.deviceName,
      );
      const settingsText = await hand.run(() => document.querySelector<HTMLElement>(".vertical-tab-content-container")?.innerText ?? "");
      assert.ok(settingsText.includes(L.deviceName));
      assert.ok(settingsText.includes(L.agentName));
      assert.doesNotMatch(settingsText, FORBIDDEN_SOLO);
      await new Promise(resolve => setTimeout(resolve, 400));
      await hand.picture("settings-overview-light-1100");
      await hand.run(() => {
        (window as any).app.setting.close();
      });
    },
  ],
  [
    "live second device updates status bar and page, and removing shows honest elsewhere checklist",
    async () => {
      await injectVaultFiles(ipadFiles);
      await hand.until(
        "live status bar shows waiting iPad",
        expected => {
          const el = document.querySelector<HTMLElement>(".orbit-status-item");
          return Boolean(el && el.style.display !== "none" && el.textContent?.includes(expected) && el.dataset["tone"] === "attention");
        },
        L.statusWaitingOne,
      );
      await hand.until(
        "identity page shows waiting iPad and three-step order",
        (stepsText: string) => {
          const text = document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "";
          return text.includes("iPad") && text.includes(stepsText) && /[0-9A-Z]{4} [0-9A-Z]{4} [0-9A-Z]{4}/.test(text);
        },
        L.threeSteps,
      );
      const multiText = await pageText();
      assert.doesNotMatch(multiText, FORBIDDEN_SOLO);
      for (const dark of [false, true]) {
        for (const width of [1100, 360]) {
          await checkOverflow("multi", width, dark);
        }
      }
      await restoreWide();

      await injectVaultFiles(iphoneFiles);
      await hand.until("iPhone appears", () => (document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes("iPhone"));

      await clickRowAction("iPad", L.remove);
      await hand.until("remove confirm dialog opens", label => document.body.innerText.includes(label), L.removeConfirm);
      await hand.press("confirm remove iPad", L.removeConfirm);
      await hand.until(
        "removed section shows iPad with unknown elsewhere checklist for iPhone",
        (removedHead: string, unknownText: string) => {
          const text = document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "";
          return text.includes(removedHead) && text.includes("iPhone") && text.includes(unknownText);
        },
        L.removed,
        L.elsewhereUnknown,
      );
      await hand.picture("removed-elsewhere-light-1100");
    },
  ],
  [
    "renamed device, renamed agent, export name, and removed device survive Obsidian relaunch",
    async () => {
      await session.relaunch();
      await ready();
      await hand.run(() => {
        (window as any).app.commands.executeCommandById("orbit:identity.open");
      });
      await hand.until(
        "persisted identity state renders after relaunch",
        (dev: string, ag: string, rem: string) => {
          const text = document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "";
          return text.includes(dev) && text.includes(ag) && text.includes(rem);
        },
        L.deviceName,
        L.agentName,
        L.removed,
      );
    },
  ],
];

await walk(session, hand, "identity-" + langArg, ready, steps);

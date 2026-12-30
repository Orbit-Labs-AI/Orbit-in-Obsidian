// Identity settings in the real Obsidian: node test/modules/identity/identity.app.check.ts [en|zh] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, otherWindow, pastFirstPage, walk } from "../../e2e/hand.ts";
import { Seat } from "./seats.ts";

export const appParts = ["en", "zh"] as const;
const { part: langArg, shots: shotsDir } = appCheckArgs(appParts);
const zh = langArg === "zh";
const FORBIDDEN_TEAM = /\b(?:members?|colleagues?|sign[- ]?in|log[- ]?in|teams?)\b|成员|同事|团队|登录/i;
const FORBIDDEN_SOLO = /\b(?:members?|colleagues?|sign(?:s|ed|ing|ature|[- ]?in)?|log[- ]?in|teams?|keys?|requests?)\b|成员|同事|团队|登录|密钥|签名|请求/i;

const L = zh
  ? {
      hint: "在手机或另一台电脑上打开这个仓库，它就会出现在这里。",
      renew: "这台设备重新开始",
      start: "重新开始…",
      confirm: "重新开始",
      me: "还是我",
      other: "新使用者",
      earlierAuthor: "的那位作者",
      myName: "我的名字",
      myNameEmpty: "尚未设置（用于本机和导出）",
      thisDevice: "这台设备",
      myDevices: "我的设备",
      removed: "已移除",
      rename: "改名",
      more: "更多操作",
      remove: "移除",
      removeConfirm: "移除设备",
      deviceName: "工作室 Mac",
      agentName: "港口 AlphainO",
      agentLater: "灯塔 AlphainO",
      empty: "名字不能为空。",
      long: "最多 40 个字符，现在有 41 个。",
      advanced: "高级",
      statusWaitingOne: "“iPad”是你的吗？",
      elsewhereUnknown: "不知道它是否还接受“iPad”",
      oldRecords: "早先个人版的记录",
      wrote: "是我写的",
      takeBack: "收回",
    }
  : {
      hint: "Open this vault on your phone or another computer and it appears here.",
      renew: "Start this device anew",
      start: "Start anew…",
      confirm: "Start anew",
      me: "Still me",
      other: "Somebody new",
      earlierAuthor: "Whoever wrote here until",
      myName: "My name",
      myNameEmpty: "Not set (used on this device and in exports)",
      thisDevice: "This device",
      myDevices: "My devices",
      removed: "Removed",
      rename: "Rename",
      more: "More actions",
      remove: "Remove",
      removeConfirm: "Remove device",
      deviceName: "Studio Mac",
      agentName: "Harbour AlphainO",
      agentLater: "Lighthouse AlphainO",
      empty: "The name can’t be empty.",
      long: "At most 40 characters. This has 41.",
      advanced: "Advanced",
      statusWaitingOne: "Is iPad yours?",
      elsewhereUnknown: "Orbit can’t tell whether it still lets iPad in",
      oldRecords: "Records from the earlier Personal version",
      wrote: "I wrote that",
      takeBack: "Take it back",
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

const openAdvanced = () => hand.reach("open Advanced", text =>
  [...document.querySelectorAll<HTMLElement>(".orbit-page button[aria-expanded=false]")].find(el => el.getClientRects().length && el.innerText.trim().startsWith(text)), L.advanced);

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
      const matchesButton = (b: HTMLElement) =>
        b.innerText.trim() === label || b.textContent?.trim() === label || b.getAttribute("aria-label") === label;
      const byHeading = rows.find(el =>
        el.querySelector<HTMLElement>(".orbit-setting-item-name")?.innerText.trim() === name
        && [...el.querySelectorAll<HTMLElement>("button")].some(matchesButton));
      const row = byHeading ?? rows.find(el =>
        el.innerText.includes(name)
        && [...el.querySelectorAll<HTMLElement>("button")].some(matchesButton));
      if (!row) return null;
      const btn = [...row.querySelectorAll<HTMLElement>("button")].find(matchesButton);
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

const slipText = () => hand.run(() => document.querySelector<HTMLElement>('[role="dialog"]')?.innerText ?? "");
const slipOpens = () => hand.until("the slip with the name opens", () => Boolean(document.querySelector('[role="dialog"] input')));
const slipCloses = () => hand.until("the slip closes", () => !document.querySelector('[role="dialog"]'));
const pageHas = (label: string, words: string) =>
  hand.until(label, text => (document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes(text), words);

const typeOver = async (words: string) => {
  const all = { key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: process.platform === "darwin" ? 4 : 2, commands: ["selectAll"] };
  for (const type of ["keyDown", "keyUp"]) await session.host.cdp!.send("Input.dispatchKeyEvent", { type, ...all });
  if (words) await hand.type(words);
  else await hand.key("Backspace", "Backspace", 8);
};

const focused = () => hand.run(() => {
  const at = document.activeElement as HTMLElement | null;
  return { row: at?.closest<HTMLElement>(".orbit-setting-item")?.innerText ?? "", words: at?.innerText.trim() ?? "" };
});

const tabTo = async (rowName: string, words: string, back: boolean) => {
  for (let step = 0; step < 30; step++) {
    await hand.key("Tab", "Tab", 9, back ? 8 : 0);
    const at = await focused();
    if (at.row.includes(rowName) && at.words === words) return;
  }
  assert.fail(`Tab never reaches "${words}" of "${rowName}"`);
};

const injectVaultFiles = async (files: readonly (readonly [string, string])[]) => {
  await hand.run(async (entries: readonly (readonly [string, string])[]) => {
    const { vault } = (window as any).app;
    for (const [rel, body] of entries) {
      const full = "Orbit-Ob/" + rel;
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
      await pageHas("identity page renders", "AlphainO");
      const text = await pageText();
      assert.ok(text.includes(L.hint), text);
      assert.doesNotMatch(text, FORBIDDEN_SOLO);
      assert.ok(text.includes(L.advanced), "Advanced holds the signed device’s restart action");
      const offered = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-page .orbit-setting-item")].map(row => ({
        words: [...row.querySelectorAll<HTMLElement>(".orbit-setting-item-main > span")].map(one => one.innerText.trim()),
        buttons: [...row.querySelectorAll<HTMLElement>("button")].map(one => one.innerText.trim()),
      })));
      assert.ok(text.includes(L.myDevices), text);
      assert.equal(offered.length, 4);
      assert.deepEqual(offered[0], { words: [L.myName, L.myNameEmpty], buttons: [L.rename] });
      assert.deepEqual([offered[1]!.words[1], offered[1]!.buttons], [L.thisDevice, [L.rename]]);
      assert.deepEqual([offered[2]!.words[1], offered[2]!.buttons], [L.hint, []], "how another device comes in stands where the devices are");
      assert.deepEqual(offered[3], { words: ["AlphainO"], buttons: [L.rename] });
      const statusHidden = await hand.run(() => {
        const item = document.querySelector<HTMLElement>("[data-status-id='identity.status']");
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
    "rename the device by mouse and the agent by keyboard, typing right after the slip opens",
    async () => {
      await clickRowAction(L.thisDevice, L.rename);
      await slipOpens();
      await typeOver(L.deviceName);
      await hand.picture("rename-light-1100");
      await hand.key("Enter", "Enter", 13);
      await slipCloses();
      await pageHas("renamed device appears", L.deviceName);

      await tabTo("AlphainO", L.rename, false);
      await hand.key("Enter", "Enter", 13);
      await slipOpens();
      await typeOver(L.agentName);
      await hand.key("Enter", "Enter", 13);
      await slipCloses();
      await pageHas("renamed agent appears", L.agentName);
      const after = await focused();
      assert.ok(after.row.includes(L.agentName) && after.words === L.rename, `the focus is back on the button, not on ${JSON.stringify(after)}`);
      const notices = await hand.run(() =>
        [...document.querySelectorAll<HTMLElement>(".orbit-toast [data-note]")]
          .map(el => el.innerText.trim())
          .filter(text => !/Orbit has a look of its own\.|Orbit 有一套自己的外观。/.test(text)),
      );
      assert.deepEqual(notices, [], "the row says it, no notice does");
    },
  ],
  [
    "a name that can't be is refused in the slip in plain words, and a press outside stores one that can",
    async () => {
      await clickRowAction(L.thisDevice, L.rename);
      await slipOpens();
      for (const [name, said] of [["", L.empty], ["x".repeat(41), L.long]] as const) {
        await typeOver(name);
        await hand.key("Enter", "Enter", 13);
        await hand.until("the slip says what is wrong", text => (document.querySelector<HTMLElement>('[role="dialog"]')?.innerText ?? "").includes(text), said);
      }
      assert.doesNotMatch(await slipText(), FORBIDDEN_SOLO);
      await hand.picture("too-long-light-1100");
      for (let press = 0; press < 2; press++) await hand.key("Escape", "Escape", 27);
      await slipCloses();
      assert.ok((await pageText()).includes(L.deviceName));

      await clickRowAction("AlphainO", L.rename);
      await slipOpens();
      await typeOver(L.agentLater);
      const outside = await hand.run(() => {
        const { left, bottom } = document.querySelector(".orbit-page")!.getBoundingClientRect();
        return { x: left + 12, y: bottom - 12 };
      });
      await hand.click(outside.x, outside.y);
      await slipCloses();
      await pageHas("a press outside stores the name", L.agentLater);
      assert.ok((await pageText()).includes(L.deviceName));
    },
  ],
  [
    "Settings -> Identity and devices shows live overview without colleague words",
    async () => {
      await hand.run(async () => {
        const { app } = window as any;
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
      assert.ok(settingsText.includes(L.agentLater) && settingsText.includes(L.thisDevice), settingsText);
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
        "identity page shows waiting iPad with its code",
        () => {
          const text = document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "";
          return text.includes("iPad") && /[0-9A-Z]{4} [0-9A-Z]{4} [0-9A-Z]{4}/.test(text);
        },
      );
      const multiText = await pageText();
      assert.doesNotMatch(multiText, FORBIDDEN_TEAM);
      for (const dark of [false, true]) {
        for (const width of [1100, 360]) {
          await checkOverflow("multi", width, dark);
        }
      }
      await restoreWide();

      await injectVaultFiles(iphoneFiles);
      await hand.until("iPhone appears", () => (document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes("iPhone"));

      await clickRowAction("iPad", L.more);
      await hand.reach(
        "remove iPad",
        label => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(one => one.getClientRects().length && (one.innerText.trim() === label || one.textContent?.trim() === label)),
        L.remove,
      );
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
    "renamed device, renamed agent and removed device survive Obsidian relaunch",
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
        L.agentLater,
        L.removed,
      );
    },
  ],
  [
    "old records are asked about only when somebody comes from one, and the answer can be taken back",
    async () => {
      assert.equal((await pageText()).includes(L.oldRecords), false);
      await hand.run(async () => {
        const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
        const before = app.workspace.activeLeaf;
        await orbit.me.call(orbit.named("identity.open"), { source: "old:personal:me" });
        before.detach();
      });
      await pageHas("Advanced appears", L.advanced);
      await openAdvanced();
      await pageHas("the old records stand there", L.oldRecords);
      for (const [now, then] of [[L.wrote, L.takeBack], [L.takeBack, L.wrote]] as const) {
        await clickRowAction(L.oldRecords, now);
        await hand.until(`"${now}" turns into "${then}"`, (row: string, words: string) => {
          const rows = [...document.querySelectorAll<HTMLElement>(".orbit-page .orbit-setting-item")];
          const buttons = [...rows.find(one => one.innerText.includes(row))!.querySelectorAll<HTMLElement>("button")];
          return buttons.length === 1 && buttons[0]!.innerText.trim() === words;
        }, L.oldRecords, then);
      }
      assert.doesNotMatch(await pageText(), FORBIDDEN_TEAM);
      await hand.picture("old-records-light-1100");
    },
  ],
  [
    "starting anew supports keeping the same person, switching to somebody new, and returning without a name while closing earlier notices and dialogs",
    async () => {
      const snapshot = () => hand.run(async () => {
        const plugin = (window as any).app.plugins.plugins.orbit;
        const { host, orbit } = plugin.running;
        const { out } = await orbit.me.call(orbit.named("identity.get"), {});
        const kept = await host.local.read(["device", "draft/note"]);
        return {
          id: out.device, person: out.person, code: out.code, key: out.key, others: out.others,
          saved: out.device === kept.get("device").id && out.key === kept.get("device").key && out.person === host.person.id && out.person === orbit.person,
          private: kept.get("device").privateKey.extractable === false,
          draft: kept.get("draft/note"),
        };
      });
      await hand.run(async () => {
        const { host } = (window as any).app.plugins.plugins.orbit.running;
        await host.local.write(new Map([["draft/note", "Ada unfinished"]]));
      });
      const before = await snapshot();
      assert.ok(before.saved && before.private && before.code);
      await pageHas("Identity shows the current comparison code", before.code);
      const offerText = zh ? "Orbit 有一套自己的外观。" : "Orbit has a look of its own.";
      const closeText = zh ? "关闭" : "Close";
      const closeThemeOffer = async () => {
        await hand.until(
          "the theme-offer notice closes",
          (offer: string, close: string) => {
            const cards = [...document.querySelectorAll<HTMLElement>(".orbit-toast .orbit-toast-card[data-note]")]
              .filter(el => el.getClientRects().length && (el.textContent ?? "").includes(offer));
            if (!cards.length) return true;
            for (const card of cards) {
              const button = [...card.querySelectorAll<HTMLButtonElement>(".orbit-toast-actions button")]
                .find(el => (el.getAttribute("aria-label") ?? "") === close || (el.textContent ?? "").trim() === close);
              button?.click();
            }
            return false;
          },
          offerText,
          closeText,
        );
      };
      const reachStartAnew = async () => {
        for (let attempt = 0; ; attempt += 1) {
          await closeThemeOffer();
          try {
            await hand.reach(
              "start this device anew",
              label => [...document.querySelectorAll<HTMLElement>(".orbit-page button")].find(el => el.getClientRects().length && el.innerText === label),
              L.start,
            );
            return;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (attempt >= 2 || !message.includes("not pressed")) throw error;
            const dismissed = await hand.run((startLabel: string, offer: string, close: string) => {
              const target = [...document.querySelectorAll<HTMLElement>(".orbit-page button")].find(el => el.getClientRects().length && el.innerText === startLabel);
              if (!target) return false;
              target.scrollIntoView({ block: "nearest" });
              const rect = target.getBoundingClientRect();
              const covering = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.closest<HTMLElement>(".orbit-toast .orbit-toast-card[data-note]");
              if (!covering || !(covering.textContent ?? "").includes(offer)) return false;
              const button = [...covering.querySelectorAll<HTMLButtonElement>(".orbit-toast-actions button")]
                .find(el => (el.getAttribute("aria-label") ?? "") === close || (el.textContent ?? "").trim() === close);
              if (!button) return false;
              button.click();
              return true;
            }, L.start, offerText, closeText);
            if (!dismissed) throw error;
          }
        }
      };
      const openRenewDialog = async () => {
        const visiblePageText = await hand.run(() =>
          [...document.querySelectorAll<HTMLElement>(".orbit-page")].find(el => el.getClientRects().length)?.innerText ?? "",
        );
        if (!visiblePageText.includes(L.renew)) {
          await openAdvanced();
        }
        await reachStartAnew();
        await hand.until("the dialog offers still-me and somebody-new", (me: string, other: string) => {
          const text = document.querySelector<HTMLElement>('[role="alertdialog"]')?.innerText ?? "";
          return text.includes(me) && text.includes(other);
        }, L.me, L.other);
      };
      await openRenewDialog();
      assert.doesNotMatch(await hand.run(() => document.querySelector<HTMLElement>('[role="alertdialog"]')?.innerText ?? ""), FORBIDDEN_SOLO);
      await hand.picture("renew-confirm");
      await hand.press("confirm restart as same person", L.confirm);
      await hand.until("Orbit restarted under the new device", old => {
        const running = (window as any).app.plugins.plugins.orbit.running;
        return running && running.orbit.store.device !== old;
      }, before.id);
      const afterMe = await snapshot();
      assert.ok(afterMe.saved && afterMe.private && afterMe.code);
      assert.notEqual(afterMe.key, before.key);
      assert.notEqual(afterMe.code, before.code);
      assert.equal(afterMe.person, before.person);
      assert.equal(afterMe.draft, "Ada unfinished");
      await hand.until("one notice about drafts", () => [...document.querySelectorAll(".orbit-toast [data-note]")].filter(el => /drafts|草稿/.test(el.textContent ?? "")).length === 1);
      await hand.picture("renew-device");

      const clickRadio = async (match: string) => {
        const spot = await hand.run(fragment => {
          const radios = [...document.querySelectorAll<HTMLElement>('[role="alertdialog"] [role="radio"]')];
          const radio = radios.find(el =>
            el.querySelector<HTMLElement>("[data-words]")?.dataset["words"] === fragment
            || el.innerText.includes(fragment));
          if (!radio) return null;
          radio.scrollIntoView({ block: "center" });
          const r = radio.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }, match);
        assert.ok(spot, `missing radio option matching "${match}"`);
        await hand.click(spot.x, spot.y);
      };

      const focusMain = async () => {
        await session.host.cdp!.send("Page.bringToFront");
        await hand.run(() => {
          const { workspace } = (window as any).app;
          let main: unknown;
          workspace.iterateRootLeaves((leaf: any) => {
            if (leaf.view.containerEl.ownerDocument === document) main ??= leaf;
          });
          window.focus();
          if (main) workspace.setActiveLeaf(main, { focus: true });
        });
        await new Promise(resolve => setTimeout(resolve, 120));
      };

      await hand.run(() => {
        (window as any).app.commands.executeCommandById("orbit:task.new");
      });
      await hand.until("Ada task dialog opens in main window", () => Boolean(document.querySelector(".orbit-dialog")));
      await hand.type("Ada unsent main draft");
      await new Promise(resolve => setTimeout(resolve, 500));
      await hand.key("Escape", "Escape", 27);
      await hand.until("Ada main task dialog closes", () => !document.querySelector(".orbit-dialog"));

      const popout = await otherWindow(
        session,
        () => hand.run(async () => {
          const { workspace, vault } = (window as any).app;
          const leaf = workspace.openPopoutLeaf();
          await leaf.openFile(vault.getAbstractFileByPath("Notes/Welcome.md"));
          workspace.setActiveLeaf(leaf, { focus: true });
        }),
        shotsDir ? join(shotsDir, langArg + "-popout-") : undefined,
      );
      await popout.run(() => { window.focus(); });
      await hand.run(() => {
        (window as any).app.commands.executeCommandById("orbit:task.new");
      });
      await popout.until("Ada task dialog opens in popout window", () => Boolean(document.querySelector(".orbit-dialog")));
      await popout.type("Ada popout secret draft");
      await new Promise(resolve => setTimeout(resolve, 500));
      assert.equal(await popout.run(() => document.body.innerText.includes("Ada popout secret draft")), true);
      await popout.picture("ada-open");

      await focusMain();
      await hand.run(() => {
        (window as any).app.plugins.plugins.orbit.shell.say(["Ada的旧提示不应留给下一个人", "Ada secret notice must not stay"]);
      });
      await hand.until("Ada notice appears", () => document.body.innerText.includes("Ada"));

      await hand.run((labels: readonly string[]) => {
        const heads = [...document.querySelectorAll<HTMLElement>(".orbit-page button[aria-expanded='true']")];
        for (const h of heads) if (labels.some(label => h.innerText.includes(label))) h.click();
      }, [L.removed]);
      await openRenewDialog();
      await clickRadio(L.other);
      await hand.press("confirm somebody new", L.confirm);
      await hand.until("Orbit restarted as Ben", oldPerson => {
        const running = (window as any).app.plugins.plugins.orbit.running;
        return running && running.orbit.person !== oldPerson;
      }, afterMe.person);
      await new Promise(resolve => setTimeout(resolve, 600));
      const asBen = await snapshot();
      assert.notEqual(asBen.person, afterMe.person);
      assert.notEqual(asBen.key, afterMe.key);
      assert.equal(asBen.draft, undefined, "Ben must not see Ada's local draft");
      assert.equal(asBen.others.some((o: { id: string }) => o.id === afterMe.person), true, "Ada stands in Ben's list of earlier authors");
      const benMainText = await hand.run(() => document.body.innerText);
      const benPopoutState = await popout.run(() => ({
        dialogs: document.querySelectorAll(".orbit-dialog").length,
        toasts: [...document.querySelectorAll<HTMLElement>(".orbit-toast [data-note]")].map(el => el.innerText),
        text: document.body.innerText,
      }));
      assert.equal(benMainText.includes("Ada"), false, "No word of Ada remains in Ben's main window");
      assert.equal(benPopoutState.dialogs, 0, "Ada's popout dialog is closed when Ben starts");
      assert.equal(benPopoutState.text.includes("Ada"), false, "No word of Ada remains in Ben's popout window");
      await hand.picture("renew-other");
      await popout.picture("ben-clean");
      await popout.run(() => { window.close(); }).catch(() => {});

      await focusMain();
      await pastFirstPage(hand);
      await checkOverflow("ben-phone-390", 390, false);
      await restoreWide();
      await focusMain();
      await hand.until("orbit:task.new is ready for Ben", () => Boolean((window as any).app.commands.commands["orbit:task.new"]));
      const ranTaskNew = await hand.run(() => ({
        ok: (window as any).app.commands.executeCommandById("orbit:task.new"),
        sameWin: (window as any).activeWindow === window,
      }));
      assert.equal(ranTaskNew.ok, true, `orbit:task.new command failed: ${JSON.stringify(ranTaskNew)}`);
      await hand.until("Ben new task dialog opens", () => Boolean(document.querySelector(".orbit-dialog")));
      assert.equal(await hand.run(() => document.body.innerText.includes("Ada")), false, "Ben's new task dialog holds no words of Ada");
      await hand.key("Escape", "Escape", 27);
      await hand.until("Ben new task dialog closes", () => !document.querySelector(".orbit-dialog"));

      await hand.until(
        "Identity renders for Ben",
        text => ([...document.querySelectorAll<HTMLElement>(".orbit-page")].find(el => el.getClientRects().length)?.innerText ?? "").includes(text),
        L.advanced,
      );
      await openRenewDialog();
      await hand.until("returning option for Ada appears", fragment => (document.querySelector<HTMLElement>('[role="alertdialog"]')?.innerText ?? "").includes(fragment), L.earlierAuthor);
      await hand.picture("renew-return-dialog");
      await clickRadio(L.earlierAuthor);
      await hand.press("confirm return to Ada", L.confirm);
      await hand.until("Orbit returned to Ada", want => {
        const running = (window as any).app.plugins.plugins.orbit.running;
        return running && running.orbit.person === want;
      }, afterMe.person);
      const backAda = await snapshot();
      assert.equal(backAda.person, afterMe.person);
      assert.notEqual(backAda.key, afterMe.key);
      assert.equal(backAda.draft, "Ada unfinished", "Ada recovered her unsent draft without a name");
      const adaBlanks = await hand.run(async () => {
        const { host } = (window as any).app.plugins.plugins.orbit.running;
        const keys = await host.local.keys("kernel/");
        const values = await host.local.read(keys);
        return [...values.values()].map(v => JSON.stringify(v)).join(" ");
      });
      assert.ok(adaBlanks.includes("Ada unsent main draft"), "Ada's saved task draft stays in her own area");
      const formerRow = await hand.run(async (formerKey: string) => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const { out } = await orbit.me.call(orbit.named("identity.list-devices"), {});
        return out.find((r: { source: string }) => r.source === formerKey);
      }, afterMe.key);
      assert.equal(formerRow?.is, "was-mine");
      assert.equal(formerRow?.former, true);
      const returnedUi = await hand.run(() => ({
        status: document.querySelector<HTMLElement>("[data-status-id='identity.status']")?.textContent?.trim() ?? "",
        bars: [...document.querySelectorAll<HTMLElement>(".orbit-page [role='alert'], .orbit-page .orbit-alert-bar")].map(el => el.innerText.trim()),
      }));
      assert.equal(/counts as new|算作新设备/.test(returnedUi.status), false, `returning owner must not get new-device status prompt: ${returnedUi.status}`);
      assert.equal(returnedUi.bars.some(b => /counts this device as a new one|当作新设备/.test(b)), false, `returning owner must not get new-device bar: ${JSON.stringify(returnedUi.bars)}`);
      await hand.picture("renew-returned-ada");
    },
  ],
];

await walk(session, hand, "identity-" + langArg, ready, steps);

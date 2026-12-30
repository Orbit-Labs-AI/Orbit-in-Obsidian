import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench & { wear(theme: string, size: string): void };

async function size(screen: Screen, width: number, height: number, form: "tablet" | "phone") {
  await screen.size(width, height, true);
  await screen.rest(60);
  await screen.run(form => { Object.assign(orbit.host.hands, { value: { form, keyboard: "screen" } }); }, form);
  await screen.rest(70);
}
const at = (screen: Screen, selector: string) => screen.run(selector => {
  const { x, y, width, height, bottom } = document.querySelector(selector)!.getBoundingClientRect();
  return { x, y, width, height, bottom };
}, selector);
const pull = async (screen: Screen, from: { x: number; y: number }, dy: number, dx = 0, hold = false) => {
  await screen.touch("touchStart", from);
  for (let i = 1; i <= 6; i++) await screen.touch("touchMove", { x: from.x + dx * i / 6, y: from.y + dy * i / 6 });
  if (hold) await screen.rest(180);
  await screen.touch("touchEnd");
  await screen.rest(180);
};
const dialog = ".orbit-dialog";
const open = () => {
  orbit.stand("owner-sheet", () => null);
  orbit.openDialog(orbit.grounds.get("owner-sheet")!, orbit.lives.get("owner-sheet")!, {
    title: ["水鸟普查", "Waterbird census"], key: "census:one", start: {},
    draw: () => Array.from({ length: 60 }, () => orbit.sentence(["核对浅滩上的数量。", "Check the count on the flats."], {})),
  });
};
export const sheets: readonly Proof[] = [
  { name: "phone sheet: the compact title gives up its line when Reply would leave less than three lines to read", async run({ screen }) {
    await size(screen, 390, 844, "phone");
    await screen.run(() => {
      orbit.wear("orbit-dark", "20");
      orbit.stand("reply", () => null);
      orbit.openDialog(orbit.grounds.get("reply")!, orbit.lives.get("reply")!, {
        key: "sheet:reply", title: ["核对春季候鸟调查的潮汐记录".repeat(5), "Spring tide observations ".repeat(5)], start: {},
        draw: () => orbit.h(orbit.Thread, {
          label: ["评论", "Comments"],
          entries: Array.from({ length: 8 }, (_, i) => ({
            id: String(i), author: { name: "Alexandra", kind: "person" as const }, at: "",
            body: { key: String(i), draw(el) { el.style.whiteSpace = "pre"; el.textContent = "第一行\n第二行\n最后一行"; } },
          })),
          composer: { key: "reply", mount(el) {
            const input = el.ownerDocument.createElement("textarea");
            input.style.height = "100px";
            el.append(input);
          } },
          footer: orbit.h(orbit.Button, { label: ["解决", "Resolve"], onPress() {} }),
        }),
      });
    });
    await screen.rest(120);
    await screen.run(() => {
      const page = document.querySelector<HTMLElement>(".orbit-dialog-body:not([inert])")!;
      page.scrollTop = 0;
    });
    await screen.rest(60);
    await screen.run(() => {
      document.querySelector<HTMLTextAreaElement>(".orbit-thread-composer textarea")!.focus({ preventScroll: true });
      document.documentElement.style.setProperty("--keyboard-height", "336px");
      window.dispatchEvent(new Event("keyboardDidShow"));
    });
    await screen.rest(120);
    const check = () => screen.run(() => {
      const line = document.querySelector(".orbit-dialog-controls")!.getBoundingClientRect();
      const page = document.querySelector<HTMLElement>(".orbit-dialog-inside")!;
      const reply = document.querySelector(".orbit-thread-composer")!.getBoundingClientRect();
      const body = [...document.querySelectorAll(".orbit-thread-entry-body")].at(-1)!;
      const range = document.createRange();
      range.selectNodeContents(body.firstElementChild!);
      const lines = [...range.getClientRects()].filter(r => r.width > 0);
      return {
        held: line.top >= 0 && line.bottom <= page.getBoundingClientRect().top + 1,
        visible: lines.filter(r => body.contains(document.elementFromPoint(r.left + 2, r.top + r.height / 2))).length,
        gap: reply.top - body.getBoundingClientRect().bottom,
      };
    });
    const full = await check();
    assert.ok(full.held && full.visible === 3 && full.gap >= 0 && full.gap < 28, JSON.stringify(full));
    await screen.run(() => {
      const input = document.querySelector<HTMLTextAreaElement>(".orbit-thread-composer textarea")!;
      const page = document.querySelector<HTMLElement>(".orbit-dialog-inside")!;
      input.style.height = page.clientHeight - 60 + "px";
    });
    await screen.rest(150);
    const shallow = await check();
    assert.ok(!shallow.held && shallow.visible === 3, JSON.stringify(shallow));
  } },
  { name: "phone sheet: a short dialog is as high as what it holds, gets higher with what comes later and never lower; one to write in has the whole page", async run({ screen }) {
    await size(screen, 390, 844, "phone");
    await screen.run(() => {
      const holds = orbit.state({ lines: 2, writes: false });
      Object.assign(window, { holds });
      orbit.stand("owner-sheet", () => null);
      orbit.openDialog(orbit.grounds.get("owner-sheet")!, orbit.lives.get("owner-sheet")!, {
        title: ["水鸟普查", "Waterbird census"], key: "census:short", start: {},
        draw: () => [...Array.from({ length: holds.value.lines }, (_, index) => orbit.createElement("p", { key: index }, "核对浅滩上的数量。")), holds.value.writes && orbit.createElement("input", { key: "field" })],
      });
    });
    const hold = async (lines: number, writes = false) => {
      await screen.run((lines: number, writes: boolean) => { (window as unknown as { holds: { value: object } }).holds.value = { lines, writes }; }, lines, writes);
      await screen.rest(90);
      return at(screen, dialog);
    };
    const short = await hold(2), more = await hold(8), less = await hold(2);
    assert.ok(short.height < 300 && more.height > short.height && more.height < 700, JSON.stringify({ short, more }));
    assert.deepEqual([short.bottom, more.bottom, less.bottom, less.height], [844, 844, 844, more.height]);
    const field = await hold(2, true);
    assert.deepEqual([field.y, field.height], [0, 844]);
    await screen.key("Escape");
  } },
  { name: "every sheet shows the sign to pull, round corners above and its ground down to the lower edge, and a tablet's dialog a sign in its corner", async run({ screen }) {
    await size(screen, 390, 844, "phone");
    await screen.run(() => {
      document.body.style.setProperty("--modal-radius", "14px");
      orbit.stand("holder", () => [
        orbit.h(orbit.Button, { label: ["菜单", "Menu"], onPress: orbit.menu([{ id: "one", label: ["打开", "Open"], onPress: () => {} }]) }),
        orbit.h(orbit.Button, { label: ["筛选", "Filter"], onPress: orbit.popover({ title: ["筛选", "Filter"], draw: () => orbit.h(orbit.Button, { label: ["清除", "Clear"], onPress: () => {} }) }) }),
        orbit.h(orbit.Button, { label: ["删除", "Delete"], onPress: orbit.confirm({ title: ["永久删除？", "Delete for good?"], says: ["不能撤销。", "This cannot be undone."], act: { label: ["删除", "Delete"], onPress: () => {} } }) }),
      ], "padding:20px");
    });
    const drawn = (selector: string, sign: string) => screen.run((selector: string, sign: string) => {
      const one = document.querySelector(selector)!, { width, height, content, backgroundColor } = getComputedStyle(one, sign), { borderTopLeftRadius, borderBottomLeftRadius } = getComputedStyle(one);
      return { sign: content !== "none" && [width, height].every(size => parseFloat(size) >= 4), painted: backgroundColor !== "rgba(0, 0, 0, 0)", corners: [borderTopLeftRadius, borderBottomLeftRadius] };
    }, selector, sign);
    for (const [index, panel] of [".orbit-layer[data-kind=menu]", ".orbit-layer[data-kind=popover]", ".orbit-confirm"].entries()) {
      await screen.click(await screen.at("#holder button", index));
      await screen.rest(80);
      assert.deepEqual(await drawn(panel, "::before"), { sign: true, painted: true, corners: ["14px", "0px"] }, panel);
      await screen.key("Escape");
      await screen.rest(260);
    }
    await screen.run(open);
    await screen.rest(90);
    assert.deepEqual(await drawn(dialog, "::before"), { sign: true, painted: true, corners: ["14px", "0px"] });
    await size(screen, 820, 1180, "tablet");
    assert.equal((await drawn(dialog, "::before")).sign, false);
    for (const edge of ["se", "sw"]) assert.ok((await drawn(`${dialog}-edge[data-edge=${edge}]`, "::after")).sign, edge);
    await screen.key("Escape");
    await screen.run(() => { document.body.style.removeProperty("--modal-radius"); });
  } },
  { name: "a thrown sheet closes on release while reduced motion keeps it still and a cancelled pull changes nothing", async run({ screen }) {
    await size(screen, 390, 844, "phone");
    await screen.media({ "prefers-reduced-motion": "reduce" });
    await screen.run(open);
    await screen.rest(100);
    const from = await screen.at(".orbit-dialog-head"), before = await at(screen, dialog);
    await screen.touch("touchStart", from);
    await screen.touch("touchMove", { x: from.x, y: from.y + 230 });
    assert.deepEqual(await at(screen, dialog), before);
    await screen.touch("touchCancel");
    assert.deepEqual(await at(screen, dialog), before);
    await screen.run(() => {
      const head = document.querySelector(".orbit-dialog-head")!;
      const fire = (type: string, y: number, timeStamp: number) => {
        const event = new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === "touchend" ? [] : [new Touch({ identifier: 1, target: head, clientX: 70, clientY: y })] });
        Object.defineProperty(event, "timeStamp", { value: timeStamp });
        head.dispatchEvent(event);
      };
      fire("touchstart", 20, 0);
      fire("touchmove", 60, 30);
      fire("touchend", 60, 35);
    });
    await screen.rest(80);
    assert.equal(await screen.run(() => !!document.querySelector(".orbit-dialog")), false);
  } },
  { name: "phone sheet: a short pull returns, a list scrolls first and a long pull dismisses", async run({ screen }) {
    await size(screen, 390, 844, "phone");
    await screen.run(open);
    await screen.rest(100);
    const head = await screen.at(".orbit-dialog-head"), before = await at(screen, dialog);
    await pull(screen, head, 44, 0, true);
    assert.deepEqual(await at(screen, dialog), before);
    const scroller = () => document.querySelector<HTMLElement>(".orbit-dialog-body:not([inert])")!.scrollTop;
    await screen.run(() => { document.querySelector<HTMLElement>(".orbit-dialog-body:not([inert])")!.scrollTop = 450; });
    await pull(screen, { x: 130, y: 250 }, 250);
    assert.ok(await screen.run(scroller) < 450);
    assert.deepEqual(await at(screen, dialog), before);
    await pull(screen, head, 290);
    assert.equal(await screen.run(() => !!document.querySelector(".orbit-dialog")), false);
  } },
  { name: "phone sheet: landscape uses the safe room, menus and people meet its lower edge, explanations stay at their word", async run({ screen }) {
    await size(screen, 844, 390, "phone");
    await screen.run(() => {
      document.documentElement.style.setProperty("--safe-area-inset-left", "52px");
      document.documentElement.style.setProperty("--safe-area-inset-right", "52px");
      document.documentElement.style.setProperty("--keyboard-height", "100px");
      const label = { zh: "负责人", en: "Assignees" };
      orbit.stand("holder", () => [
        orbit.h(orbit.Button, { label: ["菜单", "Menu"], onPress: orbit.menu([{ id: "one", label: ["打开", "Open"], onPress: () => {} }]) }),
        orbit.h(orbit.Button, { label: orbit.pair(label), onPress: orbit.popover({ title: orbit.pair(label), head: "heard", draw: close =>
          orbit.people({ label, takes: "several", people: () => [{ value: "mei", name: "Mei", face: { kind: "person" } }], chosen: () => [], nameOf: String, onApply: () => {} }, "team", close) }) }),
        orbit.h(orbit.Button, { label: ["说明", "Why"], onPress: orbit.popover({ title: ["说明", "Why"], draw: () => orbit.sentence(["关于普查", "About the count"], {}) }) }),
      ], "padding:20px 60px");
    });
    for (const i of [0, 1, 2]) {
      await screen.click(await screen.at("#holder button", i));
      await screen.rest(80);
      const panel = ".orbit-layer:not([data-leaving]):is([data-kind=menu],[data-kind=popover])";
      assert.equal(await screen.run(sel => document.querySelector<HTMLElement>(sel)!.dataset.stands, panel), i === 2 ? "beside" : "sheet");
      if (i < 2) {
        const box = await at(screen, panel);
        assert.ok(Math.abs(box.bottom - 290) < 2 && box.x >= 52 && box.x + box.width <= 792 && box.y >= 55, JSON.stringify(box));
      }
      await screen.key("Escape");
      await screen.rest(80);
    }
    await screen.run(open);
    await screen.rest(90);
    const box = await at(screen, dialog);
    assert.deepEqual([box.x, box.width, box.bottom], [102, 640, 290]);
  } },
  { name: "phone sheet: a short question uses only its height and can be cancelled by a pull", async run({ screen }) {
    await size(screen, 416, 880, "phone");
    await screen.run(() => {
      orbit.stand("holder", () => orbit.h(orbit.Button, {
        label: ["删除", "Delete"], onPress: orbit.confirm({ title: ["永久删除？", "Delete for good?"], says: ["不能撤销。", "This cannot be undone."],
          act: { label: ["删除", "Delete"], onPress: () => { throw new Error("a pull cannot confirm"); } } }),
      }));
    });
    await screen.click(await screen.at("#holder button"));
    await screen.rest(90);
    const box = await at(screen, ".orbit-confirm");
    assert.ok(box.height < 440 && box.bottom === 880, JSON.stringify(box));
    await pull(screen, await screen.at(".orbit-confirm-title"), Math.ceil(box.height / 3));
    assert.equal(await screen.run(() => !!document.querySelector(".orbit-confirm")), false);
  } },
  { name: "phone sheets clear a visible mobile-navbar, follow its hiding and return, and stay above the keyboard when it moves or disappears", async run({ screen }) {
    await size(screen, 360, 760, "phone");
    const clearance = (selector: string) => screen.run(sel => {
      const sheet = document.querySelector<HTMLElement>(sel), nav = document.querySelector<HTMLElement>(".mobile-navbar");
      if (!sheet || !sheet.getClientRects().length) return null;
      return { bottom: Math.round(sheet.getBoundingClientRect().bottom), top: nav && nav.getClientRects().length ? Math.round(nav.getBoundingClientRect().top) : null };
    }, selector);
    const inside = (selector: string) => screen.run(sel => {
      const button = [...document.querySelectorAll<HTMLElement>(sel)].at(-1);
      if (!button) return false;
      const r = button.getBoundingClientRect();
      return Boolean(button.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 2)));
    }, selector);
    const clear = async (selector: string, where: string, flush = true) => {
      const at = await clearance(selector);
      assert.ok(at && at.top !== null && at.bottom <= at.top && (!flush || at.top - at.bottom <= 1), where + ": " + JSON.stringify(at));
    };
    const showNavbar = () => screen.run(() => {
      const nav = document.createElement("div");
      nav.className = "mobile-navbar";
      nav.style.cssText = "position:fixed;inset:auto 0 0 0;height:52px;z-index:9999;background:#222;";
      document.body.append(nav);
    });
    await showNavbar();
    await screen.rest(80);
    assert.equal(await screen.run(() => Math.round(document.querySelector<HTMLElement>(".mobile-navbar")!.getBoundingClientRect().top)), 708);

    await screen.run(() => {
      orbit.stand("nav-dialog", () => null);
      orbit.openDialog(orbit.grounds.get("nav-dialog")!, orbit.lives.get("nav-dialog")!, {
        key: "nav:sheet", title: ["水鸟普查", "Waterbird census"], start: {},
        draw: () => Array.from({ length: 60 }, () => orbit.sentence(["核对浅滩上的数量。", "Check the count on the flats."], {})),
        save: { label: ["保存", "Save"], run: async () => {} },
      });
    });
    await screen.rest(100);
    await clear(".orbit-dialog", "dialog");
    assert.equal(await inside(".orbit-dialog-foot button"), true, "dialog action stays tappable");

    await screen.run(() => {
      const nav = document.querySelector<HTMLElement>(".mobile-navbar")!;
      Object.assign(window, { nav });
      nav.style.display = "none";
    });
    await screen.rest(80);
    assert.ok((await clearance(".orbit-dialog"))!.bottom >= 758, "hidden navbar frees the dialog room");
    await screen.run(() => { (window as unknown as { nav: HTMLElement }).nav.style.display = ""; });
    await screen.rest(80);
    await clear(".orbit-dialog", "dialog after return");
    await screen.run(() => { (window as unknown as { nav: HTMLElement }).nav.remove(); });
    await screen.rest(80);
    assert.ok((await clearance(".orbit-dialog"))!.bottom >= 758, "removed navbar frees the dialog room");
    await showNavbar();
    await screen.rest(80);
    await clear(".orbit-dialog", "dialog after remount");
    await screen.run(() => {
      document.body.style.setProperty("--safe-area-inset-bottom", "48px");
      document.querySelector<HTMLElement>(".mobile-navbar")!.style.bottom = "56px";
    });
    await screen.rest(80);
    const floating = await clearance(".orbit-dialog");
    assert.ok(floating && floating.top !== null && floating.bottom <= floating.top && floating.top - floating.bottom <= 1, "floating navbar: " + JSON.stringify(floating));
    await screen.run(() => {
      document.body.style.removeProperty("--safe-area-inset-bottom");
      document.querySelector<HTMLElement>(".mobile-navbar")!.style.bottom = "0px";
    });
    await screen.rest(60);
    await screen.key("Escape");
    await screen.rest(80);

    await screen.run(() => {
      orbit.stand("nav-ask", () => orbit.h(orbit.Button, {
        label: ["删除", "Delete"], onPress: orbit.confirm({ title: ["永久删除？", "Delete for good?"], says: ["不能撤销。", "This cannot be undone."], act: { label: ["删除", "Delete"], onPress: () => {} } }),
      }));
    });
    await screen.click(await screen.at("#nav-ask button"));
    await screen.rest(90);
    await clear(".orbit-confirm", "confirm");
    assert.equal(await inside(".orbit-confirm-foot button"), true, "confirm action stays tappable");
    await screen.key("Escape");
    await screen.rest(80);

    const people = Array.from({ length: 8 }, (_, i) => ({ id: String(i), label: ["人 " + i, "Person " + i] as const }));
    await screen.run(options => {
      const value = orbit.state("");
      orbit.stand("nav-pick", () => orbit.h(orbit.Picker, { label: ["负责人", "Assignee"], kind: "people", workspace: "team", options, value, searchable: true }), "padding:20px");
    }, people);
    await screen.click(await screen.at("#nav-pick .orbit-picker-trigger"));
    await screen.rest(90);
    await clear(".orbit-layer[data-kind=popover]", "picker sheet");
    await clear(".orbit-layer[data-kind=popover] .orbit-picker-list", "picker list", false);
    assert.equal(await screen.run(() => { const [sheet, list] = [".orbit-layer[data-kind=popover]", ".orbit-picker-list"].map(one => document.querySelector(one)!.getBoundingClientRect()); return Math.round(sheet!.width - list!.width); }), 24, "the list is as wide as its sheet");
    await screen.key("Escape");
    await screen.rest(80);

    await screen.run(() => {
      orbit.stand("nav-dialog-keyboard", () => null);
      orbit.openDialog(orbit.grounds.get("nav-dialog-keyboard")!, orbit.lives.get("nav-dialog-keyboard")!, {
        key: "nav:keyboard", title: ["水鸟普查", "Waterbird census"], start: {},
        draw: () => Array.from({ length: 60 }, () => orbit.sentence(["核对浅滩上的数量。", "Check the count on the flats."], {})),
      });
      document.documentElement.style.setProperty("--keyboard-height", "300px");
      const nav = document.querySelector<HTMLElement>(".mobile-navbar")!;
      nav.style.bottom = "300px";
    });
    await screen.rest(100);
    await clear(".orbit-dialog", "dialog with keyboard and raised navbar");
    await screen.run(() => { document.querySelector<HTMLElement>(".mobile-navbar")!.style.display = "none"; });
    await screen.rest(80);
    const keyboard = await clearance(".orbit-dialog");
    assert.ok(keyboard && keyboard.top === null && keyboard.bottom >= 458 && keyboard.bottom <= 460, "keyboard alone limits the sheet: " + JSON.stringify(keyboard));
    await screen.run(() => {
      document.documentElement.style.removeProperty("--keyboard-height");
      document.body.style.setProperty("--layer-modal", "50");
      const nav = document.querySelector<HTMLElement>(".mobile-navbar")!;
      nav.style.cssText = "position:fixed;inset:auto 0 0 0;height:52px;z-index:auto;background:#222;";
    });
    await screen.rest(80);
    assert.ok((await clearance(".orbit-dialog"))!.bottom >= 758, "a sheet has the room of the bar that it covers");
    await screen.run(() => {
      document.querySelector(".mobile-navbar")?.remove();
      document.body.style.removeProperty("--layer-modal");
    });
    await screen.rest(60);
    await screen.key("Escape");
  } },
  { name: "tablet sheet: 16 pixels beyond a lower corner resizes; rotation and a phone-sized split preserve the tablet window", async run({ screen }) {
    await size(screen, 820, 1180, "tablet");
    await screen.run(() => {
      orbit.stand("owner-sheet", () => null);
      orbit.openDialog(orbit.grounds.get("owner-sheet")!, orbit.lives.get("owner-sheet")!, {
        title: ["普查", "Census"], key: "census:two", width: "small", start: {}, draw: () => orbit.sentence(["记录。", "Count."], {}),
      });
    });
    await screen.rest(100);
    const before = await at(screen, dialog), point = { x: before.x + before.width + 16, y: before.bottom + 16 };
    await pull(screen, point, 120, 66);
    const after = await at(screen, dialog);
    assert.ok(after.width > before.width + 40 && after.height > before.height + 60, JSON.stringify({ before, after }));
    await size(screen, 1180, 820, "tablet");
    await size(screen, 400, 820, "phone");
    assert.equal((await at(screen, dialog)).width, 400);
    await size(screen, 820, 1180, "tablet");
    assert.deepEqual(await at(screen, dialog), after);
  } },
];

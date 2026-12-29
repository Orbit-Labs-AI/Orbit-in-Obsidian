import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;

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

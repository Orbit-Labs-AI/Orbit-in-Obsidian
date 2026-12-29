import assert from "node:assert/strict";
import { test } from "node:test";
import { deviceHands } from "../../src/ui/program.ts";

test("a tablet distinguishes attached keys from the screen keyboard and changes form without a width rule", () => {
  const tablet = { isPhone: false, isTablet: true, isIosApp: false };
  assert.deepEqual(deviceHands(tablet, false, 0), { form: "tablet", keyboard: "screen" });
  assert.deepEqual(deviceHands({ ...tablet, hasPhysicalKeyboard: true }, false, 0), { form: "tablet", keyboard: "keys" });
  assert.equal(deviceHands(tablet, true, 0).keyboard, "keys");
  assert.equal(deviceHands({ ...tablet, hasPhysicalKeyboard: false }, true, 0).keyboard, "screen");
  assert.equal(deviceHands({ ...tablet, isIosApp: true }, false, 90).keyboard, "keys");
  assert.equal(deviceHands({ ...tablet, isIosApp: true }, true, 360).keyboard, "screen");
  assert.equal(deviceHands({ ...tablet, isPhone: true }, false, 0).form, "phone");
});
import { goesDown, sheetIn, standsAs, worksOn, type Hands } from "../../src/ui/frame.ts";

const forms: readonly Hands["form"][] = ["computer", "tablet", "phone"];

test("a dialog is a window on a computer and a tablet, and a sheet on a phone", () => {
  assert.deepEqual(forms.map(form => standsAs({ kind: "dialog", form, beside: false, works: true })), ["window", "window", "sheet"]);
});

test("on a phone what one works in comes from below; suggestions, explanations, hints and messages stay where they belong", () => {
  const on = (kind: "menu" | "popover" | "hint" | "message", works: boolean, beside = false) => forms.map(form => standsAs({ kind, form, beside, works }));
  assert.deepEqual(on("menu", true), ["beside", "beside", "sheet"]);
  assert.deepEqual(on("popover", true), ["beside", "beside", "sheet"]);
  for (const stays of [on("popover", false), on("popover", true, true), on("hint", true), on("message", true)]) assert.deepEqual(stays, ["beside", "beside", "beside"]);
});

test("a sheet stands on the lower edge of what the notch and the keyboard leave, and shows a strip of the page above a slip", () => {
  const upright = { left: 0, top: 59, width: 390, height: 751 }, writing = { ...upright, height: 449 };
  assert.deepEqual(sheetIn(upright, 300, false), { left: 0, top: 510, width: 390, height: 300 });
  assert.deepEqual(sheetIn(writing, 900, false), { left: 0, top: 115, width: 390, height: 393 });
  assert.deepEqual(sheetIn(writing, 300, true), { ...writing });
});

test("on a phone held across, above its keyboard, a slip keeps at least half of the room and is no wider than a page is read", () => {
  assert.deepEqual(sheetIn({ left: 59, top: 0, width: 726, height: 100 }, 400, false), { left: 102, top: 50, width: 640, height: 50 });
});

test("a sheet closes after a quarter of its height or when it is thrown, and goes back up after a small or a hesitant pull", () => {
  assert.equal(goesDown(190, 0, 750), true);
  assert.equal(goesDown(60, 0.8, 750), true);
  assert.equal(goesDown(180, 0.1, 750), false);
  assert.equal(goesDown(12, 2, 750), false);
});

test("what cannot work here says in one sentence where it works", () => {
  assert.deepEqual(worksOn({ name: ["命令行", "The command line"], on: "computer" }), ["“命令行”要在电脑上使用。", "The command line works on a computer."]);
  assert.deepEqual(worksOn({ name: ["扫一扫", "Scanning"], on: "phone" }), ["“扫一扫”要在手机或平板上使用。", "Scanning works on a phone or a tablet."]);
});

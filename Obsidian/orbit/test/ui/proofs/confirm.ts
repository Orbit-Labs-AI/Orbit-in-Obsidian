import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
type Two = { wait: { value: boolean }; second(): void };
type Acts = { acts: { did: string[]; end: (() => void) | null; fail: (() => void) | null } };
const asks = (screen: Screen) => screen.run(() => document.querySelectorAll(".orbit-confirm").length);
const focused = (screen: Screen) => screen.run(() => document.activeElement!.textContent);
const did = (screen: Screen) => screen.run(() => (window as unknown as Acts).acts.did);
const yes = ".orbit-confirm-foot > button", no = ".orbit-confirm-foot > button:last-child", ask = "#view button";

/** A button in a popover that asks before it deletes; the act ends when the proof says so. */
const stand = (tone: "danger" | "main") => {
  const acts: Acts["acts"] = { did: [], end: null, fail: null }, { createElement: e, Button, confirm, popover } = orbit;
  Object.assign(window, { acts });
  const question = confirm({ title: ["删除？", "Delete?"], says: ["找不回来。", "For good."], tone, act: { label: ["删除", "Delete it"], onPress: () => new Promise<void>((done, fail) => { acts.did.push("deleted"); acts.end = done; acts.fail = () => fail(new Error("offline")); }) } });
  orbit.stand("view", () => [e(Button, { label: ["删掉", "Delete"], onPress: question }), e(Button, { label: ["卡片", "Card"], onPress: popover({ title: ["卡片", "Card"], draw: () => e(Button, { label: ["里面的删除", "Delete in it"], onPress: question }) }) })], "padding:20px");
};

export const confirms: readonly Proof[] = [
  { name: "what destroys begins on Cancel, so a hasty Enter does nothing; Escape and a press outside say no as well", async run({ screen }) {
    await screen.run(stand, "danger" as const);
    for (const leave of [() => screen.key("Enter"), () => screen.key("Escape"), () => screen.click({ x: 5, y: 790 })]) {
      await screen.click(await screen.at(ask));
      await screen.rest(40);
      assert.deepEqual([await asks(screen), await focused(screen), await screen.run(() => { const layer = document.querySelector(".orbit-layer")!; return [layer.getAttribute("role"), document.getElementById(layer.getAttribute("aria-describedby")!)!.textContent]; })], [1, "取消", ["alertdialog", "找不回来。"]]);
      await leave();
      await screen.rest(40);
      assert.deepEqual([await asks(screen), await did(screen), await focused(screen)], [0, [], "删掉"]);
    }
  } },
  { name: "the question stays while the act runs, can't be left meanwhile, and closes when it is done", async run({ screen }) {
    await screen.run(stand, "danger" as const);
    await screen.click(await screen.at(ask));
    await screen.click(await screen.at(yes));
    await screen.click(await screen.at(yes));
    await screen.key("Escape");
    await screen.click({ x: 5, y: 790 });
    await screen.click(await screen.at(no));
    await screen.rest(40);
    assert.deepEqual([await asks(screen), await did(screen)], [1, ["deleted"]]);
    await screen.run(() => { (window as unknown as Acts).acts.end!(); });
    await screen.rest(60);
    assert.deepEqual([await asks(screen), await focused(screen)], [0, "删掉"]);
  } },
  { name: "an act that fails says why in the question and can be tried again", async run({ screen }) {
    await screen.run(stand, "danger" as const);
    await screen.click(await screen.at(ask));
    await screen.click(await screen.at(yes));
    await screen.run(() => { (window as unknown as Acts).acts.fail!(); });
    await screen.rest(60);
    assert.deepEqual([await screen.run(() => document.querySelector(".orbit-confirm .orbit-alert-bar")?.textContent), await screen.run(() => orbit.errors.splice(0))], ["操作未完成：offline。", ["offline"]]);
    await screen.click(await screen.at(yes));
    await screen.run(() => { (window as unknown as Acts).acts.end!(); });
    await screen.rest(60);
    assert.deepEqual([await asks(screen), await did(screen)], [0, ["deleted", "deleted"]]);
  } },
  { name: "asked from a popover it stands above it, and No leads back into the popover; what destroys nothing begins on the act", async run({ screen }) {
    await screen.run(stand, "main" as const);
    await screen.click(await screen.at(ask, 1));
    await screen.rest(40);
    await screen.key("Enter");
    await screen.rest(60);
    const top = await screen.run(() => { const { left, top, width, height } = document.querySelector(".orbit-confirm")!.getBoundingClientRect(); return document.elementFromPoint(left + width / 2, top + height / 2)!.closest(".orbit-confirm") !== null; });
    assert.deepEqual([await asks(screen), top, await focused(screen)], [1, true, "删除"]);
    await screen.key("Escape");
    await screen.rest(40);
    assert.deepEqual([await asks(screen), await screen.run(() => document.querySelectorAll(".orbit-popover").length), await focused(screen)], [0, 1, "里面的删除"]);
    await screen.key("Escape");
  } },
  { name: "destructive Cancel always shows its ring regardless of opener, while non-destructive main button stays quiet on pointer open and rings on keyboard open", async run({ screen }) {
    const ringState = () => screen.run(() => {
      const active = document.activeElement as HTMLElement | null;
      const cs = active ? getComputedStyle(active) : null;
      return {
        text: active?.textContent ?? "",
        ring: Boolean(cs && cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0),
      };
    });
    await screen.run(stand, "danger" as const);
    await screen.click(await screen.at(ask));
    await screen.rest(40);
    assert.deepEqual(await ringState(), { text: "取消", ring: true }, "destructive Cancel shows ring even when opened by pointer");
    await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual([await asks(screen), await did(screen)], [0, []]);

    await screen.run(() => { document.querySelector<HTMLElement>("#view button")!.focus(); });
    await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual(await ringState(), { text: "取消", ring: true }, "destructive Cancel shows ring when opened by keyboard");
    await screen.key("Escape");
    await screen.rest(40);

    await screen.run(() => { orbit.clear(); });
    await screen.run(stand, "main" as const);
    await screen.click(await screen.at(ask));
    await screen.rest(40);
    assert.deepEqual(await ringState(), { text: "删除", ring: false }, "non-destructive filled button needs no ring when opened by pointer");
    await screen.key("Shift");
    assert.deepEqual(await ringState(), { text: "删除", ring: true }, "first key lights non-destructive filled button");
    await screen.key("Escape");
    await screen.rest(40);

    await screen.run(() => { document.querySelector<HTMLElement>("#view button")!.focus(); });
    await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual(await ringState(), { text: "删除", ring: true }, "non-destructive filled button rings at once when opened by keyboard");
    await screen.key("Escape");
  } },
  { name: "a press in the very turn in which a reason to wait came does nothing, and while one question works Escape still closes another one in front of it", async run({ screen }) {
    const look = async () => { await screen.rest(40); return [await asks(screen), await did(screen)]; };
    await screen.run(() => {
      const acts: Acts["acts"] = { did: [], end: null, fail: null }, { createElement: e, Button, confirm, state } = orbit, wait = state(false), says = ["找不回来。", "For good."] as const;
      const first = confirm(() => ({ title: ["第一个？", "First?"], says, act: { label: ["删除", "Delete it"], blocked: wait.value ? ["先看一眼", "Look first"] : undefined, onPress: () => new Promise<void>(done => { acts.did.push("first"); acts.end = done; }) } }));
      const second = confirm({ title: ["第二个？", "Second?"], says, act: { label: ["删除", "Delete it"], onPress: () => { acts.did.push("second"); } } });
      orbit.stand("view", ground => {
        Object.assign(window, { acts, wait, second: () => { second({ at: document.body, event: new Event("click"), ground, life: ground.view }); } });
        return e(Button, { label: ["删掉", "Delete"], onPress: first });
      }, "padding: 40px");
    });
    await screen.click(await screen.at(ask));
    await screen.rest(40);
    await screen.run((yes: string) => { (window as unknown as Two).wait.value = true; document.querySelector<HTMLElement>(yes)!.click(); }, yes);
    assert.deepEqual(await look(), [1, []]);
    await screen.run(() => { (window as unknown as Two).wait.value = false; });
    await screen.rest(40);
    await screen.click(await screen.at(yes));
    await screen.run(() => { (window as unknown as Two).second(); });
    assert.deepEqual(await look(), [2, ["first"]]);
    await screen.key("Escape");
    assert.deepEqual(await look(), [1, ["first"]], "the one in front is closed");
    await screen.key("Escape");
    assert.deepEqual(await look(), [1, ["first"]], "the one that works stays");
    await screen.run(() => { (window as unknown as Acts).acts.end!(); });
    assert.deepEqual(await look(), [0, ["first"]]);
  } },
  { name: "a field marked first inside a confirmation gets the focus so typed text goes into it, even in a destructive question, while a plain danger question still starts on Cancel", async run({ screen }) {
    await screen.run(() => {
      const saved: string[] = [];
      Object.assign(window, { saved });
      const { createElement: e, Button, PlainField, Checkbox, confirm, state } = orbit;
      const mainName = state("AlphainO"), dangerPhrase = state(""), alsoCheck = state(false);
      const mainQ = confirm({ title: ["改名", "Rename"], says: ["输入新名字。", "Enter a new name."], tone: "main", also: e(PlainField, { label: ["名字", "Name"], value: mainName, first: true }), act: { label: ["保存", "Save"], onPress: () => { saved.push("main:" + mainName.peek()); } } });
      const dangerQ = confirm({ title: ["清空？", "Clear?"], says: ["输入确认词。", "Type the confirmation word."], tone: "danger", also: e(PlainField, { label: ["确认词", "Word"], value: dangerPhrase, first: true }), act: { label: ["清空", "Clear"], onPress: () => { saved.push("danger:" + dangerPhrase.peek()); } } });
      const checkQ = confirm({ title: ["删除？", "Delete?"], says: ["找不回来。", "For good."], tone: "danger", also: e(Checkbox, { label: ["连同子任务", "With subtasks"], checked: alsoCheck }), act: { label: ["删除", "Delete"], onPress: () => { saved.push("check"); } } });
      orbit.stand("view", () => [
        e(Button, { label: ["改名", "Rename"], onPress: mainQ }),
        e(Button, { label: ["清空", "Clear"], onPress: dangerQ }),
        e(Button, { label: ["删除", "Delete"], onPress: checkQ }),
      ], "padding:20px");
    });

    await screen.click(await screen.at("#view button", 0));
    await screen.rest(40);
    assert.equal(await screen.run(() => document.activeElement?.tagName), "INPUT");
    await screen.type("2");
    await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => [document.querySelector<HTMLInputElement>(".orbit-confirm input")?.value, (window as unknown as { saved: string[] }).saved.slice()]), ["AlphainO2", []]);
    await screen.click(await screen.at(yes));
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => (window as unknown as { saved: string[] }).saved.slice()), ["main:AlphainO2"]);

    await screen.click(await screen.at("#view button", 1));
    await screen.rest(40);
    assert.equal(await screen.run(() => document.activeElement?.tagName), "INPUT", "explicit [data-first] field must take focus in danger confirm");
    await screen.type("YES");
    await screen.rest(40);
    assert.equal(await screen.run(() => document.querySelector<HTMLInputElement>(".orbit-confirm input")?.value), "YES");
    await screen.click(await screen.at(no));
    await screen.rest(40);
    assert.equal(await asks(screen), 0);

    await screen.click(await screen.at("#view button", 2));
    await screen.rest(40);
    assert.equal(await focused(screen), "取消", "danger confirm without [data-first] still starts on Cancel");
    await screen.key("Escape");
  } },
  { name: "any dialog with a destructive act first starts on Cancel or on the dialog itself when no safe act exists, so Enter and Space delete nothing", async run({ screen }) {
    for (const key of ["Enter", " "] as const) {
      await screen.run(() => {
        orbit.clear();
        const deleted: string[] = [];
        Object.assign(window, { deleted });
        const { createElement: e, Button, ActionRow, openDialog } = orbit;
        orbit.stand("view", (ground, life) => [
          e(Button, { label: ["删除笔记", "Delete note"], onPress: () => {
            const layer = openDialog(ground, life, {
              key: "danger:with-cancel", title: ["删除笔记", "Delete note"], width: "small", start: {},
              draw: () => e(ActionRow, { label: ["删除", "Delete"] }, [
                e(Button, { label: ["删除", "Delete"], tone: "danger", onPress: () => { deleted.push("with-cancel"); } }),
                e(Button, { label: ["取消", "Cancel"], onPress: () => layer?.close("closed") }),
              ]),
            });
          } }),
          e(Button, { label: ["仅危险操作", "Only danger"], onPress: () => {
            openDialog(ground, life, {
              key: "danger:only", title: ["移除账号", "Remove account"], width: "small", start: {},
              draw: () => e(Button, { label: ["移除", "Remove"], tone: "danger", onPress: () => { deleted.push("only"); } }),
            });
          } }),
        ], "padding:20px");
      });

      await screen.click(await screen.at("#view button", 0));
      await screen.rest(60);
      assert.equal(await focused(screen), "取消", `dialog with Delete before Cancel starts on Cancel (${key})`);
      await screen.key(key);
      await screen.rest(60);
      assert.deepEqual(await screen.run(() => [document.querySelectorAll(".orbit-dialog").length, (window as unknown as { deleted: string[] }).deleted.slice()]), [0, []]);

      await screen.click(await screen.at("#view button", 1));
      await screen.rest(60);
      assert.equal(await screen.run(() => document.activeElement === document.querySelector(".orbit-layer[data-kind=dialog]")), true, `dialog with only a destructive act focuses the dialog itself (${key})`);
      await screen.key(key);
      await screen.rest(60);
      assert.deepEqual(await screen.run(() => [document.querySelectorAll(".orbit-dialog").length, (window as unknown as { deleted: string[] }).deleted.slice()]), [1, []]);
      await screen.key("Escape");
      await screen.rest(40);
    }
  } },
];

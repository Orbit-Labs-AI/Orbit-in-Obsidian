import assert from "node:assert/strict";
import { moves, remains } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;

/** A time after which a field stores by itself. */
const OWN_TIME = 4_321;
/** Lets this time pass only when the proof says so: a busy machine changes no order then. */
async function ownTime(screen: Screen, ms = OWN_TIME) {
  type Held = { pass(): void; end(): void };
  await screen.run((ms: number) => {
    const { setTimeout: start, clearTimeout: stop } = window, held = new Map<number, () => void>();
    let last = 0;
    window.setTimeout = ((run: () => void, after?: number) => { if (after !== ms) return start(run, after); held.set(last -= 1, run); return last; }) as typeof window.setTimeout;
    window.clearTimeout = ((one?: number) => { if (!held.delete(one!)) stop(one); }) as typeof window.clearTimeout;
    Object.assign(window, { ownTime: { pass() { for (const [one, run] of [...held]) { held.delete(one); run(); } }, end() { window.setTimeout = start; window.clearTimeout = stop; } } });
  }, ms);
  return {
    pass: async () => { await screen.run(() => { (window as unknown as { ownTime: Held }).ownTime.pass(); }); await screen.rest(40); },
    end: () => screen.run(() => { const own = window as unknown as { ownTime?: Held }; own.ownTime!.end(); delete own.ownTime; }),
  };
}

export const fields: readonly Proof[] = [
  { name: "plain field on rebind saves the first task only and shows the second one untouched", async run({ screen }) {
    type Check = { switchTask(): void; read(): { first: string; second: string; writes: string[] } };
    await screen.run(() => {
      const first = orbit.state("first"), second = orbit.state("second"), switched = orbit.state(false), writes: string[] = [];
      orbit.stand("rebind", () => {
        const value = switched.value ? second : first;
        return orbit.h(orbit.PlainField, { label: ["任务", "Task"], value, onCommit: text => {
          writes.push(value === first ? "first" : "second");
          value.value = text;
        } });
      }, "width:400px;padding:16px");
      Object.assign(window, { rebindCheck: { switchTask() { switched.value = true; }, read: () => ({ first: first.peek(), second: second.peek(), writes }) } });
    });
    await screen.click(await screen.at("#rebind input"));
    await screen.key("End");
    await screen.type("-typed");
    await screen.run(() => { (window as unknown as { rebindCheck: Check }).rebindCheck.switchTask(); });
    await screen.rest(100);
    const seen = await screen.run(() => ({ ...(window as unknown as { rebindCheck: Check }).rebindCheck.read(), shown: document.querySelector<HTMLInputElement>("#rebind input")!.value }));
    assert.deepEqual(seen, { first: "first-typed", second: "second", writes: ["first"], shown: "second" });
  } },
  { name: "a recovered list entry waits for Add even if opening and leaving the field would normally submit", async run({ screen }) {
    await screen.run(() => {
      const entry = orbit.state(""), writes: string[] = [];
      const keep = { read: () => ({ values: { value: "Handbook" }, since: { value: "" }, sent: {} }), write: () => true };
      Object.assign(window, { writes });
      orbit.stand("entries", () => orbit.h(orbit.SettingListEditor, {
        label: ["文件夹", "Folders"], items: [], entry, keep, onRemove: () => {},
        onAdd: async text => { writes.push(text); return true; },
      }), "width:350px;padding:16px");
    });
    await screen.rest();
    const values = () => screen.run(() => [(window as unknown as { writes: string[] }).writes, document.querySelector<HTMLInputElement>("#entries input")!.value]);
    await screen.click(await screen.at("#entries input"));
    await screen.key("Tab");
    await screen.rest();
    assert.deepEqual(await values(), [[], "Handbook"]);
    await screen.click(await screen.at("#entries .orbit-setting-list-editor-add button"));
    await screen.rest();
    assert.deepEqual(await values(), [["Handbook"], ""]);
  } },
  { name: "a secret waiting for the form action still needs confirmation after focus leaves its field", async run({ screen }) {
    await screen.run(() => {
      const value = orbit.state("");
      orbit.stand("account", () => orbit.h(orbit.Button, { label: ["账号", "Account"], onPress: orbit.popover({
        title: ["提供商", "Provider"], draw: () => [
          orbit.h(orbit.PlainField, { label: ["密钥", "Key"], first: true, kind: "secret", value }),
          orbit.h(orbit.Button, { label: ["连接", "Connect"], onPress() {} }),
        ],
      }) }), "padding:20px");
    });
    await screen.click(await screen.at("#account button"));
    await screen.rest();
    await screen.click(await screen.at(".orbit-popover input"));
    await screen.type("synthetic");
    const afterBlur = await screen.run(() => {
      const next = [...document.querySelectorAll<HTMLButtonElement>(".orbit-popover button")].find(button => button.textContent === "连接")!;
      next.focus();
      return [next === document.activeElement, document.querySelector<HTMLInputElement>(".orbit-popover input")?.value];
    });
    assert.deepEqual(afterBlur, [true, "synthetic"]);
    await screen.key("Escape");
    await screen.rest(60);
    assert.equal(await screen.run(() => document.querySelectorAll(".orbit-confirm").length), 1);
  } },
  { name: "Escape with an unrecoverable value asks once and a cancelled question keeps the original field untouched", async run({ screen }) {
    for (const kind of ["secret", "literal"] as const) {
      await screen.run((kind: "secret" | "literal") => {
        orbit.clear();
        const value = orbit.state(""), writes: string[] = [];
        Object.assign(window, { writes });
        orbit.stand("loss", () => orbit.h(orbit.Button, { label: ["改", "Edit"], onPress: orbit.popover({
          title: ["改", "Edit"], draw: () => orbit.h(orbit.PlainField, {
            label: ["值", "Value"], first: true, kind, value, keep: { read: () => null, write: () => false },
            onCommit: text => { writes.push(text); },
          }),
        }) }), "padding:16px");
      }, kind);
      await screen.click(await screen.at("#loss button"));
      await screen.rest();
      await screen.type("not stored");
      await screen.key("Escape");
      await screen.rest();
      assert.equal(await screen.run(() => document.querySelectorAll(".orbit-confirm").length), 1);
      await screen.key("Escape");
      await screen.rest();
      assert.equal(await screen.run(() => document.querySelector<HTMLInputElement>(".orbit-popover input")?.value), "not stored");
      await screen.key("Escape");
      await screen.rest();
      await screen.click(await screen.at(".orbit-confirm-foot button"));
      await screen.rest();
      assert.deepEqual(await screen.run(() => [document.querySelectorAll(".orbit-popover, .orbit-confirm").length, (window as unknown as { writes: string[] }).writes]), [0, []]);
    }
  } },
  { name: "plain field never keeps, quotes or restores a refused secret", async run({ screen }) {
    type Check = { close(): void; open(): void; read(): { kept: boolean; quoted: boolean; attempts: number } };
    await screen.run(() => {
      const value = orbit.state("");
      let held: unknown = null, kept = false, attempts = 0;
      const keep = { read: () => held, write: (_key: string, data: unknown) => {
        held = data;
        if (JSON.stringify(data)?.includes("synthetic-secret")) kept = true;
        return true;
      } };
      const open = () => orbit.stand("masked", () => orbit.h(orbit.PlainField, {
        label: ["密钥", "Key"], kind: "secret", value, keep,
        onCommit: async () => { attempts++; throw new Error("refused"); },
      }), "width:400px;padding:16px");
      const mount = open();
      Object.assign(window, { maskedCheck: { close: () => mount.end(), open: () => { open(); }, read: () => ({ kept, attempts, quoted: document.body.innerText.includes("synthetic-secret") }) } });
    });
    await screen.click(await screen.at("#masked input"));
    await screen.type("synthetic-secret");
    await screen.rest(500);
    await screen.key("Enter");
    await screen.rest(100);
    await screen.run(() => { (window as unknown as { maskedCheck: Check }).maskedCheck.close(); });
    await screen.rest(350);
    const seen = await screen.run(() => (window as unknown as { maskedCheck: Check }).maskedCheck.read());
    await screen.run(() => { (window as unknown as { maskedCheck: Check }).maskedCheck.open(); });
    await screen.rest(100);
    const restored = await screen.run(() => !!document.querySelector<HTMLInputElement>("#masked input")!.value);
    assert.deepEqual({ ...seen, restored }, { attempts: 1, kept: false, quoted: false, restored: false });
  } },
  { name: "plain field waits for Chinese composition to end before the timer saves", async run({ screen }) {
    await screen.run(() => {
      const value = orbit.state(""), writes: string[] = [];
      orbit.stand("composing", () => orbit.h(orbit.PlainField, {
        label: ["名称", "Name"], value, debounceMs: 135, onCommit: text => { writes.push(text); value.value = text; },
      }), "width:400px;padding:16px");
      Object.assign(window, { composingWrites: writes });
    });
    const writes = () => screen.run(() => (window as unknown as { composingWrites: string[] }).composingWrites);
    await screen.click(await screen.at("#composing input"));
    await screen.compose("zhong");
    await screen.rest(320);
    const during = await writes();
    await screen.type("中");
    await screen.rest(320);
    assert.deepEqual({ during, after: await writes() }, { during: [], after: ["中"] });
  } },
  { name: "switch toggles by pointer, label and keyboard, reverts with a toast on async failure, and keeps locked reason visible", async run({ screen }) {
    await screen.run(() => {
      const a = orbit.state(false), b = orbit.state(true), c = orbit.state(true), resets: number[] = [];
      Object.assign(window, { sw: { a, b, c, resets } });
      orbit.stand("sw", () => [
        orbit.h(orbit.Switch, {
          label: ["自动生成链接卡片", "Auto-generate link cards"],
          note: ["粘贴网页链接时生效。", "Applies when pasting a link."],
          scope: "device",
          on: a,
          onReset: () => { resets.push(1); a.value = false; },
        }),
        orbit.h(orbit.Switch, {
          label: ["启用决策模块", "Enable Decisions module"],
          on: b,
          onChange: () => new Promise<void>((_, fail) => { setTimeout(() => fail(new Error("disk full")), 180); }),
        }),
        orbit.h(orbit.Switch, {
          label: ["允许访客查看", "Allow guest viewing"],
          scope: "team",
          on: c,
          locked: ["林澈已为团队锁定此项。", "Locked for the team by Lin Che."],
        }),
      ], "width:360px;padding:16px");
    });
    await screen.rest(40);
    await screen.click(await screen.at("#sw .orbit-switch-label", 0));
    assert.equal(await screen.run(() => document.querySelectorAll("#sw [role=switch]")[0]!.getAttribute("aria-checked")), "true");
    await screen.run(() => { (document.querySelectorAll<HTMLElement>("#sw [role=switch]")[0]!).focus(); });
    await screen.key(" ");
    assert.equal(await screen.run(() => document.querySelectorAll("#sw [role=switch]")[0]!.getAttribute("aria-checked")), "false");
    await screen.key("Enter");
    assert.equal(await screen.run(() => document.querySelectorAll("#sw [role=switch]")[0]!.getAttribute("aria-checked")), "true");

    await screen.click(await screen.at("#sw [role=switch]", 1));
    await screen.click(await screen.at("#sw [role=switch]", 1));
    assert.equal(await screen.run(() => document.querySelectorAll("#sw [role=switch]")[1]!.getAttribute("aria-busy")), "true");
    await screen.rest(260);
    const afterFail = await screen.run(() => ({
      checked: document.querySelectorAll("#sw [role=switch]")[1]!.getAttribute("aria-checked"),
      busy: document.querySelectorAll("#sw [role=switch]")[1]!.getAttribute("aria-busy"),
      toast: document.querySelector(".orbit-toast-text")?.textContent ?? "",
      errors: orbit.errors.splice(0),
    }));
    assert.equal(afterFail.checked, "true");
    assert.equal(afterFail.busy, null);
    assert.match(afterFail.toast, /未能保存|Could not save/);
    assert.deepEqual(afterFail.errors, ["disk full"]);

    await screen.click(await screen.at("#sw [role=switch]", 2));
    await screen.run(() => { (document.querySelectorAll<HTMLElement>("#sw [role=switch]")[2]!).focus(); });
    await screen.key(" ");
    const locked = await screen.run(() => {
      const btn = document.querySelectorAll<HTMLElement>("#sw [role=switch]")[2]!;
      const desc = (btn.getAttribute("aria-describedby") ?? "").split(/\s+/).map(id => document.getElementById(id)?.textContent ?? "").join(" ");
      return { checked: btn.getAttribute("aria-checked"), disabled: btn.getAttribute("aria-disabled"), desc };
    });
    assert.deepEqual(locked, { checked: "true", disabled: "true", desc: "林澈已为团队锁定此项。" });
    await screen.run(() => { delete (window as unknown as { sw?: unknown }).sw; });
  } },
  { name: "checkbox handles mixed state, Shift+Click range signal, blocked guard, and a problem that collapses when ticked", async run({ screen }) {
    await screen.run(() => {
      const a = orbit.state(false), b = orbit.state(false), c = orbit.state(false), consent = orbit.state(false);
      const events: [boolean, boolean][] = [];
      Object.assign(window, { cb: { a, b, c, consent, events } });
      orbit.stand("cb", () => [
        orbit.h(orbit.Checkbox, { label: ["全选任务", "Select all"], checked: a, mixed: !a.value, onChange: (next, shift) => { events.push([next, shift]); } }),
        orbit.h(orbit.Checkbox, { label: ["同步到公共仓库", "Sync public"], checked: b, blocked: ["目录含私有笔记。", "Contains private notes."] }),
        orbit.h(orbit.Checkbox, { label: ["确认移除缓存", "Confirm remove"], checked: consent, problem: consent.value ? undefined : ["请先勾选确认。", "Tick to confirm."] }),
        orbit.h(orbit.Chip, { label: ["下方参照行", "Anchor below"] }),
      ], "width:360px;padding:16px");
    });
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => {
      const first = document.querySelector<HTMLInputElement>("#cb input")!;
      return [first.indeterminate, first.getAttribute("aria-checked")];
    }), [true, "mixed"]);

    const atFirst = await screen.at("#cb .orbit-checkbox-hit", 0);
    await screen.send("Input.dispatchMouseEvent", { type: "mousePressed", x: atFirst.x, y: atFirst.y, button: "left", clickCount: 1, modifiers: 8 });
    await screen.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: atFirst.x, y: atFirst.y, button: "left", clickCount: 1, modifiers: 8 });
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => (window as unknown as { cb: { events: [boolean, boolean][] } }).cb.events), [[true, true]]);

    await screen.click(await screen.at("#cb .orbit-checkbox-hit", 1));
    await screen.rest(30);
    assert.equal(await screen.run(() => document.querySelectorAll<HTMLInputElement>("#cb input")[1]!.checked), false);

    const beforeTop = await screen.run(() => Math.round(document.querySelector("#cb .orbit-chip")!.getBoundingClientRect().top));
    await screen.click(await screen.at("#cb .orbit-checkbox-hit", 2));
    await screen.rest(30);
    const after = await screen.run(() => ({
      top: Math.round(document.querySelector("#cb .orbit-chip")!.getBoundingClientRect().top),
      invalid: document.querySelectorAll<HTMLInputElement>("#cb input")[2]!.getAttribute("aria-invalid"),
      problem: document.querySelector("#cb .orbit-checkbox-problem")?.textContent ?? "",
    }));
    assert.deepEqual([after.invalid, after.problem], [null, ""]);
    assert.ok(after.top <= beforeTop - 10, "the problem line leaves with its problem");
    await screen.run(() => { delete (window as unknown as { cb?: unknown }).cb; });
  } },
  { name: "plain field aligns label, value, help and error, moves neighbors by the problem line, guards IME Escape, auto-masks secrets on blur, and never writes invalid values", async run({ screen }) {
    await screen.run(() => {
      const num = orbit.state("30"), secret = orbit.state("tok_12345"), slide = orbit.state("900"), locked = orbit.state("Attachments/orbit"), conflict = orbit.state("60");
      const solved = orbit.state(false);
      const commits: string[] = [];
      Object.assign(window, { pf: { num, secret, slide, locked, conflict, solved, commits } });
      orbit.stand("pf", () => [
        orbit.h(orbit.PlainField, { label: ["同步间隔", "Sync interval"], kind: "number", value: num, min: 10, max: 120, step: 5, unit: ["秒", "s"], onCommit: v => { commits.push(v); } }),
        orbit.h(orbit.Chip, { label: ["下方基线", "Anchor line"] }),
        orbit.h(orbit.PlainField, { label: ["令牌", "Token"], kind: "secret", value: secret, keychain: ["系统钥匙串", "OS keychain"] }),
        orbit.h(orbit.PlainField, { label: ["正文宽度", "Line width"], kind: "slider", value: slide, min: 700, max: 1400, step: 20, unit: ["px", "px"] }),
        orbit.h(orbit.PlainField, { label: ["锁定目录", "Locked path"], kind: "path", value: locked, locked: ["管理员已锁定。", "Locked by admin."] }),
        orbit.h(orbit.PlainField, {
          label: ["超时", "Timeout"], kind: "number", value: conflict,
          changed: solved.value ? undefined : { who: ["沈以宁", "Shen"], value: "90", keep: () => { solved.value = true; }, take: () => { conflict.value = "90"; solved.value = true; } },
        }),
      ], "width:420px;padding:16px");
    });
    await screen.rest(50);

    const beforeTop = await screen.run(() => Math.round(document.querySelector("#pf .orbit-chip")!.getBoundingClientRect().top));
    const numInput = "#pf .orbit-plain-field:nth-of-type(1) input";
    await screen.click(await screen.at(numInput));
    await screen.key("ArrowUp");
    assert.equal(await screen.run((s: string) => document.querySelector<HTMLInputElement>(s)!.value, numInput), "35");
    await screen.key("Escape");
    assert.equal(await screen.run((s: string) => document.querySelector<HTMLInputElement>(s)!.value, numInput), "30");

    await screen.compose("wu");
    await screen.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 229 });
    await screen.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", windowsVirtualKeyCode: 27 });
    await screen.compose("");

    await screen.run((s: string) => {
      const el = document.querySelector<HTMLInputElement>(s)!;
      el.value = "abc";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, numInput);
    await screen.key("Enter");
    await screen.rest(40);
    const afterBad = await screen.run((s: string) => ({
      top: Math.round(document.querySelector("#pf .orbit-chip")!.getBoundingClientRect().top),
      invalid: document.querySelector<HTMLInputElement>(s)!.getAttribute("aria-invalid"),
      problem: document.querySelector("#pf .orbit-field-frame-problem")?.textContent ?? "",
      commits: (window as unknown as { pf: { commits: string[] } }).pf.commits.slice(),
    }), numInput);
    assert.equal(afterBad.invalid, "true");
    assert.equal(afterBad.problem, "请输入有效数字。");
    assert.deepEqual(afterBad.commits, []);
    assert.ok(afterBad.top >= beforeTop + 10, "the problem line moves what follows down");

    await screen.run((s: string) => {
      const el = document.querySelector<HTMLInputElement>(s)!;
      el.value = "45";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, numInput);
    await screen.key("Enter");
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => (window as unknown as { pf: { commits: string[] } }).pf.commits), ["45"]);

    const secretInput = "#pf .orbit-plain-field[data-kind=secret] input";
    assert.equal(await screen.run((s: string) => document.querySelector<HTMLInputElement>(s)!.type, secretInput), "password");
    await screen.click(await screen.at("#pf .orbit-plain-field[data-kind=secret] button"));
    await screen.rest(20);
    assert.equal(await screen.run((s: string) => document.querySelector<HTMLInputElement>(s)!.type, secretInput), "text");
    await screen.click(await screen.at(numInput));
    await screen.rest(30);
    assert.equal(await screen.run((s: string) => document.querySelector<HTMLInputElement>(s)!.type, secretInput), "password");

    const sliderInfo = await screen.run(() => {
      const range = document.querySelector<HTMLInputElement>("#pf .orbit-plain-field-range")!;
      range.value = "1020";
      range.dispatchEvent(new Event("input", { bubbles: true }));
      return { valuetext: range.getAttribute("aria-valuetext"), num: (window as unknown as { pf: { slide: { value: string } } }).pf.slide.value };
    });
    assert.equal(sliderInfo.num, "1020");
    assert.equal(await screen.run(() => document.querySelector("#pf .orbit-plain-field-range")!.getAttribute("aria-valuetext")), "1020 px");

    const lockedState = await screen.run(() => {
      const el = document.querySelector<HTMLInputElement>("#pf .orbit-plain-field[data-kind=path] input")!;
      return [el.readOnly, el.getAttribute("aria-readonly")];
    });
    assert.deepEqual(lockedState, [true, "true"]);

    await screen.click(await screen.at("#pf .orbit-field-frame-changed-acts button", 1));
    await screen.rest(30);
    assert.equal(await screen.run(() => (window as unknown as { pf: { conflict: { value: string } } }).pf.conflict.value), "90");
    await screen.run(() => { delete (window as unknown as { pf?: unknown }).pf; });
  } },
  { name: "field frame aligns dialog, settings and table cell modes cleanly for rich-field consumers", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("frame-check", () => [
        orbit.h(orbit.Field, { label: ["任务标题", "Task title"], place: "dialog", note: ["支持 Markdown 与链接。", "Supports Markdown and links."] },
          orbit.createElement("div", { class: "orbit", tabIndex: 0, role: "textbox" }, "整理候鸟照片")),
        orbit.h(orbit.Field, { label: ["正文目录", "Notes folder"], place: "settings", problem: ["路径不能以斜杠开头。", "Path cannot start with a slash."] },
          orbit.createElement("div", { class: "orbit", tabIndex: 0, role: "textbox" }, "/Notes")),
        orbit.h(orbit.Field, { label: ["单元格标题", "Cell title"], place: "cell" },
          orbit.createElement("div", { class: "orbit", tabIndex: 0, role: "textbox" }, "24h")),
      ], "width:640px;padding:16px");
    });
    await screen.rest(40);
    const aligned = await screen.run(() => {
      const dialog = document.querySelector("#frame-check .orbit-field-frame[data-place=dialog]")!;
      const lefts = [".orbit-field-frame-label", ".orbit-field-frame-note", ".orbit-field-frame-control", ".orbit-field-frame-problem"]
        .map(s => Math.round(dialog.querySelector(s)!.getBoundingClientRect().left));
      const cellHeadHidden = dialog.ownerDocument.querySelector("#frame-check .orbit-field-frame[data-place=cell] .orbit-field-frame-head")!.hasAttribute("data-unseen");
      return { lefts: [...new Set(lefts)], cellHeadHidden };
    });
    assert.equal(aligned.lefts.length, 1);
    assert.equal(aligned.cellHeadHidden, true);
    await screen.run(() => {
      const longUrl = orbit.state("https://sync.orbit.test/api/v2/workspaces/migratory-birds-2026/attachments/long-path-segment");
      orbit.stand("long-pf", () => orbit.h(orbit.PlainField, { label: ["长地址", "Long URL"], kind: "url", icon: "globe", value: longUrl, clearable: true }), "width:320px");
    });
    await screen.rest(40);
    const fits = await screen.run(() => {
      const box = document.querySelector<HTMLElement>("#long-pf")!;
      const input = box.querySelector<HTMLInputElement>("input")!;
      return { boxOverflow: box.scrollWidth > box.clientWidth + 1, inputScrolls: input.scrollWidth > input.clientWidth };
    });
    assert.deepEqual(fits, { boxOverflow: false, inputScrolls: true });
  } },
  { name: "fields keep no empty line for a problem: the explanation stands under the field and gives way to the problem, which appears on leave or act rather than at every letter", async run({ screen }) {
    await screen.run(() => {
      const quietProblem = orbit.state<readonly [string, string] | undefined>(undefined), number = orbit.state("30"), text = orbit.state("");
      Object.assign(window, { quietFields: { quietProblem, number, text } });
      orbit.stand("quiet-fields", () => orbit.createElement("div", { style: "display:grid;gap:14px" },
        orbit.h(orbit.Field, { label: ["标题", "Title"], place: "dialog", note: ["字段下方的说明。", "Explanation under the field."], problem: quietProblem.value },
          orbit.createElement("div", { class: "orbit", tabIndex: 0, role: "textbox" }, "值")),
        orbit.h(orbit.Chip, { label: ["说明字段之后", "After explained field"] }),
        orbit.h(orbit.PlainField, { label: ["间隔", "Interval"], kind: "number", value: number, min: 10, max: 120, onCommit() {} }),
        orbit.h(orbit.Chip, { label: ["数字字段之后", "After number field"] }),
        orbit.h(orbit.TextField, { label: ["名称", "Name"], value: text, problem: text.value.includes("/") ? ["不能包含斜杠。", "No slash allowed."] : undefined }),
        orbit.h(orbit.Chip, { label: ["文字字段之后", "After text field"] }),
        orbit.h(orbit.Button, { label: ["保存", "Save"], blocked: ["请先修正内容。", "Fix the content first."], onPress() {} }),
      ), "width:520px;padding:16px");
    });
    await screen.rest(60);
    const marks = () => screen.run(() => {
      const box = document.querySelector("#quiet-fields")!;
      const frame = box.querySelector(".orbit-field-frame[data-place=dialog]")!;
      const control = frame.querySelector(".orbit-field-frame-control")!.getBoundingClientRect();
      const note = frame.querySelector(".orbit-field-frame-note");
      const numberFrame = box.querySelector(".orbit-plain-field")!;
      const textField = box.querySelector(".orbit-text-field")!;
      return {
        noteBelow: Boolean(note && Math.round(note.getBoundingClientRect().top) >= Math.round(control.bottom) - 1),
        problemBoxes: [
          frame.querySelector(".orbit-field-frame-problem")!.getBoundingClientRect().height,
          numberFrame.querySelector(".orbit-field-frame-problem")!.getBoundingClientRect().height,
          textField.querySelector(".orbit-text-field-problem")!.getBoundingClientRect().height,
        ].map(one => Math.round(one)),
        chips: [...box.querySelectorAll<HTMLElement>(".orbit-chip")].map(one => Math.round(one.getBoundingClientRect().top)),
      };
    });
    const rest = await marks();
    assert.equal(rest.noteBelow, true, "the explanation stands under its field");
    assert.ok(rest.problemBoxes.every(one => one < 2), "no empty line is kept for a problem: " + JSON.stringify(rest.problemBoxes));

    await screen.run(() => { (window as unknown as { quietFields: { quietProblem: { value: unknown } } }).quietFields.quietProblem.value = ["这里有错。", "Something is wrong."]; });
    await screen.rest(40);
    const wrong = await screen.run(() => {
      const box = document.querySelector("#quiet-fields")!, frame = box.querySelector(".orbit-field-frame[data-place=dialog]")!;
      const control = frame.querySelector(".orbit-field-frame-control")!.getBoundingClientRect(), problem = frame.querySelector(".orbit-field-frame-problem")!.getBoundingClientRect();
      const note = frame.querySelector(".orbit-field-frame-note");
      return {
        text: frame.querySelector(".orbit-field-frame-problem")!.textContent,
        noteShown: Boolean(note && note.getBoundingClientRect().height > 0),
        below: Math.round(problem.top) >= Math.round(control.bottom) - 1 && Math.round(problem.top) <= Math.round(control.bottom) + 8,
        role: frame.querySelector(".orbit-field-frame-problem")!.getAttribute("role"),
        chip: Math.round(box.querySelectorAll<HTMLElement>(".orbit-chip")[0]!.getBoundingClientRect().top),
      };
    });
    assert.deepEqual([wrong.text, wrong.noteShown, wrong.below, wrong.role], ["这里有错。", false, true, "status"]);
    assert.ok(Math.abs(wrong.chip - rest.chips[0]!) <= 1, "the problem takes the place of the explanation without moving what follows");

    const numInput = "#quiet-fields .orbit-plain-field input";
    await screen.click(await screen.at(numInput));
    await screen.key("End");
    await screen.key("Backspace");
    await screen.key("Backspace");
    await screen.type("5");
    await screen.rest(40);
    const typing = await screen.run((s: string) => {
      const box = document.querySelector("#quiet-fields")!;
      return {
        problem: box.querySelector(".orbit-plain-field .orbit-field-frame-problem")!.textContent,
        invalid: document.querySelector<HTMLInputElement>(s)!.getAttribute("aria-invalid"),
        chip: Math.round(box.querySelectorAll<HTMLElement>(".orbit-chip")[1]!.getBoundingClientRect().top),
      };
    }, numInput);
    assert.deepEqual([typing.problem, typing.invalid], ["", null], "no problem appears while typing");
    assert.ok(Math.abs(typing.chip - rest.chips[1]!) <= 1, "typing keeps what follows where it stands");

    await screen.key("Tab");
    await screen.rest(60);
    const left = await screen.run((s: string) => {
      const box = document.querySelector("#quiet-fields")!, input = document.querySelector<HTMLInputElement>(s)!;
      const problem = box.querySelector(".orbit-plain-field .orbit-field-frame-problem")!;
      const message = document.getElementById(input.getAttribute("aria-errormessage") ?? "");
      return {
        problem: problem.textContent, invalid: input.getAttribute("aria-invalid"), role: problem.getAttribute("role"),
        described: message === problem, chip: Math.round(box.querySelectorAll<HTMLElement>(".orbit-chip")[1]!.getBoundingClientRect().top),
      };
    }, numInput);
    assert.deepEqual([left.problem, left.invalid, left.role, left.described], ["不能小于 10。", "true", "status", true], "leaving the field shows the problem and names it for a screen reader");
    assert.ok(left.chip >= rest.chips[1]! + 10, "the problem line moves what follows down");

    await screen.click(await screen.at(numInput));
    await screen.key("End");
    await screen.type("0");
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => {
      const box = document.querySelector("#quiet-fields")!;
      return [box.querySelector(".orbit-plain-field .orbit-field-frame-problem")!.textContent, Math.round(box.querySelectorAll<HTMLElement>(".orbit-chip")[1]!.getBoundingClientRect().top)];
    }), ["", rest.chips[1]!], "a valid value clears the problem and brings what follows back");

    await screen.key("Backspace");
    await screen.rest(40);
    await screen.key("Enter");
    await screen.rest(40);
    const acted = await screen.run(() => {
      const box = document.querySelector("#quiet-fields")!;
      return { problem: box.querySelector(".orbit-plain-field .orbit-field-frame-problem")!.textContent, chip: Math.round(box.querySelectorAll<HTMLElement>(".orbit-chip")[1]!.getBoundingClientRect().top) };
    });
    assert.equal(acted.problem, "不能小于 10。", "pressing the act shows the problem without leaving the field");
    assert.ok(acted.chip >= rest.chips[1]! + 10);
    await screen.type("0");

    const textInput = "#quiet-fields .orbit-text-field input";
    await screen.click(await screen.at(textInput));
    await screen.type("ab/");
    await screen.rest(50);
    const textTyping = await screen.run((s: string) => {
      const box = document.querySelector("#quiet-fields")!;
      return {
        problem: box.querySelector(".orbit-text-field-problem")!.textContent,
        invalid: document.querySelector<HTMLInputElement>(s)!.getAttribute("aria-invalid"),
        chip: Math.round(box.querySelectorAll<HTMLElement>(".orbit-chip")[2]!.getBoundingClientRect().top),
      };
    }, textInput);
    assert.deepEqual([textTyping.problem, textTyping.invalid], ["", null], "a problem computed while typing waits");
    assert.equal(textTyping.chip, rest.chips[2]);

    await screen.key("Tab");
    await screen.rest(60);
    const textLeft = await screen.run((s: string) => {
      const box = document.querySelector("#quiet-fields")!, input = document.querySelector<HTMLInputElement>(s)!;
      const problem = box.querySelector(".orbit-text-field-problem")!;
      return {
        problem: problem.textContent, invalid: input.getAttribute("aria-invalid"), described: (input.getAttribute("aria-describedby") ?? "").split(/\s+/).includes(problem.id),
        chip: Math.round(box.querySelectorAll<HTMLElement>(".orbit-chip")[2]!.getBoundingClientRect().top),
      };
    }, textInput);
    assert.deepEqual([textLeft.problem, textLeft.invalid, textLeft.described], ["不能包含斜杠。", "true", true]);
    assert.ok(textLeft.chip >= rest.chips[2]! + 10);

    await screen.click(await screen.at(textInput));
    await screen.key("End");
    await screen.key("Backspace");
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => {
      const box = document.querySelector("#quiet-fields")!;
      return [box.querySelector(".orbit-text-field-problem")!.textContent, document.querySelector<HTMLInputElement>("#quiet-fields .orbit-text-field input")!.getAttribute("aria-invalid")];
    }), ["", null], "a fixed value clears the problem");
    await screen.type("/");
    await screen.rest(40);
    assert.equal(await screen.run(() => document.querySelector("#quiet-fields .orbit-text-field-problem")!.textContent), "", "the problem waits again while typing");
    await screen.key("Enter");
    await screen.rest(40);
    assert.equal(await screen.run(() => document.querySelector("#quiet-fields .orbit-text-field-problem")!.textContent), "不能包含斜杠。", "Enter shows the problem");

    const blocked = await screen.run(() => {
      const button = document.querySelector<HTMLButtonElement>("#quiet-fields .orbit-button[aria-disabled=true]")!;
      const why = document.getElementById(button.getAttribute("aria-describedby") ?? "");
      return [button.getAttribute("aria-disabled"), why?.textContent ?? "", why?.hidden];
    });
    assert.deepEqual(blocked, ["true", "请先修正内容。", true], "a blocked button still says why");
    await screen.run(() => { delete (window as unknown as { quietFields?: unknown }).quietFields; });
  } },
  { name: "a picker leads with available choices and skips refusals by pointer, keyboard and search", tags: ["ui.field-pickers"], async run({ screen }) {
    await screen.run(() => {
      const query = orbit.state("");
      orbit.stand("folders", () => orbit.h(orbit.PickerList, { spec: {
        label: ["文件夹", "Folder"], kind: "generic", workspace: "personal", wakeableOnly: false,
        query, showSearch: true, inline: false, multiple: true, selectedIds: () => [],
        options: [
          { id: "same", label: ["原处", "Here"], refused: ["已经在这里。", "Already here."] },
          { id: "", label: ["仓库根目录", "Vault root"] },
          { id: "reserved", label: ["保留", "Reserved"], refused: ["只读", "Read only"] },
          { id: "desk", label: ["桌面", "Desk"] },
        ],
        onSelect: option => { document.body.dataset.into = option.id; }, onClose: () => {},
      } }));
    });
    const rows = () => screen.run(() => [...document.querySelectorAll<HTMLElement>("#folders [role=option]")].map(row => row.dataset.opt));
    const active = () => screen.run(() => {
      const input = document.querySelector("#folders input")!;
      return document.getElementById(input.getAttribute("aria-activedescendant") ?? "")?.dataset.opt ?? null;
    });
    assert.deepEqual(await rows(), ["", "desk", "same", "reserved"]);
    await screen.click(await screen.at("#folders input"));
    assert.equal(await active(), "");
    await screen.key("Enter");
    assert.equal(await screen.run(() => document.body.dataset.into), "");
    await screen.key("ArrowUp");
    await screen.move(await screen.at('#folders [data-opt="same"]'));
    assert.equal(await active(), "desk");
    await screen.key("Enter");
    assert.equal(await screen.run(() => document.body.dataset.into), "desk");
    await screen.type("Reserved");
    assert.deepEqual(await rows(), ["reserved"]);
    assert.equal(await active(), null);
    await screen.key("Enter");
    assert.equal(await screen.run(() => document.body.dataset.into), "desk");
  } },
  { name: "picker searches hundreds of entries by Chinese, pinyin and typo, shows away in team, hides colleagues alone, refuses loops, creates missing tags, and keeps Space out of inline completion", async run({ screen }) {
    await screen.run(() => {
      const many = [
        { id: "me", label: ["沈以宁", "Shen Yining"] as const, person: { name: "沈以宁", kind: "me" as const }, keywords: ["syn"] },
        { id: "zhou", label: ["周牧远", "Zhou Muyuan"] as const, person: { name: "周牧远", kind: "person" as const, away: ["本周休假", "Away this week"] as const } },
        { id: "marta", label: ["Marta Okafor", "Marta Okafor"] as const, person: { name: "Marta Okafor", kind: "person" as const } },
        { id: "alpha", label: ["AlphainO", "AlphainO"] as const, person: { name: "AlphainO", kind: "agent" as const, status: "ready" as const } },
        { id: "lin-bot", label: ["检索助手", "Researcher"] as const, person: { name: "检索助手", kind: "agent" as const, behalf: "林澈", status: "ready" as const } },
        { id: "bad-bot", label: ["未配置助手", "Unresolved bot"] as const, person: { name: "未配置助手", kind: "agent" as const, unresolved: true, status: "off" as const } },
        { id: "loop", label: ["循环项", "Loop item"] as const, refused: ["会造成循环。", "Would create a loop."] as const },
        { id: "pei", label: ["林珮瑜", "Lin Peiyu"] as const, person: { name: "林珮瑜", kind: "person" as const } },
        { id: "wu", label: ["吳叡人", "Wu Ruiren"] as const, person: { name: "吳叡人", kind: "person" as const } },
        { id: "yun", label: ["贠娟", "Yun Juan"] as const, person: { name: "贠娟", kind: "person" as const } },
        ...Array.from({ length: 420 }, (_, i) => ({ id: `n-${i}`, label: [`观测记录 ${i}`, `Observation ${i}`] as const })),
      ];
      const one = orbit.state(""), soloVal = orbit.state("me"), aloneVal = orbit.state(""), multi = orbit.state<readonly string[]>(["birds"]), inlineVal = orbit.state(""), inlineQ = orbit.state("");
      const tags = [{ id: "birds", label: ["候鸟", "Birds"] as const }, { id: "sync", label: ["同步", "Sync"] as const }];
      const inlinePicked: string[] = [];
      Object.assign(window, { pk: { one, multi, inlineVal, inlineQ, inlinePicked } });
      orbit.stand("pk", () => [
        orbit.h(orbit.PersonMark, { name: "我", kind: "me", seal: true }),
        orbit.h(orbit.PersonMark, { name: "舟", kind: "agent", seal: true }),
        orbit.h(orbit.Picker, { label: ["负责人", "Assignee"], kind: "people", workspace: "team", options: many, value: one, searchable: true }),
        orbit.h(orbit.Picker, { label: ["个人执行者", "Personal runner"], kind: "people", workspace: "personal", options: many, value: soloVal }),
        orbit.h(orbit.Picker, { label: ["团队专属", "Team only"], kind: "people", workspace: "personal", omitWhenAlone: true, options: many, value: aloneVal }),
        orbit.h(orbit.Picker, { label: ["标签", "Tags"], kind: "tags", multiple: true, options: tags, selected: multi, searchable: true, onCreate: q => ({ id: `new-${q}`, label: [q, q] as const }) }),
        orbit.h(orbit.Picker, { label: ["行内补全", "Inline"], kind: "people", workspace: "team", options: many.slice(0, 6), value: inlineVal, inline: true, inlineQuery: inlineQ, onPick: o => { inlinePicked.push(o.id); } }),
      ], "width:420px;padding:16px");
    });
    await screen.rest(50);

    assert.equal(await screen.run(() => document.querySelectorAll("#pk .orbit-picker").length), 3);
    assert.ok(await screen.run(() => {
      const self = document.querySelector('#pk .orbit-person-mark[data-kind="me"]')!;
      const agent = document.querySelector('#pk .orbit-person-mark[data-kind="agent"]')!;
      const name = getComputedStyle(agent.querySelector(".orbit-person-mark-name")!);
      return self.querySelector(".orbit-person-mark-name[data-unseen]")?.textContent === "我"
        && !agent.querySelector(".orbit-person-mark-name[data-unseen]")
        && name.color === getComputedStyle(document.querySelector("#pk .orbit-picker")!).color
        && name.color !== getComputedStyle(agent.querySelector(".orbit-person-mark-orbit")!).color
        && getComputedStyle(document.querySelector("#pk .orbit-picker-list-title")!).unicodeBidi === "plaintext";
    }), "only the agent sign is coloured and names keep their own direction");

    await screen.click(await screen.at("#pk .orbit-picker-trigger", 0));
    await screen.rest(60);
    const virtualCount = await screen.run(() => document.querySelectorAll(".orbit-layer .orbit-picker-list-option").length);
    assert.ok(virtualCount > 5 && virtualCount < 40, `expected virtualized rows, got ${virtualCount}`);

    await screen.key("ArrowUp");
    await screen.rest(50);
    const wrapped = await screen.run(() => {
      const input = document.querySelector<HTMLInputElement>(".orbit-layer .orbit-picker-list-search")!;
      const activeId = input.getAttribute("aria-activedescendant");
      const activeEl = activeId ? document.getElementById(activeId) : null;
      const box = document.querySelector<HTMLElement>(".orbit-layer .orbit-picker-list-listbox")!;
      return { mounted: Boolean(activeEl), scrolled: box.scrollTop > 200 };
    });
    assert.deepEqual(wrapped, { mounted: true, scrolled: true });

    await screen.type("linpeiyu");
    await screen.rest(40);
    assert.match(await screen.run(() => document.querySelector(".orbit-layer .orbit-picker-list-option")?.textContent ?? ""), /林珮瑜/);
    assert.equal(await screen.run(() => document.querySelector<HTMLElement>(".orbit-layer .orbit-picker-list-listbox")!.scrollTop), 0);
    await screen.key("Escape");
    await screen.rest(40);

    await screen.type("wurui");
    await screen.rest(40);
    assert.match(await screen.run(() => document.querySelector(".orbit-layer .orbit-picker-list-option")?.textContent ?? ""), /吳叡人/);
    await screen.key("Escape");
    await screen.rest(40);

    await screen.type("yunjuan");
    await screen.rest(40);
    assert.match(await screen.run(() => document.querySelector(".orbit-layer .orbit-picker-list-option")?.textContent ?? ""), /贠娟/);
    await screen.key("Escape");
    await screen.rest(40);

    await screen.type("zmy");
    await screen.rest(40);
    assert.match(await screen.run(() => document.querySelector(".orbit-layer .orbit-picker-list-option")?.textContent ?? ""), /周牧远.*本周休假/);

    await screen.key("Escape");
    await screen.rest(40);
    assert.equal(await screen.run(() => Boolean(document.querySelector(".orbit-layer"))), true);
    assert.equal(await screen.run(() => document.querySelector<HTMLInputElement>(".orbit-layer .orbit-picker-list-search")!.value), "");

    await screen.type("mrata");
    await screen.rest(40);
    assert.match(await screen.run(() => document.querySelector(".orbit-layer .orbit-picker-list-option")?.textContent ?? ""), /Marta Okafor/);
    await screen.key("Enter");
    await screen.rest(60);
    assert.equal(await screen.run(() => (window as unknown as { pk: { one: { value: string } } }).pk.one.value), "marta");

    await screen.click(await screen.at("#pk .orbit-picker-trigger", 0));
    await screen.rest(50);
    await screen.type("未配置");
    await screen.rest(40);
    await screen.key("Enter");
    await screen.rest(40);
    assert.equal(await screen.run(() => (window as unknown as { pk: { one: { value: string } } }).pk.one.value), "marta");
    await screen.key("Escape");
    await screen.key("Escape");
    await screen.rest(80);

    await screen.click(await screen.at("#pk .orbit-picker-trigger", 1));
    await screen.rest(50);
    const personalNames = await screen.run(() => [...document.querySelectorAll(".orbit-layer .orbit-picker-list-option")].map(el => el.textContent));
    assert.ok(personalNames.some(t => t?.includes("沈以宁")));
    assert.ok(personalNames.some(t => t?.includes("AlphainO")));
    assert.ok(!personalNames.some(t => t?.includes("周牧远") || t?.includes("Marta") || t?.includes("检索助手")));
    await screen.key("Escape");
    await screen.rest(80);

    await screen.click(await screen.at("#pk .orbit-picker-add"));
    await screen.rest(50);
    await screen.type("湿地");
    await screen.rest(40);
    await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => (window as unknown as { pk: { multi: { value: string[] } } }).pk.multi.value), ["birds", "new-湿地"]);
    await screen.key("Backspace");
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => (window as unknown as { pk: { multi: { value: string[] } } }).pk.multi.value), ["birds"]);
    await screen.key("Escape");
    await screen.rest(80);

    await screen.run(() => { document.querySelector<HTMLElement>("#pk .orbit-picker-inline-wrap .orbit-picker-list-listbox")!.focus(); });
    await screen.key(" ");
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => (window as unknown as { pk: { inlinePicked: string[] } }).pk.inlinePicked), []);
    await screen.key("ArrowDown");
    await screen.key("Tab");
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => (window as unknown as { pk: { inlinePicked: string[] } }).pk.inlinePicked), ["zhou"]);
    await screen.run(() => { delete (window as unknown as { pk?: unknown }).pk; });
  } },
  { name: "date field parses natural language without committing mid-phrase, shows one month with Chinese holidays/workdays and cues, supports keyboard grid + repeat, and preserves saved value on Escape", async run({ screen }) {
    await screen.run(() => {
      const due = orbit.state("2026-10-08"), time = orbit.state("09:00"), rep = orbit.state("weekly"), simple = orbit.state("2026-10-08");
      Object.assign(window, { df: { due, time, rep, simple } });
      orbit.stand("df", () => [
        orbit.h(orbit.DateField, {
          label: ["截止日期", "Due date"],
          value: simple,
          today: "2026-10-05",
          cues: [{ day: "2026-10-12", label: ["前置：申请底图", "Prerequisite: Map"] }],
        }),
        orbit.h(orbit.DateField, {
          label: ["例会提醒", "Meeting reminder"],
          value: due,
          time,
          repeat: rep,
          today: "2026-10-05",
        }),
      ], "width:360px;padding:12px");
    });
    await screen.rest(50);

    await screen.click(await screen.at("#df .orbit-date-field-trigger", 0));
    await screen.rest(60);
    const slipStats = await screen.run(() => ({
      grids: document.querySelectorAll(".orbit-layer [role=grid]").length,
      holiday: document.querySelector(".orbit-layer [data-day='2026-10-01']")?.hasAttribute("data-holiday"),
      workday: document.querySelector(".orbit-layer [data-day='2026-10-10']")?.hasAttribute("data-workday"),
      cued: document.querySelector(".orbit-layer [data-day='2026-10-12']")?.hasAttribute("data-cued"),
      mono: getComputedStyle(document.querySelector(".orbit-layer [data-day='2026-10-08']")!).fontFamily,
      noScroll: document.querySelector<HTMLElement>(".orbit-layer")!.scrollWidth <= document.querySelector<HTMLElement>(".orbit-layer")!.clientWidth + 1,
    }));
    assert.deepEqual([slipStats.grids, slipStats.holiday, slipStats.workday, slipStats.cued, slipStats.noScroll], [1, true, true, true, true]);

    await screen.type("不是日期");
    await screen.rest(40);
    assert.equal(await screen.run(() => (window as unknown as { df: { simple: { value: string } } }).df.simple.value), "2026-10-08");
    assert.match(await screen.run(() => document.querySelector(".orbit-layer .orbit-date-field-slip-preview")?.textContent ?? ""), /无法识别/);

    await screen.key("Escape");
    await screen.rest(40);
    assert.equal(await screen.run(() => Boolean(document.querySelector(".orbit-layer"))), true);
    assert.equal(await screen.run(() => document.querySelector<HTMLInputElement>(".orbit-layer .orbit-date-field-slip-phrase")!.value), "");

    await screen.type("next fri");
    await screen.rest(40);
    assert.equal(await screen.run(() => (window as unknown as { df: { simple: { value: string } } }).df.simple.value), "2026-10-08");
    assert.match(await screen.run(() => document.querySelector(".orbit-layer .orbit-date-field-slip-preview-date")?.textContent ?? ""), /10月16日/);
    await screen.key("Enter");
    await screen.rest(60);
    assert.equal(await screen.run(() => (window as unknown as { df: { simple: { value: string } } }).df.simple.value), "2026-10-16");

    await screen.click(await screen.at("#df .orbit-date-field-trigger", 0));
    await screen.rest(50);
    await screen.key("ArrowDown");
    await screen.rest(30);
    await screen.key("ArrowRight");
    await screen.rest(30);
    await screen.key("Escape");
    await screen.rest(80);
    assert.equal(await screen.run(() => (window as unknown as { df: { simple: { value: string } } }).df.simple.value), "2026-10-16");

    await screen.click(await screen.at("#df .orbit-date-field-trigger", 1));
    await screen.rest(60);
    await screen.click(await screen.at(".orbit-layer [data-day='2026-10-14']"));
    await screen.rest(30);
    assert.equal(await screen.run(() => Boolean(document.querySelector(".orbit-layer"))), true);
    assert.equal(await screen.run(() => (window as unknown as { df: { due: { value: string } } }).df.due.value), "2026-10-08");
    await screen.click(await screen.at(".orbit-layer .orbit-date-field-slip-rep-btn", 6));
    await screen.rest(30);
    await screen.click(await screen.at(".orbit-layer .orbit-date-field-slip-foot [data-tone=main]"));
    await screen.rest(60);
    assert.deepEqual(await screen.run(() => {
      const df = (window as unknown as { df: { due: { value: string }; rep: { value: string } } }).df;
      return [df.due.value, df.rep.value];
    }), ["2026-10-14", "every 2 weeks"]);
    await screen.run(() => { delete (window as unknown as { df?: unknown }).df; });
  } },
  { name: "scrolling a date slip on touch leaves repeat buttons clear of the sticky footer", async run({ screen }) {
    await screen.size(1100, 800, true);
    await screen.run(() => {
      const simple = orbit.state("2026-10-08"), due = orbit.state("2026-10-08"), time = orbit.state("09:00"), rep = orbit.state("weekly");
      Object.assign(window, { dfTouch: { due, rep } });
      orbit.stand("df-touch", () => [
        orbit.h(orbit.DateField, { label: ["截止日期", "Due date"], value: simple, today: "2026-10-05" }),
        orbit.h(orbit.DateField, { label: ["例会提醒", "Meeting reminder"], value: due, time, repeat: rep, today: "2026-10-05" }),
      ], "width:360px;padding:12px");
    });
    await screen.rest(50);
    await screen.click(await screen.at("#df-touch .orbit-date-field-trigger", 1));
    await screen.rest(60);
    await screen.click(await screen.at(".orbit-layer [data-day='2026-10-14']"));
    await screen.rest(30);
    const spot = await screen.at(".orbit-layer .orbit-date-field-slip-rep-btn", 6);
    const clear = await screen.run((spot: { x: number; y: number }) => {
      const button = document.querySelectorAll<HTMLElement>(".orbit-layer .orbit-date-field-slip-rep-btn")[6]!;
      const hit = document.elementFromPoint(spot.x, spot.y);
      return hit === button || button.contains(hit);
    }, spot);
    assert.equal(clear, true, "repeat option scrolled into view is not covered by the sticky footer");
    await screen.click(spot);
    await screen.rest(30);
    await screen.click(await screen.at(".orbit-layer .orbit-date-field-slip-foot [data-tone=main]"));
    await screen.rest(60);
    assert.deepEqual(await screen.run(() => {
      const df = (window as unknown as { dfTouch: { due: { value: string }; rep: { value: string } } }).dfTouch;
      return [df.due.value, df.rep.value];
    }), ["2026-10-14", "every 2 weeks"]);
    await screen.run(() => { delete (window as unknown as { dfTouch?: unknown }).dfTouch; });
  } },
  { name: "switch and checkbox leave nothing behind after fifty mounts and respect reduced motion", async run({ screen }) {
    const left = await remains(screen, async () => {
      await screen.run(() => {
        const s = orbit.state(false), c = orbit.state(true);
        orbit.stand("cycle", () => [
          orbit.h(orbit.Switch, { label: ["开关", "Switch"], on: s, locked: ["已锁定", "Locked"] }),
          orbit.h(orbit.Checkbox, { label: ["选项", "Option"], checked: c, blocked: ["不可用", "Disabled"] }),
        ]);
        orbit.clear();
      });
    }, 50);
    assert.deepEqual(left, []);
    const animated = await moves(screen, async () => {
      await screen.run(() => {
        const s = orbit.state(false);
        orbit.stand("quiet", () => orbit.h(orbit.Switch, { label: ["开关", "Switch"], on: s }));
      });
      await screen.click(await screen.at("#quiet [role=switch]"));
      await screen.rest(30);
    });
    assert.deepEqual(animated, []);
  } },
  { name: "fields work inside a popout window: PlainField typing, Picker pinyin search and DateField natural language", async run({ screen, popout }) {
    const other = await popout();
    await screen.run(() => {
      const doc = (window as unknown as { other: Window }).other.document;
      const txt = orbit.state("30"), who = orbit.state(""), due = orbit.state("2026-10-05");
      const people = [
        { id: "zhou", label: ["周牧远", "Zhou Muyuan"] as const, person: { name: "周牧远", kind: "person" as const } },
        { id: "pei", label: ["林珮瑜", "Lin Peiyu"] as const, person: { name: "林珮瑜", kind: "person" as const } },
      ];
      Object.assign(window, { popFields: { txt, who, due } });
      orbit.stand("pop-fields", () => [
        orbit.h(orbit.PlainField, { label: ["同步间隔", "Sync interval"], kind: "number", value: txt }),
        orbit.h(orbit.Picker, { label: ["负责人", "Assignee"], kind: "people", workspace: "team", options: people, value: who, searchable: true }),
        orbit.h(orbit.DateField, { label: ["截止日期", "Due date"], value: due, today: "2026-10-05" }),
      ], "width:380px;padding:16px", doc);
    });
    await other.rest(80);
    await other.click(await other.at("#pop-fields .orbit-plain-field input"));
    await other.type("5");
    await other.key("Escape");
    await other.rest(40);
    assert.equal(await other.run(() => document.querySelector<HTMLInputElement>("#pop-fields .orbit-plain-field input")!.value), "30");

    await other.click(await other.at("#pop-fields .orbit-picker-trigger"));
    await other.rest(60);
    assert.equal(await other.run(() => document.querySelectorAll(".orbit-layer .orbit-picker-list").length), 1);
    await other.type("linpeiyu");
    await other.rest(40);
    await other.key("Enter");
    await other.rest(60);
    assert.equal(await screen.run(() => (window as unknown as { popFields: { who: { value: string } } }).popFields.who.value), "pei");

    await other.click(await other.at("#pop-fields .orbit-date-field-trigger"));
    await other.rest(60);
    await other.type("明天");
    await other.rest(40);
    await other.key("Enter");
    await other.rest(60);
    assert.equal(await screen.run(() => (window as unknown as { popFields: { due: { value: string } } }).popFields.due.value), "2026-10-06");
    assert.equal(await other.run(() => document.querySelectorAll(".orbit-layer").length), 0);
    await screen.run(() => { delete (window as unknown as { popFields?: unknown }).popFields; });
  } },
  { name: "plain field keeps Draft rules: debounce+Escape, foreign news while typing, retry after problem/rejection, flush on unmount, cell changed, copy fallback", async run({ screen }) {
    await screen.run(() => {
      const deb = orbit.state("30"), debSaved: string[] = [];
      const failVal = orbit.state("https://a"), failProb = orbit.state<readonly [string, string] | undefined>(undefined), failSaved: string[] = [];
      const foreignVal = orbit.state("alpha"), foreignSaved: string[] = [];
      const cellVal = orbit.state("30");
      const codeVal = orbit.state(".a{}");
      const pendVal = orbit.state("30"), pendSaved: string[] = [];
      const realWrite = navigator.clipboard.writeText;
      navigator.clipboard.writeText = () => Promise.reject(new Error("denied"));
      const pendMount = orbit.stand("pf-pend", () => orbit.h(orbit.PlainField, { label: ["间隔", "Interval"], value: pendVal, debounceMs: 400, onCommit: x => { pendSaved.push(x); } }), "width:360px");
      Object.assign(window, { pf1: { deb, debSaved, failVal, failProb, failSaved, foreignVal, foreignSaved, cellVal, pendVal, pendSaved, pendMount, realWrite } });
      orbit.stand("pf1", () => [
        orbit.h(orbit.PlainField, { label: ["防抖间隔", "Debounced"], kind: "number", value: deb, min: 5, max: 600, debounceMs: 120, onCommit: x => { debSaved.push(x); } }),
        orbit.h(orbit.PlainField, { label: ["地址", "URL"], kind: "url", value: failVal, problem: failProb.value, onCommit: x => { failSaved.push(x); failProb.value = ["保存失败，请重试。", "Not saved; try again."]; } }),
        orbit.h(orbit.PlainField, { label: ["路径", "Path"], value: foreignVal, onCommit: x => { foreignSaved.push(x); } }),
        orbit.h(orbit.PlainField, { label: ["单元", "Cell"], value: cellVal, place: "cell", changed: { value: "90", keep() {}, take() { cellVal.value = "90"; } } }),
        orbit.h(orbit.PlainField, { label: ["样式", "CSS"], kind: "code", value: codeVal }),
      ], "width:420px;padding:16px");
    });
    await screen.rest(40);

    const debounce = await ownTime(screen, 120);
    try {
      await screen.click(await screen.at("#pf1 .orbit-plain-field:nth-of-type(1) input"));
      await screen.key("End");
      await screen.key("Backspace");
      await screen.key("Backspace");
      await screen.type("45");
      assert.deepEqual(await screen.run(() => (window as unknown as { pf1: { debSaved: string[] } }).pf1.debSaved), []);
      await debounce.pass();
    } finally { await debounce.end(); }
    await screen.key("Escape");
    await screen.rest(60);
    await screen.run(() => { (document.activeElement as HTMLElement | null)?.blur(); });
    await screen.rest(60);
    assert.deepEqual(await screen.run(() => ({
      shown: document.querySelector<HTMLInputElement>("#pf1 .orbit-plain-field:nth-of-type(1) input")!.value,
      saved: (window as unknown as { pf1: { debSaved: string[] } }).pf1.debSaved.slice(),
    })), { shown: "45", saved: ["45"] });

    await screen.click(await screen.at("#pf1 .orbit-plain-field:nth-of-type(2) input"));
    await screen.key("End");
    await screen.type("b");
    await screen.key("Enter");
    await screen.rest(40);
    await screen.key("Enter");
    await screen.rest(40);
    await screen.type("c");
    await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => ({
      shown: document.querySelector<HTMLInputElement>("#pf1 .orbit-plain-field:nth-of-type(2) input")!.value,
      saved: (window as unknown as { pf1: { failSaved: string[] } }).pf1.failSaved.slice(),
    })), { shown: "https://abc", saved: ["https://ab", "https://ab", "https://abc"] });

    await screen.click(await screen.at("#pf1 .orbit-plain-field:nth-of-type(3) input"));
    await screen.key("End");
    await screen.type("-mine");
    await screen.run(() => { (window as unknown as { pf1: { foreignVal: { value: string } } }).pf1.foreignVal.value = "theirs"; });
    await screen.rest(50);
    const duringForeign = await screen.run(() => ({
      shown: document.querySelector<HTMLInputElement>("#pf1 .orbit-plain-field:nth-of-type(3) input")!.value,
      quote: document.querySelector("#pf1 .orbit-plain-field:nth-of-type(3) .orbit-field-frame-changed-quote")?.textContent ?? "",
    }));
    assert.deepEqual(duringForeign, { shown: "alpha-mine", quote: "theirs" });
    await screen.key("Escape");
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => ({
      shown: document.querySelector<HTMLInputElement>("#pf1 .orbit-plain-field:nth-of-type(3) input")!.value,
      bound: (window as unknown as { pf1: { foreignVal: { peek(): string } } }).pf1.foreignVal.peek(),
      saved: (window as unknown as { pf1: { foreignSaved: string[] } }).pf1.foreignSaved.slice(),
    })), { shown: "theirs", bound: "theirs", saved: [] });

    assert.match(await screen.run(() => document.querySelector("#pf1 .orbit-plain-field:nth-of-type(4) .orbit-field-frame-changed-quote")?.textContent ?? ""), /90/);

    await screen.click(await screen.at("#pf1 .orbit-plain-field[data-kind=code] button", 1));
    await screen.rest(80);
    assert.match(await screen.run(() => document.querySelector(".orbit-toast-text")?.textContent ?? ""), /Cmd\/Ctrl\+C|已选中/);

    await screen.click(await screen.at("#pf-pend input"));
    await screen.key("End");
    await screen.type("9");
    await screen.run(() => { (window as unknown as { pf1: { pendMount: { end(): void } } }).pf1.pendMount.end(); });
    await screen.rest(60);
    assert.deepEqual(await screen.run(() => (window as unknown as { pf1: { pendSaved: string[] } }).pf1.pendSaved.slice()), ["309"]);
    await screen.run(() => { navigator.clipboard.writeText = (window as unknown as { pf1: { realWrite: Clipboard["writeText"] } }).pf1.realWrite; delete (window as unknown as { pf1?: unknown }).pf1; });
  } },
  { name: "a field that is stored letter by letter can be emptied after its owner has drawn again while one typed", async run({ screen }) {
    await screen.run(() => {
      const value = orbit.state("");
      Object.assign(window, { bound: value });
      orbit.stand("field", () => orbit.h(orbit.PlainField, { label: ["搜索", "Search"], note: [`${value.value.length} 个字`, `${value.value.length} letters`], value }));
    });
    const text = () => (window as unknown as { bound: { value: string } }).bound.value;
    await screen.click(await screen.at("#field input"));
    await screen.type("ink");
    await screen.rest(40);
    assert.equal(await screen.run(text), "ink");
    for (let turn = 0; turn < 3; turn += 1) await screen.key("Backspace");
    await screen.rest(40);
    assert.equal(await screen.run(text), "");
  } },
  { name: "plain field stores what was typed during a save once that save has answered, or keeps it and says why", async run({ screen }) {
    type Bench = { stored: string[]; tried: string[]; answers: { ok(): void; no(): void }[]; mount: { end(): void } };
    const begin = (debounceMs = 0) => screen.run((debounceMs: number) => {
      orbit.clear();
      const value = orbit.state("alpha"), stored: string[] = [], tried: string[] = [], answers: Bench["answers"] = [];
      const onCommit = (text: string) => new Promise<void>((done, refuse) => {
        tried.push(text);
        answers.push({ ok() { stored.push(text); value.value = text; done(); }, no() { refuse(new Error("refused")); } });
      });
      const mount = orbit.stand("busy", () => [
        orbit.h(orbit.PlainField, { label: ["分支", "Branch"], value, debounceMs, onCommit }),
        orbit.h(orbit.Button, { label: ["别处", "Elsewhere"], onPress() {} }),
      ], "width:420px;padding:16px");
      Object.assign(window, { busy: { stored, tried, answers, mount } });
    }, debounceMs);
    const answer = async (how: "ok" | "no") => {
      await screen.run((how: "ok" | "no") => { (window as unknown as { busy: Bench }).busy.answers.shift()![how](); }, how);
      await screen.rest(40);
    };
    const seen = () => screen.run(() => {
      const { stored, tried, answers } = (window as unknown as { busy: Bench }).busy;
      return { shown: document.querySelector<HTMLInputElement>("#busy input")?.value, stored: [...stored], tried: [...tried], waiting: answers.length, problem: document.querySelector("#busy .orbit-field-frame-problem")?.textContent ?? "" };
    });
    const typeDuringSave = async () => {
      await screen.click(await screen.at("#busy input"));
      await screen.key("End");
      await screen.type("-one");
      await screen.key("Enter");
      await screen.type("-two");
    };

    await begin();
    await typeDuringSave();
    await screen.key("Tab");
    await answer("ok");
    await answer("ok");
    assert.deepEqual(await seen(), { shown: "alpha-one-two", stored: ["alpha-one", "alpha-one-two"], tried: ["alpha-one", "alpha-one-two"], waiting: 0, problem: "" }, "a slow save");

    await begin(60);
    await typeDuringSave();
    await screen.rest(120);
    await answer("ok");
    await answer("ok");
    assert.deepEqual((await seen()).stored, ["alpha-one", "alpha-one-two"], "a slow save of a field that stores by itself");

    await begin();
    await typeDuringSave();
    await screen.run(() => { (window as unknown as { busy: Bench }).busy.mount.end(); });
    await answer("ok");
    await answer("ok");
    assert.deepEqual((await seen()).stored, ["alpha-one", "alpha-one-two"], "a slow save whose field has gone");

    await begin();
    await typeDuringSave();
    await screen.key("Tab");
    await answer("no");
    assert.deepEqual((await seen()).tried, ["alpha-one", "alpha-one-two"], "the newer words get a try of their own");
    await answer("no");
    const refused = await seen();
    assert.deepEqual([refused.shown, refused.stored, refused.waiting], ["alpha-one-two", [], 0]);
    assert.match(refused.problem, /未能保存/);

    await begin();
    await screen.click(await screen.at("#busy input"));
    await screen.key("End");
    await screen.type("-one");
    await screen.key("Enter");
    await screen.key("Tab");
    await answer("no");
    assert.deepEqual((await seen()).tried, ["alpha-one"], "refused words are not sent again by themselves");

    const silence = await ownTime(screen, 10_000);
    try {
      await begin();
      await typeDuringSave();
      await screen.key("Tab");
      assert.equal((await seen()).problem, "");
      await silence.pass();
      const silent = await seen();
      assert.deepEqual([silent.shown, silent.stored, silent.waiting], ["alpha-one-two", [], 1]);
      assert.match(silent.problem, /没有回应/);
      await answer("ok");
      await answer("ok");
      assert.deepEqual(await seen(), { shown: "alpha-one-two", stored: ["alpha-one", "alpha-one-two"], tried: ["alpha-one", "alpha-one-two"], waiting: 0, problem: "" }, "an answer that comes after all");

      await begin();
      await typeDuringSave();
      await silence.pass();
      assert.match((await seen()).problem, /没有回应/);
      await screen.key("Escape");
      await screen.rest(40);
      const reverted = await seen();
      assert.deepEqual([reverted.shown, reverted.problem], ["alpha", ""], "nothing waits once he has given it up");
      await answer("no");
    } finally {
      await silence.end();
      await screen.run(() => { delete (window as unknown as { busy?: unknown }).busy; });
    }
  } },
  { name: "a plain field hands over what the person did to ask for each save, new every time; a slip that closes when it is done stays open under newer words", async run({ screen }) {
    type Held = { readonly events: Event[]; readonly saves: string[]; readonly answers: { ok(): void; no(): void }[]; readonly name: { peek(): string } };
    await screen.run(() => {
      const events: Event[] = [], saves: string[] = [], answers: Held["answers"] = [], name = orbit.state("Mac");
      orbit.stand("names", () => orbit.h(orbit.Button, { label: ["改名", "Rename"], onPress: from => {
        const value = orbit.state(name.peek());
        return orbit.popover({ title: ["新名字", "New name"], head: "heard", draw: close => orbit.h(orbit.PlainField, {
          label: ["新名字", "New name"], kind: "words", place: "slip", first: true, value, onDone: () => close(),
          onCommit: (text, event) => new Promise<void>((done, refuse) => { events.push(event!); saves.push(text); answers.push({ ok() { name.value = text; done(); }, no() { refuse(new Error("refused")); } }); }),
        }) })(from);
      } }), "padding:20px;height:400px");
      Object.assign(window, { names: { events, saves, answers, name } });
    });
    const slip = ".orbit-popover input";
    const open = async (text: string) => { await screen.click(await screen.at("#names button")); await screen.rest(40); await screen.type(text); };
    const answer = async (how: "ok" | "no") => { await screen.run((how: "ok" | "no") => { (window as unknown as { names: Held }).names.answers.shift()![how](); }, how); await screen.rest(320); };
    const seen = () => screen.run((slip: string) => {
      const { events, saves, answers, name } = (window as unknown as { names: Held }).names;
      return { shown: document.querySelector<HTMLInputElement>(slip)?.value ?? null, saves: saves.splice(0), waiting: answers.length, name: name.peek(), trusted: events.every(one => one.isTrusted), once: new Set(events).size === events.length, by: events.at(-1)?.type, said: document.querySelectorAll(".orbit-toast [data-note]").length };
    }, slip);
    const fine = { trusted: true, once: true, said: 0 };

    await open("one");
    await screen.key("Enter");
    await answer("no");
    assert.deepEqual(await seen(), { ...fine, shown: "one", saves: ["one"], waiting: 0, name: "Mac", by: "keydown" }, "refused, and still there");
    await screen.key("Enter");
    assert.deepEqual(await seen(), { ...fine, shown: "one", saves: ["one"], waiting: 1, name: "Mac", by: "keydown" }, "a new Enter asks anew");
    await answer("ok");
    assert.deepEqual(await seen(), { ...fine, shown: null, saves: [], waiting: 0, name: "one", by: "keydown" }, "stored, and the slip has closed");

    await open("two");
    await screen.key("Enter");
    await screen.key("End");
    await screen.type(" more");
    await answer("ok");
    assert.deepEqual(await seen(), { ...fine, shown: "two more", saves: ["two"], waiting: 0, name: "two", by: "keydown" }, "newer words stand there");
    await screen.click({ x: 600, y: 380 });
    await answer("ok");
    const { by, ...left } = await seen();
    assert.deepEqual(left, { ...fine, shown: null, saves: ["two more"], waiting: 0, name: "two more" }, "a press outside stores them");
    assert.ok(by === "focusout" || by === "input", by);

    await open("three");
    await screen.key("Enter");
    await screen.key("End");
    await screen.type("!");
    await screen.click({ x: 600, y: 380 });
    await answer("ok");
    await answer("ok");
    const { by: last, ...gone } = await seen();
    assert.deepEqual(gone, { ...fine, shown: null, saves: ["three", "three!"], waiting: 0, name: "three!" }, "closed while a save was on its way");
    assert.ok(last === "focusout" || last === "input", last);
    await screen.run(() => { delete (window as unknown as { names?: unknown }).names; });
  } },
  { name: "a plain field that is closed and opened while a save is on its way goes on with it, and says in the corner what could not be stored", async run({ screen }) {
    type Bench = { tried: string[]; value: { value: string }; answers: { ok(news?: boolean): void; no(): void }[] };
    const begin = (list = false) => screen.run((list: boolean) => {
      orbit.clear();
      const value = orbit.state(list ? "" : "alpha"), tried: string[] = [], answers: Bench["answers"] = [], items = orbit.state<readonly string[]>([]);
      const send = (text: string) => new Promise<void>((done, refuse) => { tried.push(text); answers.push({ ok(news = true) { if (list) items.value = [...items.value, text]; else if (news) value.value = text; done(); }, no() { refuse(new Error("refused")); } }); });
      const draw = () => list
        ? orbit.h(orbit.SettingListEditor, { label: ["不看的文件夹", "Folders left out"], entry: value, items: items.value, onAdd: (text: string) => send(text).then(() => true, () => false), onRemove() {} })
        : orbit.h(orbit.PlainField, { label: ["分支", "Branch"], value, first: true, onCommit: send });
      orbit.stand("again", () => [orbit.h(orbit.Button, { label: ["改", "Change"], onPress: orbit.popover({ title: ["分支", "Branch"], draw }) }), orbit.h(orbit.Button, { label: ["别处", "Elsewhere"], onPress() {} })], "width:420px;padding:16px");
      Object.assign(window, { again: { tried, value, answers } });
    }, list);
    const input = ".orbit-layer .orbit-plain-field input";
    const open = async () => { await screen.click(await screen.at("#again button")); await screen.rest(300); assert.equal(await screen.run((input: string) => document.activeElement === document.querySelector(input), input), true, "one can type at once"); await screen.key("End"); };
    const close = async () => { await screen.click(await screen.at("#again button", 1)); await screen.rest(320); };
    const answer = async (how: "ok" | "unheard" | "no") => { await screen.run((how: string) => { const one = (window as unknown as { again: Bench }).again.answers.shift()!; if (how === "no") one.no(); else one.ok(how === "ok"); }, how); await screen.rest(40); };
    const news = (text: string) => screen.run((text: string) => { (window as unknown as { again: Bench }).again.value.value = text; }, text);
    const seen = () => screen.run((input: string) => {
      const { tried, value } = (window as unknown as { again: Bench }).again;
      return { tried: [...tried], value: value.value, shown: document.querySelector<HTMLInputElement>(input)?.value ?? null, said: document.querySelector(".orbit-toast-text")?.textContent ?? "", problem: document.querySelector(".orbit-layer .orbit-field-frame-problem")?.textContent ?? "", asks: document.querySelector(".orbit-layer .orbit-field-frame-changed") !== null };
    }, input);

    await begin();
    await open();
    await screen.type("-one");
    await screen.key("Enter");
    await screen.type("-two");
    await close();
    await open();
    assert.deepEqual([(await seen()).shown, (await seen()).tried], ["alpha-one-two", ["alpha-one"]]);
    await screen.type("-new");
    await close();
    await answer("ok");
    await answer("ok");
    assert.deepEqual(await seen(), { tried: ["alpha-one", "alpha-one-two-new"], value: "alpha-one-two-new", shown: null, said: "", problem: "", asks: false });

    await begin();
    await open();
    await screen.type("-one");
    await screen.key("Enter");
    await screen.type("-two");
    await close();
    await news("alpha-one");
    await news("theirs");
    await answer("unheard");
    const other = await seen();
    assert.deepEqual([other.tried, other.value], [["alpha-one"], "theirs"], "nothing goes over the words of others");
    assert.match(other.said, /“分支”刚被别人改过，输入的“alpha-one-two”没有存下/);
    await open();
    const both = await seen();
    assert.deepEqual([both.shown, both.asks, both.said], ["alpha-one-two", true, ""], "he sees both and decides");

    for (const list of [false, true]) {
      await begin(list);
      await open();
      await screen.type("-one");
      await close();
      await answer("no");
      const text = list ? "-one" : "alpha-one", refused = await seen();
      assert.ok(refused.said.includes(`“${text}”还没有存下`), refused.said);
      await open();
      const again = await seen();
      assert.deepEqual([again.tried, again.shown, again.said], [[text], text, ""]);
      assert.match(again.problem, /未能保存/);
      await screen.key("Escape");
    }
  } },
  { name: "a plain field drawn for another value finishes the save of the one before, and never stores letters that an input method still composes", async run({ screen }) {
    type Bench = { tried: string[]; answers: (() => void)[]; first: { value: string }; second: { value: string }; other: { value: boolean }; mount: { end(): void } };
    const begin = (slow: boolean, debounceMs = 0) => screen.run((slow: boolean, debounceMs: number) => {
      orbit.clear();
      const first = orbit.state("one"), second = orbit.state("two"), other = orbit.state(false), tried: string[] = [], answers: Bench["answers"] = [];
      const mount = orbit.stand("whose", () => {
        const value = other.value ? second : first, name = other.value ? "second" : "first";
        const onCommit = (text: string) => { tried.push(`${name}: ${text}`); if (!slow) { value.value = text; return undefined; } return new Promise<void>(done => { answers.push(() => { value.value = text; done(); }); }); };
        return [orbit.h(orbit.PlainField, { label: ["任务", "Task"], value, debounceMs, onCommit }), orbit.h(orbit.Button, { label: ["别处", "Elsewhere"], onPress() {} })];
      }, "width:420px;padding:16px");
      Object.assign(window, { whose: { tried, answers, first, second, other, mount } });
    }, slow, debounceMs);
    const input = "#whose input";
    const edit = async () => { await screen.rest(40); await screen.click(await screen.at(input)); await screen.key("End"); await screen.type("-a"); };
    const turn = (to: boolean) => screen.run((to: boolean) => { (window as unknown as { whose: Bench }).whose.other.value = to; }, to);
    const answer = async () => { await screen.run(() => { (window as unknown as { whose: Bench }).whose.answers.shift()!(); }); await screen.rest(40); };
    const seen = () => screen.run((input: string) => { const { tried, first, second } = (window as unknown as { whose: Bench }).whose; return { tried: [...tried], first: first.value, second: second.value, shown: document.querySelector<HTMLInputElement>(input)?.value ?? null }; }, input);

    await begin(true);
    await edit();
    await screen.key("Enter");
    await screen.type("b");
    await turn(true);
    await screen.rest(40);
    await answer();
    await answer();
    assert.deepEqual(await seen(), { tried: ["first: one-a", "first: one-ab"], first: "one-ab", second: "two", shown: "two" });
    await turn(false);
    await screen.rest(40);
    assert.equal((await seen()).shown, "one-ab");

    for (const goes of ["the field", "its value"]) {
      await begin(false);
      await edit();
      await screen.compose("zhong");
      if (goes === "the field") await screen.run(() => { (window as unknown as { whose: Bench }).whose.mount.end(); }); else await turn(true);
      await screen.rest(60);
      const { tried, second } = await seen();
      assert.deepEqual([tried, second], [["first: one-a"], "two"], `${goes} goes while one composes`);
    }

    await begin(false);
    await edit();
    await screen.compose("zhong");
    await screen.click(await screen.at("#whose button"));
    await screen.rest(60);
    const left = await seen();
    assert.deepEqual(left.tried, [`first: ${left.shown}`], "a press elsewhere ends the composition, and what stands then is stored once");

    const time = await ownTime(screen);
    await begin(false, OWN_TIME);
    await edit();
    await screen.compose("zhong");
    await time.pass();
    assert.deepEqual((await seen()).tried, [], "a time that ran before rests while one composes");
    await screen.type("中");
    await time.pass();
    assert.deepEqual((await seen()).tried, ["first: one-a中"]);
    await time.end();
    await screen.run(() => { delete (window as unknown as { whose?: unknown }).whose; });
  } },
  { name: "letters that an input method leaves behind when the window loses the focus are stored only once the person has come back to them", async run({ screen }) {
    type Bench = { tried: string[]; mount: { end(): void } };
    const input = "#behind input", time = await ownTime(screen);
    /** The window goes, and the field stays the active one. */
    const goAway = () => screen.run((input: string) => { const field = document.querySelector(input)!; field.dispatchEvent(new FocusEvent("blur")); field.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); }, input);
    const begin = async (debounceMs: number) => {
      await screen.run((debounceMs: number) => {
        orbit.clear();
        const value = orbit.state("one"), tried: string[] = [];
        const mount = orbit.stand("behind", () => [orbit.h(orbit.PlainField, { label: ["名称", "Name"], value, debounceMs, onCommit: text => { tried.push(text); value.value = text; } }), orbit.h(orbit.Button, { label: ["别处", "Elsewhere"], onPress() {} })], "width:420px;padding:16px");
        Object.assign(window, { behind: { tried, mount } });
      }, debounceMs);
      await screen.rest(40);
      await screen.click(await screen.at(input));
      await screen.key("End");
      await screen.type("-a");
      await screen.compose("zhong");
      await screen.rest(20);
      await goAway();
      /** Only then does Chrome end the composition, with its bare letters. */
      await screen.type("zhong");
      await time.pass();
      assert.deepEqual(await seen(), { tried: [], shown: "one-azhong" }, `the window is left, ${debounceMs} ms`);
    };
    const seen = () => screen.run((input: string) => ({ tried: [...(window as unknown as { behind: Bench }).behind.tried], shown: document.querySelector<HTMLInputElement>(input)?.value ?? null }), input);

    for (const debounceMs of [0, OWN_TIME]) {
      await begin(debounceMs);
      await goAway();
      await time.pass();
      assert.deepEqual((await seen()).tried, [], "left a second time without a change");
      for (let letter = 0; letter < 5; letter += 1) await screen.key("Backspace");
      await screen.type("中");
      if (debounceMs) await time.pass(); else await screen.key("Tab");
      await screen.rest(40);
      assert.deepEqual(await seen(), { tried: ["one-a中"], shown: "one-a中" }, `he goes on, ${debounceMs} ms`);

      for (const leaves of ["Enter", "press"] as const) {
        await begin(debounceMs);
        if (leaves === "Enter") await screen.key("Enter"); else await screen.click(await screen.at("#behind button"));
        await time.pass();
        assert.deepEqual(await seen(), { tried: ["one-azhong"], shown: "one-azhong" }, `${leaves} takes the letters as they stand, ${debounceMs} ms`);
      }

      await begin(debounceMs);
      await screen.run(() => { (window as unknown as { behind: Bench }).behind.mount.end(); });
      await time.pass();
      assert.deepEqual((await seen()).tried, ["one-a"], `the field goes, ${debounceMs} ms`);
    }
    await time.end();
    await screen.run(() => { delete (window as unknown as { behind?: unknown }).behind; });
  } },
  { name: "when a redraw exchanges the values of two plain fields while one composes, what is typed next into the moved value is stored whole", async run({ screen }) {
    type Bench = { swap: { value: boolean }; mount: { end(): void }; seen(): { values: string[]; writes: string[]; shown: string[] } };
    const input = (at: number) => `#pair .orbit-plain-field:nth-of-type(${at + 1}) input`;
    for (const from of [0, 1]) {
      await screen.run(() => {
        orbit.clear();
        const values = [orbit.state("left"), orbit.state("right")], swap = orbit.state(false), writes: string[] = [];
        const mount = orbit.stand("pair", () => [0, 1].map(slot => {
          const value = values[swap.value ? 1 - slot : slot]!;
          return orbit.h(orbit.PlainField, { label: ["名称", "Name"], value, onCommit: text => { writes.push(text); value.value = text; } });
        }), "width:420px;padding:16px");
        Object.assign(window, { pair: { swap, mount, seen: () => ({ values: values.map(one => one.value), writes: [...writes], shown: [...document.querySelectorAll<HTMLInputElement>("#pair input")].map(one => one.value) }) } });
      });
      const seen = () => screen.run(() => (window as unknown as { pair: Bench }).pair.seen()), start = ["left", "right"][from]!;
      await screen.rest(40);
      await screen.click(await screen.at(input(from)));
      await screen.key("End");
      await screen.type("-done");
      await screen.compose("zhong");
      await screen.run(() => { (window as unknown as { pair: Bench }).pair.swap.value = true; });
      await screen.rest(40);
      assert.equal((await seen()).shown[1 - from], `${start}-done`, "the letters stay behind");
      await screen.click(await screen.at(input(1 - from)));
      await screen.run((input: string) => { document.querySelector<HTMLInputElement>(input)!.select(); }, input(1 - from));
      await screen.type("complete");
      await screen.key("Tab");
      await screen.rest(40);
      const stored = await seen();
      assert.deepEqual([stored.values[from], stored.values[1 - from]], ["complete", ["left", "right"][1 - from]], `from field ${from + 1}`);
      await screen.run(() => { (window as unknown as { pair: Bench }).pair.mount.end(); });
      await screen.rest(40);
      const closed = await seen();
      assert.deepEqual([closed.values[from], closed.writes.filter(text => text === "complete")], ["complete", ["complete"]], "closing brings nothing older back");
    }
    await screen.run(() => { delete (window as unknown as { pair?: unknown }).pair; });
  } },
  { name: "Escape and a button that decides give up a plain field from the press down, also when its own time to save comes before the release", async run({ screen }) {
    type Bench = { tried: string[]; answers: (() => void)[]; value: { value: string } };
    const begin = (slow: boolean, debounceMs = 0) => screen.run((slow: boolean, debounceMs: number) => {
      orbit.clear();
      const value = orbit.state("Kept"), tried: string[] = [], answers: Bench["answers"] = [];
      const onCommit = (text: string) => { tried.push(text); if (!slow) { value.value = text; return undefined; } return new Promise<void>(done => { answers.push(() => { value.value = text; done(); }); }); };
      orbit.stand("down", () => [
        orbit.h(orbit.PlainField, { label: ["归档文件夹", "Archive folder"], value, debounceMs, clearable: true, onCommit, onReset: () => { tried.push("default"); } }),
        orbit.h(orbit.Button, { label: ["别处", "Elsewhere"], onPress() {} }),
      ], "width:420px;padding:16px");
      Object.assign(window, { down: { tried, answers, value } });
    }, slow, debounceMs);
    const tried = () => screen.run(() => [...(window as unknown as { down: Bench }).down.tried]);
    const input = "#down input", mouse = (type: string, spot: { x: number; y: number }) => screen.send("Input.dispatchMouseEvent", { type, ...spot, button: "left", clickCount: 1 });
    const edit = async () => { await screen.rest(40); await screen.click(await screen.at(input)); await screen.key("End"); await screen.type("-draft"); };

    for (const leave of ["Tab", "click"]) {
      await begin(true);
      await edit();
      await screen.key("Enter");
      await screen.type("-more");
      await screen.key("Escape");
      if (leave === "Tab") await screen.key("Tab"); else await screen.click(await screen.at("#down button", 2));
      await screen.run(() => { (window as unknown as { down: Bench }).down.answers.shift()!(); });
      await screen.rest(60);
      assert.deepEqual([await tried(), await screen.run((input: string) => document.querySelector<HTMLInputElement>(input)!.value, input)], [["Kept-draft"], "Kept-draft"], leave);
    }

    const time = await ownTime(screen);
    for (const [where, after] of [[".orbit-field-frame-reset button", ["default"]], [".orbit-plain-field-clear button", [""]]] as const) for (const inside of [true, false]) {
      await begin(false, OWN_TIME);
      await edit();
      const spot = await screen.at(`#down ${where}`);
      await mouse("mousePressed", spot);
      await time.pass();
      assert.deepEqual(await tried(), [], "nothing is stored between press and release");
      const end = inside ? spot : { x: 900, y: 700 };
      if (!inside) await mouse("mouseMoved", end);
      await mouse("mouseReleased", end);
      await screen.rest(60);
      assert.deepEqual(await tried(), inside ? after : ["Kept-draft"], `${where}, released ${inside ? "on it" : "elsewhere"}`);
    }
    await time.end();
    await screen.run(() => { delete (window as unknown as { down?: unknown }).down; });
  } },
  { name: "a press that decides about a plain field gives up what was typed and never saves it first, also when a default is refused", async run({ screen }) {
    type Bench = { tried: string[]; value: { value: string }; answers: { ok(): void; no(): void }[] };
    const begin = (where: "frame" | "slip", refused: boolean, slow = false) => screen.run((where: "frame" | "slip", refused: boolean, slow: boolean) => {
      orbit.clear();
      const value = orbit.state("Kept"), tried: string[] = [], answers: Bench["answers"] = [];
      const onCommit = (text: string) => {
        tried.push(text);
        if (!slow) { value.value = text; return undefined; }
        return new Promise<void>((done, refuse) => { answers.push({ ok() { value.value = text; done(); }, no() { refuse(new Error("refused")); } }); });
      };
      const onDefault = () => { tried.push("default"); if (!refused) value.value = "Archive"; };
      const field = (more = {}) => orbit.h(orbit.PlainField, { label: ["归档文件夹", "Archive folder"], value, onCommit, clearable: true, ...more });
      const elsewhere = orbit.h(orbit.Button, { label: ["别处", "Elsewhere"], onPress() {} });
      if (where === "frame") orbit.stand("own", () => [field({ onReset: onDefault }), elsewhere], "width:420px;padding:16px");
      else orbit.stand("own", () => [orbit.h(orbit.Button, { label: ["改", "Change"], onPress: orbit.popover({ title: ["归档", "Archive"], draw: () => [field({ first: true }), orbit.h(orbit.Button, { label: ["恢复默认", "Use default"], onPress: onDefault })] }) }), elsewhere], "width:420px;padding:16px");
      Object.assign(window, { own: { tried, value, answers } });
    }, where, refused, slow);
    const input = ".orbit-plain-field input";
    const edit = async (where: "frame" | "slip") => {
      await screen.rest(40);
      if (where === "slip") { await screen.click(await screen.at("#own button")); await screen.rest(280); await screen.run(() => { document.querySelector<HTMLElement>(".orbit-layer .orbit-button")!.dataset.decides = ""; }); }
      await screen.click(await screen.at(input));
      await screen.key("End");
      await screen.type("-draft");
    };
    const reset = async (where: "frame" | "slip") => { await screen.click(await screen.at(where === "slip" ? "[data-decides]" : ".orbit-field-frame-reset button")); await screen.rest(60); };
    const leave = async () => { await screen.click({ x: 900, y: 700 }); await screen.rest(350); };
    const seen = () => screen.run((input: string) => {
      const { tried, value } = (window as unknown as { own: Bench }).own;
      return { tried: [...tried], value: value.value, shown: document.querySelector<HTMLInputElement>(input)?.value };
    }, input);
    const answer = async (how: "ok" | "no") => { await screen.run((how: "ok" | "no") => { (window as unknown as { own: Bench }).own.answers.shift()![how](); }, how); await screen.rest(40); };

    for (const where of ["frame", "slip"] as const) for (const refused of [false, true]) {
      await begin(where, refused);
      await edit(where);
      await reset(where);
      const value = refused ? "Kept" : "Archive", name = `default in the ${where}${refused ? ", refused" : ""}`;
      assert.deepEqual(await seen(), { tried: ["default"], value, shown: value }, name);
      await leave();
      assert.deepEqual((await seen()).tried, ["default"], `${name}, then left`);
    }

    await begin("slip", false);
    await edit("slip");
    await screen.run(() => { document.querySelector<HTMLElement>("[data-decides]")!.focus(); });
    await screen.rest(40);
    assert.deepEqual((await seen()).tried, [], "the focus alone decides nothing");
    await leave();
    assert.deepEqual((await seen()).tried, ["Kept-draft"], "leaving from there for somewhere else saves");

    for (const how of ["ok", "no"] as const) {
      await begin("frame", true, true);
      await edit("frame");
      await screen.key("Enter");
      await screen.type("-more");
      await reset("frame");
      await answer(how);
      await leave();
      const value = how === "ok" ? "Kept-draft" : "Kept";
      assert.deepEqual(await seen(), { tried: ["Kept-draft", "default"], value, shown: value }, `a refused default while a save is on its way, ${how}`);
      assert.equal(await screen.run(() => document.querySelector("#own .orbit-field-frame-problem")?.textContent), "");
    }
    await begin("frame", false, true);
    await edit("frame");
    await screen.key("Enter");
    await screen.type("-more");
    await reset("frame");
    await answer("no");
    await leave();
    assert.deepEqual(await seen(), { tried: ["Kept-draft", "default"], value: "Archive", shown: "Archive" }, "a default while a save is on its way");
    assert.equal(await screen.run(() => document.querySelector("#own .orbit-field-frame-changed")), null);

    for (const press of ["take", "clear", "Escape"] as const) {
      await begin("frame", false);
      await edit("frame");
      if (press === "take") { await screen.run(() => { (window as unknown as { own: Bench }).own.value.value = "Theirs"; }); await screen.rest(40); await screen.click(await screen.at(".orbit-field-frame-changed-acts button", 1)); }
      else if (press === "clear") await screen.click(await screen.at(".orbit-plain-field-row button"));
      else await screen.key("Escape");
      await screen.rest(40);
      await leave();
      assert.deepEqual((await seen()).tried, press === "clear" ? [""] : [], press);
    }
    await screen.run(() => { delete (window as unknown as { own?: unknown }).own; });
  } },
  { name: "picker list rows with notes and wrapped titles never overlap when scrolling", async run({ screen }) {
    await screen.run(() => {
      const v = orbit.state("");
      const opts = Array.from({ length: 14 }, (_, i) => ({
        id: "t" + i,
        label: ["整理二〇二六年春季鄱阳湖南矶湿地候鸟同步调查记录 " + i, "Spring migratory bird survey log and band check " + i] as const,
        note: ["候鸟手册 / 第三章", "Migratory bird guide / Chapter 3"] as const,
      }));
      orbit.stand("pk-overlap", () => orbit.h(orbit.Picker, { label: ["前置任务", "Prerequisite"], options: opts, value: v, searchable: true }), "width:360px;padding:16px");
    });
    await screen.rest(40);
    await screen.click(await screen.at("#pk-overlap .orbit-picker-trigger"));
    await screen.rest(80);
    const check = await screen.run(() => {
      const rows = [...document.querySelectorAll<HTMLElement>(".orbit-picker-list-option")];
      const overlaps: number[] = [];
      const clipped: number[] = [];
      for (let i = 0; i < rows.length; i += 1) {
        const r = rows[i]!.getBoundingClientRect();
        const b = rows[i]!.querySelector<HTMLElement>(".orbit-picker-list-body")!.getBoundingClientRect();
        if (r.height + 1 < b.height) clipped.push(i);
        if (i > 0 && r.top + 0.5 < rows[i - 1]!.getBoundingClientRect().bottom) overlaps.push(i);
      }
      return { count: rows.length, overlaps, clipped };
    });
    assert.deepEqual(check, { count: 14, overlaps: [], clipped: [] });
  } },
  { name: "date field reads dev.23 custom repeats and preserves unrecognized repeat text when changing the date", async run({ screen }) {
    await screen.run(() => {
      const d1 = orbit.state("2026-10-08"), r1 = orbit.state("every 3 weeks"), c1: string[][] = [];
      const d2 = orbit.state("2026-10-08"), r2 = orbit.state("first Monday"), c2: string[][] = [];
      Object.assign(window, { dr: { d1, r1, c1, d2, r2, c2 } });
      orbit.stand("dr", () => [
        orbit.h(orbit.DateField, { label: ["例会", "Meeting"], value: d1, repeat: r1, today: "2026-10-05", onCommit: (a, b, c) => { c1.push([a, b, c]); } }),
        orbit.h(orbit.DateField, { label: ["月报", "Monthly"], value: d2, repeat: r2, today: "2026-10-05", onCommit: (a, b, c) => { c2.push([a, b, c]); } }),
      ], "width:360px;padding:16px");
    });
    await screen.rest(40);
    const shown = await screen.run(() => [...document.querySelectorAll("#dr .orbit-date-field-trigger")].map(e => e.textContent ?? ""));
    assert.match(shown[0]!, /每 3 周/);
    assert.match(shown[1]!, /first Monday/);

    await screen.click(await screen.at("#dr .orbit-date-field-trigger", 0));
    await screen.rest(80);
    await screen.click(await screen.at('[data-day="2026-10-15"]'));
    await screen.click(await screen.at(".orbit-date-field-slip-foot button:last-child"));
    await screen.rest(60);
    assert.deepEqual(await screen.run(() => ({
      r: (window as unknown as { dr: { r1: { peek(): string }; c1: string[][] } }).dr.r1.peek(),
      c: (window as unknown as { dr: { r1: { peek(): string }; c1: string[][] } }).dr.c1,
    })), { r: "every 3 weeks", c: [["2026-10-15", "", "every 3 weeks"]] });

    await screen.click(await screen.at("#dr .orbit-date-field-trigger", 1));
    await screen.rest(80);
    await screen.click(await screen.at('[data-day="2026-10-16"]'));
    await screen.click(await screen.at(".orbit-date-field-slip-foot button:last-child"));
    await screen.rest(60);
    assert.deepEqual(await screen.run(() => ({
      r: (window as unknown as { dr: { r2: { peek(): string }; c2: string[][] } }).dr.r2.peek(),
      c: (window as unknown as { dr: { r2: { peek(): string }; c2: string[][] } }).dr.c2,
    })), { r: "first Monday", c: [["2026-10-16", "", "first Monday"]] });
    await screen.run(() => { delete (window as unknown as { dr?: unknown }).dr; });
  } },
  { name: "plain field saves nothing on blur, Tab or pointer press while a conflict is open (both external changed and internal overtaken)", async run({ screen }) {
    await screen.run(() => {
      const extVal = orbit.state("mine"), extSolved = orbit.state(false), extCommits: string[] = [];
      const intVal = orbit.state("mine"), intCommits: string[] = [];
      Object.assign(window, { pfc: { extVal, extSolved, extCommits, intVal, intCommits } });
      orbit.stand("pfc", () => [
        orbit.h(orbit.PlainField, {
          label: ["外部冲突", "External conflict"], value: extVal,
          onCommit: x => { extCommits.push(x); },
          changed: extSolved.value ? undefined : {
            who: ["沈以宁", "Shen"], value: "theirs",
            keep: () => { extSolved.value = true; },
            take: () => { extVal.value = "theirs"; extSolved.value = true; },
          },
        }),
        orbit.h(orbit.PlainField, {
          label: ["内部冲突", "Internal conflict"], value: intVal,
          onCommit: x => { intCommits.push(x); },
        }),
        orbit.h(orbit.Button, { label: ["别处", "Elsewhere"], onPress: () => {} }),
      ], "width:420px;padding:16px");
    });
    await screen.rest(40);

    await screen.click(await screen.at("#pfc .orbit-plain-field:nth-of-type(1) input"));
    await screen.key("End");
    await screen.type("-edited");
    await screen.key("Tab");
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => ({
      commits: (window as unknown as { pfc: { extCommits: string[] } }).pfc.extCommits.slice(),
      shown: document.querySelector<HTMLInputElement>("#pfc .orbit-plain-field:nth-of-type(1) input")!.value,
    })), { commits: [], shown: "mine-edited" });

    await screen.click(await screen.at("#pfc .orbit-plain-field:nth-of-type(1) .orbit-field-frame-changed-acts button", 1));
    await screen.rest(50);
    assert.deepEqual(await screen.run(() => ({
      commits: (window as unknown as { pfc: { extCommits: string[] } }).pfc.extCommits.slice(),
      val: (window as unknown as { pfc: { extVal: { peek(): string } } }).pfc.extVal.peek(),
      shown: document.querySelector<HTMLInputElement>("#pfc .orbit-plain-field:nth-of-type(1) input")!.value,
    })), { commits: [], val: "theirs", shown: "theirs" });

    await screen.click(await screen.at("#pfc .orbit-plain-field:nth-of-type(2) input"));
    await screen.key("End");
    await screen.type("-local");
    await screen.run(() => { (window as unknown as { pfc: { intVal: { value: string } } }).pfc.intVal.value = "remote"; });
    await screen.rest(40);
    await screen.key("Tab");
    await screen.key("Tab");
    await screen.key("Enter");
    await screen.rest(50);
    assert.deepEqual(await screen.run(() => ({
      commits: (window as unknown as { pfc: { intCommits: string[] } }).pfc.intCommits.slice(),
      shown: document.querySelector<HTMLInputElement>("#pfc .orbit-plain-field:nth-of-type(2) input")!.value,
    })), { commits: [], shown: "remote" });
    await screen.run(() => { delete (window as unknown as { pfc?: unknown }).pfc; });
  } },
  { name: "picker list keys stay scoped to search/listbox (Done, Clear search, thinking Segmented work by keyboard) and Chinese option ids never collide", async run({ screen }) {
    await screen.run(() => {
      const multi = orbit.state(["b"]);
      const single = orbit.state("");
      const model = orbit.state(""), thinking = orbit.state("low");
      const zh = orbit.state("");
      const tags = ["a", "b", "c"].map(x => ({ id: x, label: ["标签" + x, "Tag " + x] as const }));
      const projects = ["alpha", "beta", "gamma"].map(x => ({ id: x, label: [x, x] as const }));
      const levels = [{ id: "low", label: ["低", "Low"] as const }, { id: "high", label: ["高", "High"] as const }];
      const models = ["a", "b", "c"].map(x => ({ id: x, label: ["模型" + x, "Model " + x] as const, thinkingLevels: levels }));
      const people = ["张三", "李四", "王五"].map(x => ({ id: x, label: [x, x] as const }));
      Object.assign(window, { pk2: { multi, single, model, thinking, zh } });
      orbit.stand("pk2", () => [
        orbit.h(orbit.Picker, { label: ["标签", "Tags"], options: tags, selected: multi, multiple: true, searchable: true }),
        orbit.h(orbit.Picker, { label: ["项目", "Project"], options: projects, value: single, searchable: true }),
        orbit.h(orbit.Picker, { label: ["模型", "Model"], kind: "models", options: models, value: model, thinking, searchable: true }),
        orbit.h(orbit.Picker, { label: ["成员", "Who"], options: people, value: zh, searchable: true }),
      ], "width:400px;padding:16px");
    });
    await screen.rest(40);

    await screen.run(() => { document.querySelector<HTMLElement>("#pk2 .orbit-picker-add")!.focus(); });
    await screen.key("Enter");
    await screen.rest(80);
    await screen.key("Tab");
    await screen.rest(30);
    await screen.key("Enter");
    await screen.rest(80);
    assert.deepEqual(await screen.run(() => ({
      sel: (window as unknown as { pk2: { multi: { peek(): string[] } } }).pk2.multi.peek(),
      open: Boolean(document.querySelector(".orbit-picker-list")),
    })), { sel: ["b"], open: false });

    await screen.click(await screen.at("#pk2 .orbit-picker-trigger", 0));
    await screen.rest(80);
    await screen.type("b");
    await screen.rest(40);
    await screen.key("Tab");
    await screen.rest(30);
    await screen.key("Enter");
    await screen.rest(80);
    assert.deepEqual(await screen.run(() => ({
      val: (window as unknown as { pk2: { single: { peek(): string } } }).pk2.single.peek(),
      query: document.querySelector<HTMLInputElement>(".orbit-picker-list-search")?.value ?? "",
      open: Boolean(document.querySelector(".orbit-picker-list")),
    })), { val: "", query: "", open: true });
    await screen.key("Escape");
    await screen.rest(80);

    await screen.click(await screen.at("#pk2 .orbit-picker-trigger", 1));
    await screen.rest(80);
    await screen.key("Tab");
    await screen.rest(30);
    await screen.key("ArrowRight");
    await screen.rest(40);
    await screen.key("Enter");
    await screen.rest(80);
    assert.deepEqual(await screen.run(() => ({
      thinking: (window as unknown as { pk2: { thinking: { peek(): string } } }).pk2.thinking.peek(),
      model: (window as unknown as { pk2: { model: { peek(): string } } }).pk2.model.peek(),
      open: Boolean(document.querySelector(".orbit-picker-list")),
    })), { thinking: "high", model: "", open: true });
    await screen.key("Escape");
    await screen.rest(80);

    await screen.click(await screen.at("#pk2 .orbit-picker-trigger", 2));
    await screen.rest(80);
    await screen.key("ArrowDown");
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => {
      const input = document.querySelector(".orbit-picker-list input")!;
      const id = input.getAttribute("aria-activedescendant")!;
      return {
        seen: document.querySelector(".orbit-picker-list-option[data-on]")?.textContent,
        heard: document.getElementById(id)?.textContent,
        sameIds: document.querySelectorAll("#" + CSS.escape(id)).length,
      };
    }), { seen: "李四", heard: "李四", sameIds: 1 });
    await screen.key("Escape");
    await screen.rest(80);
    await screen.run(() => { delete (window as unknown as { pk2?: unknown }).pk2; });
  } },
  { name: "picker shows unknown chosen ids by caller nameOf or not-found label and never removes them on accidental Backspace", async run({ screen }) {
    await screen.run(() => {
      const gone = orbit.state("gone");
      const archived = orbit.state("proj-old");
      const multi = orbit.state(["a", "gone"]);
      const opts = ["a", "b"].map(x => ({ id: x, label: ["项目" + x, "Project " + x] as const }));
      Object.assign(window, { pk3: { gone, archived, multi } });
      orbit.stand("pk3", () => [
        orbit.h(orbit.Picker, { label: ["负责人", "Assignee"], options: opts, value: gone }),
        orbit.h(orbit.Picker, {
          label: ["项目", "Project"], options: opts, value: archived,
          nameOf: id => id === "proj-old" ? { label: ["旧项目", "Old project"], reason: ["已归档", "Archived"] } : undefined,
        }),
        orbit.h(orbit.Picker, { label: ["标签", "Tags"], options: opts, selected: multi, multiple: true, searchable: true }),
      ], "width:400px;padding:16px");
    });
    await screen.rest(40);
    const initial = await screen.run(() => ({
      goneText: document.querySelectorAll("#pk3 .orbit-picker-trigger")[0]!.textContent ?? "",
      goneEmpty: document.querySelectorAll("#pk3 .orbit-picker-trigger")[0]!.hasAttribute("data-empty"),
      archText: document.querySelectorAll("#pk3 .orbit-picker-trigger")[1]!.textContent ?? "",
      tokens: [...document.querySelectorAll("#pk3 .orbit-filter-chip")].map(el => el.textContent ?? ""),
    }));
    assert.match(initial.goneText, /gone.*找不到/);
    assert.equal(initial.goneEmpty, false);
    assert.match(initial.archText, /旧项目.*已归档/);
    assert.equal(initial.tokens.length, 2);
    assert.match(initial.tokens[1]!, /gone.*找不到/);

    await screen.run(() => { document.querySelector<HTMLElement>("#pk3 .orbit-picker-add")!.focus(); });
    await screen.key("Backspace");
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => (window as unknown as { pk3: { multi: { peek(): string[] } } }).pk3.multi.peek()), ["a", "gone"]);

    await screen.key("Enter");
    await screen.rest(80);
    await screen.key("Backspace");
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => (window as unknown as { pk3: { multi: { peek(): string[] } } }).pk3.multi.peek()), ["a", "gone"]);
    await screen.key("Escape");
    await screen.rest(80);

    await screen.click(await screen.at("#pk3 .orbit-filter-chip", 1));
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => (window as unknown as { pk3: { multi: { peek(): string[] } } }).pk3.multi.peek()), ["a"]);
    await screen.run(() => { delete (window as unknown as { pk3?: unknown }).pk3; });
  } },
  { name: "dateSlip opens directly behind EditableWord in one press, DateField follows untouched external date updates, and EditableWord shows unknown option ids", async run({ screen }) {
    await screen.run(() => {
      const due = orbit.state("2026-10-08"), dueCommits: string[] = [];
      const extDate = orbit.state("2026-10-08"), extTime = orbit.state("09:00"), extCommits: string[][] = [];
      const unknownOpt = orbit.state("archived-v1");
      Object.assign(window, { ds: { due, dueCommits, extDate, extTime, extCommits, unknownOpt } });
      orbit.stand("ds", () => [
        orbit.h(orbit.EditableWord, {
          name: ["截止", "Due"],
          value: [orbit.formatDay(due.value, "zh", { relative: false, base: "2026-10-05" }), orbit.formatDay(due.value, "en", { relative: false, base: "2026-10-05" })],
          change: {
            slip: close => orbit.dateSlip({
              label: ["截止", "Due"],
              value: due.value,
              today: "2026-10-05",
              onCommit: day => { due.value = day; dueCommits.push(day); },
              onClose: close,
            }),
          },
        }),
        orbit.h(orbit.DateField, {
          label: ["提醒", "Reminder"],
          value: extDate,
          time: extTime,
          today: "2026-10-05",
          onCommit: (d, t, r) => { extCommits.push([d, t, r]); },
        }),
        orbit.h(orbit.EditableWord, {
          name: ["状态", "Status"],
          change: { options: [{ id: "todo", label: ["待办", "Todo"] }], value: unknownOpt },
        }),
      ], "width:400px;padding:40px");
    });
    await screen.rest(40);

    assert.match(await screen.run(() => document.querySelectorAll("#ds .orbit-editable-word")[1]!.textContent ?? ""), /archived-v1/);

    await screen.click(await screen.at("#ds .orbit-editable-word", 0));
    await screen.rest(80);
    assert.deepEqual(await screen.run(() => ({
      hasCal: Boolean(document.querySelector(".orbit-date-field-slip")),
      hasNestedTrigger: Boolean(document.querySelector(".orbit-layer .orbit-date-field-trigger")),
    })), { hasCal: true, hasNestedTrigger: false });
    await screen.click(await screen.at('[data-day="2026-10-14"]'));
    await screen.rest(80);
    assert.deepEqual(await screen.run(() => ({
      due: (window as unknown as { ds: { due: { peek(): string }; dueCommits: string[] } }).ds.due.peek(),
      commits: (window as unknown as { ds: { dueCommits: string[] } }).ds.dueCommits.slice(),
      openSlips: document.querySelectorAll(".orbit-date-field-slip").length,
    })), { due: "2026-10-14", commits: ["2026-10-14"], openSlips: 0 });

    await screen.click(await screen.at("#ds .orbit-date-field-trigger"));
    await screen.rest(80);
    await screen.run(() => { (window as unknown as { ds: { extDate: { value: string } } }).ds.extDate.value = "2026-10-20"; });
    await screen.rest(50);
    assert.equal(await screen.run(() => document.querySelector('.orbit-date-field-slip [aria-selected="true"]')?.getAttribute("data-day")), "2026-10-20");
    await screen.click(await screen.at(".orbit-date-field-slip-foot button:last-child"));
    await screen.rest(60);
    assert.deepEqual(await screen.run(() => (window as unknown as { ds: { extCommits: string[][] } }).ds.extCommits), [["2026-10-20", "09:00", ""]]);
    await screen.run(() => { delete (window as unknown as { ds?: unknown }).ds; });
  } },
  { name: "Tab and Shift+Tab keep a pending day in the calendar until Apply or Escape", async run({ screen }) {
    await screen.run(() => {
      const value = orbit.state("2026-10-08"), time = orbit.state("09:30");
      orbit.stand("calendar", () => [
        orbit.h(orbit.DateField, { label: ["提醒", "Reminder"], value, time, clearable: false, today: "2026-10-05" }),
        orbit.h(orbit.Button, { label: ["下一个", "Next"], onPress() {} }),
      ], "padding:16px;width:400px");
    });
    await screen.key("Tab");
    await screen.key("Enter");
    await screen.rest();
    await screen.run(() => document.querySelector<HTMLElement>('[data-day="2026-10-14"]')!.focus());
    await screen.key("Enter");
    await screen.rest();
    const apply = ".orbit-date-field-slip-foot button:last-child";
    await screen.run((apply: string) => document.querySelector<HTMLElement>(apply)!.focus(), apply);
    await screen.key("Tab");
    assert.ok(await screen.run(() => document.activeElement?.matches(".orbit-date-field-slip-phrase")));
    await screen.key("Shift+Tab");
    assert.ok(await screen.run((apply: string) => document.activeElement?.matches(apply), apply));
    await screen.key("Escape");
    await screen.rest();
    assert.ok(await screen.run(() => document.activeElement?.matches("#calendar .orbit-date-field-trigger")));
    await screen.key("Tab");
    assert.equal(await screen.run(() => document.activeElement?.textContent), "下一个");
  } },
  { name: "date field with time or repeat commits a picked day on outside press while Escape still discards it", async run({ screen }) {
    await screen.run(() => {
      const due = orbit.state("2026-10-08"), time = orbit.state("09:30"), commits: string[][] = [];
      Object.assign(window, { df48: { due, time, commits } });
      orbit.stand("df48", () => orbit.h(orbit.DateField, {
        label: ["提醒", "Reminder"],
        value: due,
        time,
        today: "2026-10-05",
        onCommit: (d, t, r) => { commits.push([d, t, r]); },
      }), "width:360px;padding:16px");
    });
    await screen.rest(40);
    await screen.click(await screen.at("#df48 .orbit-date-field-trigger"));
    await screen.rest(70);
    await screen.click(await screen.at('[data-day="2026-10-14"]'));
    await screen.rest(30);
    await screen.click({ x: 800, y: 500 });
    await screen.rest(70);
    assert.deepEqual(await screen.run(() => {
      const s = (window as unknown as { df48: { due: { peek(): string }; commits: string[][] } }).df48;
      return { value: s.due.peek(), commits: s.commits, open: document.querySelectorAll(".orbit-date-field-slip").length };
    }), { value: "2026-10-14", commits: [["2026-10-14", "09:30", ""]], open: 0 });

    await screen.click(await screen.at("#df48 .orbit-date-field-trigger"));
    await screen.rest(70);
    await screen.click({ x: 800, y: 500 });
    await screen.rest(70);
    assert.equal(await screen.run(() => (window as unknown as { df48: { commits: string[][] } }).df48.commits.length), 1, "untouched outside press does not re-commit");

    await screen.click(await screen.at("#df48 .orbit-date-field-trigger"));
    await screen.rest(70);
    await screen.click(await screen.at('[data-day="2026-10-20"]'));
    await screen.rest(30);
    await screen.key("Escape");
    await screen.rest(70);
    assert.deepEqual(await screen.run(() => {
      const s = (window as unknown as { df48: { due: { peek(): string }; commits: string[][] } }).df48;
      return { value: s.due.peek(), commits: s.commits.length };
    }), { value: "2026-10-14", commits: 1 }, "Escape discards the picked day");
    await screen.run(() => { delete (window as unknown as { df48?: unknown }).df48; });
  } },
  { name: "gallery still slips fit at 360 px for DateField and draw real content without empty slips for Picker", async run({ screen }) {
    await screen.size(360, 760, true);
    const stills = await screen.run(async () => {
      const g = orbit.openGallery(orbit.host, orbit.box("gal-stills", "width:320px"), ["date-field", "picker"], true);
      await new Promise(r => setTimeout(r, 500));
      const out = [...document.querySelectorAll(".gallery-example")].map(fig => {
        const still = fig.querySelector<HTMLElement>(".gallery-still");
        const layer = still?.querySelector<HTMLElement>(".orbit-layer");
        const lr = layer?.getBoundingClientRect();
        const applyBtn = layer?.querySelector<HTMLElement>(".orbit-date-field-slip-foot [data-tone=main]");
        const sunCell = layer?.querySelector<HTMLElement>(".orbit-date-field-slip-row :last-child");
        return {
          part: fig.getAttribute("data-part"),
          hasStill: Boolean(still),
          hasLayer: Boolean(layer),
          textLen: layer?.textContent?.trim().length ?? 0,
          clippedX: layer ? layer.scrollWidth > layer.clientWidth + 1 : false,
          sunInside: lr && sunCell ? sunCell.getBoundingClientRect().right <= lr.right + 1 : null,
          applyInside: lr && applyBtn ? applyBtn.getBoundingClientRect().right <= lr.right + 1 && applyBtn.getBoundingClientRect().bottom <= lr.bottom + 1 : null,
        };
      });
      g.end();
      return out;
    });
    const withStills = stills.filter(s => s.hasStill);
    assert.equal(withStills.length, 4, `expected 4 press stills (2 picker, 2 date-field): ${JSON.stringify(stills)}`);
    for (const s of withStills) {
      assert.ok(s.textLen > 10, `still slip must not be empty: ${JSON.stringify(s)}`);
      assert.equal(s.clippedX, false, `still slip must not clip horizontally: ${JSON.stringify(s)}`);
      if (s.sunInside !== null) assert.equal(s.sunInside, true, `Sunday must fit inside still: ${JSON.stringify(s)}`);
      if (s.applyInside !== null) assert.equal(s.applyInside, true, `Apply must fit inside still: ${JSON.stringify(s)}`);
    }
  } },
  { name: "picker options with an icon keep the sign and name on one line with the note below", async run({ screen }) {
    await screen.size(390, 844, false);
    await screen.run(() => {
      orbit.speak("zh");
      const val = orbit.state("Birds/Long");
      const opts = [
        { id: "", label: ["仓库根目录", "Top of vault"] as const, icon: "home" },
        { id: "Birds/Spring", label: ["候鸟春季观测", "Spring sightings"] as const, note: ["Birds", "Birds"] as const, icon: "folder" },
        {
          id: "Birds/Long",
          label: ["二〇二六年长江口海岸候鸟换羽周期与潮位同步观测记录总表", "Long note name that must ellipsize on a single line beside its icon"] as const,
          note: ["Birds/Archive/2026/Long/Subfolder/Path", "Birds/Archive/2026/Long/Subfolder/Path"] as const,
          icon: "file-text",
        },
      ];
      orbit.stand("pk-icon", () => orbit.h(orbit.Picker, { label: ["目标文件夹", "Destination"], options: opts, value: val, searchable: true }), "width:260px;padding:16px");
    });
    await screen.rest(40);
    const trigger = await screen.run(() => {
      const wrap = document.querySelector<HTMLElement>("#pk-icon .orbit-picker-value-wrap")!;
      const icon = wrap.querySelector<HTMLElement>(":scope > .orbit-icon")!.getBoundingClientRect();
      const label = wrap.querySelector<HTMLElement>(":scope > .orbit:not(.orbit-icon)")!.getBoundingClientRect();
      return {
        iconRight: icon.right,
        labelLeft: label.left,
        sameBand: icon.bottom > label.top && label.bottom > icon.top,
      };
    });
    assert.ok(trigger.iconRight <= trigger.labelLeft + 0.5 && trigger.sameBand, `trigger icon must stay beside label: ${JSON.stringify(trigger)}`);

    await screen.click(await screen.at("#pk-icon .orbit-picker-trigger"));
    await screen.rest(60);
    const rows = await screen.run(() => {
      const listRight = document.querySelector<HTMLElement>(".orbit-layer .orbit-picker-list-listbox")!.getBoundingClientRect().right;
      return [...document.querySelectorAll<HTMLElement>(".orbit-layer .orbit-picker-list-option")].map(opt => {
        const title = opt.querySelector<HTMLElement>(".orbit-picker-list-title")!;
        const icon = title.querySelector<HTMLElement>(":scope > .orbit-icon")!;
        const label = title.querySelector<HTMLElement>(":scope > .orbit:not(.orbit-icon)")!;
        const note = opt.querySelector<HTMLElement>(".orbit-picker-list-note");
        const tr = title.getBoundingClientRect();
        const ir = icon.getBoundingClientRect();
        const lr = label.getBoundingClientRect();
        const nr = note?.getBoundingClientRect() ?? null;
        return {
          id: opt.dataset.opt,
          iconWidth: ir.width,
          iconRight: ir.right,
          labelLeft: lr.left,
          midDiff: Math.abs((ir.top + ir.bottom) / 2 - (lr.top + lr.bottom) / 2),
          titleLines: Math.round(tr.height / parseFloat(getComputedStyle(title).lineHeight)),
          clipped: title.scrollWidth > title.clientWidth,
          ellipsis: getComputedStyle(title).textOverflow,
          insideRight: tr.right <= listRight + 1,
          noteBelow: nr ? nr.top >= tr.bottom - 1 : null,
          noteLines: nr && note ? Math.round(nr.height / parseFloat(getComputedStyle(note).lineHeight)) : null,
        };
      });
    });
    assert.equal(rows.length, 3);
    for (const row of rows) {
      assert.ok(row.iconWidth > 0, `icon visible: ${JSON.stringify(row)}`);
      assert.ok(row.iconRight <= row.labelLeft + 0.5, `icon must sit left of name, not above it: ${JSON.stringify(row)}`);
      assert.ok(row.midDiff <= 3, `icon and name must share one line: ${JSON.stringify(row)}`);
      assert.equal(row.titleLines, 1, `title must stay one line: ${JSON.stringify(row)}`);
      assert.equal(row.ellipsis, "ellipsis", `title must ellipsize: ${JSON.stringify(row)}`);
      assert.equal(row.insideRight, true, `title must fit list width: ${JSON.stringify(row)}`);
      if (row.noteBelow !== null) {
        assert.equal(row.noteBelow, true, `note must stand below title: ${JSON.stringify(row)}`);
        assert.equal(row.noteLines, 1, `note must stay one line: ${JSON.stringify(row)}`);
      }
    }
    assert.equal(rows[2]!.clipped, true, `long icon option title must clip with ellipsis: ${JSON.stringify(rows[2])}`);
  } },
];

import assert from "node:assert/strict";
import { moves, remains } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;

export const fields: readonly Proof[] = [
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
  { name: "checkbox handles mixed state, Shift+Click range signal, blocked guard, and zero-shift validation error", async run({ screen }) {
    await screen.run(() => {
      const a = orbit.state(false), b = orbit.state(false), c = orbit.state(false), consent = orbit.state(false);
      const events: [boolean, boolean][] = [];
      Object.assign(window, { cb: { a, b, c, consent, events } });
      orbit.stand("cb", () => [
        orbit.h(orbit.Checkbox, { label: ["全选任务", "Select all"], checked: a, mixed: !a.value, onChange: (next, shift) => { events.push([next, shift]); } }),
        orbit.h(orbit.Checkbox, { label: ["同步到公共仓库", "Sync public"], checked: b, blocked: ["目录含私有笔记。", "Contains private notes."] }),
        orbit.h(orbit.Checkbox, { label: ["确认移除缓存", "Confirm remove"], checked: consent, reserve: true, problem: consent.value ? undefined : ["请先勾选确认。", "Tick to confirm."] }),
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
    }));
    assert.deepEqual(after, { top: beforeTop, invalid: null });
    await screen.run(() => { delete (window as unknown as { cb?: unknown }).cb; });
  } },
  { name: "plain field aligns label, value, help and error without shifting neighbors, guards IME Escape, auto-masks secrets on blur, and never writes invalid values", async run({ screen }) {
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
      commits: (window as unknown as { pf: { commits: string[] } }).pf.commits.slice(),
    }), numInput);
    assert.deepEqual(afterBad, { top: beforeTop, invalid: "true", commits: [] });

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
    await screen.size(360, 700, true);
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
];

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

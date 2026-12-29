import { createElement, createRef } from "preact";
import { component, state } from "../../component.ts";
import { hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import type { End } from "../../life.ts";
import { s } from "../../schema.ts";
import { Chip } from "../chip/chip.ts";
import { toast } from "../toast/toast.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

const SLOW_MS = 150;

export const Switch = component({
  id: "switch",
  name: ["开关", "Switch"],
  purpose: ["立即生效的开关，用于设置、模块启停或显示选项，锁定时直接写明原因。", "An instant auto-saved on/off toggle for a setting, module, or display option, showing why when locked."],
  props: {
    label: s.words(),
    on: s.bound(s.flag()),
    note: s.optional(s.words()),
    scope: s.optional(s.choice("team", "person", "device")),
    impact: s.optional(s.words()),
    locked: s.optional(s.words()),
    onChange: s.optional(s.act<[next: boolean]>()),
    onReset: s.optional(s.act()),
    first: s.preset(s.flag(), false),
  },
  words: {
    team: ["团队", "Team"],
    person: ["个人", "Person"],
    device: ["这台设备", "This device"],
    reset: ["恢复默认", "Reset"],
    failed: ["未能保存更改，已恢复原状态。", "Could not save change; reverted."],
  },
  role: "switch",
  keys: [
    { press: " ", does: ["切换开关并立即保存", "Toggles and saves immediately"] },
    { press: "Enter", does: ["切换开关并立即保存", "Toggles and saves immediately"] },
  ],
  states: {
    off: ["关闭", "Off"],
    on: ["开启", "On"],
    scoped: ["带范围与恢复默认", "With scope and reset"],
    busy: ["正在切换模块", "Switching asynchronously"],
    locked: ["被策略锁定，并说明原因", "Locked, with the reason"],
    long: ["长说明与窄屏换行", "Long text wrapping cleanly"],
  },
}, ui => {
  const control = createRef<HTMLButtonElement>();
  const busy = state(false), slow = state(false);
  let told = false;

  const toggle = () => {
    const { on, locked, onChange } = ui.props.peek();
    if (locked || busy.peek()) return;
    const prev = on.peek(), next = !prev;
    on.value = next;
    if (!onChange) return;
    let work: unknown;
    try {
      work = onChange(next);
    } catch (error) {
      on.value = prev;
      toast(ui.ground, { text: ui.words("failed"), tone: "crit" });
      ui.ground.report(error);
      return;
    }
    if (typeof (work as PromiseLike<unknown> | null)?.then !== "function") return;
    busy.value = true;
    let timer: End | null = ui.life.after(SLOW_MS, () => { slow.value = true; });
    const done = () => {
      timer?.();
      timer = null;
      busy.value = false;
      slow.value = false;
    };
    void Promise.resolve(work).then(done, error => {
      done();
      if (on.peek() === next) on.value = prev;
      toast(ui.ground, { text: ui.words("failed"), tone: "crit" });
      ui.ground.report(error);
    });
  };

  ui.drawn(() => {
    if (told || !control.current) return;
    told = true;
    hint(ui.ground, ui.life, control.current, {
      text: () => {
        const { locked } = ui.props.peek();
        return locked ? ui.say(locked) : null;
      },
    });
  });

  return ({ label, on, note, scope, impact, locked, onReset, first }) => {
    const active = on.value;
    const described = [note && ui.id("note"), impact && ui.id("impact"), locked && ui.id("locked")].filter(Boolean).join(" ") || undefined;
    return createElement("div", ui.at(undefined, { on: active, locked: Boolean(locked), busy: busy.value, slow: slow.value }),
      createElement("div", ui.at("head"),
        createElement("span", { ...ui.at("label"), id: ui.id("label"), onClick: toggle }, ui.say(label)),
        scope && createElement(Chip, { label: ui.words(scope) }),
        onReset && !locked && createElement("span", ui.at("reset"),
          createElement(UnfoldingAction, { icon: "undo-2", label: ui.words("reset"), toward: "end", onPress: onReset }))),
      createElement("button", {
        ...ui.at("control"),
        ref: control,
        type: "button",
        role: "switch",
        "aria-checked": active,
        "aria-labelledby": ui.id("label"),
        "aria-describedby": described,
        "aria-disabled": locked ? true : undefined,
        "aria-busy": busy.value || undefined,
        "data-first": first ? "" : undefined,
        onClick: toggle,
      },
      createElement("span", { ...ui.at("track"), "aria-hidden": "true" },
        createElement("span", ui.at("thumb")))),
      (note || impact || locked) && createElement("div", ui.at("meta"),
        note && createElement("p", { ...ui.at("note"), id: ui.id("note") }, ui.say(note)),
        impact && createElement("p", { ...ui.at("impact"), id: ui.id("impact") }, ui.say(impact)),
        locked && createElement("p", { ...ui.at("locked"), id: ui.id("locked") },
          createElement(Icon, { name: "lock" }),
          createElement("span", { class: "orbit" }, ui.say(locked)))));
  };
});

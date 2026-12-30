import { createContext, createElement, createRef } from "preact";
import { component, state } from "../component.ts";
import { hint } from "../hint.ts";
import { Icon } from "../icon.ts";
import { s } from "../schema.ts";
import { fill, type Words } from "../words.ts";
import { Button } from "../parts/button/button.ts";
import { Chip } from "../parts/chip/chip.ts";
import { UnfoldingAction } from "../parts/unfolding-action/unfolding-action.ts";

export type FieldPlace = "dialog" | "settings" | "cell" | "slip";

export type ForeignEdit = {
  readonly who?: Words | undefined;
  readonly value: string;
  readonly keep: () => void;
  readonly take: () => void;
};

export type FieldIds = {
  readonly control: string;
  readonly label: string;
  readonly note: string;
  readonly locked: string;
  readonly problem: string;
};

export const FieldContext = createContext<FieldIds | null>(null);

export const fieldIds = (ui: { id(part: string): string }): FieldIds => ({
  control: ui.id("control"),
  label: ui.id("label"),
  note: ui.id("note"),
  locked: ui.id("locked"),
  problem: ui.id("problem"),
});

export const describedOf = (ids: FieldIds, has: { readonly note?: unknown; readonly locked?: unknown; readonly problem?: unknown }): string | undefined =>
  [has.note && ids.note, has.locked && ids.locked, has.problem && ids.problem].filter(Boolean).join(" ") || undefined;

export type ProblemGate = {
  focus(): void;
  leave(): void;
  press(): void;
  typed(): void;
  shown(problem: Words | undefined): Words | undefined;
};

export function problemGate(): ProblemGate {
  const armed = state(false), focused = state(false);
  let held = false;
  return {
    focus() { focused.value = true; },
    leave() { focused.value = false; },
    press() { armed.value = true; },
    typed() { if (!held) armed.value = false; },
    shown(problem) {
      const visible = problem && (!focused.value || armed.value || held) ? problem : undefined;
      held = Boolean(visible);
      return visible;
    },
  };
}

export const Field = component({
  id: "field-frame",
  name: ["字段框架", "Field frame"],
  purpose: ["所有输入字段共用的对齐框架：标签、范围、说明、锁定原因、他人修改与纠错提示始终在同一条线上。", "Shared alignment frame for every field: label, scope, help, lock reason, foreign edits, and validation error on one line."],
  props: {
    label: s.words(),
    place: s.preset(s.choice("dialog", "settings", "cell", "slip"), "dialog"),
    note: s.optional(s.words()),
    problem: s.optional(s.words()),
    locked: s.optional(s.words()),
    scope: s.optional(s.choice("team", "person", "device")),
    onReset: s.optional(s.act()),
    changed: s.optional(s.own<ForeignEdit>()),
    framed: s.preset(s.flag(), true),
    invalid: s.preset(s.flag(), false),
    controlId: s.optional(s.text()),
    labelId: s.optional(s.text()),
    noteId: s.optional(s.text()),
    lockedId: s.optional(s.text()),
    problemId: s.optional(s.text()),
    below: s.optional(s.slot()),
    children: s.optional(s.slot()),
  },
  words: {
    team: ["团队", "Team"],
    person: ["个人", "Person"],
    device: ["这台设备", "This device"],
    reset: ["恢复默认", "Reset"],
    useDefault: ["恢复默认", "Use default"],
    otherWrote: ["他人刚改为了：", "Changed by others to:"],
    whoWrote: ["{who}刚改为了：", "{who} changed this to:"],
    keepMine: ["保留我的", "Keep mine"],
    takeTheirs: ["采用对方", "Take theirs"],
  },
  role: "group",
  keys: [],
  states: {
    dialog: ["弹窗中的纵向字段", "Stacked field in a dialog"],
    settings: ["设置中的对照行", "Aligned row in settings"],
    cell: ["表格单元格中的紧凑字段", "Compact field in a table cell"],
    slip: ["浮卡里的字段：名称只读给读屏，纠错写在下面", "In a popover: the name is only read aloud, and validation errors appear below"],
    wrong: ["纠错提示不移动邻居", "Validation error without shifting neighbors"],
    locked: ["锁定原因直接可见", "Visible lock reason"],
    changed: ["保留输入并对照他人修改", "Foreign edit with keep/take"],
  },
}, ui => {
  const controlBox = createRef<HTMLDivElement>();
  let told = false;
  ui.drawn(() => {
    if (told || !controlBox.current) return;
    told = true;
    hint(ui.ground, ui.life, controlBox.current, {
      text: () => {
        const { place, locked, problem } = ui.props.peek();
        if (place !== "cell") return null;
        return problem ? ui.say(problem) : locked ? ui.say(locked) : null;
      },
    });
  });

  return ({ label, place, note, problem, locked, scope, onReset, changed, framed, invalid, controlId, labelId, noteId, lockedId, problemId, below, children }) => {
    const ids: FieldIds = {
      control: controlId ?? ui.id("control"),
      label: labelId ?? ui.id("label"),
      note: noteId ?? ui.id("note"),
      locked: lockedId ?? ui.id("locked"),
      problem: problemId ?? ui.id("problem"),
    };
    const cell = place === "cell", slip = place === "slip", bare = cell || slip, stacked = place === "dialog" || place === "settings";
    const wrong = Boolean(problem) || invalid;
    const noteLine = !bare && note && !problem
      ? createElement("p", { ...ui.at("note"), id: ids.note }, ui.say(note))
      : null;
    const trouble = !cell
      ? createElement("div", ui.at("trouble"),
          createElement("p", { ...ui.at("problem"), id: ids.problem, role: "status" }, problem && ui.say(problem)),
          slip && problem && onReset && createElement(Button, { label: ui.words("useDefault"), onPress: onReset }))
      : null;
    const head = createElement("div", { ...ui.at("head"), "data-unseen": bare ? "" : undefined },
      createElement("label", { ...ui.at("label"), id: ids.label, for: ids.control }, ui.say(label)),
      !bare && scope && createElement(Chip, { label: ui.words(scope) }),
      !bare && onReset && !locked && createElement("span", ui.at("reset"),
        createElement(UnfoldingAction, { icon: "undo-2", label: ui.words("reset"), toward: "end", onPress: onReset })));
    const control = createElement("div", { ...ui.at("control"), ref: controlBox },
      createElement(FieldContext.Provider, { value: ids }, children));
    const under = [
      !cell && below && createElement("div", ui.at("below"), below),
      !cell && locked && createElement("p", { ...ui.at("locked"), id: ids.locked },
        createElement(Icon, { name: "lock" }),
        createElement("span", { class: "orbit" }, ui.say(locked))),
      cell && locked && createElement("span", { class: "orbit", id: ids.locked, "data-unseen": "" }, ui.say(locked)),
      changed && createElement("div", { ...ui.at("changed"), role: "status" },
        createElement("p", ui.at("changed-said"),
          ui.say(changed.who ? fill(ui.words("whoWrote"), { who: changed.who }) : "otherWrote"),
          " ",
          createElement("span", ui.at("changed-quote"), changed.value)),
        createElement("div", ui.at("changed-acts"),
          createElement(Button, { label: ui.words("keepMine"), onPress: changed.keep }),
          createElement(Button, { label: ui.words("takeTheirs"), onPress: changed.take }))),
      cell && problem && createElement("span", { class: "orbit", id: ids.problem, role: "status", "data-unseen": "" }, ui.say(problem)),
    ];
    return createElement("div", ui.at(undefined, { place, wrong, locked: Boolean(locked), framed }),
      stacked ? [head, control, trouble, noteLine, ...under] : [head, noteLine, control, ...under, trouble]);
  };
});

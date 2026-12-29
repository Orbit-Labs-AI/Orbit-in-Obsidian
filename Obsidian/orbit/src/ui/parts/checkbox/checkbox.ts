import { createElement, createRef } from "preact";
import { component } from "../../component.ts";
import { hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { s } from "../../schema.ts";

export const Checkbox = component({
  id: "checkbox",
  name: ["复选框", "Checkbox"],
  purpose: ["用于列表多选、清单条目、多选投票或表单确认，不用于立即保存的设置。", "For multi-item selection, checklists, multi-choice votes, or form consent — not for auto-saving settings."],
  props: {
    label: s.words(),
    checked: s.bound(s.flag()),
    mixed: s.preset(s.flag(), false),
    words: s.preset(s.choice("shown", "hidden"), "shown"),
    content: s.optional(s.slot()),
    note: s.optional(s.words()),
    blocked: s.optional(s.words()),
    problem: s.optional(s.words()),
    reserve: s.preset(s.flag(), false),
    /** "quiet" for a list in which nearly all are ticked, so that the eye finds the one that isn't. */
    tone: s.preset(s.choice("main", "quiet"), "main"),
    onChange: s.optional(s.act<[next: boolean, shift: boolean]>()),
    first: s.preset(s.flag(), false),
  },
  words: {},
  role: "checkbox",
  keys: [
    { press: " ", does: ["勾选或取消勾选", "Checks or unchecks"] },
  ],
  states: {
    unchecked: ["未勾选", "Unchecked"],
    checked: ["已勾选", "Checked"],
    mixed: ["部分选中", "Indeterminate"],
    blocked: ["不能勾选，并说明原因", "Disabled, with the reason"],
    wrong: ["必填未勾，并说明原因", "Invalid, with the reason"],
    long: ["长文字换行，方框对齐首行", "Long label wrapping, aligned to line 1"],
    row: ["列表行选择框", "Row selection without visible label"],
    quiet: ["几乎全勾上的列表里，只有没勾的显眼", "In a list where nearly all are ticked, only the empty one stands out"],
  },
}, ui => {
  const input = createRef<HTMLInputElement>();
  const row = createRef<HTMLLabelElement>();
  let shifted = false, told = false;

  const toggle = (event: Event, fromClick: boolean) => {
    const { checked, blocked, onChange } = ui.props.peek();
    const shift = shifted || Boolean((event as MouseEvent).shiftKey);
    shifted = false;
    if (blocked) {
      event.preventDefault();
      if (input.current) input.current.checked = checked.peek();
      return;
    }
    if (fromClick) return;
    const next = !checked.peek();
    checked.value = next;
    onChange?.(next, shift);
  };

  ui.drawn(() => {
    if (input.current) input.current.indeterminate = ui.props.peek().mixed;
    if (told || !row.current) return;
    told = true;
    hint(ui.ground, ui.life, row.current, {
      text: () => {
        const { blocked } = ui.props.peek();
        return blocked ? ui.say(blocked) : null;
      },
    });
  });

  return ({ label, checked, mixed, words, content, note, blocked, problem, reserve, tone, first }) => {
    const on = checked.value;
    const hidden = words === "hidden";
    const described = [note && ui.id("note"), blocked && ui.id("blocked"), problem && ui.id("problem")].filter(Boolean).join(" ") || undefined;
    return createElement("div", ui.at(undefined, { checked: on, mixed, blocked: Boolean(blocked), wrong: Boolean(problem), compact: hidden, tone }),
      createElement("label", {
        ...ui.at("row"),
        ref: row,
        for: ui.id("input"),
        onPointerDown: (event: PointerEvent) => { shifted = event.shiftKey; },
      },
      createElement("span", ui.at("hit"),
        createElement("input", {
          ...ui.at("input"),
          ref: input,
          id: ui.id("input"),
          type: "checkbox",
          checked: on,
          "aria-checked": mixed ? "mixed" : undefined,
          "aria-disabled": blocked ? true : undefined,
          "aria-invalid": problem ? true : undefined,
          "aria-errormessage": problem ? ui.id("problem") : undefined,
          "aria-describedby": described,
          "data-first": first ? "" : undefined,
          onClick: (event: MouseEvent) => {
            shifted = shifted || event.shiftKey;
            if (ui.props.peek().blocked) event.preventDefault();
          },
          onChange: (event: Event) => toggle(event, false),
        }),
        createElement("span", { ...ui.at("box"), "aria-hidden": "true" },
          mixed ? createElement(Icon, { name: "minus" }) : on ? createElement(Icon, { name: "check" }) : null)),
      createElement("span", { ...ui.at("label"), "data-unseen": hidden ? "" : undefined },
        content ?? ui.say(label))),
      (!hidden && (note || blocked || problem || reserve)) && createElement("div", ui.at("meta"),
        note && createElement("p", { ...ui.at("note"), id: ui.id("note") }, ui.say(note)),
        blocked && createElement("p", { ...ui.at("blocked"), id: ui.id("blocked") },
          createElement(Icon, { name: "lock" }),
          createElement("span", { class: "orbit" }, ui.say(blocked))),
        (problem || reserve) && createElement("p", { ...ui.at("problem"), id: ui.id("problem"), role: "status" }, problem && ui.say(problem))),
      hidden && blocked && createElement("span", { class: "orbit", id: ui.id("blocked"), "data-unseen": "" }, ui.say(blocked)));
  };
});

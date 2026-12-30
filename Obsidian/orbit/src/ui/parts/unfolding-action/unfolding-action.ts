import { createElement, createRef } from "preact";
import { component, state } from "../../component.ts";
import { hint, isCut } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { naming } from "../../names.ts";
import { pressing, type From } from "../../press.ts";
import { s } from "../../schema.ts";
import { freeBeside } from "./free.ts";

export const UnfoldingAction = component({
  id: "unfolding-action",
  name: ["展开操作", "Unfolding action"],
  purpose: ["工具栏、行内和边上的操作：平时只有图标，指针或键盘靠近时文字在旁边展开，旁边的东西不动；手指按住时说出名称。", "An action in a toolbar, a row or at an edge: an icon whose words unfold beside it when pointer or keyboard comes near, while nothing around it moves. To a finger that is held on it, it says its name."],
  props: {
    icon: s.icon(),
    sign: s.optional(s.slot()),
    label: s.words(),
    short: s.optional(s.words()),
    /** What it does. While a promise is under way it is busy and takes no second press. With `menu(…)` or `popover(…)` it opens one and closes it again. */
    onPress: s.act<[from: From]>(),
    /** "icon" is for a sign that everybody knows, such as More at the end of each row: its words come only on a slip. The last four belong to a Toolbar: it keeps the place for the words, puts them on a slip, or folds the action into its menu. */
    words: s.preset(s.choice("unfold", "shown", "icon", "row", "column", "slip", "folded"), "unfold"),
    /** The side on which there is most often free ground. If a control stands there, the words go to the other side or onto a slip. */
    toward: s.preset(s.choice("end", "start"), "end"),
    tone: s.preset(s.choice("quiet", "here", "danger"), "quiet"),
    pressed: s.optional(s.flag()),
    /** Why it cannot be used now. An action without a reason is not switched off. */
    blocked: s.optional(s.words()),
    /** One stop of a group that is walked through with the arrow keys. */
    stop: s.preset(s.flag(), true),
    /** The name the action is known by in the page, as `data-orbit-action`. */
    action: s.optional(s.text()),
  },
  words: {},
  role: "button",
  keys: [{ press: "Enter", does: ["执行操作", "Does it"] }, { press: " ", does: ["执行操作", "Does it"] }],
  states: {
    rest: ["平时只有图标", "At rest, only the icon"],
    shown: ["文字一直可见", "Words always shown"],
    pressed: ["已打开", "Switched on"],
    busy: ["正在执行", "Busy"],
    blocked: ["暂时不能用，并说明原因", "Not usable now, with the reason"],
  },
}, ui => {
  const button = createRef<HTMLButtonElement>(), said = createRef<HTMLElement>(), side = state<"end" | "start" | "none" | null>(null), brief = state(false);
  let widest = 0, watched = false;
  const { busy, slow, press, popup } = pressing(ui, () => ui.props.peek());
  const { turn, reach } = naming(ui);
  const look = () => {
    const { words, toward } = ui.props.peek();
    if (words !== "unfold" || !button.current || !said.current) return;
    if (button.current.ownerDocument.defaultView!.getComputedStyle(said.current).position !== "absolute") { side.value = null; return; }
    const at = button.current, width = said.current.offsetWidth, other = toward === "end" ? "start" : "end";
    side.value = freeBeside(at, width, toward) ? toward : freeBeside(at, width, other) ? other : "none";
  };
  ui.life.effect(() => { if (turn.value === "mine") look(); });
  const byFinger = () => ui.ground.win.peek().matchMedia?.("(hover: none)").matches ?? false;
  let told = false;
  ui.drawn(() => {
    if (told || !button.current) return;
    told = true;
    hint(ui.ground, ui.life, button.current, {
      turn, soon: true,
      text: () => { const { blocked, label, words } = ui.props.peek(); return blocked ? ui.say(blocked) : words === "slip" || words === "icon" || (words === "unfold" || words === "row") && byFinger() || side.peek() === "none" || brief.peek() ? ui.say(label) : null; },
      side: () => { const { words, toward } = ui.props.peek(); return words !== "slip" ? "below" : toward === "start" ? "before" : "after"; },
    });
  });
  ui.drawn(() => {
    if (!button.current) return;
    if (!watched) {
      watched = true;
      ui.life.size(button.current, ({ width }) => { if (width > widest) { widest = width; brief.value = false; } });
    }
    const { words, short } = ui.props.peek();
    if (!brief.peek() && words === "shown" && short && said.current && isCut(said.current)) brief.value = true;
  });
  return ({ icon, sign, label, short, words, toward, tone, pressed, blocked, stop, action }) =>
    createElement("button", {
      ...ui.at(undefined, { words, toward: side.value ?? toward, tone, slow: slow.value, blocked: Boolean(blocked), named: turn.value === "mine" }),
      ...(action ? { "data-orbit-action": action } : {}),
      type: "button", ref: button, onClick: press, ...reach, tabIndex: stop ? undefined : -1,
      "aria-pressed": pressed, ...popup(words === "column" || words === "slip"),
      "aria-busy": busy.value || undefined, "aria-disabled": blocked ? true : undefined, "aria-describedby": blocked ? ui.id("why") : undefined,
    },
    !slow.value && sign ? sign : createElement(Icon, { name: slow.value ? "refresh-cw" : icon }),
    createElement("span", { ...ui.at("words"), ref: said, "data-unseen": words === "icon" ? "" : undefined }, ui.say(brief.value && short ? short : label)),
    blocked && createElement("span", { ...ui.at("why"), id: ui.id("why"), hidden: true }, ui.say(blocked)));
});

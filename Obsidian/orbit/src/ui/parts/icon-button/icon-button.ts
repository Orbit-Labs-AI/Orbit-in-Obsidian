import { createElement, createRef } from "preact";
import { component, state } from "../../component.ts";
import { hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { s } from "../../schema.ts";

export const IconButton = component({
  id: "icon-button",
  name: ["图标按钮", "Icon button"],
  purpose: ["一个动作：平时只有图标，指针、手指或键盘靠近时展开文字。", "One action: an icon whose words unfold when a pointer, a finger or the keyboard comes near."],
  props: {
    icon: s.icon(),
    label: s.words(),
    /** What it does. While a promise is under way it is busy and takes no second press. */
    onPress: s.act(),
    words: s.preset(s.choice("unfold", "shown"), "unfold"),
    /** The side with free ground: the words lie over it and never over a neighbour. */
    toward: s.preset(s.choice("end", "start"), "end"),
    tone: s.preset(s.choice("quiet", "strong", "danger"), "quiet"),
    pressed: s.optional(s.flag()),
    /** Why it cannot be used now. A button without a reason is not switched off. */
    blocked: s.optional(s.words()),
  },
  words: {},
  role: "button",
  keys: [{ press: "Enter", does: ["执行动作", "Does it"] }, { press: " ", does: ["执行动作", "Does it"] }],
  states: {
    rest: ["平时只有图标", "At rest, only the icon"],
    shown: ["文字一直可见", "Words always shown"],
    pressed: ["已打开", "Switched on"],
    busy: ["正在执行", "Busy"],
    blocked: ["暂时不能用，并说明原因", "Not usable now, with the reason"],
  },
}, ui => {
  const busy = state(false), button = createRef<HTMLButtonElement>();
  const press = () => {
    const { onPress, blocked } = ui.props.peek();
    if (busy.peek() || blocked) return;
    let work: unknown;
    try { work = onPress(); } catch (error) { return ui.ground.report(error); }
    if (typeof work !== "object" || work === null || !("then" in work)) return;
    busy.value = true;
    void Promise.resolve(work).catch(error => ui.ground.report(error)).finally(() => { busy.value = false; });
  };
  let told = false;
  ui.drawn(() => {
    if (told || !button.current) return;
    told = true;
    hint(ui.ground, ui.life, button.current, { text: () => { const { blocked } = ui.props.peek(); return blocked ? ui.say(blocked) : null; } });
  });
  return ({ icon, label, words, toward, tone, pressed, blocked }) =>
    createElement("button", {
      ...ui.at(undefined, { words, toward, tone, busy: busy.value, blocked: Boolean(blocked) }),
      type: "button", ref: button, onClick: press,
      "aria-pressed": pressed, "aria-busy": busy.value || undefined, "aria-disabled": blocked ? true : undefined, "aria-describedby": blocked ? ui.id("why") : undefined,
    },
    createElement(Icon, { name: icon }),
    createElement("span", ui.at("words"), ui.say(label)),
    blocked && createElement("span", { ...ui.at("why"), id: ui.id("why"), hidden: true }, ui.say(blocked)));
});

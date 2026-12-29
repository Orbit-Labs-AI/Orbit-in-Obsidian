import { createElement } from "preact";
import { component, state, type State } from "../../component.ts";
import type { Host } from "../../host.ts";
import { Icon } from "../../icon.ts";
import { s } from "../../schema.ts";
import { Chip } from "../chip/chip.ts";

/** What was open stays open while the program runs; after a restart every page is calm again. */
const remembered = new WeakMap<Host, Map<string, State<boolean>>>();
function openAt(host: Host, place: string): State<boolean> {
  let all = remembered.get(host);
  if (!all) remembered.set(host, all = new Map());
  let open = all.get(place);
  if (!open) all.set(place, open = state(false));
  return open;
}

export const Disclosure = component({
  id: "disclosure",
  name: ["折叠区", "Disclosure"],
  purpose: ["页面里可以收起的一段：检查结果、完成的任务、Agent 的步骤。打开后接着原来的栏位往下写。多数人用不到的设置用高级。", "A part of the page that folds: checks, finished tasks, the steps of an agent. Open, it goes on in the same column. Settings that most people never need belong into Advanced."],
  props: {
    title: s.words(),
    /** What is in it, in a few words, so that nobody has to open it to know: "3 checks passed". */
    summary: s.optional(s.words()),
    /** One sentence below the title. */
    note: s.optional(s.words()),
    /** Whether it is open, if the view decides that too, for a check that failed or a search that found something inside. */
    open: s.optional(s.bound(s.flag())),
    /** The name under which it is remembered until the program ends, if the view does not decide. */
    place: s.optional(s.text()),
    /** What one can do with the whole part, at the end of the title. */
    action: s.optional(s.slot()),
    /** Without it the part itself stands somewhere else, and the view that decides `open` folds it. */
    children: s.optional(s.slot()),
  },
  words: {},
  role: "region",
  keys: [{ press: "Enter", does: ["打开或收起", "Opens or folds it"] }, { press: " ", does: ["打开或收起", "Opens or folds it"] }],
  states: {
    folded: ["收起，标题说明里面有什么", "Folded; the title says what is inside"],
    open: ["打开", "Open"],
  },
}, ui => {
  const { place } = ui.props.peek(), own = place ? openAt(ui.host, place) : state(false);
  let drawn = false;
  return ({ title, summary, note, open = own, action, children }) => {
    const shown = open.value;
    drawn ||= shown;
    return createElement("section", ui.at(undefined, { open: shown }),
      createElement("div", ui.at("head"),
        createElement("h3", ui.at("heading"), createElement("button", {
          ...ui.at("title"), type: "button", id: ui.id("title"), "aria-expanded": shown, "aria-controls": children ? ui.id("body") : undefined, "aria-describedby": note ? ui.id("note") : undefined, onClick: () => { open.value = !shown; },
        },
        createElement("span", { class: "orbit" }, ui.say(title)),
        createElement("span", ui.at("sign"), createElement(Icon, { name: "chevron-right" })),
        summary && createElement(Chip, { label: summary }))),
        action),
      note && createElement("p", { ...ui.at("note"), id: ui.id("note") }, ui.say(note)),
      children && createElement("div", { ...ui.at("body"), id: ui.id("body"), role: "region", "aria-labelledby": ui.id("title"), hidden: !shown }, drawn && children));
  };
});

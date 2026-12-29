import { createElement, createRef } from "preact";
import { component, h, state, type Child, type State } from "../../component.ts";
import { claimKeys, focusDialog, inFront, openLayer, type Layer } from "../../layers.ts";
import type { From, Opens } from "../../press.ts";
import { s } from "../../schema.ts";
import { assertWords, fill, type NonEmptyWords, type Words } from "../../words.ts";
import { AlertBar } from "../alert-bar/alert-bar.ts";
import { Button } from "../button/button.ts";
import { toast } from "../toast/toast.ts";

/** So many names are written out; the others are one press away. */
const NAMED = 5;

export type ConfirmSpec = {
  /** A question that names the act and how much it concerns: "Delete 3 comments for good?" */
  readonly title: Words;
  /** What happens, to whom, and whether it can be brought back. */
  readonly says: Words;
  /** The names of what it concerns. */
  readonly items?: readonly string[] | undefined;
  /** One more thing to decide, such as a Checkbox for what goes along with it. */
  readonly also?: Child;
  /** The act by its verb, never "OK". The question stays until it has ended, and longer if it fails or answers with false. `blocked` says why it can't be done now. */
  readonly act: { readonly label: Words; readonly onPress: (from: From) => unknown; readonly blocked?: Words | undefined };
  /** "main" for what destroys nothing, such as a request to somebody else's agent. */
  readonly tone?: "danger" | "main" | undefined;
};

type CheckedSpec<T extends Words, C extends Words, L extends Words> = Omit<ConfirmSpec, "title" | "says" | "act"> & {
  readonly title: T & NonEmptyWords<T>;
  readonly says: C & NonEmptyWords<C>;
  readonly act: Omit<ConfirmSpec["act"], "label"> & { readonly label: L & NonEmptyWords<L> };
};

export const Confirm = component({
  id: "confirm",
  name: ["确认", "Confirm"],
  purpose: ["做撤销不能完全收回的事之前问一次：说清会发生什么，按钮就是那个动作。能撤销的直接做，再用短提示给出“撤销”。", "Asks once before something that Undo cannot bring back in full: it says what happens, and its button is that act. What can be undone is done at once, with a Toast that has the Undo."],
  props: { spec: s.own<() => ConfirmSpec>(), layer: s.own<Layer>(), from: s.own<From>(), busy: s.own<State<boolean>>() },
  words: { cancel: ["取消", "Cancel"], doing: ["正在执行，无法取消", "In progress; cannot cancel"], more: ["还有 {count} 项", "{count} more"], failed: ["操作未完成：{reason}。", "Could not complete: {reason}."] },
  role: "alertdialog",
  keys: [{ press: "Escape", does: ["取消", "Cancels"] }, { press: "Tab", does: ["在按钮之间移动", "Moves between the buttons"] }],
  states: {
    rest: ["删除：焦点先在“取消”上", "Something is deleted; the focus begins on Cancel"],
    main: ["不删除东西，只是需要同意", "Nothing is destroyed; it only needs a yes"],
    items: ["涉及很多项，先列出前几项", "It concerns many; the first ones are named"],
    trouble: ["没有完成，问题还在", "It did not work, and the question stays"],
  },
}, ui => {
  const { layer, spec, from, busy } = ui.props.peek(), slip = createRef<HTMLElement>(), all = state(false), failure = state<Words | null>(null);
  let begun = false;
  ui.drawn(() => {
    if (begun || !slip.current) return;
    begun = true;
    const { element } = layer, buttons = slip.current.querySelectorAll<HTMLElement>(".orbit-confirm-foot > button");
    element.setAttribute("role", "alertdialog");
    element.setAttribute("aria-labelledby", ui.id("title"));
    element.setAttribute("aria-describedby", ui.id("says"));
    focusDialog(layer, [slip.current], { target: spec().tone === "main" ? undefined : buttons[0] });
  });
  claimKeys(ui.ground, ui.life, event => event.key === "Escape" && busy.peek() && inFront(ui.ground).at(-1) === layer.element);
  const act = async ({ event }: From) => {
    const { act: { blocked, onPress } } = spec();
    if (blocked || busy.peek()) return;
    busy.value = true;
    failure.value = null;
    try { if (await onPress({ ...from, event }) !== false) layer.close("done"); } catch (error) {
      ui.host.report(error);
      const text = fill(ui.words("failed"), { reason: error instanceof Error ? error.message : String(error) });
      if (layer.open) failure.value = text; else toast(ui.host.home, { tone: "crit", text });
    } finally { busy.value = false; }
  };
  return () => {
    const { title, says, items = [], also, tone = "danger", act: { label, blocked } } = spec(), shown = all.value ? items : items.slice(0, NAMED), rest = items.length - shown.length;
    return [
      createElement("div", { ...ui.at("cover"), onClick: () => { if (!busy.peek()) layer.close("outside"); } }),
      createElement("section", { ...ui.at(undefined, { "pull-surface": true }), ref: slip },
        createElement("h2", { ...ui.at("title"), id: ui.id("title") }, ui.say(assertWords(title, "confirm.title"))),
        createElement("p", { ...ui.at("says"), id: ui.id("says") }, ui.say(assertWords(says, "confirm.says"))),
        items.length > 0 && createElement("ul", ui.at("items"), shown.map((name, index) => createElement("li", { ...ui.at("item"), key: index }, name)),
          rest > 0 && createElement("li", { ...ui.at("item"), key: "more" }, h(Button, { label: fill(ui.words("more"), { count: rest }), onPress: () => { all.value = true; } }))),
        also,
        failure.value && h(AlertBar, { tone: "crit", text: failure.value }),
        createElement("footer", ui.at("foot"),
          h(Button, { label: ui.words("cancel"), blocked: busy.value ? ui.words("doing") : undefined, onPress: () => layer.close("closed") }),
          h(Button, { label: assertWords(label, "confirm.act.label"), tone, blocked, onPress: act }))),
    ];
  };
});

/** What an action or a line of a menu does that needs a yes first. A function is asked again when a signal that it read has changed, for a question whose matter may change while it stands. */
export function confirm<const T extends Words, const C extends Words, const L extends Words>(spec: CheckedSpec<T, C, L> | (() => CheckedSpec<T, C, L>)): Opens {
  const now = typeof spec === "function" ? spec : () => spec, open = (from: From) => {
    const busy = state(false);
    return openLayer(from.ground, from.ground.view, { kind: "dialog", holds: () => busy.peek(), draw: layer => createElement(Confirm, { spec: now, layer, from, busy }) });
  };
  return Object.assign(open, { opens: "dialog" } as const);
}

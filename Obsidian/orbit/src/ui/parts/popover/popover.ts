import { createElement, createRef } from "preact";
import { component, type Child } from "../../component.ts";
import { composing, openLayer, tabbable, type Layer, type LayerOptions } from "../../layers.ts";
import type { From, Opens } from "../../press.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

/** On a phone the focus in one of these calls the keyboard, which nobody has asked for yet. */
const WRITTEN_IN = "input, textarea, [contenteditable]";

export const Popover = component({
  id: "popover",
  name: ["浮卡", "Popover"],
  purpose: ["在按下的地方打开的一小片：几个控件，或者要读的一段说明。点外面或按 Esc 就收起；整件事用弹窗。", "A slip at the place that was pressed, for a few controls or something to read. A press outside or Escape closes it. A whole item opens in a dialog."],
  props: {
    title: s.words(),
    /** Whether the title stands there or is only read aloud, because the word that opened it already says it. */
    head: s.preset(s.choice("shown", "heard"), "shown"),
    layer: s.own<Layer>(),
    children: s.optional(s.slot()),
  },
  words: { close: ["关闭", "Close"] },
  role: "dialog",
  keys: [
    { press: "Escape", does: ["收起，回到打开它的地方", "Closes it and goes back to what opened it"] },
    { press: "Tab", does: ["在里面移动；过了最后一个就收起", "Moves within it; past the last stop it closes"] },
  ],
  states: {
    rest: ["几个控件，带标题", "A few controls below a title"],
    heard: ["没有标题，因为按钮已经说了", "Without a title, because the button has said it"],
    long: ["内容比窗口长时在里面滚动", "What does not fit scrolls inside"],
  },
}, ui => {
  const { layer } = ui.props.peek(), body = createRef<HTMLElement>(), slip = createRef<HTMLElement>();
  let begun = false, focused: HTMLElement | null = null;
  ui.drawn(() => {
    if (!body.current) return;
    const doc = body.current.ownerDocument;
    if (begun && (!focused || focused.isConnected || doc.activeElement !== doc.body)) return;
    begun = true;
    layer.element.setAttribute("role", "dialog");
    layer.element.setAttribute("aria-labelledby", ui.id("title"));
    const first = body.current.querySelector<HTMLElement>("[data-first]") ?? tabbable(body.current)[0], keyboard = first?.matches(WRITTEN_IN) && ui.host.hands.peek().keyboard === "screen";
    (keyboard ? layer.element : first ?? layer.element).focus({ preventScroll: true });
    if (first === doc.activeElement && first?.matches('input[data-first]:is([type="text"], [type="url"])')) (first as HTMLInputElement).select();
  });
  const byKey = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || composing(event)) return;
    const stops = tabbable(slip.current!), at = stops.indexOf(event.target as HTMLElement);
    if (at !== (event.shiftKey ? 0 : stops.length - 1)) return;
    if (event.shiftKey) event.preventDefault();
    layer.close("closed");
  };
  return ({ title, head, children }) => createElement("div", { ...ui.at(undefined, { head }), ref: slip, onKeyDown: byKey, onFocusIn: (event: FocusEvent) => { focused = event.target as HTMLElement; } },
    createElement("h2", { ...ui.at("title"), id: ui.id("title"), hidden: head === "heard" }, ui.say(title)),
    createElement("div", { ...ui.at("body", { "slip-body": true }), ref: body }, children),
    head === "shown" && createElement("div", ui.at("close"), createElement(UnfoldingAction, { icon: "x", label: ui.words("close"), toward: "start", onPress: () => layer.close("closed") })));
});

type Hold = NonNullable<LayerOptions["holds"]>;
export type CloseSlip = (() => void) & { readonly hold?: (check: Hold) => () => void };
type Slip = { readonly title: Words; readonly head?: "shown" | "heard"; readonly draw: (close: CloseSlip) => Child };

/** What an action does that opens a popover. `draw` follows what it reads while the popover is open. */
export function popover({ title, head, draw }: Slip): Opens {
  const open = ({ at, ground, life, spot }: From) => {
    let holds: Hold | undefined;
    const hold = (check: Hold) => {
      holds = check;
      return () => { if (holds === check) holds = undefined; };
    };
    return openLayer(ground, life, {
      kind: "popover", anchor: at, spot,
      holds: (...args) => holds?.(...args) ?? false,
      draw: layer => createElement(Popover, { title, head, layer }, draw(Object.assign(() => layer.close(), { hold }))),
    });
  };
  return Object.assign(open, { opens: "dialog" } as const);
}

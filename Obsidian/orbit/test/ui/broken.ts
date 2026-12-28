import { createElement } from "preact";
import { component, type Child, type Ui } from "../../src/ui/component.ts";

const plain = { name: ["坏样例", "Broken example"], purpose: ["让检查失败。", "Makes a check fail."], role: "group", props: {}, words: {}, keys: [], states: {} } as const;
type Setup = (ui: Ui<Record<never, never>, Record<never, never>>) => () => Child;
const make = (id: string, setup: Setup) => component({ ...plain, id }, setup);

const over = (name: string, presses: "auto" | "none") => make(name, () => () => createElement("div", { style: { display: "flex", width: "60px" } },
  createElement("style", null, `.${name} { position: relative } .${name}-words { position: absolute; left: 100%; opacity: 0; pointer-events: none } .${name}:hover .${name}-words { opacity: 1; pointer-events: ${presses} }`),
  createElement("button", { class: name }, "＋", createElement("span", { class: `${name}-words` }, "Words")), createElement("button", { class: "neighbour" }, "B")));

/** One mistake each, the way it is really made. Every check has to find its own. */
export const broken = {
  /** The words take their place when they appear, so the neighbour moves. */
  jumping: make("jumping", () => () => createElement("div", { style: { display: "flex" } },
    createElement("style", null, ".jumping-words { display: none } .jumping:hover .jumping-words { display: inline }"),
    createElement("button", { class: "jumping" }, "＋", createElement("span", { class: "jumping-words" }, "Words")), createElement("button", { class: "neighbour" }, "B"))),
  /** The words lie over the neighbour and take its presses. */
  covering: over("covering", "auto"),
  /** The words lie over the neighbour, and a press on them is a press on it. */
  seeThrough: over("see-through", "none"),
  /** Listens to every Escape, also to the one of the input method. */
  hasty: make("hasty", ui => {
    const open = { value: true };
    ui.life.on(ui.ground.win.peek(), "keydown", event => { if (event.key === "Escape") { open.value = false; document.querySelector(".hasty")?.remove(); } }, { capture: true });
    return () => createElement("div", { class: "hasty" }, createElement("input", null));
  }),
  /** Takes the document of the program instead of its own. */
  astray: make("astray", ui => {
    ui.drawn(() => { const extra = document.createElement("p"); extra.className = "astray-extra"; document.body.append(extra); });
    return () => createElement("p", null, "x");
  }),
  /** Starts things beside its life. */
  leaking: make("leaking", ui => {
    const seen: Element[] = [];
    window.addEventListener("resize", () => { seen.push(document.body); });
    ui.drawn(() => { new ResizeObserver(() => { seen.push(document.body); }).observe(document.body); });
    return () => createElement("p", null, "x");
  }),
  /** Moves for people who asked for no movement: the element does not carry our class. */
  restless: make("restless", () => () => createElement("div", null, createElement("style", null, "@keyframes restless { to { translate: 9px } } .restless { animation: restless 1s infinite }"), createElement("p", { class: "restless" }, "x"))),
  /** Throws while it draws. */
  throwing: make("throwing", () => () => { throw new Error("broken while drawing"); }),
};

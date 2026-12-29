import { component, h, mount, s, type Host, type Mounted } from "../../../src/ui/index.ts";
import type { Example } from "../../../src/ui/component.ts";
import { stock } from "../stock.ts";
import { inLanguage, type Words } from "../../../src/ui/words.ts";
import { codeOf } from "./code.ts";
import { stillOf } from "./still.ts";

const Shown = component({
  id: "gallery-example", name: ["样例", "Example"], purpose: ["显示一个样例。", "Shows one example."], role: "group",
  props: { example: s.own<Example>() }, words: {}, keys: [], states: { rest: ["平时", "At rest"] },
}, ui => ({ example }) => example.draw(ui.ground, ui.life));

/** These need the whole width; the others stand beside each other. */
const WIDE = new Set(["toolbar", "tree-table", "text-field", "plain-field", "writing-field", "picker", "date-field", "switch", "checkbox", "alert-bar", "kept-after-delete", "advanced", "foot-line", "dialog", "page", "interactive-block", "trend-chart", "bar-chart", "heatmap", "diagram", "chart-grid"]);
const words = { keys: ["按键", "Keys"], more: ["何时用它，何时不用：", "When to use it, and when not: "] } satisfies Record<string, Words>;

export type Shelf = { readonly part: string; readonly index: number; readonly example: Example; readonly mounted: Mounted; readonly element: HTMLElement };

/** Every component with every example, or only some, each example mounted by itself; with `stills` what a press opens can be seen beside its button. It knows nothing of the program around it but its Host. */
export function openGallery(host: Host, place: HTMLElement, only?: readonly string[], stills = false): { readonly shelves: readonly Shelf[]; end(): void } {
  const view = place.ownerDocument, shelves: Shelf[] = [], language = host.language.peek(), say = (text: Words) => inLanguage(text, language);
  const add = (parent: HTMLElement, tag: string, name: string, text = "") => { const element = view.createElement(tag); element.className = `orbit gallery-${name}`; element.textContent = text; parent.append(element); return element; };
  const root = add(place, "div", "parts"), wanted: ((next: () => void) => () => void)[] = [], active = view.activeElement as HTMLElement | null;
  for (const { group, declaration, examples } of stock) {
    if (only && !only.includes(declaration.id)) continue;
    const part = add(root, "section", "part"), head = add(part, "header", "head");
    part.dataset.id = declaration.id;
    const name = add(head, "h1", "name", say(declaration.name));
    add(name, "span", "other", declaration.name[language === "zh" ? 1 : 0]);
    add(head, "p", "purpose", say(declaration.purpose));
    const states = add(part, "div", "states");
    states.toggleAttribute("data-wide", group === "lists" || WIDE.has(declaration.id));
    examples.forEach((example, index) => {
      const box = add(states, "figure", "example"), caption = add(box, "figcaption", "caption", say(example.name)), ground = add(box, "div", "ground");
      caption.title = example.shows.map(state => say(declaration.states[state]!)).join(language === "zh" ? "；" : "; ");
      box.dataset.part = declaration.id;
      ground.id = `${declaration.id}-${index}`;
      if (example.height) ground.style.blockSize = example.height;
      if (stills) wanted.push(next => stillOf(host, ground, example.press, () => h(Shown, { example }), still => box.insertBefore(still, ground.nextSibling), next));
      add(box, "pre", "code", codeOf(example.draw));
      shelves.push({ part: declaration.id, index, example, element: ground, mounted: mount(host, ground, () => h(Shown, { example })) });
    });
    const foot = add(part, "footer", "foot");
    if (declaration.keys.length) add(foot, "p", "keys", `${say(words.keys)} ${declaration.keys.map(key => `${key.press === " " ? "Space" : key.press}${language === "zh" ? "：" : ": "}${say(key.does)}`).join(language === "zh" ? "；" : "; ")}`);
    const link = add(foot, "p", "keys", say(words.more)), page = add(link, "a", "page", `library/ui/design/stock/${declaration.id}.md`) as HTMLAnchorElement;
    page.href = `../design/stock/${declaration.id}.md`;
  }
  /** One after the other: two dialogs that are open at once would take the focus from each other. */
  let stop = () => {};
  const take = () => { const one = wanted.shift(); if (one) stop = one(take); else active?.focus({ preventScroll: true }); };
  take();
  return { shelves, end() { wanted.length = 0; stop(); for (const shelf of shelves) shelf.mounted.end(); root.remove(); } };
}

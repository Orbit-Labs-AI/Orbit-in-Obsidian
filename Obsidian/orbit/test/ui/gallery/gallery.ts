import { h, component, mount, s, type Host, type Mounted } from "../../../src/ui/index.ts";
import { stock } from "../../../src/ui/stock.ts";
import { inLanguage } from "../../../src/ui/words.ts";
import type { Example } from "../../../src/ui/component.ts";

const Shown = component({
  id: "gallery-example", name: ["样例", "Example"], purpose: ["显示一个样例。", "Shows one example."], role: "group",
  props: { example: s.own<Example>() }, words: {}, keys: [], states: { rest: ["平时", "At rest"] },
}, ui => ({ example }) => example.draw(ui.ground, ui.life));

export type Shelf = { readonly part: string; readonly index: number; readonly example: Example; readonly mounted: Mounted; readonly element: HTMLElement };

/** Every component with every example, each mounted by itself. It knows nothing of the program around it but its Host. */
export function openGallery(host: Host, place: HTMLElement): { readonly shelves: readonly Shelf[]; end(): void } {
  const view = place.ownerDocument, shelves: Shelf[] = [];
  const add = (parent: HTMLElement, tag: string, name: string, text = "") => { const element = view.createElement(tag); element.className = name; element.textContent = text; parent.append(element); return element; };
  const root = add(place, "main", "gallery");
  for (const { declaration, examples } of stock) {
    const part = add(root, "section", "gallery-part"); part.dataset.id = declaration.id;
    const language = host.language.peek();
    add(part, "h2", "gallery-name", inLanguage(declaration.name, language));
    add(part, "p", "gallery-text", inLanguage(declaration.purpose, language));
    examples.forEach((example, index) => {
      const box = add(part, "div", "gallery-example");
      box.dataset.part = declaration.id;
      add(box, "p", "gallery-text", inLanguage(example.name, language));
      const ground = add(box, "div", "gallery-ground");
      ground.id = `${declaration.id}-${index}`;
      shelves.push({ part: declaration.id, index, example, element: ground, mounted: mount(host, ground, () => h(Shown, { example })) });
    });
  }
  return { shelves, end() { for (const shelf of shelves) shelf.mounted.end(); root.remove(); } };
}

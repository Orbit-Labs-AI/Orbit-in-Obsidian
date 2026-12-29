import { createElement } from "preact";
import type { Child } from "./component.ts";
import type { Entries, Row } from "./entries.ts";
import { hint } from "./hint.ts";
import { Icon } from "./icon.ts";
import type { End } from "./life.ts";
import type { Rowset } from "./rowset.ts";
import { fill, type Words } from "./words.ts";

/** How high the line is that says where one is. */
export const PATH_PX = 30;
const FRESH: Words = ["上面有 {count} 条新的", "{count} new above"];
const hinted = new WeakMap<Rowset, { el: HTMLElement | null; stop: End | null; ref: (el: HTMLElement | null) => void }>();

function stepHint(set: Rowset): (el: HTMLElement | null) => void {
  let held = hinted.get(set);
  if (!held) {
    held = {
      el: null,
      stop: null,
      ref(el) {
        if (el === held!.el) return;
        held!.stop?.();
        held!.el = el;
        held!.stop = el ? hint(set.ground, set.life, el, {
          at: target => target.closest<HTMLElement>(".orbit-whereabouts-step"),
          text: part => part.scrollWidth > part.clientWidth + 1 ? part.textContent : null,
        }) : null;
      },
    };
    hinted.set(set, held);
  }
  return held.ref;
}

/** The heading and the wholes of the first row in sight, and how many rows have come above it. A press leads there; the arrow keys do the same. */
export function whereabouts(set: Rowset, name: Entries<Row>["name"], say: (words: Words) => string): Child {
  const above = Object.values(set.path.value), news = set.news.value, part = (name: string) => ({ class: `orbit orbit-whereabouts-${name}` });
  const fresh = news > 0 ? say(fill(FRESH, { count: news })) : "";
  return [
    createElement("span", { class: "orbit", role: "status", "data-unseen": "" }, fresh),
    (above.length > 0 || news > 0) && createElement("div", { class: "orbit orbit-whereabouts" },
      above.length > 0 && createElement("span", { ...part("steps"), ref: stepHint(set), "aria-hidden": "true" },
        above.map((line, at) => [at > 0 && createElement(Icon, { key: `${line.id}/`, name: "chevron-right" }), createElement("span", { ...part("step"), key: line.id, onClick: () => set.steps.to(set.rows.index(line.id)) }, line.group ? say(line.group.name) : name(line.row))]) as Child),
      news > 0 && createElement("button", { type: "button", ...part("news"), onClick: () => { set.rows.go(0); set.news.value = 0; } }, createElement(Icon, { name: "arrow-up" }), fresh)),
  ];
}

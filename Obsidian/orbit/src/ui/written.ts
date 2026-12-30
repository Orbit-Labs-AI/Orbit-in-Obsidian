import { createElement, Fragment } from "preact";
import { withoutMarks } from "../shared/markdown/plain.ts";
import type { Child } from "./component.ts";
import type { Host } from "./host.ts";
import type { Life } from "./life.ts";
import { Native } from "./native.ts";

const PRESSES = ["click", "auxclick", "keydown"] as const;

export function written(text: string, host: Host, shape: "line" | "short" = "line"): Child {
  return createElement(Native, {
    key: text,
    mount: (element: HTMLElement, life: Life) => {
      if (shape === "line") element.classList.add("orbit-written");
      const service = host.writing?.peek();
      if (!service) { element.textContent = withoutMarks(text); return; }
      service(life).show(element, { text, shape });
      for (const type of PRESSES) life.on(element, type, event => {
        if ((event.target as Element | null)?.closest?.("a")) { event.preventDefault(); event.stopPropagation(); }
      }, { capture: true });
    },
  });
}

export function writtenEach(texts: readonly string[], between: string, host: Host): Child {
  return createElement(Fragment, null, ...texts.flatMap((text, at) => [at > 0 && between, createElement(Fragment, { key: at }, written(text, host))]));
}

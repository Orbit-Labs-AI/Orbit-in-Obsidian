import { createElement } from "preact";
import type { Tie } from "../shared/graph/map.ts";
import type { Ties } from "./causes.ts";
import type { Ground } from "./component.ts";
import { drag } from "./drag.ts";
import { claimKeys, openLayer, type Layer } from "./layers.ts";
import type { End, Life } from "./life.ts";
import { Button } from "./parts/button/button.ts";
import type { Line } from "./parts/menu/lines.ts";
import { menu } from "./parts/menu/menu.ts";
import { type Words } from "./words.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const EDGE_MARGIN = 36;
const EDGE_STEP = 14;
const VALID_KINDS: ReadonlySet<string> = new Set(["blocks", "parent", "related"]);

const WORDS = {
  choose: ["选择关联方式", "Choose relation"],
  remove: ["移除关联", "Remove relation"],
  canLink: ["松开以选择关联", "Drop to relate"],
} as const satisfies Record<string, Words>;

export interface AttachTiesOptions {
  readonly ground: Ground;
  readonly life: Life;
  readonly root: HTMLElement;
  readonly scroller?: HTMLElement | undefined;
  readonly getTies: () => Ties | undefined;
  readonly onSelectedLine?: (tie: Tie | null) => void;
}

function readLineTie(el: Element | null): Tie | null {
  const line = el?.closest<HTMLElement>("[data-line][data-from][data-to]");
  if (!line) return null;
  const kind = line.dataset.line ?? "";
  const from = line.dataset.from ?? "";
  const to = line.dataset.to ?? "";
  if (!VALID_KINDS.has(kind) || !from || !to) return null;
  return { kind: kind as Tie["kind"], from, to };
}

function sameTie(a: Tie | null, b: Tie | null): boolean {
  return Boolean(a && b && a.kind === b.kind && a.from === b.from && a.to === b.to);
}

function lineMidpoint(el: Element): { readonly x: number; readonly y: number } {
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

export function attachTies({ ground, life, root, scroller, getTies, onSelectedLine }: AttachTiesOptions): End {
  const own = life.child();
  const doc = root.ownerDocument;
  const say = (w: Words) => w[ground.host.language.peek() === "zh" ? 0 : 1];
  let selected: { readonly tie: Tie; readonly element: HTMLElement; layer: Layer | null } | null = null;

  const clearSelection = () => {
    if (!selected) return;
    selected.element.removeAttribute("data-line-selected");
    const layer = selected.layer;
    selected = null;
    layer?.close();
    onSelectedLine?.(null);
  };
  own.own(clearSelection);

  const selectLine = (tie: Tie, element: HTMLElement) => {
    const ties = getTies();
    if (!ties) return;
    if (selected && sameTie(selected.tie, tie)) {
      clearSelection();
      return;
    }
    clearSelection();
    element.setAttribute("data-line-selected", "true");
    const may = ties.mayRemove(tie);
    const spot = lineMidpoint(element);
    const layer = openLayer(ground, own, {
      kind: "popover",
      anchor: element,
      spot,
      onClose: () => {
        if (selected?.element === element) {
          element.removeAttribute("data-line-selected");
          selected = null;
          onSelectedLine?.(null);
        }
      },
      draw: opened => createElement("div", { class: "orbit orbit-ties-remove" },
        createElement(Button, {
          label: WORDS.remove,
          icon: "x",
          tone: "danger",
          ...(may !== true ? { blocked: may } : {}),
          onPress: ({ event }) => {
            opened.close();
            void ties.remove(tie, event);
          },
        }),
      ),
    });
    selected = { tie, element, layer };
    onSelectedLine?.(tie);
  };

  const verdictOver = (ties: Ties, from: string, to: string): { readonly ok: boolean; readonly text: string } => {
    let firstRefusal: Words | null = null;
    for (const kind of ties.kinds) {
      const verdict = ties.may({ kind: kind.kind, from, to });
      if (verdict === true) {
        return { ok: true, text: say(WORDS.canLink) };
      }
      if (!firstRefusal) firstRefusal = verdict;
    }
    return { ok: false, text: firstRefusal ? say(firstRefusal) : "" };
  };

  drag(ground, own, root, (down, dragLife) => {
    const ties = getTies();
    if (!ties) return null;
    const port = (down.target as Element | null)?.closest<HTMLElement>("[data-port]");
    const from = port?.dataset.port;
    if (!port || !from) return null;

    clearSelection();
    const portRect = port.getBoundingClientRect();
    const startX = portRect.left + portRect.width / 2;
    const startY = portRect.top + portRect.height / 2;

    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "orbit orbit-ties-overlay");
    svg.setAttribute("aria-hidden", "true");
    const path = doc.createElementNS(SVG_NS, "line");
    path.setAttribute("class", "orbit-ties-line");
    path.setAttribute("x1", String(startX));
    path.setAttribute("y1", String(startY));
    path.setAttribute("x2", String(startX));
    path.setAttribute("y2", String(startY));
    svg.appendChild(path);

    const badge = doc.createElement("div");
    badge.className = "orbit orbit-ties-verdict";
    badge.setAttribute("role", "status");
    badge.hidden = true;

    const hostEl = doc.body ?? root;
    hostEl.appendChild(svg);
    hostEl.appendChild(badge);

    let hoveredCard: HTMLElement | null = null;
    let hoveredId: string | null = null;

    const setHover = (card: HTMLElement | null, id: string | null, x: number, y: number) => {
      if (hoveredCard && hoveredCard !== card) hoveredCard.removeAttribute("data-tie-target");
      hoveredCard = card;
      hoveredId = id;
      if (!card || !id) {
        badge.hidden = true;
        path.removeAttribute("data-state");
        return;
      }
      const verdict = verdictOver(ties, from, id);
      card.setAttribute("data-tie-target", verdict.ok ? "ok" : "no");
      path.setAttribute("data-state", verdict.ok ? "ok" : "no");
      badge.dataset.state = verdict.ok ? "ok" : "no";
      badge.textContent = verdict.text;
      badge.style.left = Math.round(x + 14) + "px";
      badge.style.top = Math.round(y + 14) + "px";
      badge.hidden = !verdict.text;
    };

    const cleanup = () => {
      if (hoveredCard) hoveredCard.removeAttribute("data-tie-target");
      svg.remove();
      badge.remove();
    };
    dragLife.own(cleanup);

    const autoScroll = (clientX: number, clientY: number) => {
      const box = scroller ?? root;
      const rect = box.getBoundingClientRect();
      if (clientX < rect.left + EDGE_MARGIN) box.scrollLeft -= EDGE_STEP;
      else if (clientX > rect.right - EDGE_MARGIN) box.scrollLeft += EDGE_STEP;
      if (clientY < rect.top + EDGE_MARGIN) box.scrollTop -= EDGE_STEP;
      else if (clientY > rect.bottom - EDGE_MARGIN) box.scrollTop += EDGE_STEP;
    };

    const findTarget = (clientX: number, clientY: number): { readonly card: HTMLElement; readonly id: string } | null => {
      const hit = doc.elementFromPoint(clientX, clientY);
      const card = hit?.closest<HTMLElement>("[data-id]");
      if (!card || !root.contains(card)) return null;
      const id = card.dataset.id;
      if (!id) return null;
      return { card, id };
    };

    return {
      move(_dx, _dy, event) {
        const origin = port.getBoundingClientRect();
        path.setAttribute("x1", String(origin.left + origin.width / 2));
        path.setAttribute("y1", String(origin.top + origin.height / 2));
        path.setAttribute("x2", String(event.clientX));
        path.setAttribute("y2", String(event.clientY));
        autoScroll(event.clientX, event.clientY);
        const found = findTarget(event.clientX, event.clientY);
        setHover(found?.card ?? null, found?.id ?? null, event.clientX, event.clientY);
      },
      drop(event) {
        const found = findTarget(event.clientX, event.clientY) ?? (hoveredCard && hoveredId ? { card: hoveredCard, id: hoveredId } : null);
        cleanup();
        if (!found) return;
        const to = found.id;
        const lines: Line[] = ties.kinds.map(k => {
          const tie: Tie = { kind: k.kind, from, to };
          const may = ties.may(tie);
          return {
            id: k.kind + ":" + from + ":" + to,
            label: k.label,
            icon: k.icon,
            ...(may !== true ? { blocked: may } : {}),
            onPress: ({ event: pressEvent }) => { void ties.draw(tie, pressEvent); },
          };
        });
        menu(lines, { label: WORDS.choose })({
          at: found.card,
          ground,
          life: own,
          event,
          spot: { x: event.clientX, y: event.clientY },
        });
      },
      cancel() {
        cleanup();
      },
    };
  });

  own.on(root, "click", event => {
    const ties = getTies();
    if (!ties || event.defaultPrevented) return;
    const target = event.target as Element | null;
    const lineEl = target?.closest<HTMLElement>("[data-line][data-from][data-to]");
    if (lineEl && root.contains(lineEl)) {
      const tie = readLineTie(lineEl);
      if (tie) {
        event.preventDefault();
        event.stopPropagation();
        selectLine(tie, lineEl);
      }
      return;
    }
    if (selected) clearSelection();
  });

  own.on(root, "keydown", event => {
    const ties = getTies();
    if (!ties || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;

    if (event.key === "Enter") {
      const lineEl = target?.closest<HTMLElement>("[data-line][data-from][data-to]");
      const tie = readLineTie(lineEl ?? null);
      if (lineEl && tie) {
        event.preventDefault();
        selectLine(tie, lineEl);
        return;
      }
    }

    if ((event.key === "Delete" || event.key === "Backspace") && selected) {
      const current = selected;
      if (ties.mayRemove(current.tie) === true) {
        event.preventDefault();
        clearSelection();
        void ties.remove(current.tie, event);
      }
      return;
    }

    if (event.key === "w" || event.key === "W") {
      const card = target?.closest<HTMLElement>("[data-id]") ?? root.querySelector<HTMLElement>('[data-id][aria-selected="true"]');
      const id = card?.dataset.id;
      if (card && id) {
        event.preventDefault();
        ties.choose(id)({ at: card, ground, life: own, event });
      }
    }
  });

  claimKeys(ground, own, event => {
    if (event.key === "Escape" && selected) {
      clearSelection();
      return true;
    }
    return false;
  });

  return () => own.end();
}

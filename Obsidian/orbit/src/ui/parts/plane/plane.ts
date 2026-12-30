import { createElement, createRef } from "preact";
import type { Tie } from "../../../shared/graph/map.ts";
import type { Ties } from "../../causes.ts";
import { component, derived, state, type Child, type State } from "../../component.ts";
import { drag } from "../../drag.ts";
import { drawCell, entryProps, type Entries, type Row } from "../../entries.ts";
import { s } from "../../schema.ts";
import { attachTies } from "../../ties.ts";
import { fill, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";

export const PLANE_CARD_WIDTH = 224;
export const PLANE_CARD_HEIGHT = 72;
export const PLANE_GRID_STEP = 8;
export const PLANE_ZOOM_MIN = 0.25;
export const PLANE_ZOOM_MAX = 2;
/** Below this the cards show their name alone in a size that stays readable on the screen. */
export const PLANE_FAR_SCALE = 0.7;
const FAR_TITLE_PX = 12;
export const TIDY_CONFIRM_MS = 4000;

const CULL_MARGIN = 260;
const ZOOM_STEP = 0.15;

export interface PlanePoint { readonly x: number; readonly y: number }
export interface PlaneLine { readonly from: string; readonly to: string; readonly kind: Tie["kind"]; readonly cycle?: boolean }

export interface PlaneProps<T> extends Entries<T> {
  readonly positions: ReadonlyMap<string, PlanePoint>;
  readonly lines: readonly PlaneLine[];
  readonly chosen: State<string | null>;
  readonly ties?: Ties | undefined;
  readonly notice?: Words | null | undefined;
  readonly onMove: (moves: readonly { readonly id: string; readonly x: number; readonly y: number }[]) => void;
  readonly onTidyPreview: () => ReadonlyMap<string, PlanePoint>;
  readonly onTidyCommit: (positions: ReadonlyMap<string, PlanePoint>, event: Event) => void;
}

const WORDS = {
  zoomOut: ["缩小", "Zoom out"],
  zoomIn: ["放大", "Zoom in"],
  fit: ["适应窗口", "Fit"],
  tidy: ["整理布局", "Tidy layout"],
  tidyConfirm: ["再按一次确认整理", "Press again to apply"],
  tidyHint: ["预览中：4 秒内再按一次应用新布局", "Previewing: press again within 4 s to apply the new layout"],
  port: ["拖动建立关联", "Drag to relate"],
  plane: ["自由摆放平面", "Free arrangement plane"],
} as const satisfies Record<string, Words>;

export const snapToGrid = (n: number): number => Math.round(n / PLANE_GRID_STEP) * PLANE_GRID_STEP;
export const clampZoom = (z: number): number => Math.min(PLANE_ZOOM_MAX, Math.max(PLANE_ZOOM_MIN, Math.round(z * 100) / 100));

export function visibleCardIds(
  ids: readonly string[],
  positions: ReadonlyMap<string, PlanePoint>,
  pan: PlanePoint,
  scale: number,
  viewport: { readonly width: number; readonly height: number },
): readonly string[] {
  if (viewport.width <= 0 || viewport.height <= 0) return ids;
  const left = (-pan.x) / scale - CULL_MARGIN;
  const top = (-pan.y) / scale - CULL_MARGIN;
  const right = (viewport.width - pan.x) / scale + CULL_MARGIN;
  const bottom = (viewport.height - pan.y) / scale + CULL_MARGIN;
  const out: string[] = [];
  for (const id of ids) {
    const pt = positions.get(id);
    if (!pt) continue;
    if (pt.x + PLANE_CARD_WIDTH >= left && pt.x <= right && pt.y + PLANE_CARD_HEIGHT >= top && pt.y <= bottom) {
      out.push(id);
    }
  }
  return out;
}

export function fitTransform(
  positions: Iterable<PlanePoint>,
  viewport: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number; readonly scale: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const pt of positions) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x + PLANE_CARD_WIDTH > maxX) maxX = pt.x + PLANE_CARD_WIDTH;
    if (pt.y + PLANE_CARD_HEIGHT > maxY) maxY = pt.y + PLANE_CARD_HEIGHT;
  }
  if (!Number.isFinite(minX) || viewport.width <= 0 || viewport.height <= 0) return { x: 24, y: 24, scale: 1 };
  const pad = 40;
  const contentW = Math.max(1, maxX - minX);
  const contentH = Math.max(1, maxY - minY);
  const scale = clampZoom(Math.min((viewport.width - pad * 2) / contentW, (viewport.height - pad * 2) / contentH, 1));
  const x = Math.round((viewport.width - contentW * scale) / 2 - minX * scale);
  const y = Math.round((viewport.height - contentH * scale) / 2 - minY * scale);
  return { x, y, scale };
}

export const Plane = component({
  id: "plane",
  name: ["自由摆放", "Free arrangement"],
  purpose: ["在可平移和缩放的平面上自由摆放任务卡片与关联连线。", "Free arrangement of task cards and relation lines on a pan-and-zoom plane."],
  props: {
    ...entryProps,
    positions: s.own<ReadonlyMap<string, PlanePoint>>(),
    lines: s.own<readonly PlaneLine[]>(),
    chosen: s.own<State<string | null>>(),
    ties: s.optional(s.own<Ties>()),
    notice: s.optional(s.own<Words | null>()),
    onMove: s.act<[moves: readonly { readonly id: string; readonly x: number; readonly y: number }[]]>(),
    onTidyPreview: s.own<() => ReadonlyMap<string, PlanePoint>>(),
    onTidyCommit: s.act<[positions: ReadonlyMap<string, PlanePoint>, event: Event]>(),
  },
  words: WORDS,
  role: "application",
  keys: [
    { press: "Enter", does: ["打开选中卡片", "Open chosen card"] },
    { press: "W", does: ["选择前置任务", "Choose prerequisite"] },
  ],
  states: { rest: ["自由摆放平面", "Free arrangement plane"] },
}, ui => {
  const { at, ground, life, props } = ui;
  const viewportRef = createRef<HTMLElement>();
  const pan = state<PlanePoint>({ x: 24, y: 24 });
  const scale = state(1);
  const panning = state(false);
  const size = state({ width: 960, height: 600 });
  const dragging = state<{ readonly id: string; readonly x: number; readonly y: number } | null>(null);
  const tidyPreview = state<ReadonlyMap<string, PlanePoint> | null>(null);
  let tidyTimer: ReturnType<typeof life.child> | null = null;
  let fitted = false;
  let wired: HTMLElement | null = null;
  let wireLife: ReturnType<typeof life.child> | null = null;

  const clearTidy = () => {
    tidyTimer?.end();
    tidyTimer = null;
    tidyPreview.value = null;
  };
  life.own(clearTidy);

  const effectivePositions = derived(() => {
    const base = tidyPreview.value ?? props.value.positions;
    const liveDrag = dragging.value;
    if (!liveDrag) return base;
    const copy = new Map(base);
    copy.set(liveDrag.id, { x: liveDrag.x, y: liveDrag.y });
    return copy;
  });

  const byId = derived(() => {
    const { rows, id } = props.value;
    return new Map(rows.map(row => [id(row), row]));
  });

  const zoomAt = (nextScale: number, anchorX?: number, anchorY?: number) => {
    const clamped = clampZoom(nextScale);
    const prev = scale.peek();
    if (clamped === prev) return;
    const cur = pan.peek();
    const vp = size.peek();
    const cx = anchorX ?? vp.width / 2;
    const cy = anchorY ?? vp.height / 2;
    const worldX = (cx - cur.x) / prev;
    const worldY = (cy - cur.y) / prev;
    scale.value = clamped;
    pan.value = { x: Math.round(cx - worldX * clamped), y: Math.round(cy - worldY * clamped) };
  };

  const fit = () => {
    const next = fitTransform(effectivePositions.peek().values(), size.peek());
    scale.value = next.scale;
    pan.value = { x: next.x, y: next.y };
  };

  const handleTidy = (event: Event) => {
    const active = tidyPreview.peek();
    if (active) {
      clearTidy();
      props.peek().onTidyCommit(active, event);
      return;
    }
    const preview = props.peek().onTidyPreview();
    tidyPreview.value = preview;
    tidyTimer?.end();
    tidyTimer = life.child();
    tidyTimer.after(TIDY_CONFIRM_MS, () => { clearTidy(); });
  };

  const wireViewport = (el: HTMLElement) => {
    wireLife?.end();
    const own = wireLife = life.child();
    own.size(el, rect => {
      size.value = { width: rect.width, height: rect.height };
      if (!fitted && rect.width > 0 && rect.height > 0 && props.peek().positions.size > 0) {
        fitted = true;
        fit();
      }
    });
    own.on(el, "wheel", event => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) {
        const factor = event.deltaY < 0 ? 1.1 : 0.9;
        zoomAt(scale.peek() * factor, event.clientX - rect.left, event.clientY - rect.top);
      } else {
        const cur = pan.peek();
        pan.value = { x: cur.x - event.deltaX, y: cur.y - event.deltaY };
      }
    }, { passive: false });

    const touches = new Map<number, { x: number; y: number }>();
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    own.on(el, "pointerdown", event => {
      if (event.pointerType !== "touch") return;
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        pinchStartDist = Math.hypot(b!.x - a!.x, b!.y - a!.y);
        pinchStartScale = scale.peek();
      }
    });
    own.on(el, "pointermove", event => {
      if (event.pointerType !== "touch" || !touches.has(event.pointerId)) return;
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.size === 2 && pinchStartDist > 0) {
        const [a, b] = [...touches.values()];
        const dist = Math.hypot(b!.x - a!.x, b!.y - a!.y);
        const rect = el.getBoundingClientRect();
        zoomAt(pinchStartScale * (dist / pinchStartDist), (a!.x + b!.x) / 2 - rect.left, (a!.y + b!.y) / 2 - rect.top);
      }
    });
    const dropTouch = (event: PointerEvent) => { touches.delete(event.pointerId); if (touches.size < 2) pinchStartDist = 0; };
    own.on(el, "pointerup", dropTouch);
    own.on(el, "pointercancel", dropTouch);

    drag(ground, own, el, down => {
      if (touches.size > 1) return null;
      const target = down.target as Element | null;
      if (target?.closest("[data-port], [data-line], button")) return null;
      const card = target?.closest<HTMLElement>("[data-id]");
      if (card && card.dataset.id) {
        const id = card.dataset.id;
        const startPos = effectivePositions.peek().get(id) ?? { x: 0, y: 0 };
        const startScale = scale.peek();
        let lastX = startPos.x;
        let lastY = startPos.y;
        return {
          move(dx, dy) {
            lastX = snapToGrid(startPos.x + dx / startScale);
            lastY = snapToGrid(startPos.y + dy / startScale);
            dragging.value = { id, x: lastX, y: lastY };
          },
          drop() {
            dragging.value = null;
            if (lastX !== startPos.x || lastY !== startPos.y) {
              clearTidy();
              props.peek().onMove([{ id, x: lastX, y: lastY }]);
            }
          },
          cancel() {
            dragging.value = null;
          },
        };
      }
      const startPan = pan.peek();
      panning.value = true;
      return {
        move(dx, dy) { pan.value = { x: startPan.x + dx, y: startPan.y + dy }; },
        drop() { panning.value = false; },
        cancel() { pan.value = startPan; panning.value = false; },
      };
    });

    own.own(attachTies({ ground, life: own, root: el, getTies: () => props.peek().ties }));
  };

  ui.drawn(() => {
    if (viewportRef.current && viewportRef.current !== wired) {
      wired = viewportRef.current;
      wireViewport(wired);
    }
  });

  return ({ rows, id, name, sign, facts, chosen, ties, empty, onOpen, notice, lines }) => {
    const positions = effectivePositions.value;
    const allIds = rows.map(row => id(row));
    const visibleIds = visibleCardIds(allIds, positions, pan.value, scale.value, size.value);
    const visibleSet = new Set(visibleIds);
    const previewing = tidyPreview.value !== null;
    const currentChosen = chosen.value;
    const zoomPct = Math.round(scale.value * 100) + "%", far = scale.value < PLANE_FAR_SCALE;
    const shownNotice = previewing ? WORDS.tidyHint : notice ?? null;

    if (!rows.length) {
      return createElement("div", { ...at(), role: "group" },
        createElement("div", at("empty"), drawCell(ui.say, empty)),
      );
    }

    const visibleLines = lines.filter(line => {
      if (!positions.has(line.from) || !positions.has(line.to)) return false;
      return visibleSet.has(line.from) || visibleSet.has(line.to);
    });

    return createElement("div", { ...at(), role: "group" },
      createElement("div", at("bar"),
        createElement("div", at("tools"),
          createElement(Button, { label: WORDS.zoomOut, icon: "minus", tone: "quiet", onPress: () => zoomAt(scale.peek() - ZOOM_STEP) }),
          createElement("span", at("zoom"), zoomPct),
          createElement(Button, { label: WORDS.zoomIn, icon: "plus", tone: "quiet", onPress: () => zoomAt(scale.peek() + ZOOM_STEP) }),
          createElement(Button, { label: WORDS.fit, icon: "target", tone: "quiet", onPress: fit }),
        ),
        shownNotice && createElement("span", { ...at("notice"), role: "status" }, ui.say(shownNotice)),
        createElement("div", at("tools"),
          createElement(Button, {
            label: previewing ? WORDS.tidyConfirm : WORDS.tidy,
            icon: "sliders-horizontal",
            tone: previewing ? "main" : "quiet",
            onPress: ({ event }) => handleTidy(event),
          }),
        ),
      ),
      createElement("div", {
        ...at("viewport", { panning: panning.value }),
        ref: viewportRef,
        onKeyDown: (event: KeyboardEvent) => {
          if (event.key === "Enter" && currentChosen) {
            const row = byId.peek().get(currentChosen);
            if (row && onOpen) {
              event.preventDefault();
              onOpen(row, event.metaKey || event.ctrlKey);
            }
          } else if (event.key === "Escape" && tidyPreview.peek()) {
            clearTidy();
          }
        },
      },
        createElement("div", {
          ...at("stage"),
          style: { inlineSize: `${Math.max(0, ...[...positions.values()].map(at => at.x)) + PLANE_CARD_WIDTH}px`, blockSize: `${Math.max(0, ...[...positions.values()].map(at => at.y)) + PLANE_CARD_HEIGHT}px`, transform: "translate(" + pan.value.x + "px, " + pan.value.y + "px) scale(" + scale.value + ")" },
        },
          createElement("svg", { ...at("lines"), width: "1", height: "1" },
            visibleLines.map(line => {
              const a = positions.get(line.from)!;
              const b = positions.get(line.to)!;
              const x1 = a.x + PLANE_CARD_WIDTH;
              const y1 = a.y + PLANE_CARD_HEIGHT / 2;
              const x2 = b.x;
              const y2 = b.y + PLANE_CARD_HEIGHT / 2;
              const mid = (x1 + x2) / 2;
              const d = "M " + x1 + " " + y1 + " C " + mid + " " + y1 + ", " + mid + " " + y2 + ", " + x2 + " " + y2;
              const key = line.kind + ":" + line.from + ":" + line.to;
              return createElement("g", {
                ...at("edge", { cycle: Boolean(line.cycle) }),
                key,
                "data-line": line.kind,
                "data-from": line.from,
                "data-to": line.to,
                tabIndex: 0,
              },
                createElement("path", { ...at("edge-hit"), d }),
                createElement("path", { ...at("edge-path"), d }),
              );
            }),
          ),
          visibleIds.map(cardId => {
            const row = byId.value.get(cardId);
            const pt = positions.get(cardId);
            if (!row || !pt) return null;
            const isChosen = currentChosen === cardId;
            const cardFacts = far ? [] : facts ? facts.slice(0, 2) : [];
            return createElement("div", {
              ...at("card", { chosen: isChosen, preview: previewing, far }),
              key: cardId,
              "data-id": cardId,
              "aria-selected": isChosen,
              tabIndex: 0,
              style: { left: pt.x + "px", top: pt.y + "px" },
              onClick: () => { chosen.value = cardId; },
              onDblClick: (event: MouseEvent) => { onOpen?.(row, event.metaKey || event.ctrlKey); },
            },
              createElement("div", at("card-head"),
                !far && sign && drawCell(ui.say, sign(row)),
                createElement("span", { ...at("card-title"), ...far && { style: { fontSize: `${FAR_TITLE_PX / scale.value}px`, lineHeight: 1.2 } } }, name(row)),
              ),
              cardFacts.length > 0 && createElement("div", at("card-facts"),
                cardFacts.map((fact, idx) => { const drawn = fact.draw(row); return drawn == null ? null : createElement("span", { key: fact.id || String(idx) }, drawCell(ui.say, drawn)); }),
              ),
              ties && !far && createElement("i", { ...at("port"), "data-port": cardId, title: ui.say(WORDS.port), "aria-hidden": "true" }),
            );
          }),
        ),
      ),
    );
  };
});

export function plane<T>(props: PlaneProps<T>): Child {
  const at = (row: Row): T => props.rows[typeof row === "number" ? row : 0]!;
  const adapted: PlaneProps<Row> = {
    label: props.label,
    place: props.place,
    rows: props.rows.map((_, idx) => idx),
    id: row => props.id(at(row)),
    name: row => props.name(at(row)),
    ...(props.sign ? { sign: row => props.sign!(at(row)) } : {}),
    facts: props.facts.map(({ draw, below, ...fact }) => ({
      ...fact, draw: row => draw(at(row)), ...below && { below: (row: Row) => below(at(row)) },
    })),
    ...(props.onOpen ? { onOpen: (row, beside) => props.onOpen!(at(row), beside) } : {}),
    empty: props.empty,
    positions: props.positions,
    lines: props.lines,
    chosen: props.chosen,
    ties: props.ties,
    notice: props.notice,
    onMove: props.onMove,
    onTidyPreview: props.onTidyPreview,
    onTidyCommit: props.onTidyCommit,
  };
  return createElement(Plane, adapted);
}

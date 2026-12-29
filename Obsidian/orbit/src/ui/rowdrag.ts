import { createElement } from "preact";
import { state, type Ground, type Live } from "./component.ts";
import { drag } from "./drag.ts";
import type { Entries, Row, Spot, Verdict } from "./entries.ts";
import type { Host } from "./host.ts";
import type { End, Life } from "./life.ts";
import type { Long } from "./long.ts";
import type { Line } from "./outline.ts";
import { inLanguage, type Words } from "./words.ts";

const changed: Words = ["这一行已移动或不在这里了，请重新选择。", "A row moved or left this view. Choose again."];
const back: Words = ["已取消移动", "Move canceled"];
const EDGE = 40, STEP = 12;
type Mark = { readonly id: string; readonly part: "before" | "after" | "into"; readonly to: Spot };
type Message = { readonly x: number; readonly y: number; readonly verdict: Verdict };

function mark(line: Line<Row>, at: number, nest: boolean): Mark | null {
  const { id, group } = line;
  if (group) return { id, part: "into", to: { at: "group", id: group.id } };
  if (line.kind !== "row") return null;
  if (nest && at >= 0.25 && at <= 0.75) return { id, part: "into", to: { at: "onto", id } };
  const before = at < 0.5;
  return { id, part: before ? "before" : "after", to: { at: "between", after: before ? null : id, before: before ? id : null } };
}

export function rowDrag({ ground, life, host, props, rows, lines, lineOf, lid, parts, actions, close }: {
  readonly ground: Ground; readonly life: Life; readonly host: Host; readonly props: Live<Entries<Row>>; readonly rows: Long;
  readonly lines: Live<readonly Line<Row>[]>; readonly lineOf: (id: string) => Line<Row> | undefined;
  readonly lid: () => number; readonly parts: string; readonly actions: (line: Line<Row>) => void; readonly close: () => void;
}) {
  const message = state<Message | null>(null);
  let carried = false, stop: End | undefined, attached: HTMLElement | null = null;
  const say = (event: { clientX: number; clientY: number }, verdict: Verdict, stays = false) => {
    stop?.();
    message.value = { x: event.clientX, y: event.clientY, verdict };
    if (stays) stop = life.after(3000, () => { message.value = null; });
  };
  const carry = (down: PointerEvent, gesture: Life) => {
    const target = down.target as Element, node = target.closest<HTMLElement>("[data-id]"), start = node && lineOf(node.dataset.id!);
    const { moves, parent } = props.peek(), body = rows.body.current;
    if (!moves || !body || !node || node.parentElement !== body || !start || start.row === null || target.closest(parts)) return null;
    const stamp = (line: Line<Row>) => moves.stamp && line.row !== null ? moves.stamp(line.row) : line.row;
    const current = (line: Line<Row>) => {
      const now = lineOf(line.id);
      return now && now.parent === line.parent && stamp(now) === stamp(line);
    };
    let last = down, over: Mark | null = null, under: Line<Row> | undefined, pointed: HTMLElement | null = null;
    let moving = false, scroll: End | undefined;
    const clear = () => {
      pointed?.removeAttribute("data-landing");
      body.removeAttribute("data-carrying");
      message.value = null;
    };
    const find = (event: PointerEvent) => {
      const target = body.ownerDocument.elementFromPoint(event.clientX, event.clientY);
      const tail = (index: number) => {
        const line = lines.peek()[index], hit = line && rows.element(line.id);
        if (!line || !hit) return null;
        let head: Line<Row> | undefined = line;
        while (head && !head.group && head.parent !== null) head = lineOf(head.parent);
        const to: Spot = { at: "group", id: head?.group?.id ?? "", end: true };
        const place: Mark = { id: line.id, part: "after", to };
        return { hit, line, place };
      };
      if (target?.parentElement === body && target.classList.contains("orbit-stems-tail")) return tail(lines.peek().length - 1);
      const hit = target?.closest<HTMLElement>("[data-id]");
      const line = hit && hit.parentElement === body && lineOf(hit.dataset.id!);
      if (!line || !hit) return null;
      const box = hit.getBoundingClientRect(), ratio = (event.clientY - box.top) / box.height;
      if (line.group && ratio < 0.25 && rows.index(line.id) > 0) return tail(rows.index(line.id) - 1);
      const place = mark(line, ratio, !!parent);
      return place && { hit, line, place };
    };
    const follow = () => {
      const found = find(last);
      pointed?.removeAttribute("data-landing");
      pointed = found?.hit ?? null;
      under = found?.line;
      over = found?.place ?? null;
      if (!over) { message.value = null; return; }
      const verdict = moves.means(start.row, over.to);
      pointed?.setAttribute("data-landing", "refused" in verdict ? "no" : over.part);
      say(last, verdict);
    };
    const roll = () => {
      scroll = undefined;
      const scroller = rows.scroller.peek();
      if (!scroller) return;
      const win = ground.win.peek(), box = scroller.getBoundingClientRect(), root = scroller === body.ownerDocument.documentElement;
      const top = (root ? 0 : Math.max(0, box.top)) + lid(), bottom = root ? win.innerHeight : Math.min(win.innerHeight, box.bottom);
      if (last.clientX < box.left || last.clientX > box.right || last.clientY < top - EDGE || last.clientY > bottom + EDGE) return;
      const by = last.clientY > bottom - EDGE ? STEP : last.clientY < top + EDGE ? -STEP : 0;
      if (!by) return;
      rows.scroll(by);
      follow();
      scroll = gesture.frame(roll);
    };
    carried = true;
    gesture.effect(() => {
      lines.value;
      if (!current(start) || under && !current(under) || !props.value.moves) {
        gesture.end();
        say(last, { refused: changed }, true);
      }
    });
    return {
      move(_dx: number, _dy: number, event: PointerEvent) {
        if (!moving) {
          close();
          rows.release();
          body.setAttribute("data-carrying", "");
          moving = true;
        }
        last = event;
        follow();
        scroll ??= gesture.frame(roll);
      },
      drop(event: PointerEvent) {
        clear();
        if (!moving) return actions(start);
        if (!over || !under) return;
        const end = find(event)?.place;
        if (!current(start) || !current(under) || end?.id !== over.id || end.part !== over.part) return say(event, { refused: changed }, true);
        const verdict = moves.means(start.row, over.to);
        if ("refused" in verdict) return say(event, verdict, true);
        const to = over.to;
        void (async () => moves.onMove(start.row, to, event))().catch(ground.report);
      },
      cancel() { clear(); if (!life.ended) say(last, back, true); },
    };
  };
  return {
    carried: () => carried,
    settle() {
      const body = rows.body.current;
      if (!body || body === attached) return;
      attached = body;
      life.on(body, "pointerdown", () => { carried = false; message.value = null; }, { capture: true });
      drag(ground, life, body, carry, { hold: true });
    },
    notice() {
      const note = message.value, no = note && "refused" in note.verdict;
      return createElement("div", {
        class: "orbit orbit-stems-note", role: "status", "data-moving": note ? "" : undefined, "data-no": no ? "" : undefined,
        "data-above": note && note.y > ground.win.peek().innerHeight / 2 ? "" : undefined,
        style: note ? { left: `clamp(0.5em, ${note.x}px, max(0.5em, 100vw - 21em))`, top: `${note.y}px` } : undefined,
      }, note && inLanguage("refused" in note.verdict ? note.verdict.refused : note.verdict, host.language.value));
    },
  };
}

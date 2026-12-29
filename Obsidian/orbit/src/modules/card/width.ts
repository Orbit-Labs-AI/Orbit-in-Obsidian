import type { Life } from "../../ui/index.ts";

export function draggedWidth(start: number, dx: number, room: number, minimum: number, left: boolean, centered: boolean) {
  if (Math.abs(dx) < 3) return null;
  const width = start + dx * (left ? -1 : 1) * (centered ? 2 : 1);
  return Math.round(Math.min(room, 4000, Math.max(minimum, width)));
}

interface WidthOptions {
  centered: boolean;
  tablet: boolean;
  minimum: number;
  room(): number;
  save(width: number | null): void;
}

export function bindWidth(box: HTMLElement, life: Life, options: WidthOptions) {
  const win = box.ownerDocument.defaultView!;
  let drag: Life | undefined;
  for (const left of options.centered ? [true, false] : [false]) {
    const grip = box.ownerDocument.createElement("span");
    grip.className = "orbit-card-edge orbit-card-edge-" + (left ? "start" : "end");
    if (options.tablet) grip.classList.add("is-tablet");
    grip.dataset.orbitInteractive = "";
    box.append(grip);
    life.own(() => grip.remove());
    life.on(grip, "dblclick", event => {
      event.preventDefault();
      event.stopPropagation();
      drag?.end();
      options.save(null);
    });
    life.on(grip, "pointerdown", down => {
      if (down.button !== 0) return;
      down.preventDefault();
      down.stopPropagation();
      drag?.end();
      const moving = drag = life.child();
      const start = box.clientWidth, former = box.style.getPropertyValue("--orbit-card-width");
      moving.own(() => box.style.setProperty("--orbit-card-width", former));
      const width = (next: PointerEvent) => draggedWidth(start, next.clientX - down.clientX, options.room(), options.minimum, left, options.centered);
      moving.on(win, "pointermove", event => {
        if (event.pointerId !== down.pointerId) return;
        const next = width(event);
        box.style.setProperty("--orbit-card-width", next === null ? former : next + "px");
      }, { capture: true });
      moving.on(win, "pointerup", event => {
        if (event.pointerId !== down.pointerId) return;
        const next = width(event);
        moving.end();
        if (next !== null && next !== start && next >= 100) options.save(next);
      }, { capture: true });
      moving.on(win, "pointercancel", event => { if (event.pointerId === down.pointerId) moving.end(); });
      moving.on(win, "blur", () => moving.end());
      moving.on(win, "keydown", event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        moving.end();
      }, { capture: true });
    });
  }
}

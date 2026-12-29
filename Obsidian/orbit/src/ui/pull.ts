import { goesDown } from "./frame.ts";
import type { Life } from "./life.ts";

type Pull = {
  readonly id: number;
  readonly panel: HTMLElement;
  readonly x: number;
  readonly y: number;
  readonly still: boolean;
  dy: number;
  at: number;
  speed: number;
  held: boolean;
};

function canScroll(target: Element, panel: HTMLElement): boolean {
  for (let node: Element | null = target; node; node = node.parentElement) {
    if (node.scrollTop > 0 && node.scrollHeight > node.clientHeight) return true;
    if (node === panel) break;
  }
  return false;
}

export function pullDown(owner: Life, root: HTMLElement, dismiss: () => void) {
  const life = owner.child();
  let pull: Pull | null = null;
  const cancel = () => {
    if (pull?.held && !pull.still) pull.panel.style.removeProperty("translate");
    pull = null;
  };
  life.own(cancel);
  life.on(root, "touchstart", event => {
    cancel();
    const finger = event.touches[0], target = event.target as Element;
    if (!finger || event.touches.length !== 1 || target.closest("input, textarea, select, [contenteditable=true], [role=slider]")) return;
    const panel = root.querySelector<HTMLElement>("[data-pull-surface]") ?? root;
    if (!panel.contains(target) || canScroll(target, panel)) return;
    const still = panel.ownerDocument.defaultView!.matchMedia("(prefers-reduced-motion: reduce)").matches;
    pull = { id: finger.identifier, panel, still, x: finger.clientX, y: finger.clientY, dy: 0, at: event.timeStamp, speed: 0, held: false };
  }, { capture: true, passive: true });
  life.on(root, "touchmove", event => {
    if (!pull) return;
    const finger = event.touches[0];
    if (!finger || finger.identifier !== pull.id || event.touches.length !== 1 || !event.cancelable) return cancel();
    const dx = finger.clientX - pull.x, dy = Math.max(0, finger.clientY - pull.y);
    if (!pull.held) {
      if (Math.max(Math.abs(dx), Math.abs(finger.clientY - pull.y)) < 6) return;
      if (dy <= Math.abs(dx) || event.defaultPrevented) return cancel();
      pull.held = true;
    }
    event.preventDefault();
    pull.speed = (dy - pull.dy) / Math.max(1, event.timeStamp - pull.at);
    pull.dy = dy;
    pull.at = event.timeStamp;
    if (!pull.still) pull.panel.style.translate = `0 ${dy}px`;
  }, { passive: false });
  life.on(root, "touchcancel", cancel);
  life.on(root, "touchend", event => {
    if (!pull?.held) return cancel();
    const thrown = event.timeStamp - pull.at < 100 ? pull.speed : 0;
    const closes = goesDown(pull.dy, thrown, pull.panel.offsetHeight);
    if (event.cancelable) event.preventDefault();
    cancel();
    if (closes) dismiss();
  }, { passive: false });
  return () => life.end();
}

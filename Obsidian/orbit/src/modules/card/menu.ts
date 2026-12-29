import { copyLink, fetchOnline, setOnline, updateCard } from "../../contracts/card.ts";
import type { Stay } from "../../kernel/index.ts";
import { menu, type From, type Ground, type Life, type Line, type Screens } from "../../ui/index.ts";
import type { StandPlace } from "../../ui/host.ts";
import { change } from "./change.ts";
import { safeUrl } from "./links.ts";
import type { CardSpot } from "./parts.ts";

export function spot(at: StandPlace): CardSpot | null {
  const line = at.line();
  return line === null ? null : { path: at.path, line, url: at.link.to };
}

export function apply(at: StandPlace, stay: Stay, edit: Parameters<typeof change.may>[2]) {
  const here = spot(at);
  if (here) return stay.call(updateCard, { ...here, ...edit });
}

export function actions(
  ui: Screens, stay: Stay, at: StandPlace, current: number, minimum: number,
  ownWidth: number | null, load: (from: From) => unknown,
): Line[] {
  const lines: Line[] = [];
  const here = spot(at);
  const edit = (id: string, label: Line["label"], icon: string, input: Parameters<typeof change.may>[2]) => {
    if (!here) return;
    const may = change.may(stay, here, input);
    if (!may.yes) return;
    lines.push({ id: "card." + id, label, icon, section: "change", order: lines.length, onPress: () => apply(at, stay, input) });
  };
  edit("plain", ["改为短链接", "Change to short link"], "link", { as: "link" });
  lines.push({ id: "card.renew", section: "change", order: 1, label: ["刷新", "Refresh"], icon: "refresh-cw", onPress: load });
  if (!stay.setting(fetchOnline)) lines.push({
    id: "card.always", section: "change", order: 2, label: ["在这台设备上始终加载", "Always load on this device"], icon: "wifi",
    onPress: from => stay.call(setOnline, { online: true }, { press: ui.pressed(from.event) }),
  });
  const limit = Math.min(4000, Math.floor(at.room.peek()));
  const width = Math.min(current, limit);
  if (width < limit) edit("wider", ["加宽", "Wider"], "chevrons-left-right", { width: Math.min(width + 80, limit) });
  if (width > minimum) edit("narrower", ["变窄", "Narrower"], "chevrons-right-left", { width: Math.max(width - 80, minimum) });
  if (ownWidth !== null) edit("default", ["恢复默认宽度", "Use default width"], "rotate-ccw", { width: null });
  const url = at.link.to;
  lines.push({ id: "card.copy", section: "share", label: ["复制网址", "Copy address"], icon: "copy", onPress: from => stay.call(copyLink, { url }, { press: ui.pressed(from.event) }) });
  const href = safeUrl(url);
  if (href) lines.push({ id: "card.open", section: "share", order: 1, label: ["在浏览器中打开", "Open in browser"], icon: "external-link",
    onPress: from => { from.ground.win.peek().open(href, "_blank", "noopener,noreferrer"); } });
  if (here) lines.push(...ui.lines("card", { ...here }));
  return lines;
}

export function triggers(box: HTMLElement, life: Life, ground: Ground, lines: () => readonly Line[]) {
  const show = menu(lines, { label: ["链接卡片", "Link card"] });
  let active: ReturnType<typeof show>;
  const open = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    if (active?.open) return;
    active = show({ event, at: box, life, ground });
  };
  life.on(box, "contextmenu", open);
  life.on(box, "keydown", event => {
    if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") open(event);
  });
  life.on(box, "pointerdown", event => {
    if (event.pointerType !== "touch" || (event.target as Element).closest("button, .orbit-card-edge")) return;
    const hold = life.child();
    const win = box.ownerDocument.defaultView!;
    hold.after(500, () => { hold.end(); open(event); });
    hold.on(win, "pointermove", next => { if (next.pointerId === event.pointerId && Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) > 8) hold.end(); });
    hold.on(win, "blur", () => hold.end());
    for (const key of ["pointerup", "pointercancel", "contextmenu"] as const) hold.on(win, key, () => hold.end(), { capture: true });
  });
}

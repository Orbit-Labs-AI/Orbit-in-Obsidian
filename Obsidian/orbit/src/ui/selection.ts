import { h } from "./component.ts";
import type { Picked, Screens } from "./host.ts";
import { roomOf, watchRoom } from "./layers.ts";
import type { End, Life } from "./life.ts";
import { mount } from "./mount.ts";
import { Button } from "./parts/button/button.ts";
import { clamp, px } from "./place.ts";
import type { Words } from "./words.ts";

const menuGap = 80, target = 44, inset = 12;

export function selectionAction(ui: Screens, label: Words, run: (picked: Picked) => Promise<void>): End {
  const { host, notes } = ui;
  return host.life.effect(() => {
    if (host.hands.value.form === "computer") return;
    const life = host.life.child(), win = host.home.win.value, doc = win.document;
    const box = doc.createElement("div");
    box.className = "orbit-selection-action";
    let shown: Life | undefined, held: Picked | null = null;

    const press = () => {
      const picked = held ?? notes.picked();
      held = null;
      hide();
      if (picked) return run(picked);
    };
    const hide = () => { shown?.end(); shown = undefined; };
    const place = () => {
      const note = ui.note.value;
      if (held && held.path === note?.path) return;
      if (held) { held = null; hide(); }
      const selection = note?.selected && notes.selectionBox?.();
      if (!selection) return hide();
      const room = roomOf(win), front = host.front(win);
      const bottom = Math.min(room.top + room.height, ...front.bars.map(bar => bar.getBoundingClientRect()).filter(r => r.height > 0).map(r => r.top));
      if (front.dialog || selection.bottom <= room.top || selection.top >= bottom) return hide();
      if (!shown) {
        shown = life.child();
        doc.body.append(box);
        shown.own(() => box.remove());
        const mounted = mount(host, box, () => h(Button, { label, icon: "message-square-plus", tone: "main", onPress: press }));
        shown.own(() => mounted.end());
        watchRoom(win, shown, place);
        shown.on(doc, "scroll", place, { capture: true, passive: true });
        shown.on(doc, "pointerdown", outside, { capture: true });
        shown.on(doc, "pointerup", outside, { capture: true });
      }
      const height = Math.max(target, box.getBoundingClientRect().height);
      const low = bottom - inset - height, high = selection.top - menuGap - height;
      const roomAbove = selection.top - room.top, roomBelow = bottom - selection.bottom;
      const above = low < selection.bottom + menuGap && (high >= room.top + inset || roomAbove > roomBelow);
      box.style.top = px(clamp(above ? high : low, room.top + inset, Math.max(room.top + inset, low)));
      box.style.right = px(win.innerWidth - room.left - room.width + inset);
    };
    const cancel = () => { held = null; place(); };
    const outside = (event: PointerEvent) => { if (held && !box.contains(event.target as Node)) cancel(); };
    life.on(box, "pointerdown", event => {
      if (event.button !== 0) return;
      event.preventDefault();
      held = notes.picked();
    });
    life.on(box, "pointercancel", cancel);
    life.on(doc, "selectionchange", place);
    life.effect(place);
    return () => life.end();
  });
}

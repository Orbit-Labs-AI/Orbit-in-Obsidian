import { limits } from "../contracts/alphaino.ts";
import { anchors } from "../contracts/anchor.ts";
import type { Handle } from "../contracts/ask.ts";
import { ensureFile, fileRegister } from "../contracts/document.ts";
import { Refusal, type Item, type Point, type Stay } from "../kernel/index.ts";
import { h } from "./component.ts";
import type { Picked, Screens } from "./host.ts";
import { roomOf, watchRoom } from "./layers.ts";
import type { End, Life } from "./life.ts";
import { mount } from "./mount.ts";
import { Button } from "./parts/button/button.ts";
import { clamp, px } from "./place.ts";
import type { Words } from "./words.ts";

function firstCode<T>(stay: Stay, point: Point<Record<string, never>, T>) {
  let item: Item<Record<string, never>, T> | undefined;
  const stop = stay.items(point, items => { item = items[0]; });
  stop();
  return item?.code ?? item?.load();
}

const selectAgain = () => new Refusal("unproven", {
  en: "Orbit couldn’t locate the selected text. Select the passage again.",
  zh: "Orbit 无法确定所选文字的位置，请重新选择这段文字。",
});

export async function noteSubjects(stay: Stay, path: string, picked: Picked | null): Promise<readonly Handle[]> {
  const text = picked?.text ?? "", spans = picked?.spans.map(({ from, to }) => ({ from, to })) ?? [];
  if (picked && (picked.path !== path || !spans.length || spans.length > limits.along || spans.some(({ from, to }) =>
    !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > text.length || !text.slice(from, to).trim()))) throw selectAgain();
  const reader = picked ? await firstCode(stay, anchors) : undefined;
  if (picked && !reader) throw selectAgain();
  const register = await firstCode(stay, fileRegister);
  const file = register?.keyOf(path, stay) ?? (await stay.call(ensureFile, { path })).out.file;
  if (!reader) return [{ on: { to: "file", file }, seen: null, words: null, why: "here" }];
  const snapshot = reader.see(file, text);
  if (snapshot.text !== text) throw selectAgain();
  return Promise.all(spans.map(async (span): Promise<Handle> => {
    const { file: located, read } = await reader.read(file, snapshot.version, span).catch((error: unknown) => {
      if (error instanceof Refusal && (error.reason === "stale" || error.reason === "unproven")) throw selectAgain();
      throw error;
    });
    if (located !== file || read.version !== snapshot.version || read.span?.from !== span.from || read.span.to !== span.to) throw selectAgain();
    return { on: { to: "place", place: read.place }, seen: read.version, words: text.slice(span.from, span.to), why: "here" };
  }));
}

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

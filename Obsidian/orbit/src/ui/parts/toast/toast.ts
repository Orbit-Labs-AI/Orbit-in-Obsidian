import { signal } from "@preact/signals";
import { createElement, createRef } from "preact";
import { component, state, type Ground } from "../../component.ts";
import type { Host } from "../../host.ts";
import { Icon } from "../../icon.ts";
import { claimKeys, isCovered, openLayer, roomOf, type Layer } from "../../layers.ts";
import type { End, Life, Win } from "../../life.ts";
import type { From } from "../../press.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import { settleIn } from "./corner.ts";
import { act, Shelf, type Note, type ToastSpec } from "./shelf.ts";

/** Said aloud once; after that it would only stand in the page a second time for a screen reader. */
const SAID_MS = 3_000;
/** In a narrow window more than one would cover what the member is doing. */
const NARROW_PX = 600;
const mostIn = (win: Win) => roomOf(win).width < NARROW_PX ? 1 : 3;

const words = {
  close: ["关闭", "Close"], doing: ["正在进行…", "Under way…"], failed: ["“{what}”没有完成，可以再试一次。", "“{what}” did not work. You can try again."], waiting: ["还有 {count} 条，等这几条消失后出现", "{count} more, shown when these are gone"],
} satisfies Record<string, Words>;

export const Toast = component({
  id: "toast",
  name: ["短提示", "Toast"],
  purpose: ["角落里的一句话，说刚才发生了什么，多半带一个“撤销”，过一会儿自己消失。一直成立的情况用提示条。", "A sentence in the corner that says what has just happened, often with an Undo, and goes by itself. What goes on holding stands in an Alert bar."],
  props: {
    shelf: s.own<Shelf>(),
    ground: s.own<Ground>(),
    /** In the corner of the window, or in the last line of a view. */
    place: s.preset(s.choice("corner", "foot"), "corner"),
  },
  words,
  role: "region",
  keys: [{ press: "Escape", does: ["收起有焦点的这一条", "Closes the one that has the focus"] }],
  states: {
    rest: ["说一句，几秒后消失", "One sentence, gone after a few seconds"],
    action: ["可以撤销", "With a way to undo it"],
    trouble: ["没有成功，停留得久一些", "Something did not work; it stays longer"],
    lasting: ["一直留到有人处理", "Stays until somebody has decided"],
    many: ["同时有好几条，一条也不丢", "Several at once, and none is lost"],
  },
}, ui => {
  const { shelf, ground } = ui.props.peek(), { life } = ui, said = state(""), stack = createRef<HTMLElement>();
  let back: HTMLElement | null = null;
  life.effect(() => {
    const note = shelf.notes.value.at(-1), words = note && ui.say(note.spec.text);
    if (!words) return;
    const soon = life.frame(() => { said.value = words; }), later = life.after(SAID_MS, () => { said.value = ""; });
    return () => { soon(); later(); };
  });
  if (ui.props.peek().place === "corner") {
    let waits: End | null = null;
    const soon = () => { waits ??= life.frame(() => { waits = null; ask(); }); }, changes = life.changes(soon), { cap, most } = shelf.stand;
    const ask = () => {
      if (!stack.current) return;
      const { fits, fronts } = settleIn(stack.current, ground), next = fits < Math.min(shelf.notes.peek().length, cap.peek()) ? fits : cap.peek();
      changes.watch(fronts);
      if (next === most.peek()) return;
      most.value = next;
      shelf.settle();
    };
    const win = ground.win.peek(), { visualViewport } = win;
    for (const type of ["resize", "scroll", "transitionend", "animationend"]) life.on(win as EventTarget, type, soon, { capture: true, passive: true });
    if (visualViewport) for (const type of ["resize", "scroll"]) life.on(visualViewport as EventTarget, type, soon);
    ui.drawn(ask);
  }
  const within = (target: EventTarget | null) => stack.current?.contains(target as Node | null) ?? false;
  const come = (event: FocusEvent) => { if (!within(event.relatedTarget)) back = event.relatedTarget as HTMLElement | null; shelf.hold("focus", true); };
  const go = (event: FocusEvent) => { if (!within(event.relatedTarget)) shelf.hold("focus", false); };
  const close = (note: Note) => {
    const had = within(ground.win.peek().document.activeElement);
    shelf.close(note);
    if (!had) return;
    shelf.hold("focus", false);
    if (back?.isConnected) back.focus({ preventScroll: true });
  };
  claimKeys(ground, life, event => {
    const at = event.key === "Escape" ? ground.win.peek().document.activeElement : null, card = within(at) && at!.closest<HTMLElement>("[data-note]"), note = card && shelf.notes.peek().find(({ id }) => String(id) === card.dataset.note);
    if (!note) return false;
    close(note);
    return true;
  });
  /** Pressed here: their button shows by itself that it is busy. */
  const pressed = new Set<Note>();
  const press = (note: Note) => (from: From) => {
    pressed.add(note);
    return act(note, async () => { await note.spec.action!.onPress({ ...from, ground, life: ui.host.life }); if (note.shelf === shelf) close(note); }, error => ui.host.report(error));
  };
  const draw = (note: Note, waits: boolean) => {
    const { spec: { text, tone, action }, times, failed, busy, id } = note, sign = failed.value ? "crit" : tone ?? "ink", name = ui.id(`text-${id}`);
    return createElement("div", { ...ui.at("card", { tone: sign, note: id, waits }), key: id, role: sign === "crit" ? "alert" : "group", "aria-labelledby": name },
      sign !== "ink" && createElement(Icon, { name: "circle-alert" }),
      createElement("p", { ...ui.at("text"), id: name }, failed.value ? ui.say(fill(words.failed, { what: action!.label })) : ui.say(text), times > 1 && createElement("span", ui.at("times"), ` ×${times}`)),
      createElement("div", ui.at("actions"),
        action && createElement(Button, { label: action.label, blocked: busy.value && !pressed.has(note) ? ui.words("doing") : undefined, onPress: press(note) }),
        createElement(UnfoldingAction, { icon: "x", label: ui.words("close"), toward: "start", onPress: () => close(note) })));
  };
  return ({ place }) => {
    const notes = shelf.notes.value, most = shelf.stand.most.value, waiting = notes.length - most, shown = notes.slice(-shelf.stand.cap.value);
    return createElement("div", { ...ui.at(undefined, { place }), ref: stack, onPointerEnter: () => shelf.hold("pointer", true), onPointerLeave: () => shelf.hold("pointer", false), onFocusIn: come, onFocusOut: go },
      createElement("span", { class: "orbit", role: "status", "data-unseen": "" }, said.value),
      waiting > 0 && most > 0 && createElement("p", ui.at("waiting"), ui.say(fill(words.waiting, { count: waiting }))),
      shown.map((note, index) => draw(note, index < shown.length - most)));
  };
});

type Shelves = { readonly corners: Map<Win, Shelf>; readonly feet: Map<Life, { readonly shelf: Shelf; seen(): boolean }> };
const shelves = new WeakMap<Host, Shelves>();
function shelvesOf(host: Host): Shelves {
  let all = shelves.get(host);
  if (!all) shelves.set(host, all = { corners: new Map(), feet: new Map() });
  return all;
}

/** The corner of a window. When the window closes, what still stands there comes to the first window of the program. */
function cornerOf(ground: Ground): Shelf {
  const { host } = ground, win = ground.win.peek(), { corners } = shelvesOf(host), known = corners.get(win);
  if (known) return known;
  const own: Ground = { ...ground, win: signal(win) };
  const cap = state(mostIn(win)), most = state(cap.peek());
  let layer: Layer | null = null;
  const shelf = new Shelf(own, shelf => ({
    cap, most,
    open() {
      if (layer?.open) return layer.life;
      cap.value = most.value = mostIn(win);
      layer = openLayer(own, host.life, { kind: "message", draw: () => createElement(Toast, { shelf, ground: own }), onClose: () => {
        layer = null;
        corners.delete(win);
        const left = shelf.leave();
        if (win !== host.home.win.peek() && !host.life.ended) for (const note of left) cornerOf(host.home).take(note);
      } });
      const view = win.document, sight = () => shelf.hold("hidden", view.hidden);
      layer?.life.on(view, "visibilitychange", sight);
      layer?.life.on(win, "resize", () => { cap.value = mostIn(win); });
      if (layer) sight();
      return layer?.life ?? null;
    },
    close: () => layer?.close("done"),
  }));
  corners.set(win, shelf);
  return shelf;
}

/** Makes the last line of a view the place for what happens in it. When the line goes, what still stands there goes to the corner. */
export function footShelf(ground: Ground, life: Life, seen: () => boolean): Shelf {
  const { feet } = shelvesOf(ground.host), shelf = new Shelf(ground, () => ({ cap: state(1), most: state(1), open: () => life, close: () => {} }));
  feet.set(ground.view, { shelf, seen });
  life.own(() => {
    if (feet.get(ground.view)?.shelf === shelf) feet.delete(ground.view);
    const left = shelf.leave();
    if (!ground.host.life.ended) for (const note of left) cornerOf(ground).take(note);
  });
  return shelf;
}

/** Takes back the message about a matter that is settled, wherever it stands. */
export function untoast(host: Host, key: string) {
  const { corners, feet } = shelvesOf(host);
  for (const shelf of [...corners.values(), ...[...feet.values()].map(foot => foot.shelf)]) for (const note of shelf.notes.peek()) if (note.spec.key === key) shelf.close(note);
}

/**
 * Says what has just happened: in the last line of the view, if it has a Foot line and can be seen, else in the corner of its window.
 * `host.home` is there for what happens without a view. It outlives the view that says it.
 */
export function toast(ground: Ground, spec: ToastSpec): { close: End } {
  const { host } = ground;
  if (host.life.ended) return { close() {} };
  const foot = shelvesOf(host).feet.get(ground.view), shelf = foot && !isCovered(ground) && foot.seen() ? foot.shelf : cornerOf(ground), note = shelf.add(spec);
  return { close: () => note.shelf?.close(note) };
}

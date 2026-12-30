import { signal } from "@preact/signals";
import { createElement, createRef } from "preact";
import { component, state, type Ground } from "../../component.ts";
import type { Host } from "../../host.ts";
import { Icon } from "../../icon.ts";
import { claimKeys, isCovered, openLayer, watchLayers, watchRoom, type Layer } from "../../layers.ts";
import type { End, Life, Win } from "../../life.ts";
import type { From } from "../../press.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { ItemLink } from "../item-link/item-link.ts";
import { Tooltip } from "../tooltip/tooltip.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import { settleIn } from "./corner.ts";
import { act, arrived, saying, Shelf, type Note, type ToastSpec, undoes } from "./shelf.ts";

const words = {
  close: ["关闭", "Close"], doing: ["正在进行…", "Under way…"],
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
    many: ["只显示一条，撤销优先", "One notice at a time, an Undo first"],
  },
}, ui => {
  const { shelf, ground } = ui.props.peek(), { life } = ui, stack = createRef<HTMLElement>();
  let back: HTMLElement | null = null;
  const corner = ui.props.peek().place === "corner";
  const stood = new WeakSet<Note>();
  let waits: End | null = null;
  const soon = () => { waits ??= life.frame(() => { waits = null; ask(); }); }, changes = life.changes(soon);
  const ask = () => {
    if (!stack.current) return;
    if (corner) {
      const note = shelf.current.peek();
      if (note && !isCovered(ground)) stood.add(note);
      /** What was said before a dialog or a sheet opened waits until that is closed, rather than lie on its title. */
      const tone = note && saying(note).tone, arrives = !!note && arrived(note.spec);
      const fresh = !!note && !stood.has(note);
      const insists = tone === "crit" || tone === "warn" && fresh;
      const banner = fresh && (insists || !arrives && undoes(note.spec));
      const { fits, fronts, feet } = settleIn(stack.current, ground, { banner, insists, arrives });
      const watched = [...fronts, ...feet];
      for (const notice of ground.win.peek().document.querySelectorAll(".notice")) if (notice.parentElement) watched.push(notice.parentElement);
      changes.watch(watched);
      shelf.stand.fits.value = fits;
    }
    shelf.hold("dialog", isCovered(ground));
  };
  ui.drawn(ask);
  /** What goes from under a pointer hears nothing of its leaving. */
  life.own(() => { for (const why of ["pointer", "focus", "dialog"] as const) shelf.hold(why, false); });
  if (corner) {
    const win = ground.win.peek();
    life.own(() => { win.document.documentElement.style.removeProperty("--orbit-toast-room"); });
    watchRoom(win, life, soon);
    const { main } = ground.host.front(win);
    if (main) life.size(main, soon);
    watchLayers(ground, life, soon);
    for (const type of ["scroll", "transitionend", "animationend"]) life.on(win as EventTarget, type, soon, { capture: true, passive: true });
  }
  const within = (target: EventTarget | null) => stack.current?.contains(target as Node | null) ?? false;
  const come = (event: FocusEvent) => { if (!within(event.relatedTarget)) back = event.relatedTarget as HTMLElement | null; shelf.hold("focus", true); };
  const go = (event: FocusEvent) => { if (!within(event.relatedTarget)) shelf.hold("focus", false); };
  const close = (note: Note, dismissal?: Event) => {
    if (note.shelf !== shelf) return;
    const had = within(ground.win.peek().document.activeElement);
    shelf.close(note);
    if (dismissal) note.spec.closed?.(dismissal);
    if (!had) return;
    shelf.hold("focus", false);
    if (back?.isConnected) back.focus({ preventScroll: true });
  };
  const spotOf = (target: EventTarget | null) => within(target) ? (target as Element).closest<HTMLElement>("[data-note]") : null;
  /** A press counts only where it began. A browser hands a finger near an edge to a button beside it, and another message may have come under it since. */
  life.effect(() => {
    const win = ground.win.value;
    let began: HTMLElement | null = null;
    const down = life.on(win as EventTarget, "pointerdown", event => { const { clientX, clientY } = event as PointerEvent; began = spotOf(win.document.elementFromPoint(clientX, clientY)); }, { capture: true });
    const click = life.on(win as EventTarget, "click", event => {
      const byKeys = (event as MouseEvent).detail === 0;
      if (byKeys || spotOf(event.target) === began) return;
      event.preventDefault();
      event.stopPropagation();
    }, { capture: true });
    return () => { down(); click(); };
  });
  claimKeys(ground, life, event => {
    const spot = event.key === "Escape" ? spotOf(ground.win.peek().document.activeElement) : null, note = spot && shelf.notes.peek().find(({ id }) => String(id) === spot.dataset.note);
    if (!note) return false;
    close(note, event);
    return true;
  });
  /** Pressed here: their button shows by itself that it is busy. */
  const pressed = new WeakSet<Note>();
  const press = (note: Note) => (from: From) => {
    pressed.add(note);
    return act(note, async () => { await note.spec.action!.onPress({ ...from, ground, life: ui.host.life }); if (note.shelf === shelf) close(note); }, error => ui.host.report(error));
  };
  const draw = (note: Note, waits: boolean) => {
    const { spec: { action }, times, busy, id } = note, { text, tone } = saying(note), name = ui.id(`text-${id}`);
    return createElement("div", { ...ui.at("card", { tone, note: id, waits, lasting: Boolean(note.spec.lasting) }), key: id, role: "group", "aria-labelledby": name },
      tone !== "ink" && createElement(Icon, { name: "circle-alert" }),
      createElement("p", { ...ui.at("text"), id: name },
        note.spec.note && createElement(ItemLink, { ...note.spec.note, bare: true, to: "note" }),
        note.spec.note && ui.say(["：", ": "]),
        note.spec.detail && !note.failed.value ? createElement(Tooltip, { says: note.spec.detail }, createElement("span", null, ui.say(text))) : ui.say(text),
        times > 1 && createElement("span", ui.at("times"), ` ×${times}`)),
      createElement("div", ui.at("actions"),
        action && createElement(Button, { label: action.label, blocked: busy.value && !pressed.has(note) ? ui.words("doing") : undefined, onPress: press(note) }),
        createElement(UnfoldingAction, { icon: "x", label: ui.words("close"), words: "icon", toward: "start", onPress: ({ event }) => close(note, event) })));
  };
  /** That clicks are heard here makes every message a target for a finger, no matter what lies beside it. */
  const heard = () => {};
  return ({ place }) => {
    const shown = shelf.current.value;
    return createElement("div", { ...ui.at(undefined, { place }), ref: stack, onPointerEnter: () => shelf.hold("pointer", true), onPointerLeave: () => shelf.hold("pointer", false), onFocusIn: come, onFocusOut: go, onClick: heard },
      ["status", "alert"].map(role => createElement("span", { class: "orbit", key: role, role, "data-unseen": "" }, shelf.said.value.filter(({ tone }) => (tone === "crit") === (role === "alert")).map(({ text }) => ui.say(text)).join(" "))),
      shown && draw(shown, !shelf.stand.fits.value));
  };
});

type Shelves = { readonly corners: Map<Win, Shelf>; readonly feet: Map<Life, { readonly ground: Ground; readonly shelf: Shelf; seen(): boolean }> };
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
  let layer: Layer | null = null;
  const shelf = new Shelf(own, shelf => ({
    fits: state(true),
    open() {
      if (layer?.open) return layer.life;
      layer = openLayer(own, host.life, { kind: "message", draw: () => createElement(Toast, { shelf, ground: own }), onClose: () => {
        layer = null;
        corners.delete(win);
        const left = shelf.leave();
        if (win !== host.home.win.peek() && !host.life.ended) for (const note of left) cornerOf(host.home).take(note);
      } });
      const view = win.document, sight = () => shelf.hold("hidden", view.hidden);
      layer?.life.on(view, "visibilitychange", sight);
      if (layer) sight();
      return layer?.life ?? null;
    },
    close: () => layer?.close("done"),
  }));
  corners.set(win, shelf);
  return shelf;
}

function collectFeet(host: Host, win: Win, destination: Shelf) {
  for (const foot of shelvesOf(host).feet.values()) {
    if (foot.shelf === destination || foot.ground.win.peek() !== win || !foot.shelf.notes.peek().length) continue;
    for (const moved of foot.shelf.leave()) destination.take(moved);
  }
}

/** Makes the last line of a view the place for what happens in it. When the line goes, what still stands there goes to the corner. */
export function footShelf(ground: Ground, life: Life, seen: () => boolean): Shelf {
  const { feet } = shelvesOf(ground.host), shelf = new Shelf(ground, () => ({ fits: state(true), open: () => life, close: () => {} }));
  feet.set(ground.view, { ground, shelf, seen });
  life.own(() => {
    if (feet.get(ground.view)?.shelf === shelf) feet.delete(ground.view);
    const left = shelf.leave();
    if (!ground.host.life.ended && left.length) {
      const corner = cornerOf(ground);
      collectFeet(ground.host, ground.win.peek(), corner);
      for (const note of left) corner.take(note);
    }
  });
  return shelf;
}

/** Takes back the message about a matter that is settled, wherever it stands. */
export function untoast(host: Host, key: string, but?: unknown) {
  const { corners, feet } = shelvesOf(host);
  for (const shelf of [...corners.values(), ...[...feet.values()].map(foot => foot.shelf)]) if (shelf !== but) for (const note of shelf.notes.peek()) if (note.spec.key === key) shelf.close(note);
}

/**
 * Says what has just happened: in the last line of the view, if it has a Foot line, can be seen and the corner is quiet, else in the corner of its window.
 * One window shows one message, even when two views each have a foot line.
 * `host.home` is there for what happens without a view. It outlives the view that says it.
 */
export function toast(ground: Ground, spec: ToastSpec): { close: End; readonly open: boolean } {
  const { host } = ground;
  if (host.life.ended) return { close() {}, open: false };
  const { corners, feet } = shelvesOf(host), win = ground.win.peek();
  const existing = corners.get(win), cornerBusy = Boolean(existing && existing.notes.peek().length > 0);
  const foot = feet.get(ground.view), useFoot = Boolean(foot && !cornerBusy && !isCovered(ground) && foot.seen());
  const shelf = useFoot ? foot!.shelf : cornerOf(ground);
  if (spec.key !== undefined) untoast(host, spec.key, shelf);
  collectFeet(host, win, shelf);
  const note = shelf.add(spec);
  return { close: () => note.shelf?.close(note), get open() { return note.shelf !== null; } };
}

/** Puts the keyboard on the action of the newest message in this window, so a keyboard alone can reach it from every view. */
export function focusNewestMessage(ground: Ground): boolean {
  const doc = ground.win.peek().document, card = [...doc.querySelectorAll<HTMLElement>(".orbit-toast-card")].at(-1);
  const target = card?.querySelector<HTMLElement>(".orbit-toast-actions button:not([disabled]), .orbit-toast-actions [role='button'], .orbit-toast-actions [tabindex='0']");
  if (!target) return false;
  target.focus({ preventScroll: true });
  return doc.activeElement === target;
}

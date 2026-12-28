import { signal } from "@preact/signals";
import { createElement, createRef } from "preact";
import { component, state, type Ground } from "../../component.ts";
import type { Host } from "../../host.ts";
import { Icon } from "../../icon.ts";
import { claimKeys, roomOf } from "../../layers.ts";
import type { Win } from "../../life.ts";
import { px } from "../../place.ts";
import type { From } from "../../press.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import { MOST, Shelf, type Note, type ToastSpec } from "./shelf.ts";

/** Said aloud once; after that it would only stand in the page a second time for a screen reader. */
const SAID_MS = 3_000;

const words = {
  close: ["关闭", "Close"], failed: ["“{what}”没有完成，可以再试一次。", "“{what}” did not work. You can try again."], waiting: ["还有 {count} 条，等这几条消失后出现", "{count} more, shown when these are gone"],
} satisfies Record<string, Words>;

export const Toast = component({
  id: "toast",
  name: ["短提示", "Toast"],
  purpose: ["角落里的一句话，说刚才发生了什么，多半带一个“撤销”，过一会儿自己消失。一直成立的情况用提示条。", "A sentence in the corner that says what has just happened, often with an Undo, and goes by itself. What goes on holding stands in an Alert bar."],
  props: { shelf: s.own<Shelf>(), ground: s.own<Ground>() },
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
  const lift = () => {
    const win = ground.win.peek(), room = roomOf(win), below = win.innerHeight - room.top - room.height;
    if (stack.current) stack.current.style.marginBlockEnd = below > 1 ? px(below) : "";
  };
  const seen = ground.win.peek().visualViewport;
  if (seen) for (const type of ["resize", "scroll"]) life.on(seen as EventTarget, type, lift);
  ui.drawn(lift);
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
  const act = (note: Note) => async (from: From) => {
    shelf.hold("work", true);
    try { await note.spec.action!.onPress({ ...from, ground, life: ui.host.life }); close(note); } catch (error) { note.failed.value = true; ui.host.report(error); } finally { shelf.hold("work", false); }
  };
  const draw = (note: Note) => {
    const { spec: { text, tone, action }, times, failed, id } = note, sign = failed.value ? "crit" : tone ?? "ink", name = ui.id(`text-${id}`);
    return createElement("div", { ...ui.at("card", { tone: sign, note: id }), key: id, role: sign === "crit" ? "alert" : "group", "aria-labelledby": name },
      sign !== "ink" && createElement(Icon, { name: "circle-alert" }),
      createElement("p", { ...ui.at("text"), id: name }, failed.value ? ui.say(fill(words.failed, { what: action!.label })) : ui.say(text), times > 1 && createElement("span", ui.at("times"), ` ×${times}`)),
      createElement("div", ui.at("actions"),
        action && createElement(Button, { label: action.label, onPress: act(note) }),
        createElement(UnfoldingAction, { icon: "x", label: [ui.say("close"), ui.say("close")], toward: "start", onPress: () => close(note) })));
  };
  return () => {
    const notes = shelf.notes.value, waiting = notes.length - MOST;
    return createElement("div", { ...ui.at(), ref: stack, onPointerEnter: () => shelf.hold("pointer", true), onPointerLeave: () => shelf.hold("pointer", false), onFocusIn: come, onFocusOut: go },
      createElement("span", { class: "orbit", role: "status", "data-unseen": "" }, said.value),
      waiting > 0 && createElement("p", ui.at("waiting"), ui.say(fill(words.waiting, { count: waiting }))),
      notes.slice(-MOST).map(draw));
  };
});

const shelves = new WeakMap<Host, Map<Win, Shelf>>();

/** The shelf of a window. When the window closes, what still stands there comes to the first window of the program. */
function shelfOf(ground: Ground): Shelf {
  const { host } = ground, win = ground.win.peek();
  let all = shelves.get(host);
  if (!all) shelves.set(host, all = new Map());
  const known = all.get(win);
  if (known) return known;
  const own: Ground = { ...ground, win: signal(win) };
  const shelf = new Shelf(own, shelf => createElement(Toast, { shelf, ground: own }), left => {
    all.delete(win);
    if (win !== host.home.win.peek() && !host.life.ended) for (const { spec } of left) shelfOf(host.home).add(spec);
  });
  all.set(win, shelf);
  return shelf;
}

/** Takes back the message about a matter that is settled, in whatever window it stands. */
export function untoast(host: Host, key: string) {
  for (const shelf of [...shelves.get(host)?.values() ?? []]) for (const note of shelf.notes.peek()) if (note.spec.key === key) shelf.close(note);
}

/** Says what has just happened, in the window in which it happened; `host.home` is there for what happens without a view. It outlives the view that says it. */
export function toast(ground: Ground, spec: ToastSpec): { close(): void } {
  if (ground.host.life.ended) return { close() {} };
  const shelf = shelfOf(ground), note = shelf.add(spec);
  return { close: () => shelf.close(note) };
}

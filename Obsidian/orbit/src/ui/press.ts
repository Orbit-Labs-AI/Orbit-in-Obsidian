import { state, type Ground, type Live } from "./component.ts";
import { Layer, type Spot } from "./layers.ts";
import type { Life } from "./life.ts";
import type { Words } from "./words.ts";

/** Work that ends sooner than this needs no sign that it is under way. */
const SLOW_MS = 150;

/** What was pressed, where it stands, and the life of its component, which owns whatever opens beside it. With `spot`, the point of a right click, a menu opens there. */
export type From = {
  readonly at: Element;
  readonly ground: Ground;
  readonly life: Life;
  readonly spot?: Spot | undefined;
  /** The press or the key itself: an operation that only a person may start looks at it. */
  readonly event: Event;
};
/** A press that opens a layer. It is a value, so the button can say beforehand what will open. */
export type Opens = ((from: From) => Layer | null) & { readonly opens: "menu" | "dialog" };
export const opensOf = (onPress: unknown): Opens["opens"] | undefined => (onPress as Partial<Opens> | undefined)?.opens;
/** An open menu shows what its button or its line offers at this moment; if that is no menu any more, it closes. */
export function follow(menu: Layer, onPress: unknown) { if (opensOf(onPress) === "menu") menu.offer.value = onPress; else menu.close("closed"); }

/** The press with which somebody sends what stands in a field that draws itself, for an operation that only a person may start. It counts once. */
export function pressIn(element: HTMLElement, life: Life): () => Event | undefined {
  let event: Event | undefined;
  life.on(element, "click", press => { event = (press.target as Element).closest("button") ? press : undefined; }, { capture: true });
  life.on(element, "keydown", key => { event = key.key === "Enter" && !key.isComposing ? key : undefined; }, { capture: true });
  return () => { const press = event; event = undefined; return press; };
}

type Pressed = { readonly onPress: (from: From) => unknown; readonly blocked: Words | undefined };
export type Pressing = {
  readonly busy: Live<boolean>;
  readonly slow: Live<boolean>;
  /** Whether what the press has opened is still open. */
  readonly open: Live<boolean>;
  press(event: Event): void;
  /** What a screen reader hears about the layer that this press opens, and the arrow key that opens a menu too, unless arrows already walk down a column. */
  popup(inColumn?: boolean): { readonly "aria-haspopup"?: Opens["opens"]; readonly "aria-expanded"?: boolean; readonly onKeyDown?: ((event: KeyboardEvent) => void) | undefined };
};

/** One press does the work once: while a promise is under way it takes no second one, and a failure is told, not swallowed. What a press has opened, the next one closes; a menu follows what its button offers. */
export function pressing(ui: { readonly life: Life; readonly ground: Ground; drawn(run: () => void): void }, now: () => Pressed): Pressing {
  const busy = state(false), slow = state(false), open = state(false);
  let layer: Layer | null = null, says = false;
  const press = (event: Event) => {
    const { onPress, blocked } = now();
    if (layer?.open) return layer.close("closed");
    if (busy.peek() || blocked) return;
    let work: unknown;
    try { work = onPress({ at: event.currentTarget as Element, ground: ui.ground, life: ui.life, event }); } catch (error) { return ui.ground.host.report(error, ui.ground); }
    if (work instanceof Layer) {
      layer = work;
      says = opensOf(onPress) === "menu";
      open.value = true;
      work.life.own(() => { open.value = false; });
      return;
    }
    if (typeof work !== "object" || work === null || !("then" in work)) return;
    busy.value = true;
    const waits = ui.life.after(SLOW_MS, () => { slow.value = true; });
    void Promise.resolve(work).catch(error => ui.ground.host.report(error, ui.ground)).finally(() => { waits(); busy.value = slow.value = false; });
  };
  ui.drawn(() => { const { onPress, blocked } = now(); if (layer?.open && layer.kind === "menu" && (blocked || says)) follow(layer, blocked ? undefined : onPress); });
  const byArrow = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown" || event.altKey || layer?.open) return;
    event.preventDefault();
    press(event);
  };
  return {
    busy, slow, open, press,
    popup(inColumn = false) {
      const opens = opensOf(now().onPress);
      return opens ? { "aria-haspopup": opens, "aria-expanded": open.value, onKeyDown: opens === "menu" && !inColumn ? byArrow : undefined } : {};
    },
  };
}

/** For words that wrap with their sentence, which a real button cannot do: the two keys of a button. */
export const byKeys = (press: (event: Event) => void) => (event: KeyboardEvent) => {
  if (event.isComposing || event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  if (!event.repeat) press(event);
};

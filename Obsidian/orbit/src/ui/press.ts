import { state, type Ground, type Live } from "./component.ts";
import type { Life } from "./life.ts";
import type { Words } from "./words.ts";

/** Work that ends sooner than this needs no sign that it is under way. */
const SLOW_MS = 150;

type Pressed = { readonly onPress: () => unknown; readonly blocked: Words | undefined };
export type Pressing = { readonly busy: Live<boolean>; readonly slow: Live<boolean>; press(): void };

/** One press does the work once: while a promise is under way it takes no second one, and a failure is told, not swallowed. */
export function pressing(ui: { readonly life: Life; readonly ground: Ground }, now: () => Pressed): Pressing {
  const busy = state(false), slow = state(false);
  return {
    busy, slow,
    press() {
      const { onPress, blocked } = now();
      if (busy.peek() || blocked) return;
      let work: unknown;
      try { work = onPress(); } catch (error) { return ui.ground.report(error); }
      if (typeof work !== "object" || work === null || !("then" in work)) return;
      busy.value = true;
      const waits = ui.life.after(SLOW_MS, () => { slow.value = true; });
      void Promise.resolve(work).catch(error => ui.ground.report(error)).finally(() => { waits(); busy.value = slow.value = false; });
    },
  };
}

/** For words that wrap with their sentence, which a real button cannot do: the two keys of a button. */
export const byKeys = (press: () => void) => (event: KeyboardEvent) => {
  if (event.isComposing || event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  if (!event.repeat) press();
};

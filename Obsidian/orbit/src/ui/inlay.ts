import type { Draw, Stay } from "../kernel/index.ts";
import type { Host, Screens } from "./host.ts";
import type { Life } from "./life.ts";

export interface Around { readonly host: Host; readonly input: unknown; readonly pressed: Screens["pressed"]; close?(): void }

/** Lets another module draw in a place of this view, until that place goes. */
export function inlay(draw: Draw, el: HTMLElement, life: Life, stay: Stay, { host, input, pressed, close = () => {} }: Around): void {
  const end = new AbortController();
  life.own(() => { end.abort(); });
  const screen: Parameters<Draw>[0] & { readonly host: Host } = { el, signal: end.signal, input, host, title() {}, close, pressed };
  void Promise.resolve().then(() => draw(screen, stay)).catch(error => { host.report(error); });
}

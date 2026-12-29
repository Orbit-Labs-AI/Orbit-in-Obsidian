import type { Host } from "../../../src/ui/host.ts";
import { mount, type Child } from "../../../src/ui/index.ts";
import { Life } from "../../../src/ui/life.ts";

/** What holds an open layer in its place in the window. */
const HELD = ["left", "top", "maxWidth", "maxHeight", "visibility"] as const;

/** The same program with a life of its own: what outlives a view, such as a message in the corner, ends with it. */
export function lent(host: Host): Host {
  const own: Host = { ...host, life: new Life(host.home), get home() { return { ...host.home, host: own, view: own.life }; } };
  return own;
}

/** Mounts an example for a moment, presses what opens a layer there, and hands over a copy of the real layers, so that they stand in the page like a picture. */
export function stillOf(host: Host, ground: HTMLElement, press: true | undefined, draw: () => Child, show: (still: HTMLElement) => void, next: () => void): () => void {
  const view = ground.ownerDocument, own = lent(host), before = new Set(view.querySelectorAll(".orbit-layer"));
  const probe = view.createElement("div");
  probe.style.cssText = `position:fixed;inset-block-start:8px;inset-inline-start:8px;inline-size:${Math.max(1, ground.clientWidth)}px;opacity:0;pointer-events:none;`;
  view.body.append(probe);
  const once = mount(own, probe, draw);
  const button = probe.querySelector<HTMLElement>(press ? "button, [role=button]" : "[role=note]"), end = () => { once.end(); own.life.end(); probe.remove(); };
  if (!button) { end(); next(); return () => {}; }
  button.click();
  const layers = [...view.querySelectorAll<HTMLElement>(".orbit-layer")].filter(layer => !before.has(layer));
  if (!layers.length) { end(); next(); return () => {}; }
  const still = view.createElement("div");
  still.className = "gallery-still";
  still.inert = true;
  for (const dialog of view.querySelectorAll<HTMLElement>(".orbit-dialog")) dialog.style.width = `${Math.min(dialog.offsetWidth, Math.max(1, ground.clientWidth))}px`;
  own.life.frame(() => own.life.frame(() => own.life.after(0, () => {
    for (const layer of layers) {
      if (!layer.isConnected || layer.childElementCount === 0) continue;
      const copy = layer.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("[id], [for]").forEach(one => { one.removeAttribute("id"); one.removeAttribute("for"); });
      copy.querySelectorAll<HTMLInputElement>("input").forEach((one, index) => { one.value = layer.querySelectorAll<HTMLInputElement>("input")[index]!.value; });
      for (const one of [copy, ...copy.querySelectorAll<HTMLElement>(".orbit-dialog")]) for (const name of HELD) one.style[name] = "";
      still.append(copy);
    }
    if (still.childElementCount > 0) show(still);
    end();
    next();
  })));
  return end;
}

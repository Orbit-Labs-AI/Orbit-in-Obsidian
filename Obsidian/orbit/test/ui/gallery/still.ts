/** What holds an open layer in its place in the window. */
const HELD = ["left", "top", "maxWidth", "maxHeight", "visibility"] as const;

/** Presses the first button of an example and takes a copy of the real layers that open, so that they stand in the page like a picture. */
export function stillOf(ground: HTMLElement): HTMLElement {
  const view = ground.ownerDocument, before = new Set(view.querySelectorAll(".orbit-layer")), still = view.createElement("div");
  still.className = "gallery-still";
  still.inert = true;
  ground.querySelector<HTMLElement>("button, [role=button]")!.click();
  for (const layer of view.querySelectorAll<HTMLElement>(".orbit-layer")) {
    if (before.has(layer)) continue;
    const copy = layer.cloneNode(true) as HTMLElement;
    copy.querySelectorAll("[id], [for]").forEach(one => { one.removeAttribute("id"); one.removeAttribute("for"); });
    copy.querySelectorAll<HTMLInputElement>("input").forEach((one, index) => { one.value = layer.querySelectorAll<HTMLInputElement>("input")[index]!.value; });
    for (const one of [copy, ...copy.querySelectorAll<HTMLElement>(".orbit-dialog")]) for (const name of HELD) one.style[name] = "";
    still.append(copy);
  }
  return still;
}

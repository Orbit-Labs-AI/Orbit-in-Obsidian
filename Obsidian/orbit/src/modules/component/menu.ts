import type { BlockTarget } from "../../contracts/component.ts";
import { editBlock } from "../../contracts/genui.ts";
import { h, menu, UnfoldingAction, type Child, type Ground, type Life, type Opens, type Screens } from "../../ui/index.ts";

export function blockMenu(el: HTMLElement, ground: Ground, life: Life, ui: Screens) {
  let open: Opens | undefined;
  let cancel: (() => void) | undefined;
  const stop = () => { cancel?.(); cancel = undefined; };
  const show = (event: Event) => {
    stop();
    if (!open) return;
    event.preventDefault();
    event.stopPropagation();
    open({ at: el, ground, life, event });
  };
  life.on(el, "contextmenu", show);
  life.on(el, "pointerdown", event => {
    stop();
    if (event.pointerType !== "touch" || !event.isPrimary) return;
    cancel = life.after(550, () => show(event));
  });
  for (const name of ["pointerup", "pointermove", "pointercancel"] as const) life.on(el, name, stop);
  return (target?: BlockTarget, freeze?: () => Promise<void>): Child => {
    stop();
    open = undefined;
    if (!target || !freeze) return null;
    const label = ["交互块操作", "Block actions"] as const;
    open = menu([
      { id: "genui.edit", icon: "sliders-horizontal", label: ["改一改", "Edit block"], onPress: () => ui.open(editBlock, { ...target }) },
      { id: "component.to-text", icon: "text", label: ["转成文字", "Turn into text"], onPress: freeze },
    ], { label });
    return h(UnfoldingAction, { icon: "more-horizontal", words: "icon", label, onPress: open });
  };
}

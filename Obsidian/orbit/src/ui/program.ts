import type { App, PopoverSuggest } from "obsidian";
import type { Hands } from "./frame.ts";
import type { End, Win } from "./life.ts";
import { physicalKeyboard } from "../contracts/ui.ts";

type Device = { readonly isPhone: boolean; readonly isTablet: boolean; readonly isIosApp: boolean; readonly hasPhysicalKeyboard?: boolean };

export function deviceHands(device: Device, typed: boolean, height: number): Hands {
  const form = device.isPhone ? "phone" : device.isTablet ? "tablet" : "computer";
  const keys = form === "computer" || (physicalKeyboard(device) ?? (height > 0 ? device.isIosApp && height <= 100 : typed));
  return { form, keyboard: keys ? "keys" : "screen" };
}

export function joinBack(app: App, win: Win, Suggest: typeof PopoverSuggest, step: () => void): End {
  class Back extends Suggest<never> {
    renderSuggestion() {}
    selectSuggestion() {}
    override onHistoryBack() { step(); }
  }
  const back = new Back(app), body = win.document.body, before = body.lastElementChild;
  back.open();
  app.keymap.popScope(back.scope);
  const box = body.lastElementChild;
  if (box !== before && box?.matches(".suggestion-container")) box.remove();
  return () => back.close();
}

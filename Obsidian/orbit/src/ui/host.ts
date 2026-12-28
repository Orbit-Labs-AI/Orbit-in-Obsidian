import type { ReadonlySignal } from "@preact/signals";
import { service, type Gesture, type Stay } from "../kernel/index.ts";
import type { Clock, Keep } from "./draft.ts";
import type { Ground } from "./component.ts";
import type { End, Life, Win } from "./life.ts";
import type { Language } from "./words.ts";

/** All that the interface needs from the program around it. Obsidian is one, a page with the gallery another. */
export interface Host {
  readonly language: ReadonlySignal<Language>;
  readonly clock: Clock;
  /** Values of this device: places of windows, widths of columns, drafts. */
  readonly keep: Keep;
  icon(name: string): SVGElement | null;
  /**
   * Shows every key pressed in this window to `take` before anybody else gets it; true takes it away from the others.
   * `alone`: the hotkeys of the program rest meanwhile, as below a dialog.
   */
  keys(win: Win, alone: boolean, take: (event: KeyboardEvent) => boolean): End;
  /** Whether this belongs to something that the program itself has put above this layer, such as its menu or its suggestions. */
  above(target: Element, layer: Element): boolean;
  report(error: unknown): void;
  /** The first window of the program, for what belongs to no view or has lost its window. */
  readonly home: Ground;
  /** Ends when the program lets go of us: the owner of what outlives the view that began it. */
  readonly life: Life;
}

/** What a module gets that opens layers itself, without a view of its own. */
export interface Screens {
  readonly host: Host;
  /** What the person does in such a layer is his own act, as in a view. It ends with the signal. */
  stay(signal: AbortSignal): Stay;
  /** His click, for an operation that only a person may start. */
  pressed(event: unknown): Gesture | undefined;
}
export const screens = service<Screens>("ui.host", { zh: "这里没有可以打开弹窗的窗口。", en: "There is no window here in which a dialog could open." });

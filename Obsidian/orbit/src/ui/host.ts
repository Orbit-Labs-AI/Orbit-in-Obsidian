import type { ReadonlySignal } from "@preact/signals";
import type { Clock, Keep } from "./draft.ts";
import type { Ground } from "./component.ts";
import type { End, Life, Win } from "./life.ts";
import type { Language } from "./words.ts";

export type Front = {
  readonly elements: readonly Element[];
  /** The controls of the program that no tag and no role gives away, as a selector. */
  readonly presses: string;
  /** Bars along the lower edge. */
  readonly bars: readonly Element[];
  /** One of them is a dialog: until it closes, the keyboard does not leave it. */
  readonly dialog?: boolean;
};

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
  /** What the program itself holds in front of its views in this window: dialogs, menus, the bars of a phone. What a message of ours must not cover is asked here. */
  front(win: Win): Front;
  report(error: unknown): void;
  /** The first window of the program, for what belongs to no view or has lost its window. */
  readonly home: Ground;
  /** Ends when the program lets go of us: the owner of what outlives the view that began it. */
  readonly life: Life;
}

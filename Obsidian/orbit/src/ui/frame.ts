import type { DraftKey, DraftRecord } from "../contracts/editor.ts";
import { platformException, platformSupport } from "../contracts/platform.ts";
import type { Live } from "./component.ts";
import type { Kind } from "./layers.ts";
import type { End, Win } from "./life.ts";
import type { Box } from "./place.ts";
import { fill, type Words } from "./words.ts";

/** What the person has in his hands. It changes while Orbit runs: a tablet is turned, shares its screen or gets a keyboard. */
export type Hands = {
  /** The program's own answer, never a width: half a tablet is a phone in Obsidian, so it is one here. */
  readonly form: "computer" | "tablet" | "phone";
  /**
   * With keys a dialog begins in its first field, and hints name the keys. Without them a field that gets the focus calls the
   * keyboard onto the screen, so nobody focuses one for the person.
   */
  readonly keyboard: "keys" | "screen";
};

/** Words in a plain field that are not stored yet: a number, a name, a setting. They lie where those of the rich field lie, on this device, for one person and one vault. */
export interface Unsent {
  /** At once, because all of it is read at the start. A plain value is a text, and `base` what was stored when the person began. */
  read(key: DraftKey): DraftRecord | undefined;
  /**
   * Resolves when the words are on the disk and rejects when the device has no room; until then nobody says that they are kept.
   * It never makes room by dropping another draft. Null takes them away, as soon as the value is stored.
   */
  write(key: DraftKey, words: Pick<DraftRecord, "text" | "base"> | null): Promise<void>;
}

/** What the program around the interface answers for all modules, so that none of them asks the device itself. `Host` extends it. */
export interface Frame {
  readonly hands: Live<Hands>;
  /**
   * Stands in the program's own order of what Back closes, as long as something of ours is open in this window: Android's button,
   * the third button of a mouse. One press, one step. It takes no key, no focus and no place on the screen.
   */
  back(win: Win, step: () => void): End;
  readonly unsent: Unsent;
}

/** A layer goes one step back inside before Back closes it: from a subtask to its task. Its drawing sets this, null where there is no step. */
export type Steps = { step: (() => void) | null };

/** How a layer stands. It decides that itself, by kind and form: no component and no module asks. */
export type Stands = "beside" | "window" | "sheet";
export function standsAs({ kind, form, beside, works, width = Infinity }: {
  readonly width?: number;
  readonly kind: Kind;
  readonly form: Hands["form"];
  /** The focus stays in the field that it belongs to, as with suggestions. */
  readonly beside: boolean;
  /** Something in it can be pressed or written in; an explanation of two lines stays at its word. */
  readonly works: boolean;
}): Stands {
  if (kind === "dialog") return form === "phone" ? "sheet" : "window";
  if (beside || !works) return "beside";
  if (kind === "popover" && width < 510) return "sheet";
  return form === "phone" && (kind === "menu" || kind === "popover") ? "sheet" : "beside";
}

/** So much of the page stays in sight above a menu or a slip: one sees where one is, and a press there closes it. */
const STRIP_PX = 56, WIDEST_PX = 640;
/** A sheet stands on the lower edge of the room, which ends above the keyboard. `whole` is a dialog: it takes all of it. */
export function sheetIn(room: Box, high: number, whole: boolean): Box {
  const width = Math.min(room.width, WIDEST_PX), height = whole ? room.height : Math.min(high, Math.max(room.height / 2, room.height - STRIP_PX));
  return { left: room.left + (room.width - width) / 2, top: room.top + room.height - height, width, height };
}

export function hasReadingRoom(height: number, style: CSSStyleDeclaration): boolean {
  return height - parseFloat(style.paddingBlockStart) >= 3 * parseFloat(style.lineHeight);
}

/** Whether a sheet that was pulled down by `dy` closes when it is let go, or goes back up: after a quarter of its height, or thrown. */
export const goesDown = (dy: number, pxPerMs: number, high: number) => dy > high / 4 || dy > 24 && pxPerMs > 0.5;

/** What cannot work on this device. It stands where the function would stand, never as a button that does nothing. */
export type Elsewhere = {
  readonly name: Words;
  readonly on: "computer" | "phone";
  /** The other way to the same end on this device, where core's `platformException` names one. */
  readonly instead?: Words | undefined;
};
const WORKS: Readonly<Record<Elsewhere["on"], Words>> = {
  computer: ["“{name}”要在电脑上使用。", "{name} works on a computer."],
  phone: ["“{name}”要在手机或平板上使用。", "{name} works on a phone or a tablet."],
};
/** The one sentence for it, for `reason` of the Empty state; `instead` is its `detail`. */
export const worksOn = ({ name, on }: Elsewhere): Words => fill(WORKS[on], { name });

type Capability = keyof typeof platformSupport;
const capabilityByFeature = new Map<string, Capability>(
  (Object.entries(platformSupport) as [Capability, { readonly feature: string }][]).map(([capability, { feature }]) => [feature, capability]),
);

export function insteadOn(feature: string | undefined, on: Elsewhere["on"]): Words | undefined {
  if (!feature) return undefined;
  const capability = capabilityByFeature.get(feature) ?? (feature.startsWith("export.pdf-") ? "printing" : undefined);
  if (!capability) return undefined;
  const found = platformException(capability, on === "computer" ? "phone" : "mac");
  return found ? [found.says.zh, found.says.en] : undefined;
}

import type { CardData, CardRef, CardResult, RefusalReason } from "../../contracts/card.ts";
import type { Speaker, Stay } from "../../kernel/index.ts";
import type { Child, From, Life, Lines, Live, Stop } from "../../ui/index.ts";

/** How this person wants to see link cards on this device: the settings, read once for all cards. */
export interface CardLook {
  readonly density: "comfortable" | "compact";
  /** In pixels, for a card without a width of its own. */
  readonly width: number;
  readonly mediaHeight: number;
  readonly align: "left" | "center";
  readonly colorScheme: "auto" | "light" | "dark";
  readonly dateFormat: "datetime" | "date";
  readonly x: {
    readonly media: boolean; readonly playHere: boolean; readonly coverSensitive: boolean; readonly quotes: boolean;
    readonly previews: boolean; readonly communityNotes: boolean; readonly replyTo: boolean; readonly counts: boolean;
  };
}

/** What stands in the place of a link at this moment. */
export type CardFace =
  /** `isOld`: kept from before, and not renewed yet. `isRenewing`: being asked for again. */
  | { readonly is: "card"; readonly data: CardData; readonly isOld: boolean; readonly isRenewing: boolean }
  | { readonly is: "loading" }
  /** Nothing is kept, and it is loaded only when the person presses. */
  | { readonly is: "press" }
  | { readonly is: "problem"; readonly why: "gone" | "connect" | "offline" | "error" | RefusalReason };

export type CardPicture =
  | { readonly is: "loading" | "failed" }
  /** On a phone or tablet each picture waits for a press of its own. */
  | { readonly is: "press" }
  | { readonly is: "shown"; readonly src: string };

/** One card as it is drawn. What is missing in `does` can't be done here, and no button stands for it. */
export interface CardDrawing {
  readonly ref: CardRef;
  readonly face: CardFace;
  readonly look: CardLook;
  /** On paper nothing can be pressed, and what is folded or covered stays so. */
  readonly on: "screen" | "paper";
  /** The width that is written in the note; null for the default one. */
  readonly ownWidth: number | null;
  picture(url: string): Live<CardPicture>;
  readonly does: {
    /** Load, try again, renew. */
    readonly load?: (from: From) => unknown;
    readonly loadPicture?: (index: number, from: From) => unknown;
    readonly connect?: (from: From) => unknown;
    readonly menu?: Lines;
    watch?(holder: HTMLElement, life: Life): void;
    controls?(box: HTMLElement, life: Life): void;
  };
}
/** Of piece `card-draw`. */
export type DrawCard = (card: CardDrawing) => Child;
/** The pictures of a card in the order in which `card.load` counts them. */
export type PicturesOf = (data: CardData) => readonly string[];

/** What the module knows of cards and asks the web for. Of piece `card-load`; views read it and press on it. */
export interface CardDesk {
  /** Null: this link is no card here, because of the settings or of the note in which it stands. */
  ref(url: string, title: string, isBare: boolean, path: string): CardRef | null;
  face(ref: CardRef): Live<CardFace>;
  picture(url: string): Live<CardPicture>;
  /** The card has come to rest near the view: what is old or missing is asked for, where nobody has to press. */
  rests(ref: CardRef, path: string): Stop;
  /** Because the person pressed. */
  load(stay: Stay, ref: CardRef, path: string, from: From, picture?: number): Promise<CardResult["state"]>;
  height(ref: CardRef, width: number): number | undefined;
  measured(ref: CardRef, width: number, height: number): void;
  /** Tells when the answer of `ref` may be another one: settings, archive, excluded folders. */
  onChange(tell: () => void): Stop;
}

/** Where a card stands in its note. */
export interface CardSpot { readonly path: string; readonly line: number; readonly url: string }
/** Of piece `card-change`. */
export interface CardChange {
  /** Asked before a handle or a line of the menu is shown, and again when `stay.rights` tells: whether this very change may be made. */
  may(speaker: Pick<Speaker, "may">, at: CardSpot, edit: { readonly as: "card" | "link" | "other" } | { readonly width: number | null }): ReturnType<Speaker["may"]>;
}

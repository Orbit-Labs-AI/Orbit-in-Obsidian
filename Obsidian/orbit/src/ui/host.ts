import type { NoteChoice } from "../contracts/ui.ts";
import type { ReadonlySignal } from "@preact/signals";
import { service, type Draw, type Gesture, type Given, type Json, type Stay } from "../kernel/index.ts";
import type { Clock, Keep } from "./draft.ts";
import type { Frame } from "./frame.ts";
import type { Child, Ground, Live, State } from "./component.ts";
import type { End, Life, Win } from "./life.ts";
import type { Line } from "./parts/menu/lines.ts";
import type { From } from "./press.ts";
import type { Language, Words } from "./words.ts";
import type { Exit } from "./parts/alert-bar/alert-bar.ts";

/** The name under which Obsidian's layout keeps a view that is declared with this ID. */
export const viewType = (id: string) => `orbit-${id}`;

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
export type ModKey = "⌘" | "Ctrl";

export const modOf = (host: Pick<Host, "mod">): ModKey => host.mod ?? "Ctrl";

export interface Host extends Pick<Frame, "hands" | "back"> {
  readonly language: ReadonlySignal<Language>;
  readonly mod?: ModKey;
  readonly pageWarning?: State<{ readonly text: Words; readonly action?: Exit } | null>;
  readonly clock: Clock;
  /** Values of this device: places of windows, widths of columns, drafts. */
  readonly keep: Keep;
  notes?(): Iterable<NoteChoice>;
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
  /** Closes open phone sidebar drawers before a dialog opens outside them, keeping sidebar views and drafts alive. */
  clearDrawers?(win: Win): void;
  /** With `pressed`, the place of a press whose failure is said nowhere yet, the person hears of it there. */
  report(error: unknown, pressed?: Ground): void;
  /** The first window of the program, for what belongs to no view or has lost its window. */
  readonly home: Ground;
  /** Ends when the program lets go of us: the owner of what outlives the view that began it. */
  readonly life: Life;
}

/** What is open in the window of notes: a note, a canvas or a PDF. */
export interface OpenNote {
  readonly path: string;
  /** Words are selected in it, in the editor as well as in the reading view. */
  readonly selected: boolean;
}

/** The words selected in the open note. Offsets count the text with LF ends and without a byte order mark. */
export interface Picked {
  readonly path: string;
  readonly text: string;
  /** More than one with several cursors. Empty: words are selected, but nobody can say for certain where they stand in the note. */
  readonly spans: readonly { readonly from: number; readonly to: number }[];
}
export interface Notes {
  /** What is selected at this moment; null where nothing is. */
  picked(): Picked | null;
  /**
   * The last place of the cursor in this note, counted as in `Picked`: in whichever pane or window it was used last, carried along through later edits, and kept while a dialog, the palette or a menu has the focus.
   * Null in Reading view, when the note is closed, and where nobody has set a cursor. It is never guessed.
   */
  caret?(path: string): number | null;
  /** The text as it stands in the window of notes, also before it is saved, else in the file; null for no such note. */
  text(path: string): Promise<string | null>;
  /** Opens the note, or brings it forward, and shows this place selected. */
  show(path: string, span?: { readonly from: number; readonly to: number }, current?: (text: string) => boolean): Promise<void>;
}

/** A link in the text of a note. */
export interface TextLink {
  /** The address, or the target of `[[…]]`. */
  readonly to: string;
  readonly isNote: boolean;
  /** What stands in quotes behind the address, such as `card`; empty without. */
  readonly title: string;
  /** Its words as they are written; null for a bare address. */
  readonly label: string | null;
}
/** `editor` is Live Preview; `paper` is what an export draws, and nothing there can be pressed. */
export type StandWhere = "editor" | "reading" | "paper";
/** What is drawn in place of a link learns this about its place. */
export interface StandPlace {
  readonly link: TextLink;
  readonly in: StandWhere;
  /** The note or the canvas from which the text comes; empty where it is in no file. */
  readonly path: string;
  /** The cursor stands in the words, which are then seen above it. */
  readonly isEdited: Live<boolean>;
  /** How wide the text is here. */
  readonly room: Live<number>;
  /** The line of the note in which the link stands at this moment, from 1. Null in a comment, on a canvas, and where it can't be said for certain: nothing can be changed there. */
  line(): number | null;
}
export interface StandIn {
  /** Where it is the same, what is on the screen stays, however much is typed around it. */
  readonly key: string;
  /** How high it was the last time; held until it is drawn, so that nothing below it moves. */
  readonly height?: number | undefined;
  /** Hears how high it has become in which width. */
  measured?(height: number, width: number): void;
  draw(at: StandPlace, ground: Ground, life: Life): () => Child;
}
export interface StandIns {
  /** A link alone on its line, or one within a line. `words` is refused until somebody builds it. */
  readonly where: "line" | "words";
  /** Answers at once and asks nobody. Null leaves the link as it is; the first module that answers has it. */
  of(link: TextLink, at: { readonly path: string; readonly in: StandWhere }): StandIn | null;
}

/** Plain text that a person has pasted. */
export interface Pasted {
  readonly text: string;
  /** The note; null for a field and for a text that is in no file. */
  readonly path: string | null;
  /** Nothing else stands on its line, apart from the mark of a quotation or a list. */
  readonly isAlone: boolean;
}
/** Where the pasted words stand now, after whatever has been typed since. Offsets as in `Picked`. */
export interface PastedAt extends Pasted {
  readonly from: number;
  readonly to: number;
  /** Puts this in their place as the person's own words, in one step of undo. */
  replace(text: string): void;
}
export interface PasteOffer {
  readonly id: string;
  readonly label: Words;
  readonly icon: string;
  readonly order?: number;
  readonly current?: boolean;
  onPress(at: PastedAt, from: From): unknown;
}
export interface Pasting {
  /** For what the person has chosen once and for all in the settings: this stands there at once, in the same step of undo as the paste. */
  instead?(pasted: Pasted): string | null;
  /** What else could be made of it. Answers at once and asks nobody. */
  offers(pasted: Pasted): readonly PasteOffer[];
}
/** One card beside the text of a note. */
export interface MarginCard {
  readonly id: string;
  /** Where its words begin in the text as it stands when the content is given, counted as in `Picked`; the strip takes it along while somebody types. null: it speaks of the whole note and stands at the top. */
  readonly at: number | null;
  /** What stands there while there is only room for a mark, such as the number of comments, and what a screen reader says of it. */
  readonly mark: { readonly text: string; readonly name: Words; readonly tone?: "warn" };
  readonly draw: () => Child;
}
/** All that stands beside one open note. */
export interface MarginContent {
  readonly cards: readonly MarginCard[];
  /** The line above the cards. */
  readonly head: () => Child;
  /** Below the cards, such as those whose words are nowhere in the text. */
  readonly foot?: () => Child;
  /** This card stands exactly at its words, and the others make room. */
  readonly first: string | null;
  readonly width: number;
  /** Only marks stand there. The text never moves unless this turns false, and that takes a press of the person. */
  readonly collapsed: boolean;
}
/** The strip beside the text of one open note, in the editor as well as in the reading view. It scrolls with the text, and only the strip knows where a line stands. */
export interface NoteMargin {
  readonly path: Live<string>;
  /**
   * `free`: cards stand beside the text as it is. `moves`: the text has to make room for them, so only the person opens them.
   * `none`: a narrow pane or a phone, where nothing but marks fits.
   */
  readonly room: Live<"free" | "moves" | "none">;
  readonly ground: Ground;
  readonly life: Life;
  /** Somebody points at the strip or works in it. */
  readonly inUse: Live<boolean>;
  scrollTo(card: string): void;
}
export interface MarginOwner {
  readonly content: Live<MarginContent | null>;
  /** A press on a mark, with the place where a slip may open. */
  onMark(card: string, at: HTMLElement): void;
  onWidth(width: number): void;
}

/** What a module gets that opens layers itself, without a view of its own. */
export interface Screens {
  readonly host: Host;
  /** What the person does in such a layer is his own act, as in a view. It ends with the signal. */
  stay(signal: AbortSignal): Stay;
  /** His click, for an operation that only a person may start. */
  pressed(event: unknown): Gesture | undefined;
  /** The window in which the person is now: the ground for a layer that belongs to no view. */
  readonly here: Ground;
  /** The note that the person came from; null where none is open. It stays while he is in a dialog, the sidebar or another window. */
  readonly note: Live<OpenNote | null>;
  readonly notes: Notes;
  /** Lets a module that could not start try it again, together with what it stands on: the act behind "Try again" beside such a failure. */
  again(module: string): void;
  /** Shows a declared view or dialog. What is open with the same input comes forward. */
  open(what: Given<Draw, "view" | "dialog">, input?: Json): Promise<void>;
  /** What all modules declare for the menu of this place, or `commands` and `ribbon` for those of the palette and the ribbon that can work now; `about` is laid over their input. For `menu(() => …)`, which follows it. */
  lines(at: string, about?: Json): readonly Line[];
  /** Mounts a hairline strip at the top of every open note view. */
  noteTop?(setup: (path: Live<string>, ground: Ground, life: Life) => () => Child): End;
  /**
   * Draws something in place of links wherever Obsidian draws the text of a note: Live Preview, Reading view, embeds, callouts, hover, canvas, comments, dialogs and paper.
   * The note keeps its words, and they come back at once where the cursor goes. A note without such a link pays nothing. `again`: what `of` answers may have changed.
   */
  standIns?(given: StandIns): { again(): void; readonly end: End };
  /**
   * Hears of plain text that a person pastes into a note or a field, not of one in code, a formula, a comment, properties or a link.
   * The words go in as they are; the offers of all modules stand below them in one quiet strip until somebody types on. Its coming and going is no step of undo.
   */
  pasting?(given: Pasting): End;
  /** Keeps a strip beside the text of every open note, for as long as `content` isn't null. */
  noteMargin?(setup: (margin: NoteMargin) => MarginOwner): End;
}
declare module "../kernel/declare.ts" {
  interface Screen { readonly host?: Host }
}
export const screens = service<Screens>("ui.host", { zh: "这里没有可以打开弹窗的窗口。", en: "There is no window here in which a dialog could open." });

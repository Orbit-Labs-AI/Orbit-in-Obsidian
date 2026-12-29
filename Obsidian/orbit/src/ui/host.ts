import type { FieldsService } from "../contracts/editor.ts";
import type { NoteChoice } from "../contracts/ui.ts";
import type { GuideSurface } from "../contracts/system-guide.ts";
import type { ReadonlySignal } from "@preact/signals";
import { service, type Draw, type Gesture, type Given, type Json, type Stay } from "../kernel/index.ts";
import type { Clock, Keep } from "./draft.ts";
import type { Frame, Unsent } from "./frame.ts";
import type { Child, Ground, Live, State } from "./component.ts";
import type { End, Life, Win } from "./life.ts";
import type { GuideDeviceHotkeys, GuidePlatform } from "../shared/guide/index.ts";
import type { GuideHelp } from "./guide-help.ts";
import type { Room } from "./parts/margin/layout.ts";
import type { MarginContent } from "./parts/margin/margin.ts";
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
  /** The views between the side panes. */
  readonly main?: Element | null;
  /** One of them is a dialog: until it closes, the keyboard does not leave it. */
  readonly dialog?: boolean;
};

/** All that the interface needs from the program around it. Obsidian is one, a page with the gallery another. */
export type ModKey = "⌘" | "Ctrl";

export const modOf = (host: Pick<Host, "mod">): ModKey => host.mod ?? "Ctrl";

export interface Host extends Pick<Frame, "hands" | "back"> {
  readonly language: ReadonlySignal<Language>;
  readonly css?: ReadonlySignal<number>;
  readonly mod?: ModKey;
  readonly pageWarning?: State<{ readonly text: Words; readonly action?: Exit } | null>;
  readonly clock: Clock;
  /** Values of this device: places of windows, widths of columns, drafts. */
  readonly keep: Keep;
  readonly unsent?: Unsent | undefined;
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
  readonly guide?: GuideHelp | undefined;
  /** Tells when a dialog that names a surface opens or closes. */
  dialogSurface?(change: { readonly id: string; readonly open: boolean }): void;
  readonly platform?: GuidePlatform | undefined;
  hotkeys?(): GuideDeviceHotkeys;
  renderMarkdown?(markdown: string, container: HTMLElement, life: Life): Promise<void>;
  /** The field with all that a note can hold, while the editor runs. */
  readonly writing?: State<FieldsService | null>;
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
/**
 * A note in which somebody points at a place without selecting it: a selection would open the source of tables and formulas,
 * and the text would move. All offsets are counted as in `Picked`.
 */
export interface NotePointing {
  readonly ground: Ground;
  /** Ends with its owner, and when the note, its pane or its mode goes. */
  readonly life: Life;
  readonly text: Live<string>;
  /** Where somebody begins: at the cursor, in the reading view at the first line in sight. */
  readonly begin: number;
  /** Above the text of this pane, for what can be done meanwhile. It can take the keyboard, so that nobody writes into the note. */
  readonly strip: HTMLElement;
  /** What scrolls: here the presses are heard. */
  readonly place: HTMLElement;
  /** Frames this place, and with `reveal` brings it into sight; null takes the frame away. */
  frame(span: { readonly from: number; readonly to: number } | null, reveal: boolean): void;
  /** The character under the pointer; null beside the text. */
  at(event: MouseEvent): number | null;
}

export interface Cursor {
  readonly path: string;
  readonly text: string;
  readonly offset: number | null;
}

/** A place in a note, by as much as is known of it. Offsets count as in `Picked`, lines from 0; a block goes by its ID without ^. By its words it is found where they have moved to. */
export interface NotePlace { readonly span?: { readonly from: number; readonly to: number }; readonly line?: number; readonly block?: string; readonly words?: string }
export interface Notes {
  /** What is selected at this moment; null where nothing is. */
  picked(): Picked | null;
  selectionBox?(): Pick<DOMRect, "top" | "bottom"> | null;
  /** The open note and where the cursor stands in it; null where no Markdown note is open. */
  cursor(): Cursor | null;
  /**
   * The last place of the cursor in this note, counted as in `Picked`: in whichever pane or window it was used last, carried along through later edits, and kept while a dialog, the palette or a menu has the focus.
   * Null in Reading view, when the note is closed, and where nobody has set a cursor. It is never guessed.
   */
  caret?(path: string): number | null;
  /** The text as it stands in the window of notes, also before it is saved, else in the file; null for no such note. */
  text(path: string): Promise<string | null>;
  /**
   * Opens the note in the tab that the person has chosen for this, or in a new one, unfolds what hides the place and marks it. `gone`: the note is open, but the place isn't there any more; `none`: there is no such note.
   * `current` says whether a span still belongs to the text as it stands.
   */
  show(path: string, place?: NotePlace | { readonly from: number; readonly to: number }, how?: ((text: string) => boolean) | { readonly fresh?: boolean; readonly quiet?: boolean; readonly current?: (text: string) => boolean }, target?: { readonly beside?: "here" | "tab" | "split" | "window"; readonly page?: number }): Promise<"shown" | "gone" | "none" | void>;
  /** Lets the person point at a place of this note where it is open; null where it isn't. */
  point?(path: string, owner: Life): NotePointing | null;
}

export interface TextLink {
  readonly to: string;
  readonly isNote: boolean;
  readonly title: string;
  readonly label: string | null;
}
export type StandWhere = "editor" | "reading" | "paper";
export interface StandPlace {
  readonly link: TextLink;
  readonly in: StandWhere;
  readonly path: string;
  readonly isEdited: Live<boolean>;
  readonly room: Live<number>;
  line(): number | null;
}
export interface StandIn {
  readonly key: string;
  readonly height?: number | undefined;
  measured?(height: number, width: number): void;
  draw(at: StandPlace, ground: Ground, life: Life): () => Child;
}
export interface StandIns {
  readonly where: "line" | "words";
  of(link: TextLink, at: { readonly path: string; readonly in: StandWhere }): StandIn | null;
}

export interface Pasted {
  readonly text: string;
  readonly path: string | null;
  readonly isAlone: boolean;
}
export interface PastedAt extends Pasted {
  readonly from: number;
  readonly to: number;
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
  instead?(pasted: Pasted): string | null;
  offers(pasted: Pasted): readonly PasteOffer[];
}
/** The strip beside the text of one open note, in the editor as well as in the reading view. It scrolls with the text, and only the strip knows where a line stands. */
export interface NoteMargin {
  readonly path: Live<string>;
  /**
   * `free`: cards stand beside the text as it is. `moves`: the text has to make room for them, so only the person opens them.
   * `none`: a narrow pane or a phone, where nothing but marks fits.
   */
  readonly room: Live<Room>;
  readonly ground: Ground;
  readonly life: Life;
  /** Somebody points at the strip or works in it. */
  readonly inUse: Live<boolean>;
  /** A mouse rests in the strip, and nobody types or drags. */
  readonly rests: Live<boolean>;
  /** Checks what room this pane has for cards of this width, even while no card is shown yet. */
  roomNow(width: number): "free" | "moves" | "none";
  /** Brings the words of this card (or "foot:" for the unlocated list) into the window. */
  scrollTo(card: string): void;
  /** Gives the keyboard back to the note beside which this stands. */
  focus(): void;
}
export interface MarginOwner {
  readonly content: Live<MarginContent | null>;
  /** A press on a card or a mark, with the place where a slip may open; null when the person turns back to the text. */
  onOpen(card: string | null, from: From): void;
  onWidth(width: number): void;
}

/** What a module gets that opens layers itself, without a view of its own. */
export interface Screens {
  readonly host: Host;
  whenAttached?(run: (session: AbortSignal) => void): End;
  /** What the person does in such a layer is his own act, as in a view. It ends with the signal. */
  stay(signal: AbortSignal): Stay;
  /** His click, for an operation that only a person may start. */
  pressed(event: unknown): Gesture | undefined;
  /** The window in which the person is now: the ground for a layer that belongs to no view. */
  readonly here: Ground;
  /** The note that the person came from; null where none is open. It stays while he is in a dialog, the sidebar or another window. */
  readonly note: Live<OpenNote | null>;
  readonly notes: Notes;
  openFolder?(path: string): Promise<boolean>;
  searchVault?(query: string): Promise<void>;
  /** Lets a module that could not start try it again, together with what it stands on: the act behind "Try again" beside such a failure. */
  again(module: string): void;
  /** Shows a declared view or dialog. What is open with the same input comes forward. */
  open(what: Given<Draw, "view" | "dialog">, input?: Json): Promise<void>;
  visible?(view: Given<Draw, "view">): boolean;
  /** What all modules declare for the menu of this place, or `commands` and `ribbon` for those of the palette and the ribbon that can work now; `about` is laid over their input. For `menu(() => …)`, which follows it. */
  lines(at: string, about?: Json): readonly Line[];
  /** Tells when a view or dialog of the product comes into the window or leaves it. */
  watchSurfaces?(hear: (change: GuideSurface) => void): End;
  /** Tells when another surface of the product comes into the window or leaves it. */
  noticeSurface?(kind: GuideSurface["kind"], id: string, open: boolean): void;
  /** Mounts a hairline strip at the top of every open note view. */
  dragSelection?(label: string, onPress: (path: string) => void, move: (picked: Picked, path: string, at: number) => Promise<void>): End;
  noteTop?(setup: (path: Live<string>, ground: Ground, life: Life) => () => Child): End;
  standIns?(given: StandIns): { again(): void; readonly end: End };
  pasting?(given: Pasting): End;
  /** Keeps a strip beside the text of every open note, for as long as `content` isn't null. One module has it at a time. */
  noteMargin?(setup: (margin: NoteMargin) => MarginOwner): End;
}
declare module "../kernel/declare.ts" {
  interface Screen { readonly host?: Host; readonly places?: NonNullable<Ground["places"]> }
}
export const screens = service<Screens>("ui.host", { zh: "这里没有可以打开弹窗的窗口。", en: "There is no window here in which a dialog could open." });

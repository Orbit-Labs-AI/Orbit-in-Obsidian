import type { App, Component } from "obsidian";
import type { EditorView } from "@codemirror/view";
import type { FieldFrame } from "./ports.ts";

export type Shape = "line" | "short" | "long";
export type PicksChangeReason = "picked" | "edited" | "restored" | "closed";

export interface FieldHost {
  readonly language?: import("./words.ts").FieldLocale;
  readonly app: App;
  readonly owner: Component;
}

export interface FieldOptionsBase {
  readonly text?: string;
  readonly label: string;
  readonly hint?: string;
  readonly note?: string | (() => string);
  readonly onInput?: () => void;
  readonly onPicks?: (picks: readonly Picked[], why: PicksChangeReason) => void;
  readonly onEscape?: () => void;
  readonly frame?: FieldFrame;
}

export type FieldOptions =
  | (FieldOptionsBase & {
      readonly shape?: Shape;
      readonly enter?: "line" | "send";
      readonly onSubmit: () => void;
    })
  | (FieldOptionsBase & {
      readonly shape?: "short" | "long";
      readonly enter?: "line";
      readonly onSubmit?: () => void;
    });

export interface Field extends Component {
  readonly el: HTMLElement;
  text: string;
  readonly empty: boolean;
  readonly composing: boolean;
  locked: boolean;
  readonly view: EditorView;
  readonly kind: "native" | "plain";
  focus(at?: "end" | number | { readonly x: number; readonly y: number }): void;
  insert(text: string): void;
}

export type DraftKey = readonly [module: string, ...rest: string[]];

export interface Base {
  readonly text: string;
  readonly revision: string;
}

export interface Picked {
  readonly id: string;
  readonly trigger: string;
  readonly value: string;
  readonly text: string;
  readonly from: number;
  readonly to: number;
}

export type SendingQuestion = "none" | "agreed" | "skipped";

export interface Draft {
  readonly key: DraftKey;
  readonly text: string;
  readonly picks?: readonly Picked[];
  readonly lapsed?: readonly Picked[];
  readonly at: string;
  readonly base?: Base;
  readonly sending?: string;
  readonly question?: SendingQuestion;
}

export type Sending =
  | {
      readonly key: string;
      readonly picks: readonly Picked[];
      readonly lapsed: readonly Picked[];
      readonly base: Base | undefined;
      readonly action: string;
      readonly question: "none" | "agreed";
    }
  | {
      readonly key: string;
      readonly picks: readonly [];
      readonly lapsed: readonly [];
      readonly base: Base | undefined;
      readonly action: string;
      readonly question: "skipped";
    };

export type Sent =
  | { readonly done: true; readonly base?: Base; readonly made?: string }
  | { readonly failed: string }
  | { readonly changed: Base };

export interface FurtherAction {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
}

export interface WritingOptions extends Omit<FieldOptionsBase, "onInput"> {
  readonly shape?: Shape;
  readonly enter?: "line" | "send";
  readonly draft: DraftKey;
  readonly base?: Base;
  readonly send: (text: string, sending: Sending) => Promise<Sent>;
}

export interface ComposerOptions extends WritingOptions {
  readonly sendLabel?: string;
  readonly sendEmpty?: string;
  readonly more?: readonly FurtherAction[];
  readonly onCancel?: () => void;
  readonly withoutAsking?: boolean;
}

export type SettleResult = "saved" | "kept" | "only here";

export interface Composer extends Component {
  readonly field: Field;
  readonly state: "empty" | "draft" | "asking" | "sending" | "failed" | "changed";
  send(action?: string): Promise<void>;
  discard(): Promise<void>;
  settle(): Promise<SettleResult>;
  changed(base: Base): void;
  atWork(end: AtWork | null): void;
}
export interface AtWork { readonly label: string; stop(): void }

export interface Tick {
  readonly line: number;
  readonly words: string;
  readonly checked: boolean;
  readonly event: Event;
}

export type Ticked =
  | { readonly done: true; readonly base?: Base; readonly text?: string }
  | { readonly failed: string };

export interface TextOptions extends WritingOptions {
  readonly base: Base;
  readonly onTick?: (tick: Tick) => Promise<Ticked>;
}

export interface ShowOptions extends Pick<FieldOptions, "shape" | "note"> {
  readonly external?: boolean;
  readonly text: string;
  readonly onTick?: (tick: Tick) => Promise<Ticked>;
}

export interface Text extends Component {
  readonly el: HTMLElement;
  readonly field: Field | null;
  edit(at?: { readonly x: number; readonly y: number }): Field;
  settle(): Promise<SettleResult>;
  changed(base: Base): void;
}

export interface Fields {
  field(host: FieldHost, parent: HTMLElement, options: FieldOptions): Field;
  composer(host: FieldHost, parent: HTMLElement, options: ComposerOptions): Composer;
  text(host: FieldHost, parent: HTMLElement, options: TextOptions): Text;
  show(host: FieldHost, parent: HTMLElement, options: ShowOptions): Component & { update(text: string): Promise<void> };
}

export interface Asking<T = unknown> {
  readonly query: string;
  readonly note: string;
  readonly where: "note" | Shape;
  readonly sends: boolean;
  readonly inside: readonly T[];
  readonly signal: AbortSignal;
}

export interface Choice<T = unknown> {
  readonly asking: Asking<T>;
  readonly view: EditorView;
  readonly at: number;
  readonly pick?: Picked;
  readonly now: boolean;
}

export interface Asked {
  readonly picks: readonly Picked[];
  readonly text: string;
  readonly note: string;
  readonly key: string;
  readonly action: string;
  readonly at: string;
}

export interface StripNow {
  readonly text: string;
  readonly picks: readonly Picked[];
  readonly lapsed: readonly Picked[];
}

export type TriggerFound<T = unknown> =
  | readonly T[]
  | Promise<readonly T[]>
  | {
      readonly items: readonly T[];
      readonly more: Promise<readonly T[]> | AsyncIterable<readonly T[]>;
    };

export interface NoteParagraph {
  readonly from: number;
  readonly to: number;
  readonly text: string;
}

export interface PicksUpdate {
  readonly where: "note" | Shape;
  readonly note: string;
  readonly pane: string;
  readonly picks: readonly Picked[];
  readonly why: PicksChangeReason;
  refresh(): void;
}

export interface NotePickAction {
  readonly label: string;
  readonly ariaLabel?: string;
  readonly icon?: string;
  readonly title?: string;
}

export interface NotePickQuery {
  readonly note: string;
  readonly pane: string;
  readonly pick: Picked;
  readonly paragraph: NoteParagraph;
  text(): string;
}

export interface NotePickRun {
  readonly note: string;
  readonly pane: string;
  readonly paragraph: NoteParagraph;
  readonly picks: readonly Picked[];
  readonly pick?: Picked;
  readonly how: "button" | "key";
  readonly at: number;
  readonly event: Event;
  readonly target?: HTMLElement;
  readonly rect?: DOMRect;
  text(): string;
  refresh(): void;
}

export interface Trigger<T = unknown> {
  readonly id: string;
  readonly opens: string;
  readonly notAfter?: RegExp;
  readonly blanks?: boolean;
  readonly where?: readonly ("note" | Shape)[];
  find(asking: Asking<T>): TriggerFound<T>;
  show(item: T, row: HTMLElement): void;
  into?(item: T): boolean;
  text(item: T, asking: Asking<T>): string | undefined;
  value?(item: T): string | undefined;
  readonly now?: string;
  chosen?(item: T, choice: Choice<T>): void;
  going?(now: StripNow): string;
  onPicks?(update: PicksUpdate): void;
  waiting?(query: NotePickQuery): NotePickAction | null | undefined;
  act?(run: NotePickRun): void | Promise<void>;
  strip?(picks: readonly Picked[], line: HTMLElement, change: (id: string, value: string) => void, now: StripNow): void;
  before?(asked: Asked, signal: AbortSignal): Promise<boolean>;
  sent?(asked: Asked, made: string | undefined): void | Promise<void>;
}

export const declarations = [
  { kind: "operation", id: "editor.list-drafts", feature: "editor.find-drafts" },
  { kind: "operation", id: "editor.delete-draft", feature: "editor.find-drafts" },
  { kind: "operation", id: "editor.status", feature: "editor.live-field-fallback" },
  { kind: "record", id: "editor.drafts", feature: "editor.composer" },
  { kind: "event", id: "editor.draft-changed", feature: "editor.composer" },
  { kind: "contribution", id: "editor.trigger", feature: "editor.insert-menu" },
  { kind: "suggest", id: "editor.text", feature: "editor.insert-menu" },
] as const;

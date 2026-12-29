import type { App, Component } from "obsidian";
import type { EditorView } from "@codemirror/view";
import type {
  ComposerHandle, ComposerOptions, FieldHandle, FieldOptions, MarkdownHandle, ShowOptions,
  TextHandle, TextOptions, TriggerChoice, TriggerCode, TriggerData,
} from "../../contracts/editor.ts";

export type {
  AfterSave, AtWork, ComposerOptions, DraftBase as Base, DraftKey, DraftRecord as Draft, FieldOptions, FieldOptionsBase,
  FieldShape as Shape, FurtherAction, NoteParagraph, NotePickAction, NotePickQuery, NotePickRun,
  PickedItem as Picked, PicksChangeReason, PicksUpdate, Sending, SendingQuestion, Sent, SettleResult,
  ShowOptions, StripNow, TextOptions, Tick, Ticked, TriggerAsked as Asked, TriggerAsking as Asking,
  TriggerFound, WritingOptions,
} from "../../contracts/editor.ts";

export interface FieldHost {
  readonly language?: import("./words.ts").FieldLocale;
  readonly app: App;
  readonly owner: Component;
}

export interface Field extends Component, FieldHandle {
  readonly view: EditorView;
}

export interface Composer extends Component, ComposerHandle {
  readonly field: Field;
}

export interface Text extends Component, TextHandle {
  readonly field: Field | null;
  edit(...args: Parameters<TextHandle["edit"]>): Field;
}

export interface Fields {
  field(host: FieldHost, parent: HTMLElement, options: FieldOptions): Field;
  composer(host: FieldHost, parent: HTMLElement, options: ComposerOptions): Composer;
  text(host: FieldHost, parent: HTMLElement, options: TextOptions): Text;
  show(host: FieldHost, parent: HTMLElement, options: ShowOptions): Component & MarkdownHandle;
}

export interface Choice<T = unknown> extends Omit<TriggerChoice<T>, "pane"> {
  readonly view: EditorView;
}

export interface Trigger<T = unknown> extends TriggerData, Omit<TriggerCode<T>, "now" | "chosen"> {
  readonly id: string;
  readonly now?: string;
  chosen?(item: T, choice: Choice<T>): void;
}

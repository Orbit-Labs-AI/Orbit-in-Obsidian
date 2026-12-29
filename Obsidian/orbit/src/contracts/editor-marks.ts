export type NotePaneId = string;
export type NoteViewMode = "live" | "source";
export type NoteMarkMode = NoteViewMode | "reading";
export type NoteMarkKind = "inline" | "line" | "block";
export type NoteMarkTone = "accent" | "muted" | "warn" | "chip" | "resolved" | "active";

export interface NoteSpan {
  readonly from: number;
  readonly to: number;
}

export interface NoteMarkBadge {
  readonly text?: string;
  readonly icon?: string;
  readonly label?: string;
  readonly tone?: NoteMarkTone;
  /** It only says something: nobody can press it, and the keyboard passes it by. */
  readonly still?: true;
}

export interface NoteMark {
  readonly id: string;
  readonly from: number;
  readonly to: number;
  readonly kind?: NoteMarkKind;
  readonly tone?: NoteMarkTone;
  readonly className?: string;
  readonly label?: string;
  readonly title?: string;
  readonly attrs?: Readonly<Record<string, string>>;
  readonly badge?: NoteMarkBadge;
  readonly data?: unknown;
}

export interface NoteMarkClick {
  readonly mark: NoteMark;
  readonly note: string;
  readonly pane: NotePaneId;
  readonly mode: NoteMarkMode;
  readonly event: Event;
  readonly target: HTMLElement;
  readonly rect: DOMRect;
}

export interface NoteEditStep {
  readonly origin?: "editor" | "disk";
  mapPos(at: number, side?: number): number;
  readonly invertedDesc: NoteEditStep;
}

export interface NoteMarkHost {
  readonly note: string;
  readonly pane: NotePaneId;
  readonly mode: NoteMarkMode;
  readonly length: number;
  readonly version: symbol;
  set(marks: readonly NoteMark[], version: symbol): boolean;
  slice(from: number, to: number): string;
  visible(): readonly NoteSpan[];
  /** Null as long as nothing of the mark is on the page: far from the screen only as much is drawn as Obsidian needs. */
  rectOf(id: string): DOMRect | null;
  scrollTo(from: number, to?: number): void;
  onViewport(listener: () => void): () => void;
  /** A disk update can be a patch of any size. Its mapped positions are not evidence of a local edit. */
  onChange(listener: (changed: readonly NoteSpan[], step: NoteEditStep | undefined) => void): () => void;
}

export interface NoteMarksData {
  readonly order?: number;
  readonly modes?: readonly NoteMarkMode[];
}

export interface NoteMarksCode {
  rendered?(root: HTMLElement, reading: boolean): void;
  watch(host: NoteMarkHost): () => void;
  onClick?(innermostListeningMark: NoteMarkClick): void;
  onHover?(click: NoteMarkClick | null): void;
}

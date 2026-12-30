import type { AskedPassages, Brought, ChatKey, TurnKey } from "../../../contracts/alphaino.ts";
import type { FieldsService } from "../../../contracts/editor.ts";
import type { AskingBox, Handle, RequestKey } from "../../../contracts/mention.ts";
import type { Context, Screen, Stay } from "../../../kernel/index.ts";
import type { Child, Find, Life, Live, Screens, Surface, ThreadEntryAction } from "../../../ui/index.ts";
import type { Subjects } from "./about.ts";

export interface Around {
  readonly context: Context;
  readonly surface: Surface<Screen, Stay>;
  readonly screens: Screens;
  readonly fields: FieldsService;
  readonly box: Live<AskingBox | null>;
  readonly subjects: Subjects;
  readonly probe?: FileCheck | undefined;
}

export type FileCheckResult = "ok" | "no-file" | "no-reader" | "no-text" | "locked" | "damaged" | "too-large" | "closed" | "unavailable";
export type FileCheck = (file: string, signal: AbortSignal) => Promise<FileCheckResult>;

export type DrawList = (around: Around, open: (chat: ChatKey | null) => void) => {
  readonly draw: () => Child;
  readonly find: Find;
};

export interface Along { readonly about: readonly Handle[]; readonly files: readonly Brought[] }

export type DrawAlong = (around: Around, chat: Live<ChatKey | null>, model: Live<string | null>) => {
  readonly now: Live<Along>;
  readonly sendable: Live<Along>;
  readonly chips: (always: readonly Handle[]) => Child;
  /** The sign that adds a file, for the line below the field. */
  readonly clip: () => Child;
  hear(composer: HTMLElement, end?: Life): void;
};

export interface Answered { readonly turn: TurnKey; readonly request: RequestKey | null; readonly words: string }
export type UsesOf = (around: Pick<Around, "surface" | "screens">, answer: Answered) => readonly ThreadEntryAction[];

export interface Parts {
  readonly list?: DrawList;
  readonly along?: DrawAlong;
  readonly uses?: UsesOf;
  readonly passages?: AskedPassages;
  readonly probe?: FileCheck;
}

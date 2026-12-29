import type { AskedPassages, Brought, ChatKey, TurnKey } from "../../../contracts/alphaino.ts";
import type { FieldsService } from "../../../contracts/editor.ts";
import type { AskingBox, Handle, RequestKey } from "../../../contracts/mention.ts";
import type { Stay } from "../../../kernel/index.ts";
import type { Child, Live, Screens, Surface, ThreadEntryAction } from "../../../ui/index.ts";

/** What the page gives each of its parts. A part draws and calls operations; it keeps nothing that has to outlive the window. */
export interface Around {
  readonly surface: Surface<any, Stay>;
  readonly screens: Screens;
  readonly fields: FieldsService;
  readonly box: Live<AskingBox | null>;
  readonly passages: AskedPassages;
}

/** `list.ts`: all chats, to find, open, rename, delete and bring back. */
export type DrawList = (around: Around, open: (chat: ChatKey | null) => void) => () => Child;

/** What goes along with the next question, as `alphaino.nexts` keeps it. */
export interface Along { readonly about: readonly Handle[]; readonly files: readonly Brought[] }
/** `attach.ts`: the button, dropping and pasting, a chip for each thing, and what the chosen model can't use, said before Send. */
export type DrawAlong = (around: Around, chat: Live<ChatKey | null>, model: Live<string | null>) => {
  readonly now: Live<Along>;
  /** Stands above the field. */
  readonly chips: () => Child;
  /** Hears what is dropped on the composer or pasted into it. */
  hear(composer: HTMLElement): void;
};

/** An answer as the page shows it, or the text that was kept of one. */
export interface Answered { readonly turn: TurnKey; readonly request: RequestKey | null; readonly words: string }
/** `sources.ts`: what an answer rests on, folded in one line. */
export type DrawSources = (around: Around, answer: Answered) => () => Child;
/** `use.ts`: copy, put into the note, as a comment, as a new note. */
export type UsesOf = (around: Around, answer: Answered) => readonly ThreadEntryAction[];

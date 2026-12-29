import { archivedPath } from "../../contracts/document.ts";
import type { NotePlace, Orbit } from "../../kernel/index.ts";
import type { Pressed } from "./press.ts";

/** What Obsidian tells about a block while it draws it. */
interface Section { getSectionInfo(el: HTMLElement): { readonly text: string; readonly lineStart: number; readonly lineEnd: number } | null }
interface Around {
  /** Where its note is now, also after it was moved. */
  path(): string;
  /** Obsidian's own list of excluded files. */
  excluded(path: string): boolean;
  readonly orbit: () => Orbit | null;
  readonly pressed: Pressed;
}

/** The only way for a block to a voice of its own is a press of a person, and that voice speaks as a note. */
export const standing = (el: HTMLElement, section: Section, { path, excluded, orbit, pressed }: Around): NotePlace => ({
  get path() { return path(); },
  around() {
    const found = /\.md$/i.test(path()) ? section.getSectionInfo(el) : null;
    return found && { text: found.text, from: found.lineStart, to: found.lineEnd };
  },
  archived: () => archivedPath(path()) || excluded(path()),
  pressed(event) {
    if (archivedPath(path()) || excluded(path())) return undefined;
    const now = orbit(), press = pressed(event);
    return now && press ? { by: now.as(now.me.by, "note"), press } : undefined;
  },
});

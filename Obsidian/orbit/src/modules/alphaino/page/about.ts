import { anchors } from "../../../contracts/anchor.ts";
import { limits, type AskedPassage } from "../../../contracts/alphaino.ts";
import { openItem } from "../../../contracts/detail.ts";
import { ensureFile, fileRegister, type FileKey } from "../../../contracts/document.ts";
import type { Handle } from "../../../contracts/mention.ts";
import { Refusal, type Context, type Stay } from "../../../kernel/index.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { find, spanOf, type Place } from "../../../shared/markdown/place.ts";
import { fileOfPlace } from "../../../shared/passage/index.ts";
import { given } from "../../../ui/given.ts";
import { asWritten, fill, state, type Screens, type Words } from "../../../ui/index.ts";
import { words } from "./words.ts";

const SHORT = 60;
const nameOfNote = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
/** The words of a passage as they are read, without the signs of Markdown. */
function plain(source: string): string {
  const tree = parse(source), said = tree.roots.map(block => tree.plainText(block)).filter(Boolean).join(" ").replace(/\*\*|~~/g, "").replace(/\s+/g, " ").trim() || source.trim();
  return said.length > SHORT ? `${said.slice(0, SHORT).toWellFormed().trimEnd()}…` : said;
}

export interface Subjects {
  /** What is selected in this note, else the note; nothing where no note is open. */
  here(stay: Stay, path?: string): Promise<readonly Handle[]>;
  /** Read in a drawing, it follows a note that is renamed. */
  nameOf(handle: Handle, stay: Stay): Words;
  pathOf(handle: Handle): string | null;
  passage(handle: Handle): AskedPassage | null;
  show(handle: Handle, stay: Stay): Promise<void>;
}

export function subjectsOf(context: Context, screens: () => Screens): Subjects {
  const register = given(context, fileRegister), engine = given(context, anchors), moved = state(0);
  let stop: (() => void) | undefined;
  context.defer(register.now.subscribe(now => { stop?.(); stop = now?.watch(() => { moved.value += 1; }); }));
  context.defer(() => stop?.());

  const fileOf = ({ on }: Handle): FileKey | null => on.to === "file" ? on.file as FileKey : on.to === "place" ? fileOfPlace(on.place) : null;
  const pathOf = (handle: Handle): string | null => {
    void moved.value;
    const file = fileOf(handle), about = file && register.now.value?.about(file);
    return about && about.is === "here" ? about.path : null;
  };
  const keyOf = async (path: string, stay: Stay): Promise<FileKey> => {
    await register.ready;
    return register.now.peek()?.keyOf(path) ?? (await stay.call(ensureFile, { path })).out.file;
  };
  return {
    pathOf,
    async here(stay, path) {
      const { note, notes } = screens(), open = path ?? note.peek()?.path;
      if (!open?.toLowerCase().endsWith(".md")) return [];
      const picked = notes.picked(), file = await keyOf(open, stay), whole: Handle = { on: { to: "file", file }, seen: null, words: null, why: "here" };
      if (picked?.path !== open) return [whole];
      await engine.ready;
      const reader = engine.now.peek(), spans = picked.spans.filter(({ from, to }) => picked.text.slice(from, to).trim()).slice(0, limits.along);
      if (!reader || !spans.length) return [whole];
      const { version } = reader.see(file, picked.text);
      return Promise.all(spans.map(async (span): Promise<Handle> => {
        const { read } = await reader.read(file, version, span);
        return { on: { to: "place", place: read.place }, seen: read.version, words: picked.text.slice(span.from, span.to), why: "here" };
      }));
    },
    nameOf(handle, stay) {
      if (handle.words?.trim()) return fill(words.quoted, { words: plain(handle.words) });
      const path = pathOf(handle);
      if (path !== null) return fill(words.quoted, { words: nameOfNote(path) });
      const name = handle.on.to === "item" ? stay.nameOf(handle.on.item) : "";
      return name ? asWritten(name) : words.gone;
    },
    passage(handle) {
      const path = pathOf(handle);
      return path !== null && handle.on.to === "place" ? { path, place: handle.on.place, words: handle.words ?? "" } : null;
    },
    async show(handle, stay) {
      const { on } = handle, { notes } = screens(), path = pathOf(handle);
      if (on.to === "item") { await stay.call(openItem, { item: on.item }); return; }
      if (path === null) throw new Refusal("missing", { zh: "这篇笔记不在这台设备上，或已经删除。", en: "This note isn’t on this device, or it was deleted." });
      const text = on.to === "place" ? await notes.text(path) : null, tree = text === null ? null : parse(text), found = tree && on.to === "place" ? find(tree, on.place as Place) : null;
      const span = tree && found && (found.state === "same" || found.state === "changed") ? spanOf(tree, found.at) : undefined;
      await notes.show(path, span, span && (now => now === text));
    },
  };
}

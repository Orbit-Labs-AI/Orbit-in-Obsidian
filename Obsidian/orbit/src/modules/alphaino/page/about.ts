import { anchorModule, anchors } from "../../../contracts/anchor.ts";
import { limits, type AskedPassage } from "../../../contracts/alphaino.ts";
import { openItem } from "../../../contracts/detail.ts";
import { ensureFile, fileRegister, type FileKey, type FileState } from "../../../contracts/document.ts";
import type { Handle } from "../../../contracts/mention.ts";
import { Refusal, type Context, type Stay } from "../../../kernel/index.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { find, spanOf, type Place } from "../../../shared/markdown/place.ts";
import { fileOfPlace } from "../../../shared/passage/index.ts";
import { given } from "../../../ui/given.ts";
import { asWritten, fill, pair, state, type Screens, type Words } from "../../../ui/index.ts";
import { words } from "./words.ts";

const SHORT = 60;
const nameOfNote = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");

function plain(source: string): string {
  const tree = parse(source), said = tree.roots.map(block => tree.plainText(block)).filter(Boolean).join(" ").replace(/\*\*|~~/g, "").replace(/\s+/g, " ").trim() || source.trim();
  return said.length > SHORT ? `${said.slice(0, SHORT).toWellFormed().trimEnd()}…` : said;
}

export interface HandleStanding {
  readonly says: Words | null;
  readonly lost: boolean;
}

export function standingOfHandle(handle: Handle, fileState: FileState["is"], text: string | null): HandleStanding {
  const { labels } = anchorModule;
  if (handle.on.to === "file" || handle.on.to === "place") {
    if (fileState === "deleted" || fileState === "on-its-way" || fileState === "unknown") {
      return { says: pair(labels[fileState]), lost: true };
    }
  }
  if (handle.on.to !== "place") return { says: null, lost: false };
  if (text === null) return { says: pair(labels.unknown), lost: true };
  const tree = parse(text), found = find(tree, handle.on.place as Place);
  if (found.state === "same") {
    const span = spanOf(tree, found.at);
    if (handle.words && text.slice(span.from, span.to) !== handle.words) {
      return { says: pair(labels.changed), lost: false };
    }
    return { says: null, lost: false };
  }
  if (found.state === "changed") return { says: pair(labels.changed), lost: false };
  if (found.state === "unsure") {
    if (found.candidates.length === 1) return { says: pair(labels["alike-one"]), lost: true };
    const n = String(found.candidates.length);
    return { says: [labels.alike.zh.replace("{n}", n), labels.alike.en.replace("{n}", n)], lost: true };
  }
  return { says: pair(labels.gone), lost: true };
}

export interface Subjects {
  here(stay: Stay, path?: string): Promise<readonly Handle[]>;
  nameOf(handle: Handle, stay: Stay): Words;
  pathOf(handle: Handle): string | null;
  standing(handle: Handle): HandleStanding;
  passage(handle: Handle): AskedPassage | null;
  show(handle: Handle, stay: Stay): Promise<void>;
}

export function subjectsOf(context: Context, screens: () => Screens): Subjects {
  const register = given(context, fileRegister), engine = given(context, anchors), moved = state(0), checked = state(0);
  const noteTexts = new Map<string, string | null>(), reading = new Set<string>();
  let stop: (() => void) | undefined;
  context.defer(register.now.subscribe(now => {
    stop?.();
    stop = now?.watch(() => {
      noteTexts.clear();
      moved.value += 1;
    });
  }));
  context.defer(() => stop?.());

  const fileOf = ({ on }: Handle): FileKey | null => on.to === "file" ? on.file as FileKey : on.to === "place" ? fileOfPlace(on.place) : null;
  const stateOf = (handle: Handle): FileState | null => {
    void moved.value;
    const file = fileOf(handle);
    return file ? register.now.value?.about(file, context) ?? null : null;
  };
  const pathOf = (handle: Handle): string | null => {
    const about = stateOf(handle);
    return about && about.is === "here" ? about.path : null;
  };
  const keyOf = async (path: string, stay: Stay): Promise<FileKey> => {
    await register.ready;
    return register.now.peek()?.keyOf(path, stay) ?? (await stay.call(ensureFile, { path })).out.file;
  };
  const ensureText = (path: string): string | null | undefined => {
    void checked.value;
    if (noteTexts.has(path)) return noteTexts.get(path);
    if (!reading.has(path)) {
      reading.add(path);
      void screens().notes.text(path).then(text => {
        reading.delete(path);
        if (!context.signal.aborted) {
          noteTexts.set(path, text);
          checked.value += 1;
        }
      }, () => { reading.delete(path); });
    }
    return undefined;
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
    standing(handle) {
      if (handle.on.to !== "file" && handle.on.to !== "place") return { says: null, lost: false };
      if (!register.now.value) return { says: null, lost: false };
      const info = stateOf(handle);
      if (!info) return { says: null, lost: false };
      if (info.is !== "here") return standingOfHandle(handle, info.is, null);
      if (handle.on.to !== "place") return { says: null, lost: false };
      const text = ensureText(info.path);
      if (text === undefined) return { says: null, lost: false };
      return standingOfHandle(handle, "here", text);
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

import type { Anchors } from "../../../contracts/anchor.ts";
import type { FileKey, FileRegister } from "../../../contracts/document.ts";
import { listPlaces, mentionLinkKey, mentionLinks, sameAddress, type Address, type NamedPlace } from "../../../contracts/mention.ts";
import { projects } from "../../../contracts/project.ts";
import { tasks } from "../../../contracts/task.ts";
import type { Eye, FileChange, Files, Look as EyeOf, Of } from "../../../kernel/index.ts";
import { fromLink } from "../../../shared/markdown/link.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { find, read as readPlace, spanOf, type Place } from "../../../shared/markdown/place.ts";
import type { Screens } from "../../../ui/index.ts";
import type { Look, Names, Standing } from "../names.ts";
import { scan, type Entry } from "./scan.ts";

type Query = Of<typeof listPlaces.input>;
interface Page { readonly changed: number; readonly roster: Names; readonly entries: readonly Entry[] }

export function linkedTask(eye: Pick<EyeOf, "get">, source: string, person: string) {
  const task = eye.get(mentionLinks, mentionLinkKey(source, person))?.task;
  return task && eye.get(tasks, task) ? task : null;
}

export class Places {
  readonly #files: Files;
  readonly #notes: Screens["notes"] | undefined;
  readonly #names: () => Names;
  readonly #register: () => FileRegister | undefined;
  readonly #breathe: () => Promise<void>;
  readonly #pages = new Map<string, Page>();
  #version = 0;

  constructor(files: Files, names: () => Names, register: () => FileRegister | undefined, breathe: () => Promise<void>, notes?: Screens["notes"]) {
    this.#notes = notes;
    this.#files = files;
    this.#names = names;
    this.#register = register;
    this.#breathe = breathe;
  }

  look(eye: EyeOf): Look {
    const standing = (is: "deleted" | "on-its-way" | "here" | "unknown"): Standing =>
      is === "deleted" ? "gone" : is === "on-its-way" ? "coming" : is;
    const file = (key: FileKey) => standing(this.#register()?.about(key, eye).is ?? "unknown");
    return {
      place(link) {
        const place = fromLink(link, () => null)?.place;
        const at = place && readPlace(place);
        return at && place ? { place, is: file(at.file as FileKey) } : null;
      },
      is(target) {
        if (target.to === "file") return file(target.file);
        if (target.to === "item" && target.item.startsWith("project:")) return standing(eye.fate(projects, target.item as `project:${string}`));
        if (target.to === "item" && target.item.startsWith("task:")) return standing(eye.fate(tasks, target.item as `task:${string}`));
        return "unknown";
      },
    };
  }

  async evidence(file: FileKey, source: string, words: string, eye: Eye, anchors: Anchors) {
    const register = this.#register(), info = register?.about(file, eye);
    if (!register || info?.is !== "here" || register.privacy(info.path, eye) !== "shared") return null;
    const current = () => register.privacy(info.path, eye) === "shared" && register.keyOf(info.path, eye) === info.key;
    const text = await (this.#notes ? this.#notes.text(info.path) : this.#files.read(info.path));
    if (!text || !current()) return null;
    const snapshot = anchors.see(file, text);
    const place = scan(snapshot.text, info.path, this.#names()).find(one => one.id === source);
    if (!place || words !== place.words.slice(0, 2000)) return null;
    const evidence = await anchors.read(file + place.at, snapshot.version);
    return current() ? evidence : null;
  }

  async show(block: string, eye: Eye): Promise<boolean> {
    const notes = this.#notes, register = this.#register(), place = block as Place, at = readPlace(place);
    if (!notes || !register || !at?.first || !/^file:\w+$/.test(at.file)) return false;
    const key = at.file as FileKey, page = register.about(key, eye);
    if (page.is !== "here" || register.privacy(page.path, eye) !== "shared") return false;
    const current = () => register.privacy(page.path, eye) === "shared" && register.keyOf(page.path, eye) === page.key;
    const text = await notes.text(page.path);
    if (text === null || !current()) return false;
    const tree = parse(text), found = find(tree, place);
    if (!("at" in found)) return false;
    return await notes.show(page.path, { span: spanOf(tree, found.at) }, { current: now => current() && now === text }) === "shown";
  }

  change({ files, moved }: FileChange): void {
    this.#version++;
    for (const { path } of files) this.#pages.delete(path);
    for (const { from, to, folder } of moved) {
      this.#pages.delete(from);
      this.#pages.delete(to);
      if (folder) for (const path of this.#pages.keys()) if (path.startsWith(from + "/") || path.startsWith(to + "/")) this.#pages.delete(path);
    }
  }

  async list({ who, file, limit = 500, unconverted }: Query, eye: Eye) {
    const places: NamedPlace[] = [], register = this.#register(), roster = this.#names();
    if (!register || !roster.team && who && who.to !== "agent") return { places, scanned: 0 };
    const selected = file && register.about(file, eye);
    if (selected && selected.is !== "here") return { places, scanned: 0 };
    const paths = selected ? [selected.file] : this.#files.all();
    const current = (path: string) => this.#register() === register && register.privacy(path, eye) === "shared";
    const person = who && "person" in who ? who.person : eye.by.person;
    let scanned = 0, visited = 0;
    for (const { path, folder, changed } of paths) {
      if (++visited % 50 === 0) await this.#breathe();
      eye.signal.throwIfAborted();
      if (folder || !path.toLowerCase().endsWith(".md") || !current(path)) continue;
      const key: FileKey | null = register.keyOf(path, eye) ?? null;
      let page = this.#pages.get(path);
      if (!page || page.roster !== roster || page.changed !== changed) {
        const version = this.#version;
        let text: string;
        try { text = await this.#files.read(path); }
        catch (error) {
          if (!this.#files.get(path) || !current(path)) continue;
          throw error;
        }
        eye.signal.throwIfAborted();
        if (!current(path) || this.#files.get(path)?.changed !== changed || version !== this.#version) continue;
        page = { roster, changed, entries: scan(text, path, roster) };
        this.#pages.set(path, page);
      }
      scanned++;
      for (const row of page.entries) {
        const direct = row.names.some(({ target }) => !who || sameAddress(who, target as Address));
        if (!direct && !row.inherited.some(one => !who || sameAddress(who, one))) continue;
        const task = linkedTask(eye, row.id, person);
        if (unconverted && task) continue;
        places.push({ id: row.id, file: key, path, at: row.at, words: row.words, direct, names: row.names, by: null, since: null, task });
        if (places.length === limit) break;
      }
      if (places.length === limit || scanned === 100_000) break;
    }
    return { places: places.filter(row => current(row.path) && this.#pages.has(row.path)), scanned };
  }
}

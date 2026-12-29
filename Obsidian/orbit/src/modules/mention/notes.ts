import type { FileChange, FileInfo, Files } from "../../kernel/index.ts";
import type { Heading, MarkdownTree } from "../../shared/markdown/tree.ts";
import { paragraph, type Passage } from "./places/sentences.ts";
import type { FileKey } from "../../contracts/document.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { createMatchIndex } from "../../shared/match/index.ts";

export interface NoteRow { readonly is: "note"; readonly path: string; readonly name: string; readonly folder: string }
export interface HeadingRow { readonly is: "heading"; readonly block: Heading; readonly note: NoteRow; readonly title: string; readonly level: number; readonly way: readonly string[] }

const SHOWN = 8, RECENT = 5, SLICE = 200;
const isNote = (path: string): boolean => path.endsWith(".md");
export const noteOf = (path: string): NoteRow => {
  const cut = path.lastIndexOf("/");
  return { is: "note", path, name: path.slice(cut + 1, -3), folder: path.slice(0, Math.max(0, cut)) };
};

const plain = (text: string): string => text.normalize("NFKC").toLowerCase();
export const goesOn = (name: string, query: string): boolean => !/\s/.test(query) || plain(name).includes(plain(query));

const linkPart = (title: string): string => title.replace(/[:#|^\\\r\n]|%%|\[\[|\]\]/g, " ").replace(/\s+/g, " ").trim();

export class Notes {
  readonly #files: Files;
  readonly #index = createMatchIndex<NoteRow>();
  readonly #names = new Map<string, number>();
  readonly #changed = new Map<string, number>();
  #recent: readonly string[] = [];
  #read: { readonly path: string; readonly changed: number; readonly rows: readonly HeadingRow[]; readonly tree: MarkdownTree } | null = null;
  constructor(files: Files) { this.#files = files; }

  async fill(breathe: () => Promise<void>): Promise<void> {
    let taken = 0;
    for (const { path } of [...this.#files.all()]) {
      const file = this.#files.get(path);
      if (file) this.#take(file);
      if (++taken % SLICE === 0) await breathe();
    }
    this.#order();
  }
  change({ files, moved }: FileChange): void {
    const last = this.#read?.path;
    if (last && (files.some(one => one.path === last) || moved.some(one => last === one.from || last.startsWith(one.from + "/")))) this.#read = null;
    const folders = moved.filter(({ folder }) => folder);
    if (folders.length) for (const path of [...this.#changed.keys()]) if (folders.some(({ from }) => path.startsWith(from + "/"))) this.#drop(path);
    for (const { from } of moved) this.#drop(from);
    for (const { path, is } of files) if (is === "deleted") this.#drop(path);
    const now = [...files.filter(({ is }) => is !== "deleted").map(({ path }) => path), ...moved.filter(({ folder }) => !folder).map(({ to }) => to)];
    if (folders.length) for (const file of this.#files.all()) if (folders.some(({ to }) => file.path.startsWith(to + "/"))) this.#take(file);
    for (const path of now) { const file = this.#files.get(path); if (file) this.#take(file); }
    this.#order();
  }

  find(query: string): readonly NoteRow[] {
    if (!query) return this.#recent.map(noteOf);
    return this.#index.search(query, { limit: SHOWN }).flatMap(({ entry }) => entry.data && goesOn(entry.name, query) ? [entry.data] : []);
  }
  linkTo(note: NoteRow, way: readonly string[] = []): string {
    const at = this.#names.get(note.name.toLowerCase()) === 1 ? note.name : note.path.slice(0, -3);
    return `[[${[at, ...way.map(linkPart)].join("#")}${at === note.name ? "" : `|${note.name}`}]]`;
  }

  headings(note: NoteRow, query: string): readonly HeadingRow[] | Promise<readonly HeadingRow[]> {
    const file = this.#files.get(note.path), had = this.#read;
    if (had && had.path === note.path && had.changed === file?.changed) return this.#within(had.rows, query);
    return this.#files.read(note.path).then(text => {
      const rows: HeadingRow[] = [], above: HeadingRow[] = [];
      const tree = parse(text);
      for (const block of tree.blocks()) {
        if (block.kind !== "heading" || !linkPart(block.title)) continue;
        while (above.length && above.at(-1)!.level >= block.level) above.pop();
        const row = { is: "heading", block, note, title: block.title, level: block.level, way: [...above.map(({ title }) => title), block.title] } as const;
        above.push(row);
        rows.push(row);
      }
      const times = new Map<string, number>();
      for (const { title } of rows) times.set(title, (times.get(title) ?? 0) + 1);
      const shown = rows.map(row => times.get(row.title) === 1 ? { ...row, way: [row.title] } : row);
      if (file && this.#files.get(note.path)?.changed === file.changed) this.#read = { path: note.path, changed: file.changed, rows: shown, tree };
      return this.#within(shown, query);
    });
  }
  paragraphs(note: NoteRow, heading: HeadingRow | undefined, file: FileKey, query: string, language: string): Passage[] {
    const page = this.#read;
    if (!page || page.path !== note.path || page.changed !== this.#files.get(note.path)?.changed) return [];
    const { tree } = page;
    if (heading && !page.rows.includes(heading)) return [];
    const where = heading ? tree.section(heading.block) : { from: 0, to: tree.text.length };
    const rows: Passage[] = [];
    for (const block of tree.blocks(where.from, where.to)) {
      if (block.kind !== "paragraph" && block.kind !== "cell") continue;
      const plainText = tree.plainText(block);
      if (plainText.trim() && plain(plainText).includes(plain(query))) rows.push(paragraph(tree, file, block, language));
      if (rows.length === 30) break;
    }
    return rows;
  }

  #within(rows: readonly HeadingRow[], query: string): readonly HeadingRow[] {
    if (!query) return rows;
    const hits = new Set(createMatchIndex(rows.map((row, at) => ({ id: String(at), name: row.title }))).search(query).map(({ id }) => id));
    return rows.filter((row, at) => hits.has(String(at)) && goesOn(row.title, query));
  }

  #take({ path, folder, changed }: FileInfo): void {
    if (folder || !isNote(path)) return;
    if (!this.#changed.has(path)) {
      const note = noteOf(path), name = note.name.toLowerCase();
      this.#names.set(name, (this.#names.get(name) ?? 0) + 1);
      this.#index.set({ id: path, name: note.name, data: note });
    }
    this.#changed.set(path, changed);
  }
  #drop(path: string): void {
    if (!this.#changed.delete(path)) return;
    this.#index.delete(path);
    const name = noteOf(path).name.toLowerCase(), left = this.#names.get(name)! - 1;
    if (left) this.#names.set(name, left); else this.#names.delete(name);
  }
  #order(): void {
    const newest: [string, number][] = [];
    for (const one of this.#changed) {
      if (newest.length === RECENT && one[1] <= newest[RECENT - 1]![1]) continue;
      newest.push(one);
      newest.sort((a, b) => b[1] - a[1]);
      newest.length = Math.min(newest.length, RECENT);
    }
    this.#recent = newest.map(([path]) => path);
  }
}

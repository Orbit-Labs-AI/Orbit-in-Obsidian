import { registerChanged, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { projects, type ProjectKey } from "../../contracts/project.ts";
import { filesChanged, type FileChange, type Files, type Stay, type Stop } from "../../kernel/index.ts";
import { folderKey, Homes, whyNoProject } from "../../shared/home.ts";

export interface Note { readonly path: string; readonly changed: number }
export const nameOfFile = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** The notes of a project, from the list of files alone: those whose home it is, and the files that it names itself. No note is opened for it. Archived it still shows them, as long as no other project has the folder. */
export class ProjectNotes {
  readonly #key: ProjectKey;
  readonly #stay: Stay;
  readonly #vault: Files;
  readonly #register: () => FileRegister | undefined;
  readonly #hear = new Set<() => void>();
  readonly #found = new Map<string, number>();
  #homes = new Homes([]);
  #archived = false;
  #folders: readonly string[] = [];
  #named: ReadonlySet<string> = new Set();
  #sorted: readonly Note[] | null = null;
  #stop: Stop | null = null;

  constructor(key: ProjectKey, stay: Stay, vault: Files, register: () => FileRegister | undefined) {
    this.#key = key;
    this.#stay = stay;
    this.#vault = vault;
    this.#register = register;
    stay.on(filesChanged, change => { if (this.#stop) this.#take(change); });
    stay.on(registerChanged, () => { if (this.#stop) this.read(); });
  }

  /** The latest first. */
  get all(): readonly Note[] {
    return this.#sorted ??= [...this.#found].map(([path, changed]) => ({ path, changed })).sort((a, b) => b.changed - a.changed || (a.path < b.path ? -1 : 1));
  }
  follow(tell: () => void): Stop {
    this.#hear.add(tell);
    if (this.#stop) tell(); else this.#stop = this.#stay.live(projects, {}, () => { this.read(); });
    return () => {
      if (!this.#hear.delete(tell) || this.#hear.size) return;
      this.#stop?.();
      this.#stop = null;
    };
  }

  read(): void {
    const row = this.#stay.get(projects, this.#key), register = this.#register();
    this.#archived = row?.archived === true;
    this.#homes = new Homes([...this.#stay.all(projects)].map(one => one.key === this.#key ? { ...one, archived: false } : one));
    this.#folders = Object.values(row?.folders ?? {}).map(folderKey);
    this.#named = new Set([...row?.note ? [row.note] : [], ...row?.files ?? []].flatMap((key: FileKey) => { const file = register?.about(key, this.#stay); return file?.is === "here" ? [file.path] : []; }));
    this.#found.clear();
    if (this.#folders.length || this.#named.size) for (const { path, changed, folder } of this.#vault.all()) if (!folder && this.#its(path)) this.#found.set(path, changed);
    this.#tell();
  }
  #its(path: string): boolean {
    if (this.#named.has(path)) return true;
    if (!/\.md$/i.test(path) || !this.#folders.length) return false;
    const at = folderKey(path);
    if (!this.#folders.some(folder => !folder || at.startsWith(`${folder}/`))) return false;
    const never = whyNoProject(folderOf(path), this.#stay.workspace.kind);
    if (never === "hidden" || never === "kept") return false;
    const { home, rivals } = this.#homes.of(path);
    return home === this.#key && !(this.#archived && rivals.length);
  }
  #take({ files, moved }: FileChange): void {
    if (moved.some(({ folder }) => folder)) { this.read(); return; }
    const touched = new Set([...files.map(({ path }) => path), ...moved.flatMap(({ from, to }) => [from, to])]);
    let changed = false;
    for (const path of touched) {
      const now = this.#vault.get(path), at = now && !now.folder && this.#its(path) ? now.changed : undefined;
      if (at === this.#found.get(path)) continue;
      if (at === undefined) this.#found.delete(path); else this.#found.set(path, at);
      changed = true;
    }
    if (changed) this.#tell();
  }
  #tell(): void { this.#sorted = null; for (const tell of [...this.#hear]) tell(); }
}

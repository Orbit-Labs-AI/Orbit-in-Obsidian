import { isOrbitRoot } from "./orbit-root.ts";
import { normalizeVaultPath as cleaned } from "./path.ts";
import type { FileKey } from "../contracts/document.ts";
import type { Project, ProjectKey } from "../contracts/project.ts";

export { cleaned };

export function destinationIn(path: string, folder: string) {
  const source = cleaned(path);
  return [cleaned(folder), source.slice(source.lastIndexOf("/") + 1)].filter(Boolean).join("/");
}
/** Capitals and the two ways to write an accent don't make another folder; neither macOS nor Windows tells them apart. */
export const folderKey = (path: string) => cleaned(path).normalize("NFC").toLowerCase().normalize("NFC");

export interface Claim {
  /** The project of the deepest folder around it, else the only one that names the file. */
  readonly home: ProjectKey | null;
  /** The folder that decides it, as the project spells it. */
  readonly folder: string | null;
  /** Others with the same folder, since two devices gave it away while apart. A person says who keeps it. */
  readonly rivals: readonly ProjectKey[];
  /** Others that name the file itself. */
  readonly also: readonly ProjectKey[];
}

/** Which project a path belongs to. Archived projects claim nothing. */
export class Homes {
  readonly #folders = new Map<string, { readonly folder: string; readonly projects: ProjectKey[] }>();
  readonly #files = new Map<FileKey, ProjectKey[]>();

  constructor(projects: Iterable<Pick<Project, "key" | "folders" | "files" | "archived">>) {
    const live = [...projects].filter(one => !one.archived).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    for (const { key, folders, files } of live) {
      for (const folder of Object.values(folders)) {
        const at = folderKey(folder), known = this.#folders.get(at);
        if (!known) this.#folders.set(at, { folder, projects: [key] });
        else if (!known.projects.includes(key)) known.projects.push(key);
      }
      for (const file of files) this.#files.set(file, [...this.#files.get(file) ?? [], key]);
    }
  }

  /** `files`: the lasting keys of the file, when it has any. */
  of(path: string, files: readonly FileKey[] = []): Claim {
    const whole = folderKey(path), named = [...new Set(files.flatMap(file => this.#files.get(file) ?? []))];
    let end = whole.length, found = this.#folders.get(whole);
    while (!found && end > 0) {
      end = Math.max(whole.lastIndexOf("/", end - 1), 0);
      found = this.#folders.get(whole.slice(0, end));
    }
    const home = found?.projects[0] ?? (named.length === 1 ? named[0]! : null);
    return { home, folder: found?.folder ?? null, rivals: found?.projects.slice(1) ?? [], also: named.filter(key => key !== home) };
  }
}

/** Where a folder is after another one, or itself, went from one place to the other; null when that doesn't touch it. */
export function movedFolder(folder: string, from: string, to: string): string | null {
  const own = cleaned(folder), old = folderKey(from), at = folderKey(own);
  if (!old || at !== old && !at.startsWith(old + "/")) return null;
  const now = [cleaned(to), ...own.split("/").slice(cleaned(from).split("/").length)].filter(Boolean).join("/");
  return now === own ? null : now;
}

const kept = /^(?:archive|collaboration)$/i, isPrivate = /^(?:私有|私人|private)$/i;
export type NoFolder = "all" | "hidden" | "kept" | "private";
/** Why no project can have this folder. Alone the whole vault may belong to one, and what is private to nobody else is no secret. */
export function whyNoProject(folder: string, workspace: "solo" | "team"): NoFolder | null {
  const own = cleaned(folder), parts = own.split("/");
  if (!own) return workspace === "team" ? "all" : null;
  return parts.some(part => part.startsWith(".")) ? "hidden" : isOrbitRoot(parts[0]!) || workspace === "team" && kept.test(parts[0]!) ? "kept" : workspace === "team" && parts.some(part => isPrivate.test(part)) ? "private" : null;
}

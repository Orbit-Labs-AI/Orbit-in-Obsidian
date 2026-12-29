import type { PersonId, WhichFolder } from "../../../../contracts/identity.ts";
import type { FileInfo } from "../../../../kernel/index.ts";
import { folded, usernameOf } from "../members/naming.ts";

export const KINDS = ["own", "weekly"] as const satisfies readonly WhichFolder[];
export type Folders = Readonly<Record<WhichFolder, string>>;
/** What dev.23 left in the folders it had made. It is read once and never written. */
export { oldFolderMarker as MARKER } from "../../../../shared/old.ts";

const called = (key: PersonId, name: string) => { const username = usernameOf(key); return username ? `${name} (@${username})` : name; };
export const below = (path: string, folder: string) => path.startsWith(`${folder}/`);
/** Folders are compared as places, in a spelling that no file system tells apart. */
export const inside = (path: string, folder: string) => below(folded(path), folded(folder));
export const overlap = (one: string, other: string) => folded(one) === folded(other) || inside(one, other) || inside(other, one);
const splitAt = (path: string) => { const at = path.lastIndexOf("/") + 1; return [path.slice(0, at), path.slice(at)] as const; };

/** `stands` is where his own folder is already; a weekly folder inside it belongs there. */
export function foldersFor(key: PersonId, name: string, root: string, pattern: string, stands?: string | null): Folders {
  const his = called(key, name), own = stands || `${root}/${his}`;
  return { own, weekly: pattern.replaceAll("{member}", own).replaceAll("{name}", his) };
}

/** Where a folder goes when its person has a new name: beside where it stands now, and only while it still carries a name of his. */
export function renamed(path: string, key: PersonId, name: string, earlier: readonly string[]): string {
  const [parent, last] = splitAt(path), next = called(key, name), username = usernameOf(key);
  const his = username ? last.endsWith(` (@${username})`) : [name, ...earlier].some(one => folded(one) === folded(last));
  return !his || folded(next) === folded(last) ? path : parent + next;
}

/** Where a path stands after a folder above it, or that folder itself, has moved. */
export const carried = (path: string, from: string, to: string) => path === from ? to : below(path, from) ? to + path.slice(from.length) : path;

/** Pages that were moved outside of Orbit tell where their folder went, if all of them went the same way. */
export function followed(folder: string, moved: readonly { readonly from: string; readonly to: string }[]): string | null {
  const places = new Set(moved.filter(one => below(one.from, folder)).map(({ from, to }) => {
    const rest = from.slice(folder.length);
    return to.endsWith(rest) ? to.slice(0, to.length - rest.length) : "";
  }));
  const [place] = places;
  return places.size === 1 && place ? place : null;
}

/** What stands at a place, also under a spelling that a file system can't tell from it. */
export function standing(all: Iterable<FileInfo>, path: string): { readonly path: string; readonly files: number } | null {
  const wanted = folded(path);
  let found: string | null = null, files = 0;
  for (const one of all) {
    const at = folded(one.path);
    if (at === wanted) { found = one.path; if (!one.folder) files += 1; }
    else if (at.startsWith(`${wanted}/`)) { found ??= one.path.split("/", path.split("/").length).join("/"); if (!one.folder) files += 1; }
  }
  return found === null ? null : { path: found, files };
}

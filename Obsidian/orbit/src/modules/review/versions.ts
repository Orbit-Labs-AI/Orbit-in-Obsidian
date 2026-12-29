import type { FileRegister } from "../../contracts/document.ts";
import type { Files, Look } from "../../kernel/index.ts";
import { notePrivacy, readVaultFile } from "./state.ts";

const AT_ONCE = 8;

/**
 * Which version the notes under review are now. A note is read once and again only when its size or time has changed, so that a list
 * of hundreds costs nothing after the first look. Whoever records a verdict reads the note itself.
 */
export class Versions {
  readonly #vault: () => Files;
  readonly #known = new Map<string, { readonly stamp: string; readonly version: Promise<string | null>; now?: string | null }>();
  constructor(vault: () => Files) { this.#vault = vault; }

  #stamp(path: string): string | null {
    const info = this.#vault().get(path);
    return info && !info.folder ? `${info.bytes}/${info.changed}` : null;
  }

  /** At once and without reading; undefined: not read yet, changed since, or not visible to this caller. */
  peek(path: string, look: Look, register: FileRegister | undefined): string | undefined {
    if (notePrivacy(path, look, register) === "unknown") return undefined;
    const known = this.#known.get(path);
    return known && known.stamp === this.#stamp(path) ? known.now ?? undefined : undefined;
  }

  /** null: the note isn't here, isn't visible to this caller, or can't be read, so nobody knows how it stands. */
  of(path: string, look: Look, register: FileRegister | undefined): Promise<string | null> {
    if (notePrivacy(path, look, register) === "unknown") return Promise.resolve(null);
    const stamp = this.#stamp(path), known = this.#known.get(path);
    if (stamp === null) { this.#known.delete(path); return Promise.resolve(null); }
    if (known?.stamp === stamp) return known.version;
    const version = readVaultFile(path, look, register, this.#vault()).then(res => res.is === "ok" ? res.note.version : null, () => null);
    const entry: { readonly stamp: string; readonly version: Promise<string | null>; now?: string | null } = { stamp, version };
    this.#known.set(path, entry);
    void version.then(now => { if (now === null) { if (this.#known.get(path) === entry) this.#known.delete(path); } else entry.now = now; });
    return version;
  }

  async read(paths: Iterable<string>, look: Look, register: FileRegister | undefined): Promise<void> {
    const open = [...new Set(paths)].filter(path => this.peek(path, look, register) === undefined);
    for (let at = 0; at < open.length; at += AT_ONCE) await Promise.all(open.slice(at, at + AT_ONCE).map(path => this.of(path, look, register)));
  }
}

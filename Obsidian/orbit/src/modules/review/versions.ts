import type { FileKey, FileRegister } from "../../contracts/document.ts";
import type { NoteLinks } from "../../contracts/lifecycle.ts";
import { countedText, reviewLimits, reviewTextKeyOf, reviewTexts, versionOf, type ShownPart } from "../../contracts/review.ts";
import { Refusal, type Archive, type Files, type Look } from "../../kernel/index.ts";
import { onlyProperties } from "./properties.ts";
import { shownIn, stampOf, withParts, type PartCache, type Shown } from "./shown.ts";
import { notePrivacy, readVaultFile, visibleNote, type ReadNote } from "./state.ts";

const AT_ONCE = 8;

export type KeptText =
  | { readonly is: "text"; readonly text: string; readonly parts: readonly ShownPart[] }
  | { readonly is: "too-long" }
  | { readonly is: "missing" | "on-its-way" };

export async function keptTextOf(eye: Look & Archive, register: FileRegister | undefined, file: FileKey, version: string): Promise<KeptText> {
  const about = visibleNote(file, eye, register);
  if (about?.is !== "here") return { is: "missing" };
  const keys = new Set([file, ...register?.keysOf(file, eye) ?? []]);
  const direct = eye.get(reviewTexts, reviewTextKeyOf(file, version));
  const matches = (one: { version: string; file?: FileKey | null | undefined }) => one.version === version && !!one.file && keys.has(one.file);
  const copies = direct && matches(direct) ? [direct] : [...eye.all(reviewTexts), ...eye.deletedOf(reviewTexts)].filter(matches);
  let tooLong = false, onItsWay = false;
  for (const { kept, text: { length }, parts } of copies) {
    if (!length && !eye.wrote(reviewTexts, kept, "text")) { tooLong = true; continue; }
    try {
      const { text } = await eye.text(reviewTexts, kept, "text");
      if (visibleNote(file, eye, register)?.path !== about.path) return { is: "missing" };
      if (withParts(versionOf(text), parts) === version) return { is: "text", text, parts };
    } catch (error) {
      if (!(error instanceof Refusal) || error.code !== "on-its-way") throw error;
      onItsWay = true;
    }
  }
  return onItsWay ? { is: "on-its-way" } : tooLong ? { is: "too-long" } : { is: "missing" };
}

export function stillApproved(kept: KeptText, shown: Shown, free: readonly string[]): boolean {
  if (kept.is === "too-long") return shown.raw.length > reviewLimits.text;
  if (kept.is !== "text" || kept.parts.length !== shown.parts.length || kept.parts.some(({ at, version }, i) => {
    const other = shown.parts[i]!;
    return other.at !== at || other.version !== version;
  })) return false;
  const before = countedText(kept.text), after = countedText(shown.raw);
  if (before === after) return true;
  if (!free.length) return false;
  const names = onlyProperties(before, after);
  return !!names?.length && names.every(name => free.includes(name));
}

interface Entry {
  readonly stamp: string;
  readonly pending: Promise<Shown | null>;
  now?: Shown;
}

export class Versions {
  readonly #vault: () => Files;
  readonly #links: () => NoteLinks | undefined;
  readonly #known = new Map<string, Entry>();
  readonly #parts: PartCache = new Map();
  readonly #dependencies = new Map<string, ReadonlyMap<string, string | null>>();
  constructor(vault: () => Files, links: () => NoteLinks | undefined = () => undefined) {
    this.#vault = vault;
    this.#links = links;
  }

  affected(path: string, news: ReadonlySet<string>): boolean {
    if (news.has(path)) return true;
    const needs = this.#dependencies.get(path);
    if (needs) for (const one of news) if (needs.has(one)) return true;
    return false;
  }

  async fresh(note: ReadNote, look: Look, register: FileRegister | undefined, cache?: PartCache): Promise<Shown> {
    const parts: PartCache = cache ?? new Map();
    const shown = await shownIn(note, look, register, this.#vault(), this.#links(), parts);
    if (shown.depends.size) this.#dependencies.set(note.path, shown.depends);
    else this.#dependencies.delete(note.path);
    if (!cache) {
      if (this.#known.get(note.path)?.now?.version !== shown.version) this.#known.delete(note.path);
      for (const [path, content] of parts) if (this.#parts.has(path)) this.#parts.set(path, content);
    }
    return shown;
  }

  #current(now: Shown, look: Look, register: FileRegister | undefined): boolean {
    for (const [path, stamp] of now.depends) {
      const info = notePrivacy(path, look, register) === "shared" ? this.#vault().get(path) : undefined;
      if (stampOf(info) !== stamp) return false;
    }
    return true;
  }

  note(path: string, look: Look, register: FileRegister | undefined): Shown | undefined {
    if (notePrivacy(path, look, register) === "unknown") return;
    const known = this.#known.get(path);
    if (known?.now && known.stamp === stampOf(this.#vault().get(path)) && this.#current(known.now, look, register)) return known.now;
  }

  peek(path: string, look: Look, register: FileRegister | undefined): string | undefined {
    return this.note(path, look, register)?.version;
  }

  async of(path: string, look: Look, register: FileRegister | undefined): Promise<string | null> {
    if (notePrivacy(path, look, register) === "unknown") return null;
    const stamp = stampOf(this.#vault().get(path)), known = this.#known.get(path);
    if (!stamp) { this.#known.delete(path); this.#dependencies.delete(path); return null; }
    const prior = known?.stamp === stamp ? known.now ?? await known.pending : null;
    if (prior && this.#current(prior, look, register)) return prior.version;
    const pending = prior ? this.fresh({ ...prior, version: prior.textVersion }, look, register, this.#parts)
      : readVaultFile(path, look, register, this.#vault()).then(res => res.is === "ok" ? this.fresh(res.note, look, register, this.#parts) : null, () => null);
    const entry: Entry = { stamp, pending };
    this.#known.set(path, entry);
    const now = await pending;
    if (now) entry.now = now;
    else if (this.#known.get(path) === entry) this.#known.delete(path);
    return now?.version ?? null;
  }

  async read(paths: Iterable<string>, look: Look, register: FileRegister | undefined): Promise<void> {
    const here = new Set(paths), open = [...here].filter(path => this.peek(path, look, register) === undefined);
    for (const path of this.#known.keys()) if (!here.has(path)) this.#known.delete(path);
    for (let at = 0; at < open.length; at += AT_ONCE) await Promise.all(open.slice(at, at + AT_ONCE).map(path => this.of(path, look, register)));
    if (this.#parts.size) {
      const unused = new Set(this.#parts.keys());
      for (const note of this.#known.values()) if (note.now) for (const [path, stamp] of note.now.depends) if (stamp) unused.delete(path);
      for (const path of unused) this.#parts.delete(path);
    }
  }
}

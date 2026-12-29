import type { FileKey, FileRegister } from "../../contracts/document.ts";
import { listVersions } from "../../contracts/history.ts";
import { files, Refusal, type Context, type Files, type Look } from "../../kernel/index.ts";
import { lruSet } from "./recent.ts";

const MAX_RENAMES = 2_000;

export interface ResolvedNote {
  readonly path: string;
  readonly key: FileKey | undefined;
}

function normalizeNotePath(raw: string): string | null {
  const trimmed = raw.trim().replaceAll("\\", "/").replace(/^\.?\/+/, "").normalize("NFC");
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return null;
  const parts = trimmed.split("/");
  if (parts.some(part => !part || part === "." || part === "..")) return null;
  return trimmed;
}

export class NoteResolver {
  readonly #context: Context;
  readonly #getRegister: () => FileRegister | undefined;
  readonly #prevPaths = new Map<string, readonly string[]>();

  constructor(context: Context, getRegister: () => FileRegister | undefined) {
    this.#context = context;
    this.#getRegister = getRegister;
  }

  #disk(): Files | undefined {
    return this.#context.has(files) ? this.#context.use(files) : undefined;
  }

  #sees(path: string, eye: Look): boolean {
    const register = this.#getRegister();
    const privacy = register?.privacy(path, eye) ?? "unknown";
    return privacy === "shared" || eye.readPrivate();
  }

  recordMove(from: string, to: string, folder: boolean): void {
    const cleanFrom = normalizeNotePath(from);
    const cleanTo = normalizeNotePath(to);
    if (!cleanFrom || !cleanTo || cleanFrom === cleanTo) return;
    if (!folder) {
      const prior = this.#prevPaths.get(cleanFrom) ?? [];
      const existing = this.#prevPaths.get(cleanTo) ?? [];
      const merged = [...new Set([cleanFrom, ...prior, ...existing])];
      lruSet(this.#prevPaths, cleanTo, merged, MAX_RENAMES);
      return;
    }
    const prefix = cleanFrom + "/";
    for (const [knownTo, origins] of [...this.#prevPaths.entries()]) {
      if (knownTo.startsWith(prefix)) {
        const nextTo = cleanTo + knownTo.slice(cleanFrom.length);
        const merged = [...new Set([knownTo, ...origins, ...(this.#prevPaths.get(nextTo) ?? [])])];
        lruSet(this.#prevPaths, nextTo, merged, MAX_RENAMES);
      }
    }
    lruSet(this.#prevPaths, cleanTo + "/", [cleanFrom + "/"], MAX_RENAMES);
  }

  tryResolve(asked: string, eye: Look): ResolvedNote | null {
    const register = this.#getRegister();
    const disk = this.#disk();
    if (asked.startsWith("file:")) {
      const state = register?.about(asked as FileKey, eye);
      if (state?.is !== "here" || !this.#sees(state.path, eye)) return null;
      return { path: state.path, key: register!.canonical(state.key, eye) };
    }
    const clean = normalizeNotePath(asked);
    if (!clean) return null;
    let resolvedPath = clean;
    if (disk) {
      const exact = disk.get(clean);
      const info = exact ?? (!/\.md$/i.test(clean) ? disk.get(clean + ".md") : undefined);
      if (!info || info.folder) return null;
      resolvedPath = info.path;
    }
    if (!this.#sees(resolvedPath, eye)) return null;
    const rawKey = register?.keyOf(resolvedPath, eye);
    const key = rawKey ? register!.canonical(rawKey, eye) : undefined;
    return { path: resolvedPath, key };
  }

  resolve(asked: string, eye: Look): ResolvedNote {
    const found = this.tryResolve(asked, eye);
    if (!found) throw new Refusal("no-note", listVersions.refuses["no-note"]);
    return found;
  }

  async readCheckedDisk(path: string, eye: Look, overrideDisk?: Files): Promise<{ readonly is: "ok"; readonly raw: string } | { readonly is: "missing" | "unreadable" }> {
    const disk = overrideDisk ?? this.#disk();
    if (!disk) return { is: "missing" };
    const info = disk.get(path);
    if (!info || info.folder) return { is: "missing" };
    if (!this.#sees(info.path, eye)) return { is: "missing" };
    let raw: string;
    try {
      raw = await disk.read(info.path);
    } catch {
      return disk.get(info.path) ? { is: "unreadable" } : { is: "missing" };
    }
    if (!this.#sees(info.path, eye)) return { is: "missing" };
    return { is: "ok", raw };
  }

  lookKeyFor(path: string, eye: Look): string {
    const register = this.#getRegister();
    if (path.startsWith("file:")) {
      return register ? register.canonical(path as FileKey, eye) : path;
    }
    const clean = normalizeNotePath(path) ?? path;
    const rawKey = register?.keyOf(clean, eye);
    return rawKey ? register!.canonical(rawKey, eye) : clean;
  }

  lookCandidates(path: string, key: FileKey | undefined, eye: Look): readonly string[] {
    const register = this.#getRegister();
    const keys: string[] = [];
    const push = (value: string | undefined) => {
      if (value && !keys.includes(value)) keys.push(value);
    };
    push(key);
    if (register) {
      for (const alias of register.keysOf(key ?? path, eye)) push(alias);
    }
    push(path);
    const directPrev = this.#prevPaths.get(path);
    if (directPrev) {
      for (const prev of directPrev) push(prev);
    }
    for (const [folderTo, folderFroms] of this.#prevPaths.entries()) {
      if (folderTo.endsWith("/") && path.startsWith(folderTo)) {
        const suffix = path.slice(folderTo.length);
        for (const folderFrom of folderFroms) push(folderFrom + suffix);
      }
    }
    return keys;
  }
}

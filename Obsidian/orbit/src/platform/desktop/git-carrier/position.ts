import { createHash, randomUUID } from "node:crypto";
import { open, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { Trouble } from "./trouble.ts";

export type Apart = Map<string, string | null>;
export interface Position { readonly tip: string; readonly apart: Apart; readonly removed: ReadonlyMap<string, string> }

export class PositionFile {
  readonly #file: string;
  readonly #of: string;
  readonly #follow: boolean;

  constructor(deviceDir: string, folder: string, remote: string, branch: string, follow: boolean) {
    this.#follow = follow;
    const key = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 20);
    this.#file = join(deviceDir, "position-" + key(folder) + ".json");
    this.#of = key(remote + "\0" + branch);
  }

  async load(): Promise<Position | null> {
    const text = await readFile(this.#file, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (text === null) return null;
    let value: unknown;
    try { value = JSON.parse(text); } catch { return null; }
    if (!value || typeof value !== "object") return null;
    const { v, of, tip, apart, removed } = value as Record<string, unknown>;
    if (v !== 1 || typeof tip !== "string" || !Array.isArray(apart) || !Array.isArray(removed)) return null;
    if (of !== this.#of) {
      if (this.#follow) return null;
      throw new Trouble("moved");
    }
    return { tip, apart: new Map(apart as [string, string | null][]), removed: new Map(removed as [string, string][]) };
  }

  async save({ tip, apart, removed }: Position): Promise<void> {
    const part = this.#file + "." + randomUUID() + ".part";
    try {
      const handle = await open(part, "wx", 0o600);
      try { await handle.writeFile(JSON.stringify({ v: 1, of: this.#of, tip, apart: [...apart], removed: [...removed] })); await handle.sync(); }
      finally { await handle.close(); }
      await rename(part, this.#file);
    } finally { await rm(part, { force: true }); }
  }
}

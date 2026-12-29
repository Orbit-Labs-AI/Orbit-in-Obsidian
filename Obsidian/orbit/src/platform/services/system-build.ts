import { buildFiles, newer, versionPattern, type BuildFile, type Release } from "../../contracts/system-build.ts";
import { Refusal } from "../../kernel/index.ts";
import { hash } from "../host/device.ts";

type Contents = Readonly<Record<BuildFile, string>>;
interface Saved {
  readonly good: { receipt: Release; contents: Contents };
  readonly pending?: Release;
  readonly restoring?: true;
}

export interface BuildStorage {
  load(): Promise<Saved | undefined>;
  save(record: Saved): Promise<void>;
  read(name: BuildFile): Promise<string>;
  change(name: BuildFile, before: string, after: string): Promise<void>;
  supports(minimum: string): boolean;
}

function requireBuild(ok: unknown): asserts ok {
  if (!ok) throw new Refusal("stale", { zh: "程序文件不完整或已更改，未启动更新。", en: "The plugin files are incomplete or changed. The update was not started." });
}
async function matches(data: string, file: Release["files"][BuildFile]) {
  return new TextEncoder().encode(data).length === file.size && await hash(data) === file.sha256;
}

export class BuildMemory {
  readonly #storage: BuildStorage;

  constructor(storage: BuildStorage) { this.#storage = storage; }

  async #checked(receipt: Release, cached?: Contents): Promise<Contents> {
    requireBuild(versionPattern.test(receipt.version) && this.#storage.supports(receipt.minAppVersion));
    const contents = {} as Record<BuildFile, string>;
    for (const name of buildFiles) {
      const data = cached ? cached[name] : await this.#storage.read(name);
      requireBuild(data && await matches(data, receipt.files[name]));
      contents[name] = data;
    }
    const manifest = JSON.parse(contents["manifest.json"]);
    requireBuild(manifest.id === "orbit" && manifest.name === "Orbit in Obsidian" && manifest.version === receipt.version && manifest.minAppVersion === receipt.minAppVersion);
    return contents;
  }

  async confirm(receipt: Release, running: string, signal?: AbortSignal) {
    const saved = await this.#storage.load();
    requireBuild(receipt.version === running && !saved?.restoring && (!saved || !newer(saved.good.receipt.version, running)));
    const contents = await this.#checked(receipt);
    signal?.throwIfAborted();
    await this.#storage.save({ good: { receipt, contents } });
  }

  async stage(receipt: Release, running: string, signal?: AbortSignal) {
    const saved = await this.#storage.load();
    requireBuild(saved && !saved.restoring && saved.good.receipt.version === running && newer(receipt.version, running));
    requireBuild(!saved.pending || !newer(saved.pending.version, receipt.version));
    await this.#checked(saved.good.receipt, saved.good.contents);
    await this.#checked(receipt);
    signal?.throwIfAborted();
    await this.#storage.save({ good: saved.good, pending: receipt });
  }

  async started(running: string) {
    const saved = await this.#storage.load();
    if (saved?.pending?.version === running && !saved.restoring) await this.confirm(saved.pending, running);
  }

  async recoverable(version: string, failures: number) {
    if (failures < 2) return false;
    const saved = await this.#storage.load();
    if (!saved?.pending || saved.restoring || version !== saved.pending.version) return false;
    await this.#checked(saved.good.receipt, saved.good.contents);
    await this.#checked(saved.pending);
    return true;
  }

  async restore(version: string, failures: number) {
    const saved = await this.#storage.load();
    requireBuild(saved?.pending && version === saved.pending.version && failures >= 2 && !saved.restoring);
    await this.#checked(saved.good.receipt, saved.good.contents);
    await this.#checked(saved.pending);
    await this.#storage.save({ ...saved, restoring: true });
    await this.resume();
  }

  async resume() {
    const saved = await this.#storage.load();
    if (!saved?.restoring) return;
    requireBuild(saved.pending && newer(saved.pending.version, saved.good.receipt.version));
    const wanted = await this.#checked(saved.good.receipt, saved.good.contents);
    const changes = new Map<BuildFile, string>();
    for (const name of buildFiles) {
      const now = await this.#storage.read(name);
      if (wanted[name] === now) continue;
      requireBuild(await matches(now, saved.pending.files[name]));
      changes.set(name, now);
    }
    for (const [name, before] of changes) await this.#storage.change(name, before, wanted[name]);
    await this.#checked(saved.good.receipt);
    await this.#storage.save({ good: saved.good });
  }
}

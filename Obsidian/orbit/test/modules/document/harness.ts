import { strictEqual } from "node:assert/strict";
import { documentModule, fileRegister, type FileRegister, type FileState } from "../../../src/contracts/document.ts";
import {
  contract,
  implement,
  offer,
  Orbit,
  type Context,
  type FileChange,
  type FileInfo,
  type Files,
  type Module,
  type Origin,
  type Setup,
  files,
  filesChanged,
} from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const normalize = (path: string): string => path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");

export class VaultFiles {
  readonly #files = new Map<string, { text: string; info: FileInfo }>();
  readonly #emit: (change: FileChange) => void;
  readonly #now: () => number;
  readonly counts = { reads: 0, bytes: 0, writes: 0 };

  constructor(now: () => number, emit: (change: FileChange) => void) {
    this.#now = now;
    this.#emit = emit;
  }

  readonly service: Files = {
    all: () => {
      const out: FileInfo[] = [];
      for (const entry of this.#files.values()) out.push(entry.info);
      return out;
    },
    get: path => {
      const entry = this.#files.get(path);
      if (entry) return entry.info;
      const clean = normalize(path);
      if (clean === path) return undefined;
      return this.#files.get(clean)?.info;
    },
    read: async path => {
      this.counts.reads++;
      const entry = this.#files.get(normalize(path));
      if (!entry || entry.info.folder) throw new Error(`ENOENT: ${path}`);
      return entry.text;
    },
    bytes: async path => {
      this.counts.bytes++;
      const entry = this.#files.get(normalize(path));
      if (!entry || entry.info.folder) throw new Error(`ENOENT: ${path}`);
      return new TextEncoder().encode(entry.text);
    },
    write: async (path, seen, text) => {
      this.counts.writes++;
      const clean = normalize(path);
      const current = this.#files.get(clean);
      if (seen === null ? current !== undefined : current?.text !== seen) return false;
      this.seed(clean, text);
      return true;
    },
    move: async (from, to) => {
      return this.rename(from, to, { is: "other" });
    },
    trash: async path => {
      this.remove(path, { is: "other" });
    },
  };

  seed(path: string, text: string, changed = this.#now()): void {
    const clean = normalize(path);
    const bytes = new TextEncoder().encode(text).byteLength;
    this.#files.set(clean, { text, info: { path: clean, bytes, changed, folder: false } });
  }

  seedFolder(path: string): void {
    const clean = normalize(path);
    this.#files.set(clean, { text: "", info: { path: clean, bytes: 0, changed: 0, folder: true } });
  }

  seedMeta(path: string, bytes: number, changed: number): void {
    const clean = normalize(path);
    this.#files.set(clean, { text: "", info: { path: clean, bytes, changed, folder: false } });
  }

  create(path: string, text: string, origin: Origin = { is: "typed" }, changed = this.#now()): void {
    const clean = normalize(path);
    this.seed(clean, text, changed);
    this.#emit({ files: [{ path: clean, is: "created", origin }], moved: [] });
  }

  edit(path: string, text: string, origin: Origin = { is: "typed" }, changed = this.#now()): void {
    const clean = normalize(path);
    this.seed(clean, text, changed);
    this.#emit({ files: [{ path: clean, is: "changed", origin }], moved: [] });
  }

  remove(path: string, origin: Origin = { is: "typed" }): void {
    const clean = normalize(path);
    this.#files.delete(clean);
    this.#emit({ files: [{ path: clean, is: "deleted", origin }], moved: [] });
  }

  removeSilent(path: string): void {
    this.#files.delete(normalize(path));
  }

  rename(from: string, to: string, origin: Origin = { is: "typed" }): boolean {
    const src = normalize(from);
    const dst = normalize(to);
    const entry = this.#files.get(src);
    if (!entry || this.#files.has(dst)) return false;
    this.#files.delete(src);
    this.#files.set(dst, { text: entry.text, info: { ...entry.info, path: dst } });
    this.#emit({ files: [], moved: [{ from: src, to: dst, folder: entry.info.folder, origin }] });
    return true;
  }

  renameSilent(from: string, to: string): boolean {
    const src = normalize(from);
    const dst = normalize(to);
    const entry = this.#files.get(src);
    if (!entry || this.#files.has(dst)) return false;
    this.#files.delete(src);
    this.#files.set(dst, { text: entry.text, info: { ...entry.info, path: dst } });
    return true;
  }

  moveFolder(from: string, to: string, origin: Origin = { is: "typed" }): void {
    const src = normalize(from);
    const dst = normalize(to);
    const prefix = src + "/";
    const updates: [string, { text: string; info: FileInfo }][] = [];
    for (const [path, entry] of this.#files) {
      if (path === src) {
        updates.push([dst, { text: entry.text, info: { ...entry.info, path: dst } }]);
      } else if (path.startsWith(prefix)) {
        const nextPath = dst + path.slice(src.length);
        updates.push([nextPath, { text: entry.text, info: { ...entry.info, path: nextPath } }]);
      }
    }
    for (const [path] of [...this.#files]) {
      if (path === src || path.startsWith(prefix)) this.#files.delete(path);
    }
    for (const [path, entry] of updates) this.#files.set(path, entry);
    this.#emit({ files: [], moved: [{ from: src, to: dst, folder: true, origin }] });
  }

  moveFolderSilent(from: string, to: string): void {
    const src = normalize(from);
    const dst = normalize(to);
    const prefix = src + "/";
    const updates: [string, { text: string; info: FileInfo }][] = [];
    for (const [path, entry] of this.#files) {
      if (path === src) {
        updates.push([dst, { text: entry.text, info: { ...entry.info, path: dst } }]);
      } else if (path.startsWith(prefix)) {
        const nextPath = dst + path.slice(src.length);
        updates.push([nextPath, { text: entry.text, info: { ...entry.info, path: nextPath } }]);
      }
    }
    for (const [path] of [...this.#files]) {
      if (path === src || path.startsWith(prefix)) this.#files.delete(path);
    }
    for (const [path, entry] of updates) this.#files.set(path, entry);
  }

  emitRaw(change: FileChange): void {
    this.#emit(change);
  }

  textOf(path: string): string | undefined {
    return this.#files.get(normalize(path))?.text;
  }

  has(path: string): boolean {
    return this.#files.has(normalize(path));
  }
}

const signalBridgeContract = contract({
  id: "test-host-signals",
  fixed: true,
  name: { en: "Test host signals", zh: "测试宿主信号" },
  what: { en: "Delivers filesChanged signals in tests.", zh: "在测试中发送文件变更信号。" },
});

export function expectState<K extends FileState["is"]>(state: FileState, is: K): Extract<FileState, { readonly is: K }> {
  strictEqual(state.is, is);
  return state as Extract<FileState, { readonly is: K }>;
}

/** The real register in a team that is told what core can't say yet: that every note is shared. Without this a team's notes are refused. */
export const sharedRegister: Module = {
  of: documentModule,
  load: async () => {
    const { default: register } = await import("../../../src/modules/document/index.ts");
    return { default: (context, caller) => register({ ...context, workspace: { ...context.workspace, kind: "solo" } }, caller) };
  },
};

export const documentEntry: Module = {
  of: documentModule,
  load: () => import("../../../src/modules/document/index.ts"),
};

export class VaultDevice extends Device {
  readonly vault: VaultFiles;
  #bridgeContext: Context | undefined;

  constructor(world: World, extraModules: readonly Module[] = [], person = "ada", register = documentEntry) {
    let bridgeModule: Module | undefined;
    const setBridge = (ctx: Context | undefined) => {
      this.#bridgeContext = ctx;
    };
    bridgeModule = {
      of: signalBridgeContract,
      load: async () => ({
        default: implement(signalBridgeContract, ctx => {
          setBridge(ctx);
          ctx.defer(() => {
            if (this.#bridgeContext === ctx) setBridge(undefined);
          });
          return {};
        }),
      }),
    };
    super(world, [bridgeModule, register, ...extraModules], person);
    this.vault = new VaultFiles(
      () => this.clock.now(),
      change => {
        if (this.#bridgeContext && !this.#bridgeContext.signal.aborted) {
          this.#bridgeContext.emit(filesChanged, change);
        }
      },
    );
  }

  override setup(): Setup {
    const base = super.setup();
    return {
      ...base,
      services: [...(base.services ?? []), offer(files, this.vault.service)],
    };
  }

  override async open(): Promise<Orbit> {
    const orbit = await super.open();
    await this.world.finish(orbit.part(signalBridgeContract.id).start());
    await this.world.finish(orbit.part("document").start());
    await this.world.finish(orbit.still());
    return orbit;
  }

  async register(): Promise<FileRegister> {
    let found: FileRegister | undefined;
    const stop = this.orbit.me.items(fileRegister, items => {
      found = items[0]?.code;
    });
    await this.world.finish(this.orbit.still());
    stop();
    if (!found) throw new Error("document.register point did not provide FileRegister");
    return found;
  }

  async countActs(): Promise<number> {
    return this.world.finish((async () => {
      let total = 0;
      for await (const batch of this.orbit.store.log.all()) total += batch.length;
      return total;
    })());
  }
}

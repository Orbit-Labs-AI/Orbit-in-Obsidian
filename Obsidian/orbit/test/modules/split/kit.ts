import { accessModule, recordRule } from "../../../src/contracts/access.ts";
import { panes, places, splitHost, splitModule, vaultRules, type SplitHostAdapter } from "../../../src/contracts/split.ts";
import { pagePrivacy } from "../../../src/contracts/document.ts";
import { guardModule, policyChanged } from "../../../src/contracts/guard.ts";
import { contract, files, filesChanged, implement, offer, Orbit, updateSettings, type Context, type FileChange, type FileInfo, type Files, type Module } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const guardedSplit = {
  ...splitModule,
  needs: [...splitModule.needs ?? [], accessModule],
  gives: [...splitModule.gives ?? [], recordRule(panes, "owner"), recordRule(places, "owner"), recordRule(vaultRules, "owner")],
};
const accessMod: Module = { of: accessModule, load: () => import("../../../src/modules/access/index.ts") };

export const splitMod: Module = {
  of: splitModule,
  load: async () => {
    const { splitWithPrivacy } = await import("../../../src/modules/split/index.ts");
    return { default: splitWithPrivacy((space, path) => space?.kind === "team" ? "shared" : pagePrivacy(space, path)) };
  },
};

export function memoryFiles(initial: Record<string, string>, folders: readonly string[] = []): { service: Files; map: Map<string, string>; set(path: string, content: string): void } {
  const map = new Map<string, string>(Object.entries(initial));
  const folderSet = new Set<string>(folders);
  for (const p of map.keys()) {
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i += 1) folderSet.add(parts.slice(0, i).join("/"));
  }
  const infoOf = (path: string, folder: boolean): FileInfo => ({
    path,
    bytes: folder ? 0 : (map.get(path)?.length ?? 0),
    changed: 1_700_000_000_000,
    folder,
  });
  const service: Files = {
    *all() {
      for (const f of folderSet) yield infoOf(f, true);
      for (const p of map.keys()) yield infoOf(p, false);
    },
    get(path) {
      if (map.has(path)) return infoOf(path, false);
      if (folderSet.has(path)) return infoOf(path, true);
      return undefined;
    },
    async read(path) { return map.get(path) ?? ""; },
    async bytes(path) { return new TextEncoder().encode(map.get(path) ?? ""); },
    async write(path, _seen, text) { map.set(path, text); return true; },
    async move(from, to) {
      const content = map.get(from);
      if (content === undefined) return false;
      map.delete(from);
      map.set(to, content);
      return true;
    },
    async trash(path) { map.delete(path); },
  };
  return { service, map, set: (p, c) => { map.set(p, c); } };
}

export function makeHost(extra: Partial<SplitHostAdapter> = {}): SplitHostAdapter {
  return {
    configDir: ".obsidian",
    storeRoot: "Orbit",
    noteMeta: () => null,
    ...extra,
  };
}

export async function openSplit(options: {
  files?: Record<string, string>;
  host?: Partial<SplitHostAdapter>;
  workspace?: { kind: "solo" } | { kind: "team"; name: string };
  world?: World;
  device?: Device;
  privacy?: ((path: string) => "shared" | "private" | "unknown") | "actual" | "guarded";
  teamSettings?: (person: string) => boolean;
  person?: string;
} = {}) {
  const world = options.device?.world ?? options.world ?? new World(10);
  const mem = memoryFiles(options.files ?? {
    "Notes/plan.md": "# Plan",
    "Notes/log.md": "# Log",
    "Drafts/idea.md": "# Idea",
    "Orbit/state.jsonl": "{}",
    "Private/diary.md": "secret",
    "Team/Members/alice/me.md": "hi",
    "Team/Members/bob/other.md": "hi",
  });
  const host = makeHost(options.host);
  let emitterCtx: Context | null = null;
  const emitterContract = contract({ id: "test-files-emitter" });
  const emitterMod: Module = {
    of: emitterContract,
    load: async () => ({ default: implement(emitterContract, ctx => { emitterCtx = ctx; return {}; }) }),
  };
  const { privacy } = options;
  const configured: Module = privacy === undefined ? { ...splitMod, of: guardedSplit } : {
    of: guardedSplit,
    load: async () => {
      const mod = await import("../../../src/modules/split/index.ts");
      return typeof privacy === "string" ? mod : { default: mod.splitWithPrivacy((_space, path) => privacy(path)) };
    },
  };
  const mods = [accessMod, configured, emitterMod];
  if (privacy === "guarded") mods.push({ of: guardModule, load: () => import("../../../src/modules/guard/index.ts") });
  if (options.teamSettings) {
    const rights = contract({ id: "test-team-permissions", guards: true });
    mods.push({ of: rights, load: async () => ({ default: implement(rights, () => ({
      guard: {
        may({ by, operation, input }) {
          if (operation === updateSettings && (input as { for?: string })?.for === "team" && !options.teamSettings!(by.person)) {
            return { yes: false, code: "forbidden", says: { zh: "无权修改团队设置。", en: "Cannot change team settings." } };
          }
          return { yes: true };
        },
        sees() { return true; },
      },
    })) }) });
  }
  const person = options.person ?? "alice";
  const isTeam = options.workspace?.kind === "team";
  const dev = options.device ?? new Device(world, mods, person);
  const orbit = await world.finish(Orbit.open(dev.host(), mods, {
    ...dev.setup(),
    workspace: options.workspace ? { kind: options.workspace.kind, name: options.workspace.kind === "team" ? options.workspace.name : "Solo" } : { kind: "solo", name: "Solo" },
    services: [offer(files, mem.service), offer(splitHost, host)],
  }));
  if (isTeam) orbit.setRole("maintainer");
  await world.finish(orbit.part("split").start());
  await world.finish(orbit.part("test-files-emitter").start());
  await world.finish(orbit.settled);
  const emitFilesChanged = (change: FileChange) => {
    emitterCtx!.emit(filesChanged, change);
  };
  return { world, dev, orbit, mem, emitFilesChanged, policy: () => emitterCtx!.emit(policyChanged, null) };
}

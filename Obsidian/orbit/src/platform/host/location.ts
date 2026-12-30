import { legacyOrbitRoot, orbitRoot } from "../../shared/orbit-root.ts";
import type { DataAdapter } from "obsidian";
import { markUnpublished, Refusal, type Clock, type Setup } from "../../kernel/index.ts";
import { hash, random } from "./device.ts";
import type { Storage } from "./disk.ts";
import type { Local } from "./local.ts";
import type { Tell } from "./messages.ts";

export const teamMarker = "team.json";
const marked = new RegExp("^" + teamMarker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$", "i");
const MAX_TEAM_NAME = 80;

export function cleanTeamName(value: unknown): string {
  if (typeof value !== "string") return "";
  const stripped = value
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (stripped.length <= MAX_TEAM_NAME) return stripped;
  let out = "";
  for (const ch of stripped) {
    if (out.length + ch.length > MAX_TEAM_NAME) break;
    out += ch;
  }
  return out.trim();
}

export function formatTeamMarker(name?: string): string {
  const cleaned = cleanTeamName(name);
  return cleaned ? JSON.stringify({ schema: 1, name: cleaned }) + "\n" : '{"schema":1}\n';
}

export function readTeamMarkerName(raw: string): string {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "";
    return cleanTeamName((parsed as { name?: unknown }).name);
  } catch {
    return "";
  }
}

type VaultFiles = Pick<DataAdapter, "stat" | "list" | "read">;
const grouped = /^(?:store\.json|catalog\.json|team|records|log|state|reports)$/;
const legacy = /^(?:store\.json|catalog\.json|settings\.json|team\.json|members\.json|team|records|log|state|member-folders|tasks|tasks-db|decisions|canvases|releases|publications|notices|notice-addresses|events|history|packs|purged|flags|admin|documents|accounts|devices|anchors|conflicts|diagnostics|boards|lifecycle)$/i;
const syncState = /^(?:data|local|config-state|device)\.json$/i;
const signs = (config: string) => [
  ["Collaboration", grouped], ["Agent/collaboration", legacy],
  ["Tools/obsidian", /^(?:sync|access|layout|protection|projects|registries)\.json$/i],
  ["Tools/obsidian/plugins", /\.json$/i],
  ...["identity", "comments", "decisions"].map(id => [config + "/plugins/orbit-" + id, /^data\.json$/i] as const),
  [config + "/plugins/orbit-sync", syncState],
] as const;

export function sharedSync(text: string): boolean {
  try {
    const state: unknown = JSON.parse(text);
    if (!state || typeof state !== "object" || Array.isArray(state)) return true;
    if ("maintainers" in state) return state.maintainers !== null;
    return "appliedHead" in state && !!state.appliedHead;
  } catch {
    return true;
  }
}

export function matchTeamSign(path: string, configDir = ".obsidian"): "team" | "sync-state" | false {
  const clean = path.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!clean) return false;
  const lower = clean.toLowerCase();
  for (const root of [orbitRoot, legacyOrbitRoot]) {
    if (lower === root.toLowerCase() + "/" + teamMarker) return "team";
  }
  const configs = configDir === ".obsidian" ? [".obsidian"] : [configDir, ".obsidian"];
  for (const cfg of configs) {
    for (const [folder, sign] of signs(cfg)) {
      const prefix = folder.toLowerCase() + "/";
      if (!lower.startsWith(prefix)) continue;
      const entry = clean.slice(folder.length + 1).split("/", 1)[0]!;
      if (!entry || entry.startsWith(".") || !sign.test(entry)) continue;
      if (sign === syncState && entry.toLowerCase() !== "data.json") return "sync-state";
      return "team";
    }
  }
  return false;
}

export async function workspace(adapter: VaultFiles, configDir: string, name: string): Promise<Setup["workspace"]> {
  const team = { kind: "team", name } as const;
  const namedTeam = async (markerPath: string): Promise<Setup["workspace"]> => {
    try {
      const raw = await adapter.read(markerPath);
      const custom = readTeamMarkerName(raw);
      return custom ? { kind: "team", name: custom } : team;
    } catch {
      return team;
    }
  };
  try {
    const roots = (await adapter.list("")).folders;
    for (const root of [orbitRoot, legacyOrbitRoot]) for (const spelling of new Set([...roots.filter(dir => dir.toLowerCase() === root.toLowerCase()), root])) {
      const exact = spelling + "/" + teamMarker;
      const exactStat = await adapter.stat(exact);
      if (exactStat) return exactStat.type === "file" ? await namedTeam(exact) : team;
      if (await adapter.stat(spelling)) {
        const match = (await adapter.list(spelling)).files.find(file => file.slice(spelling.length + 1).toLowerCase() === teamMarker);
        if (match) return await namedTeam(match);
      }
    }
    for (const [expected, sign] of signs(configDir)) {
      const [root, ...rest] = expected.split("/");
      const variants = roots.filter(dir => dir.toLowerCase() === root!.toLowerCase());
      if (!variants.length) variants.push(root!, root!.toLowerCase());
      for (const spelling of new Set(variants)) {
        const folder = [spelling, ...rest].join("/");
        const info = await adapter.stat(folder);
        if (!info) {
          if (roots.includes(folder)) return team;
          continue;
        }
        if (info.type !== "folder") return team;
        const { files, folders } = await adapter.list(folder);
        const entries = [...files, ...folders].filter(path => !path.slice(folder.length + 1).startsWith("."));
        for (const path of entries) {
          const entry = path.slice(folder.length + 1);
          if (!sign.test(entry)) continue;
          if (sign !== syncState || entry.toLowerCase() === "data.json" || sharedSync(await adapter.read(path))) return team;
        }
      }
    }
  } catch {
    return team;
  }
  return { kind: "solo", name };
}

export async function markTeam(adapter: Pick<DataAdapter, "stat" | "write" | "mkdir">, tell: Tell, name?: string): Promise<boolean> {
  const path = orbitRoot + "/" + teamMarker;
  try {
    if (await adapter.stat(path)) return false;
    if (!await adapter.stat(orbitRoot)) await adapter.mkdir(orbitRoot);
    await adapter.write(path, formatTeamMarker(name));
    return true;
  } catch {
    tell({
      en: `Orbit could not mark this vault as a team in ${orbitRoot}. Other devices may open it as a personal vault.`,
      zh: `Orbit 无法在 ${orbitRoot} 中把这个仓库标记为团队。其他设备可能会把它当作个人仓库打开。`,
    });
    return false;
  }
}

export interface Pending { readonly wait: Promise<unknown> }
export type Confirm = () => void | Pending;

export function confirmed(confirm: Confirm | undefined): Promise<void>;
export function confirmed<T>(confirm: Confirm | undefined, change: () => Promise<T>, verify?: () => Promise<void>): Promise<T>;
export async function confirmed<T>(confirm: Confirm | undefined, change?: () => Promise<T>, verify?: () => Promise<void>) {
  for (;;) {
    if (verify) await verify();
    const pending = confirm?.();
    if (!pending) return change?.();
    await pending.wait;
  }
}

export function checkWorkspace(paused?: () => boolean | Pending) {
  const pause = paused?.();
  if (pause === true) throw markUnpublished(new Refusal("read-only", {
    en: "Orbit found team data and stopped writing. Your draft stays on this device.",
    zh: "Orbit 检测到团队数据，已停止写入。草稿保留在这台设备上。",
  }));
  return pause || undefined;
}

export function monitor(adapter: VaultFiles, config: string, name: string, clock: Clock, restart: () => void) {
  const markers: readonly (readonly [string, RegExp])[] = [...signs(config), [orbitRoot, marked], [legacyOrbitRoot, marked]];
  let mode: "opening" | "solo" | "team" | "stopped" | (Pending & { expired: boolean }) = "opening", revision = 0;
  async function open() {
    for (;;) {
      const before = revision, answer = await workspace(adapter, config, name);
      if (answer.kind === "solo" && before !== revision) continue;
      if (typeof mode === "object" && answer.kind === "team") {
        mode = "stopped";
        restart();
      } else mode = answer.kind;
      return answer;
    }
  }
  return {
    open,
    paused() {
      if (typeof mode !== "object") return mode === "stopped";
      if (mode.expired) throw markUnpublished(new Refusal("read-only", {
        en: "Orbit timed out checking this vault for team data. Check that the vault is available and try saving again.",
        zh: "Orbit 检查仓库中的团队数据时超时。请确认仓库可用，然后重试保存。",
      }));
      return mode;
    },
    arrived(path?: string) {
      if (mode === "team" || mode === "stopped") return;
      const lower = path?.toLowerCase();
      if (path && lower && !markers.some(([folder, sign]) => lower === folder.toLowerCase() ||
        lower.startsWith(folder.toLowerCase() + "/") && sign.test(path.slice(folder.length + 1).split("/", 1)[0]!))) return;
      revision++;
      if (mode !== "solo") return;
      const stop = new AbortController();
      const scan = Promise.resolve().then(open).finally(() => stop.abort());
      const deadline = clock.wait(10_000, stop.signal).then(() => { check.expired = true; });
      const check = { wait: Promise.race([scan, deadline]), expired: false };
      mode = check;
      return scan;
    },
  };
}

interface Place { folder: string; number?: string }
interface Location extends Place {
  image: string;
  device?: string;
  retired?: string[];
  confirmed?: boolean;
  pending?: string;
  declined?: string;
  proof?: { path: string; sum: string };
}

function fileInode(number: string): { inode: string; born: boolean } {
  const first = number.indexOf(":");
  const second = first < 0 ? -1 : number.indexOf(":", first + 1);
  return second > first
    ? { inode: number.slice(0, second), born: second + 1 < number.length }
    : { inode: number, born: false };
}

function byNumber(all: readonly Location[], number: string): Location | undefined {
  const exact = all.find(item => item.number === number);
  if (exact) return exact;
  const { inode, born } = fileInode(number);
  return born ? all.find(item => item.number === inode) : undefined;
}

export async function register(index: Local, here: Place, devices: readonly string[], signal: AbortSignal, readFile?: (path: string, image: string) => ReturnType<Storage["read"]>) {
  const read = async () => (await index.read(["locations"])).get("locations") as Location[] | undefined ?? [];
  const save = (all: Location[]) => index.write(new Map([["locations", all]]));
  const lock = <T>(run: () => Promise<T>) => navigator.locks.request("orbit:folders", { signal }, run);
  const samePath = (item: Location) => item.folder === here.folder;
  const previous = (await read()).findLast(samePath);
  const proof = previous?.proof;
  let verified = false;
  if (proof && (!here.number || !previous.number) && readFile) {
    const text = await readFile(proof.path, previous.image).catch(() => undefined);
    verified = text !== undefined && await hash(text) === proof.sum;
  }
  const { entry, from, movedTo } = await lock(async () => {
    const all = await read(), atPath = all.findLast(samePath);
    const candidates = all.filter(item => item.device && devices.includes(item.device));
    const sameFile = verified && atPath?.image === previous?.image && atPath?.proof?.sum === proof?.sum;
    const sameLog = atPath && (!here.number || !atPath.number) && (atPath.confirmed || sameFile || !atPath.proof);
    const found = (here.number && byNumber(all, here.number)) || (sameLog && atPath);
    if (found) {
      if (!samePath(found) || found.number !== here.number || found.confirmed) {
        delete found.confirmed;
        Object.assign(found, here);
        await save(all);
      }
      return { entry: found, from: candidates.find(item => item.image === found.pending) };
    }
    const moved = all.find(item => item.retired?.includes(here.folder));
    if (moved) moved.retired = moved.retired!.filter(path => path !== here.folder);
    const candidate = candidates.find(item => item.image === atPath?.pending) ?? candidates.findLast(samePath) ?? (candidates.length === 1 ? candidates[0] : undefined);
    const from = moved || candidate?.image === atPath?.declined ? undefined : candidate;
    const entry: Location = { ...here, image: random(32), ...(from && { pending: from.image }), ...(atPath?.declined && { declined: atPath.declined }) };
    await save([...all, entry]);
    return { entry, movedTo: moved?.folder, from };
  });
  let witnessed = false;
  const own = (item: Location) => item.image === entry.image && samePath(item);
  const update = (change: (current: Location) => void) => lock(async () => {
    const all = await read(), current = all.find(own);
    if (!current) throw new Error("This vault has moved");
    change(current);
    await save(all);
    Object.assign(entry, current);
  });
  return {
    image: entry.image, movedTo,
    async current() { return (await read()).some(own); },
    async remember(device: string) {
      if (device !== entry.device) await update(current => {
        if (current.device) current.confirmed = true;
        current.device = device;
      });
    },
    async written(path: string, text: string) {
      if (!path.startsWith("log/" + entry.device + "/") || (witnessed && !path.includes("/joined."))) return;
      const sum = await hash(text);
      await update(current => { current.proof = { path, sum }; });
      witnessed = true;
    },
    offer: from && {
      from: from.folder, samePath: samePath(from), device: from.device!,
      question: {
        en: (samePath(from) ? "Did you restore the vault that was here?" : `Did this vault move here from ${from.folder}?`)
          + " Using the previous device brings back its drafts and key. Drafts and device settings saved here since then will be unavailable.",
        zh: (samePath(from) ? "你恢复了原来位于这里的仓库吗？" : `这个仓库是从 ${from.folder} 移来的吗？`)
          + "接续原设备会恢复原来的草稿和密钥。此后在这里保存的草稿和设备设置将无法使用。",
      },
      decline: () => update(current => { delete current.pending; current.declined = from.image; }),
      accept: () => navigator.locks.request("orbit:image:" + from.image, { ifAvailable: true }, held => !held ? false : lock(async () => {
        const all = await read(), old = all.find(item => item.image === from.image);
        if (!old || old.folder !== from.folder || old.device !== from.device || !all.some(own)) return false;
        const taken: Location = { ...old, ...here, confirmed: true };
        if (!here.number) delete taken.number;
        if (!samePath(old)) taken.retired = [...old.retired ?? [], from.folder];
        await save([...all.filter(item => item !== old && !own(item)), taken]);
        return true;
      })),
    },
  };
}

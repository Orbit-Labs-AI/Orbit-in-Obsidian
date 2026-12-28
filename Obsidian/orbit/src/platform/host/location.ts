import type { DataAdapter } from "obsidian";
import type { Setup } from "../../kernel/index.ts";
import { hash, random } from "./device.ts";
import type { Storage } from "./disk.ts";
import type { Local } from "./local.ts";

const teamStore = /^(?:store\.json|catalog\.json|settings\.json|team\.json|members\.json|team|records|log|state|member-folders|tasks|tasks-db|decisions|canvases|releases|publications|notices|notice-addresses|events|history|packs|purged|flags|admin|documents|accounts|devices|anchors|conflicts|diagnostics|boards|lifecycle)$/i;
const teamSigns = [
  ["Collaboration", teamStore], ["collaboration", teamStore], ["Agent/collaboration", teamStore],
  ["Tools/obsidian", /^(?:sync|access|layout|protection|projects|registries)\.json$/i],
  ["Tools/obsidian/plugins", /\.json$/i],
  ["@/plugins/orbit-identity", /^data\.json$/i], ["@/plugins/orbit-comments", /^data\.json$/i],
  ["@/plugins/orbit-decisions", /^data\.json$/i], ["@/plugins/orbit-sync", /^(?:data|local|config-state|device)\.json$/i],
] as const;

export async function workspace(adapter: Pick<DataAdapter, "stat" | "list">, configDir: string, name: string): Promise<Setup["workspace"]> {
  const team = { kind: "team", name } as const;
  try {
    for (const [pattern, sign] of teamSigns) {
      const folder = pattern.replace(/^@/, () => configDir);
      const info = await adapter.stat(folder);
      if (!info) continue;
      if (info.type !== "folder") return team;
      const { files, folders } = await adapter.list(folder);
      if ([...files, ...folders].some(path => sign.test(path.slice(path.lastIndexOf("/") + 1)))) return team;
    }
  } catch {
    return team;
  }
  return { kind: "solo", name };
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

export async function register(index: Local, here: Place, devices: readonly string[], signal: AbortSignal, readFile?: Storage["read"]) {
  const read = async () => (await index.read(["locations"])).get("locations") as Location[] | undefined ?? [];
  const save = (all: Location[]) => index.write(new Map([["locations", all]]));
  const lock = <T>(run: () => Promise<T>) => navigator.locks.request("orbit:folders", { signal }, run);
  const samePath = (item: Location) => item.folder === here.folder;
  const previous = (await read()).findLast(samePath);
  const proof = previous?.proof;
  let verified = false;
  if (proof && (!here.number || !previous.number) && readFile) {
    const text = await readFile(proof.path).catch(() => undefined);
    verified = text !== undefined && await hash(text) === proof.sum;
  }
  const { entry, from, movedTo } = await lock(async () => {
    const all = await read(), atPath = all.findLast(samePath);
    const candidates = all.filter(item => item.device && devices.includes(item.device));
    const sameFile = verified && atPath?.image === previous?.image && atPath?.proof?.sum === proof?.sum;
    const sameLog = atPath && (!here.number || !atPath.number) && (atPath.confirmed || sameFile || !atPath.proof);
    const found = (here.number && all.find(item => item.number === here.number)) || (sameLog && atPath);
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
    const candidate = candidates.find(item => item.image === atPath?.pending) ?? candidates.find(samePath) ?? (candidates.length === 1 ? candidates[0] : undefined);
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

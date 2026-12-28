import { random } from "./device.ts";
import type { Local } from "./local.ts";

interface Place { folder: string; number?: string }
interface Location extends Place { image: string; device?: string; retired?: readonly string[] }

export async function register(index: Local, here: Place, devices: readonly string[], signal: AbortSignal) {
  const read = async () => (await index.read(["locations"])).get("locations") as Location[] | undefined ?? [];
  const save = (all: Location[]) => index.write(new Map([["locations", all]]));
  const lock = <T>(run: () => Promise<T>) => navigator.locks.request("orbit:folders", { signal }, run);
  const { entry, from, movedTo } = await lock(async () => {
    const all = await read();
    const found = (here.number && all.find(item => item.number === here.number)) || all.find(item => item.folder === here.folder);
    if (found) {
      if (found.folder !== here.folder || found.number !== here.number) {
        Object.assign(found, here);
        await save(all);
      }
      return { entry: found };
    }
    const movedTo = all.find(item => item.retired?.includes(here.folder))?.folder;
    const candidates = all.filter(item => item.device && devices.includes(item.device));
    const entry: Location = { ...here, image: random(32) };
    await save([...all, entry]);
    return { entry, movedTo, from: !movedTo && candidates.length === 1 ? candidates[0] : undefined };
  });
  const own = (item: Location) => item.image === entry.image && item.folder === here.folder;
  return {
    image: entry.image, movedTo,
    async current() { return (await read()).some(own); },
    async remember(device: string) {
      if (device === entry.device) return;
      await lock(async () => {
        const all = await read(), current = all.find(own);
        if (!current) throw new Error("This vault has moved");
        current.device = device;
        await save(all);
      });
    },
    offer: from && {
      from: from.folder,
      accept: () => navigator.locks.request("orbit:image:" + from.image, { ifAvailable: true }, held => !held ? false : lock(async () => {
        const all = await read(), previous = all.find(item => item.image === from.image);
        if (!previous || previous.folder !== from.folder || previous.device !== from.device || !all.some(own)) return false;
        await save([...all.filter(item => item !== previous && !own(item)), {
          ...previous, ...here, retired: [...previous.retired ?? [], from.folder],
        }]);
        return true;
      })),
    },
  };
}

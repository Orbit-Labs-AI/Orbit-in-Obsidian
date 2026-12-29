import { register } from "./location.ts";
import { database, local, type Local } from "./local.ts";
import { blocked, busy, lost, unavailable, type Tell } from "./messages.ts";
import { projection } from "./storage.ts";
import type { rootMigration } from "./migrate-root.ts";
import type { Storage } from "./disk.ts";

interface Place {
  folder: string;
  files: Storage & { number?(): Promise<string>; devices?(): Promise<string[]>; previousLog?: ReturnType<typeof rootMigration>["previousLog"] };
}

async function claim(image: string, signal: AbortSignal, tell: Tell) {
  const name = "orbit:image:" + image;
  const acquired = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  function hold() { acquired.resolve(); return release.promise; }
  const wait = navigator.locks.request(name, { signal }, hold);
  const timer = setTimeout(() => tell(busy), 3_000);
  wait.catch(acquired.reject);
  try { await acquired.promise; }
  finally { clearTimeout(timer); }
  return () => { release.resolve(); return wait; };
}

export interface Owner {
  local: Local;
  checkDevice?: boolean;
  area(name: string): Local;
  versions?: Local;
  registration?: Awaited<ReturnType<typeof register>>;
  writable(): boolean;
  close(): void | Promise<void>;
}

export async function owner(place: Place, signal: AbortSignal, tell: Tell, appId?: string): Promise<Owner> {
  const { folder, files } = place;
  const spot = files.number ? { folder, number: await files.number() } : { folder };
  const devices = files.devices ? await files.devices() : [];
  let db: IDBDatabase | undefined, active = true;
  const fail = () => { if (active) tell(lost); active = false; };
  try {
    db = await database(fail, signal, () => tell(blocked));
    const index = local(db, "folders", fail);
    const registration = await register(index, spot, devices, signal, async (path, image) =>
      await files.read(path) ?? files.previousLog?.(local(db!, image, fail), path));
    const { image, movedTo } = registration;
    const release = await claim(image, signal, tell);
    try {
      if (!await registration.current()) throw new Error("This vault has moved");
      if (movedTo) tell({ en: "Your drafts and device moved to " + movedTo + ". This copy has a new device.", zh: "草稿和设备身份已移至 " + movedTo + "。此副本使用新的设备身份。" });
    } catch (error) { await release(); throw error; }
    return {
      registration, checkDevice: !movedTo && !registration.offer && !!devices.length, local: local(db, image, fail), area: name => local(db!, image + "/" + name, fail),
      ...(appId && { versions: local(db, "transfer/" + appId, error => { if (!(error instanceof DOMException) || error.name !== "QuotaExceededError") fail(); }) }),
      writable: () => active,
      close() { active = false; db!.close(); return release(); },
    };
  } catch (error) {
    db?.close();
    if (signal.aborted) throw error;
    tell(unavailable);
    return { local: projection(), area: projection, writable: () => false, close() {} };
  }
}

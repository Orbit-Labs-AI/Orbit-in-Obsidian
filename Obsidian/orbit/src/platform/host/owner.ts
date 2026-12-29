import { register } from "./location.ts";
import { database, local, type Local } from "./local.ts";
import { blocked, lost, occupied, unavailable, type Tell } from "./messages.ts";
import { projection } from "./storage.ts";
import type { rootMigration } from "./migrate-root.ts";
import type { Storage } from "./disk.ts";

interface Place {
  folder: string;
  files: Storage & { number?(): Promise<string>; devices?(): Promise<string[]>; previousLog?: ReturnType<typeof rootMigration>["previousLog"] };
}

async function claim(image: string, signal: AbortSignal) {
  const name = "orbit:image:" + image;
  const acquired = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  function hold() {
    signal.throwIfAborted();
    acquired.resolve();
    return release.promise;
  }
  const wait = navigator.locks.request(name, { signal }, hold);
  wait.catch(acquired.reject);
  await acquired.promise;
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

export function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      value => { signal.removeEventListener("abort", onAbort); resolve(value); },
      error => { signal.removeEventListener("abort", onAbort); reject(error); },
    );
  });
}

export async function owner(place: Place, signal: AbortSignal, tell: Tell, appId?: string): Promise<Owner> {
  const { folder, files } = place;
  const spot = files.number ? { folder, number: await abortable(files.number(), signal) } : { folder };
  const devices = files.devices ? await abortable(files.devices(), signal) : [];
  const deadline = new AbortController(), opening = AbortSignal.any([signal, deadline.signal]);
  const timer = setTimeout(() => deadline.abort(), 3_000);
  let db: IDBDatabase | undefined, active = true;
  const fail = () => { if (active) tell(lost); active = false; };
  try {
    db = await database(fail, opening, () => tell(blocked));
    const index = local(db, "folders", fail);
    const registration = await register(index, spot, devices, opening, async (path, image) =>
      await files.read(path) ?? files.previousLog?.(local(db!, image, fail), path));
    const { image, movedTo } = registration;
    const release = await claim(image, opening);
    try {
      if (!await registration.current()) throw new Error("This vault has moved");
      opening.throwIfAborted();
      if (movedTo) tell({ en: "Your drafts and device moved to another copy of this vault. This copy has a new device.", zh: "草稿和设备身份已移至这个仓库的另一份副本。这份副本使用新的设备身份。" });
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
    tell(db && deadline.signal.aborted ? occupied : unavailable);
    return { local: projection(), area: projection, writable: () => false, close() {} };
  } finally { clearTimeout(timer); }
}

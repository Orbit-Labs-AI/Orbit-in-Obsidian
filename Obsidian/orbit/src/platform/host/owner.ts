import { random } from "./device.ts";
import { choose, type Location } from "./location.ts";
import { database, local, type Local } from "./local.ts";
import { blocked, busy, lost, rebuilt, unavailable, writeError, type Tell } from "./messages.ts";
import { projection } from "./storage.ts";
import type { Storage } from "./disk.ts";

interface Place {
  folder: string;
  files: Storage;
  here(): Promise<boolean>;
  exists?: (path: string) => Promise<boolean>;
}

export const marker = ".vault";

async function find(place: Place, index: Local, tell: Tell): Promise<string> {
  const { folder, files, exists } = place;
  const present = await place.here();
  const line = present ? await files.read(marker) : random(32);
  if (!/^[a-f0-9]{32}$/.test(line)) throw new Error("Unreadable Orbit folder identifier");
  if (!present) {
    try { await files.write(marker, line); }
    catch (error) { tell(writeError(error)); throw error; }
  }
  const key = (exists ? "computer/" : "phone/") + line;
  const found = await index.read(["computer/" + line, "phone/" + line]);
  const known = found.get(key) as readonly Location[] | undefined ?? [];
  const current = await choose(known, folder, exists);
  if (!known.includes(current)) {
    if (present && !found.size) tell(rebuilt);
    await index.write(new Map([[key, [...known.filter(old => old.image !== current.image), current]]]));
  }
  return current.image;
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
  writable(): boolean;
  close(): void | Promise<void>;
}

export async function owner(place: Place, signal: AbortSignal, tell: Tell): Promise<Owner> {
  let db: IDBDatabase | undefined, active = true;
  const fail = () => { if (active) tell(lost); active = false; };
  try {
    db = await database(fail, signal, () => tell(blocked));
    const index = local(db, "folders", fail);
    const image = await navigator.locks.request("orbit:folders", { signal }, () => find(place, index, tell));
    const release = await claim(image, signal, tell);
    return {
      local: local(db, image, fail),
      writable: () => active,
      close() { active = false; db!.close(); return release(); },
    };
  } catch (error) {
    db?.close();
    if (signal.aborted) throw error;
    tell(unavailable);
    return { local: projection(), writable: () => false, close() {} };
  }
}

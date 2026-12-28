import { Platform, type App, type FileSystemAdapter } from "obsidian";
import { Orbit, type Clock, type Module, type Setup } from "../../kernel/index.ts";
import { clock } from "./clock.ts";
import { device, hash, random } from "./device.ts";
import { phone, type Disk, type Storage } from "./disk.ts";
import { kernel, type Host } from "./kernel.ts";
import { changed, lost, writeError, type Tell } from "./messages.ts";
import { marker, owner } from "./owner.ts";
import { offline, recover } from "./storage.ts";

function watch(app: App, time: Clock): Disk["watch"] {
  return (changed, signal) => {
    if (signal.aborted) return;
    const notify = (path: string) => {
      if (path.startsWith("Orbit/") && !path.includes("/.")) changed(path.slice(6));
    };
    const { vault } = app;
    const refs = [
      vault.on("create", file => notify(file.path)),
      vault.on("modify", file => notify(file.path)),
      vault.on("delete", file => notify(file.path)),
      vault.on("rename", (file, old) => { notify(old); notify(file.path); }),
    ];
    time.woke(() => changed(), signal);
    signal.addEventListener("abort", () => { for (const ref of refs) vault.offref(ref); }, { once: true });
  };
}

async function location(app: App) {
  const { adapter } = app.vault;
  const here = async () => Boolean(await adapter.stat("Orbit/" + marker));
  const info = app as App & { appId?: string; isMobile?: boolean };
  if (Platform.isMobile || info.isMobile) {
    if (!info.appId) throw new Error("No vault identifier");
    return { folder: info.appId, files: phone(adapter), here };
  }
  const { computer, exists } = await import("../desktop/disk.ts");
  const folder = (adapter as FileSystemAdapter).getBasePath();
  return { folder, files: computer(folder), exists, here: () => exists(folder + "/Orbit/" + marker) };
}

function guarded(files: Storage, writable: () => boolean, tell: Tell): Storage {
  async function save(change: () => Promise<void>) {
    if (!writable()) { tell(lost); throw new Error(lost.en); }
    try { await change(); }
    catch (error) { tell(writeError(error)); throw error; }
  }
  return {
    ...files,
    write: (path, text) => save(() => files.write(path, text)),
    remove: path => save(() => files.remove(path)),
  };
}

export interface Running {
  readonly host: Host;
  readonly orbit: Orbit;
  close(): Promise<void>;
}

async function run(app: App, modules: readonly Module[], setup: Setup, tell: Tell, signal: AbortSignal): Promise<Running> {
  const place = await location(app);
  const memory = await owner(place, signal, tell);
  const lifetime = new AbortController();
  let orbit: Orbit | undefined;
  async function close() {
    try { await orbit?.close(); }
    finally { lifetime.abort(); await memory.close(); }
  }
  try {
    signal.throwIfAborted();
    const time = clock(window, document, lifetime.signal);
    const storage = guarded(place.files, memory.writable, tell);
    const files = await recover(storage, memory.local, () => tell(changed));
    const identity = await device(memory.local);
    let cleanFor = memory.writable() ? identity.id : undefined;
    const disk: Disk = {
      ...files, watch: watch(app, time),
      async list(folder) {
        const owner = cleanFor;
        cleanFor = undefined;
        return files.list(folder, owner);
      },
    };
    const host: Host = {
      ...offline(disk),
      local: memory.local, device: identity, clock: time,
      lacks: null, form: place.exists ? "computer" : "phone", hash, random,
    };
    orbit = await Orbit.open(kernel(host), modules, setup);
    await orbit.settled;
    return { host, orbit, close };
  } catch (error) {
    await close();
    throw error;
  }
}

const windows = new WeakMap<App, { ready: Promise<Running>; stop: AbortController; users: number }>();

export function start(app: App, modules: readonly Module[], setup: Setup, tell: Tell) {
  let home = windows.get(app);
  if (!home) {
    const stop = new AbortController();
    home = { ready: run(app, modules, setup, tell, stop.signal), stop, users: 0 };
    windows.set(app, home);
  }
  const current = home;
  current.users++;
  let released = false;
  return {
    ready: current.ready,
    async close() {
      if (released) return;
      released = true;
      if (--current.users) return;
      windows.delete(app);
      current.stop.abort();
      const running = await current.ready.catch(() => undefined);
      await running?.close();
    },
  };
}

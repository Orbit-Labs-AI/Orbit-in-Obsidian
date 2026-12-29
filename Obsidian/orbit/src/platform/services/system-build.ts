import type { App, Events, FileSystemAdapter, MarkdownView } from "obsidian";
import { buildFiles, builds, newer, releaseRoot, versionPattern, type BuildHost, type BuildFile, type WaitingFor } from "../../contracts/system-build.ts";
import { offer, type Orbit } from "../../kernel/index.ts";
import { hash } from "../host/device.ts";
import { database, local, type Local } from "../host/local.ts";
import { BuildMemory, observeLaunch, requireBuild, type BuildStorage, type Restoring, type Snapshot, type Starts } from "./build-memory.ts";

const attempts = "orbit:attempt", rollback = "orbit:rollback", maxProgramBytes = 64_000_000;

function storage(app: App, supports: BuildStorage["supports"], desktop: boolean, signal: AbortSignal, id: string): BuildStorage {
  const { adapter, configDir } = app.vault;
  const folder = configDir + "/plugins/orbit/";
  const checkName = (name: BuildFile) => {
    requireBuild(buildFiles.includes(name) && /^[^/\\:\0]+$/.test(configDir) && configDir !== ".." && configDir !== ".");
  };
  const stagedPath = (name: BuildFile) => {
    checkName(name);
    return folder + ".orbit-" + name + ".part";
  };
  async function plainStaged(target: string, exists: boolean) {
    if (!desktop) return;
    const { verifyPhysicalPath } = await import("../desktop/paths.ts");
    await verifyPhysicalPath((adapter as FileSystemAdapter).getBasePath(), target, {
      allowProtected: true, requireFile: exists, singleLink: exists,
    });
  }
  const path = async (name: BuildFile) => {
    checkName(name);
    const file = folder + name;
    if (desktop) {
      const { requirePlainFile } = await import("../desktop/paths.ts");
      await requirePlainFile((adapter as FileSystemAdapter).getBasePath(), file);
    }
    const stat = await adapter.stat(file);
    requireBuild(stat?.type === "file" && stat.size > 0 && stat.size <= maxProgramBytes);
    return file;
  };
  async function use<T>(run: (area: Local) => Promise<T>) {
    requireBuild(id);
    const db = await database(() => {}, AbortSignal.any([signal, AbortSignal.timeout(10_000)]), () => {});
    try { return await run(local(db, "system-build:" + id, () => {})); }
    finally { db.close(); }
  }
  async function readProgram(name: BuildFile, staged = false) {
    signal.throwIfAborted();
    const installed = await path(name);
    const target = staged ? stagedPath(name) : installed;
    if (staged) {
      await plainStaged(target, true);
      const stat = await adapter.stat(target);
      requireBuild(stat?.type === "file" && stat.size > 0 && stat.size <= maxProgramBytes);
    }
    const bytes = await adapter.readBinary(target);
    requireBuild(bytes.byteLength > 0 && bytes.byteLength <= maxProgramBytes);
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  }
  return {
    supports, read: readProgram,
    load: () => use(async area => (await area.read(["working"])).get("working") as Snapshot | undefined),
    save: value => use(area => area.write(new Map([["working", value]]))),
    loadRestoring: () => use(async area => (await area.read(["restoring"])).get("restoring") as Restoring | undefined),
    saveRestoring: value => use(area => value === undefined
      ? area.write(new Map(), ["restoring"])
      : area.write(new Map([["restoring", value]]))),
    wait: ms => new Promise((done, fail) => {
      if (signal.aborted) return fail(signal.reason);
      const stop = () => { clearTimeout(id); fail(signal.reason); };
      const id = setTimeout(() => { signal.removeEventListener("abort", stop); done(); }, ms);
      signal.addEventListener("abort", stop, { once: true });
    }),
    async stage(name, content) {
      signal.throwIfAborted();
      await path(name);
      const temp = stagedPath(name);
      await plainStaged(temp, false);
      requireBuild(!await adapter.exists(temp));
      try {
        await adapter.write(temp, content);
        requireBuild(await readProgram(name, true) === content);
      } catch (error) {
        if (await adapter.exists(temp)) await adapter.remove(temp);
        throw error;
      }
    },
    async commit(name, before, after) {
      signal.throwIfAborted();
      const file = await path(name);
      const temp = stagedPath(name);
      requireBuild(await readProgram(name, true) === after);
      const confirm = async () => {
        requireBuild(await readProgram(name) === before);
        signal.throwIfAborted();
      };
      if (desktop) {
        const { replacePlainFile } = await import("../desktop/paths.ts");
        await replacePlainFile((adapter as FileSystemAdapter).getBasePath(), file, after, confirm);
        return;
      }
      await confirm();
      await adapter.rename(temp, file);
    },
    async discard(name) {
      const temp = stagedPath(name);
      if (!await adapter.exists(temp)) return;
      await plainStaged(temp, true);
      const stat = await adapter.stat(temp);
      requireBuild(stat?.type === "file" && stat.size <= maxProgramBytes);
      await adapter.remove(temp);
    },
  };
}

export async function saveTabs(app: Pick<App, "workspace">) {
  for (const leaf of app.workspace.getLeavesOfType("markdown")) {
    if (leaf.isDeferred) continue;
    const view = leaf.view as MarkdownView;
    if (typeof view.save === "function") await view.save();
  }
  await app.workspace.requestSaveLayout().run();
}

export function beginBuild(app: App, version: string, supports: BuildStorage["supports"], desktop: boolean, signal: AbortSignal, options: {
  offer(restore: () => Promise<boolean>): void;
  problem(error: unknown): void;
  flush(): Promise<void>;
}) {
  const id = (app as App & { appId: string }).appId;
  const disk = storage(app, supports, desktop, signal, id), memory = new BuildMemory(disk);
  const starts: Starts = {
    async serial(run) {
      requireBuild(id);
      return navigator.locks.request("orbit:build:" + id, { signal }, run);
    },
    async io(run) {
      requireBuild(id);
      return navigator.locks.request("orbit:build-io:" + id, { signal }, run);
    },
    read: () => app.loadLocalStorage(attempts),
    write: mark => app.saveLocalStorage(attempts, mark ?? null),
  };
  let orbit: Orbit | undefined;
  const activity = new Set<() => void>();
  let recording = true;
  function blocked(): WaitingFor | undefined {
    const owner = orbit?.work.activity("system:restart");
    if (owner?.startsWith("agent:") || owner?.startsWith("agent.")) return "answer";
    if (owner?.startsWith("export:") || owner?.startsWith("export.")) return "export";
    if (owner === "editor:draft") return "draft";
    if (owner === "system:tour") return "tour";
    if (owner) return "work";
    if (recording && orbit) return "recording";
    return;
  }
  async function save() {
    await saveTabs(app);
    await options.flush();
  }
  let running = version;
  function restart() {
    const commands = (app as App & { commands?: { executeCommandById(id: string): boolean } }).commands;
    return commands?.executeCommandById("app:reload") === true;
  }
  const launch = observeLaunch(memory, version, starts, restore => options.offer(async () => {
    await save();
    const reason = blocked();
    requireBuild(reason === undefined || reason === "recording");
    app.saveLocalStorage(rollback, "failed");
    await restore();
    app.saveLocalStorage(rollback, "restored");
    return !blocked() && restart();
  }), options.problem, next => {
    running = next;
    restart();
  });
  void launch.done.then(() => {
    recording = false;
    for (const run of activity) run();
  });
  signal.addEventListener("abort", launch.close, { once: true });
  const host: BuildHost = {
    get version() { return running; },
    hash, accepts: supports, blocked, save, restart,
    idle(run) {
      activity.add(run);
      const stop = orbit?.work.onActivity(run);
      return () => { activity.delete(run); stop?.(); };
    },
    rollback() {
      try {
        const result = app.loadLocalStorage(rollback);
        if (result !== "restored" && result !== "failed") return;
        app.saveLocalStorage(rollback, null);
        return result;
      } catch (error) {
        options.problem(error);
        return "failed";
      }
    },
    async installed() {
      const manifest = JSON.parse(await disk.read("manifest.json"));
      requireBuild(manifest.id === "orbit" && typeof manifest.version === "string" && versionPattern.test(manifest.version));
      return manifest.version;
    },
    async verify(release, stop) {
      stop.throwIfAborted();
      if (running === release.version) await memory.check(release, (await launch.snapshot()).contents);
      else requireBuild(newer(release.version, running));
      stop.throwIfAborted();
      await memory.check(release);
      stop.throwIfAborted();
    },
    changed(run) {
      const paths = new Set(buildFiles.map(name => app.vault.configDir + "/plugins/orbit/" + name));
      const ref = (app.vault as Events).on("raw", path => { if (!signal.aborted && typeof path === "string" && paths.has(path)) run(); });
      return () => app.vault.offref(ref);
    },
    open(which, tag) {
      requireBuild(versionPattern.test(tag));
      const url = which === "notes" ? releaseRoot + "/tag/orbit-v" + tag : "https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-v" + tag + "/README.md";
      window.open(url, "_blank", "noopener,noreferrer");
    },
  };
  return {
    entry: offer(builds, host),
    attached(running: Orbit) {
      orbit = running;
      launch.attached((ms, done) => {
        running.work.after(ms, "system:working-build", done);
        return () => running.work.forget("system:working-build");
      });
    },
    failed: launch.failed,
    close: launch.close,
  };
}

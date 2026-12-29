import type { App, Events, FileSystemAdapter, MarkdownView } from "obsidian";
import { buildFiles, builds, newer, releaseRoot, versionPattern, type BuildHost, type BuildFile, type Release } from "../../contracts/system-build.ts";
import { offer, Refusal } from "../../kernel/index.ts";
import { hash, random } from "../host/device.ts";
import { database, local, type Local } from "../host/local.ts";

type Contents = Readonly<Record<BuildFile, string>>;
interface Saved {
  readonly good: { receipt: Release; contents: Contents };
  readonly pending?: Release;
  readonly restoring?: true;
}

export interface BuildStorage {
  load(): Promise<Saved | undefined>;
  save(record: Saved): Promise<void>;
  read(name: BuildFile): Promise<string>;
  change(name: BuildFile, before: string, after: string): Promise<void>;
  supports(minimum: string): boolean;
}

function requireBuild(ok: unknown): asserts ok {
  if (!ok) throw new Refusal("stale", { zh: "程序文件不完整或已更改，未启动更新。", en: "The plugin files are incomplete or changed. The update was not started." });
}
async function matches(data: string, file: Release["files"][BuildFile]) {
  return new TextEncoder().encode(data).length === file.size && await hash(data) === file.sha256;
}

export class BuildMemory {
  readonly #storage: BuildStorage;

  constructor(storage: BuildStorage) { this.#storage = storage; }

  async #checked(receipt: Release, cached?: Contents): Promise<Contents> {
    requireBuild(versionPattern.test(receipt.version) && this.#storage.supports(receipt.minAppVersion));
    const contents = {} as Record<BuildFile, string>;
    for (const name of buildFiles) {
      const data = cached ? cached[name] : await this.#storage.read(name);
      requireBuild(data && await matches(data, receipt.files[name]));
      contents[name] = data;
    }
    const manifest = JSON.parse(contents["manifest.json"]);
    requireBuild(manifest.id === "orbit" && manifest.name === "Orbit in Obsidian" && manifest.version === receipt.version && manifest.minAppVersion === receipt.minAppVersion);
    return contents;
  }

  async confirm(receipt: Release, running: string, signal?: AbortSignal) {
    const saved = await this.#storage.load();
    requireBuild(receipt.version === running && !saved?.restoring && (!saved || !newer(saved.good.receipt.version, running)));
    const contents = await this.#checked(receipt);
    signal?.throwIfAborted();
    await this.#storage.save({ good: { receipt, contents } });
  }

  async stage(receipt: Release, running: string, signal?: AbortSignal) {
    const saved = await this.#storage.load();
    requireBuild(saved && !saved.restoring && saved.good.receipt.version === running && newer(receipt.version, running));
    requireBuild(!saved.pending || !newer(saved.pending.version, receipt.version));
    await this.#checked(saved.good.receipt, saved.good.contents);
    await this.#checked(receipt);
    signal?.throwIfAborted();
    await this.#storage.save({ good: saved.good, pending: receipt });
    signal?.throwIfAborted();
    await this.#checked(receipt);
    signal?.throwIfAborted();
  }

  async started(running: string) {
    const saved = await this.#storage.load();
    if (saved?.pending?.version === running && !saved.restoring) await this.confirm(saved.pending, running);
  }

  async recoverable(version: string, failures: number) {
    if (failures < 2) return false;
    const saved = await this.#storage.load();
    if (!saved?.pending || saved.restoring || version !== saved.pending.version) return false;
    await this.#checked(saved.good.receipt, saved.good.contents);
    await this.#checked(saved.pending);
    return true;
  }

  async restore(version: string, failures: number) {
    const saved = await this.#storage.load();
    requireBuild(saved?.pending && version === saved.pending.version && failures >= 2 && !saved.restoring);
    await this.#checked(saved.good.receipt, saved.good.contents);
    await this.#checked(saved.pending);
    await this.#storage.save({ ...saved, restoring: true });
    await this.resume();
  }

  async resume() {
    const saved = await this.#storage.load();
    if (!saved?.restoring) return false;
    requireBuild(saved.pending && newer(saved.pending.version, saved.good.receipt.version));
    const wanted = await this.#checked(saved.good.receipt, saved.good.contents);
    const changes = new Map<BuildFile, string>();
    for (const name of buildFiles) {
      const now = await this.#storage.read(name);
      if (wanted[name] === now) continue;
      requireBuild(await matches(now, saved.pending.files[name]));
      changes.set(name, now);
    }
    for (const [name, before] of changes) await this.#storage.change(name, before, wanted[name]);
    await this.#checked(saved.good.receipt);
    await this.#storage.save({ good: saved.good });
    return true;
  }
}

const attempts = "orbit:attempt";
const profile = "orbit:build-profile";
const repairing = "orbit:restoring";
const rollback = "orbit:rollback";

type Mark = { version: string; tries: number; id: string };
type Device = Pick<App, "loadLocalStorage" | "saveLocalStorage">;

export function markAttempt(device: Device, version: string) {
  const prior = device.loadLocalStorage(attempts) as Mark | null;
  const failures = prior?.version === version && Number.isSafeInteger(prior.tries) ? prior.tries : 0;
  const mark = { version, tries: failures + 1, id: random(20) };
  device.saveLocalStorage(attempts, mark);
  const current = () => device.loadLocalStorage(attempts)?.id === mark.id;
  return {
    failures, current,
    settle(sleeping: boolean) {
      if (current()) device.saveLocalStorage(attempts, sleeping ? prior : null);
    },
  };
}

function storage(app: App, supports: BuildStorage["supports"], desktop: boolean, signal: AbortSignal): BuildStorage {
  const { adapter, configDir } = app.vault;
  const path = async (name: BuildFile) => {
    requireBuild(/^[^/\\:\0]+$/.test(configDir) && configDir !== ".." && configDir !== ".");
    const file = configDir + "/plugins/orbit/" + name;
    if (desktop) {
      const { requirePlainFile } = await import("../desktop/paths.ts");
      await requirePlainFile((adapter as FileSystemAdapter).getBasePath(), file);
    }
    const stat = await adapter.stat(file);
    requireBuild(stat?.type === "file" && stat.size > 0 && stat.size <= 8_000_000);
    return file;
  };
  async function use<T>(run: (area: Local) => Promise<T>) {
    let id = app.loadLocalStorage(profile);
    if (!id) {
      id = random(32);
      app.saveLocalStorage(profile, id);
      requireBuild(app.loadLocalStorage(profile) === id);
    }
    requireBuild(typeof id === "string" && /^[a-f0-9]{32}$/.test(id));
    const db = await database(() => {}, signal, () => {});
    try { return await run(local(db, "system-build:" + id, () => {})); }
    finally { db.close(); }
  }
  return {
    supports,
    async load() {
      if (!app.loadLocalStorage(profile)) return;
      return use(async area => (await area.read(["build"])).get("build") as Saved | undefined);
    },
    async save(saved) {
      if (saved.restoring) app.saveLocalStorage(repairing, true);
      await use(area => area.write(new Map([["build", saved]])));
      if (!saved.restoring) app.saveLocalStorage(repairing, null);
    },
    async read(name) {
      signal.throwIfAborted();
      const bytes = await adapter.readBinary(await path(name));
      requireBuild(bytes.byteLength > 0 && bytes.byteLength <= 8_000_000);
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    },
    async change(name, before, after) {
      await adapter.process(await path(name), actual => {
        signal.throwIfAborted();
        requireBuild(actual === before);
        return after;
      });
    },
  };
}

function windows(app: App) {
  const all = new Set<Document>([document]);
  app.workspace.iterateAllLeaves(leaf => all.add(leaf.view.containerEl.ownerDocument));
  return all;
}

function guard(app: App): Pick<BuildHost, "blocked" | "idle" | "save" | "restart"> {
  return {
    blocked() {
      for (const doc of windows(app)) {
        if (doc.querySelector(".modal-container, .orbit-dialog, [role=dialog], [aria-busy=true], .is-dragging")) return true;
        if (doc.activeElement?.closest("input,textarea,[contenteditable=true],.cm-editor")) return true;
        if ([...doc.querySelectorAll<HTMLInputElement>("textarea, input")].some(input => input.value && input.value !== input.defaultValue && input.getClientRects().length && !input.closest(".workspace-leaf-content[data-type=markdown]"))) return true;
      }
      return false;
    },
    idle(run) {
      const until = new AbortController(), observers: MutationObserver[] = [];
      for (const doc of windows(app)) {
        const observer = new MutationObserver(run);
        observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-busy", "class"] });
        observers.push(observer);
        for (const event of ["focusout", "input", "compositionend"]) doc.addEventListener(event, run, { signal: until.signal, capture: true });
      }
      return () => { until.abort(); for (const observer of observers) observer.disconnect(); };
    },
    async save() {
      for (const leaf of app.workspace.getLeavesOfType("markdown")) {
        const view = leaf.view as MarkdownView;
        requireBuild(typeof view.save === "function");
        await view.save();
      }
      await app.workspace.requestSaveLayout().run();
    },
    restart() {
      const commands = (app as App & { commands?: { executeCommandById(id: string): boolean } }).commands;
      return commands?.executeCommandById("app:reload") === true;
    },
  };
}

export function beginBuild(app: App, version: string, supports: BuildStorage["supports"], desktop: boolean, signal: AbortSignal) {
  const mark = markAttempt(app, version);
  const disk = storage(app, supports, desktop, signal), memory = new BuildMemory(disk);
  const runtime = guard(app);
  let ready = false;
  const fingerprint = async () => Promise.all(buildFiles.map(async name => hash(await disk.read(name))));
  const launch = fingerprint().then(files => ({ files }), error => ({ error }));
  const host: BuildHost = {
    ...runtime, version, hash, accepts: supports,
    rollback() {
      const result = app.loadLocalStorage(rollback);
      if (result !== "restored" && result !== "failed") return;
      app.saveLocalStorage(rollback, null);
      return result;
    },
    async installed() {
      const manifest = JSON.parse(await disk.read("manifest.json"));
      requireBuild(manifest.id === "orbit" && typeof manifest.version === "string" && versionPattern.test(manifest.version));
      return manifest.version;
    },
    async verify(release, stop) {
      requireBuild(ready);
      if (version === release.version) {
        const start = await launch;
        requireBuild("files" in start && buildFiles.every((name, index) => start.files[index] === release.files[name].sha256));
        await memory.confirm(release, version, stop);
      } else await memory.stage(release, version, stop);
    },
    changed(run) {
      const paths = new Set(buildFiles.map(name => app.vault.configDir + "/plugins/orbit/" + name));
      const ref = (app.vault as Events).on("raw", path => { if (typeof path === "string" && paths.has(path)) run(); });
      return () => app.vault.offref(ref);
    },
    open(which, tag) {
      requireBuild(versionPattern.test(tag));
      const url = which === "notes" ? releaseRoot + "/tag/orbit-v" + tag
        : "https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-v" + tag + "/README.md";
      window.open(url, "_blank", "noopener,noreferrer");
    },
  };
  return {
    entry: offer(builds, host),
    async recovery() {
      if (app.loadLocalStorage(repairing)) {
        if (await memory.resume()) {
          app.saveLocalStorage(rollback, "restored");
          return "restored";
        }
        app.saveLocalStorage(repairing, null);
      }
      return await memory.recoverable(version, mark.failures) ? "offer" : "start";
    },
    async restore() {
      requireBuild(mark.current() && !runtime.blocked());
      app.saveLocalStorage(rollback, "failed");
      await memory.restore(version, mark.failures);
      app.saveLocalStorage(rollback, "restored");
    },
    async restart() {
      if (runtime.blocked()) return false;
      await runtime.save();
      return !runtime.blocked() && runtime.restart();
    },
    async attached(running: boolean) {
      if (!mark.current()) return;
      mark.settle(!running);
      if (!running) return;
      ready = true;
      const saved = await disk.load();
      if (saved?.pending?.version === version) {
        const start = await launch;
        requireBuild("files" in start && buildFiles.every((name, index) => start.files[index] === saved.pending!.files[name].sha256));
        await memory.started(version);
      }
    },
  };
}

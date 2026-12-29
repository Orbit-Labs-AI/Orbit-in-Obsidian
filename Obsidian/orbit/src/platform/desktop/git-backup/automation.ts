import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, open, realpath, rm } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { settingsUnavailable, type SyncDevice } from "../../../contracts/sync.ts";
import { Refusal } from "../../../kernel/index.ts";
import { plain } from "../../../shared/old.ts";
import { computer } from "../disk.ts";
import type { GitCarrierOptions } from "../git-carrier/index.ts";
import { replaceFile } from "../replace-file.ts";

const paused = {
  autoSaveInterval: 0, autoPullInterval: 0, autoPushInterval: 0, autoPullOnBoot: false, autoBackupAfterFileChange: false,
};
const keys = Object.keys(paused) as (keyof typeof paused)[];
type Settings = Record<string, unknown>;

export interface RunningGit {
  settings?: Settings;
  automaticsManager?: { reload(...actions: string[]): void | Promise<void> };
}

export const fingerprint = (...fields: unknown[]) => createHash("sha256").update(JSON.stringify(fields)).digest("hex");

export function changed(): never {
  throw new Refusal("stale", {
    en: "Git settings changed or could not be read. Check them and review again.",
    zh: "Git 设置已修改或无法读取，请检查后重新核对。",
  });
}

type Device = Pick<GitCarrierOptions, "root" | "configDir" | "deviceDir">;

export async function deviceFiles(options: Device) {
  const directory = await realpath(await options.deviceDir());
  const root = await realpath(options.root), where = relative(root, directory);
  if (!isAbsolute(where) && where !== ".." && !where.startsWith(".." + sep)) changed();
  const storage = computer(directory);
  const key = "git/" + fingerprint(root, options.configDir);
  return {
    directory, key, storage,
    timers: key + "-timers.json", approval: key + "-backup",
  };
}

function settingsFile(root: string, path: string) {
  const names = path.split("/");
  if (names.some(name => !name || name === "." || name === ".." || /[\\:\x00-\x1f]/.test(name))) changed();
  const target = join(root, ...names);
  async function read() {
    try {
      let place = root;
      for (const name of names.slice(0, -1)) {
        place = join(place, name);
        if (!(await lstat(place)).isDirectory()) changed();
      }
      const info = await lstat(target);
      if (!info.isFile() || info.nlink !== 1 || info.size > 2_000_000) changed();
      const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const actual = await handle.stat();
        if (info.dev !== actual.dev || info.ino !== actual.ino) changed();
        return await handle.readFile();
      } finally { await handle.close(); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }
  return { target, read };
}

export async function file(root: string, path: string) {
  const { target, read: bytes } = settingsFile(root, path);
  const read = async () => {
    const raw = await bytes();
    return raw === null ? null : new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw);
  };
  const before = await read();
  return {
    before,
    async write(text: string, check: () => void) {
      const ready = async () => {
        if (await read() !== before) changed();
        check();
      };
      const bytes = Buffer.from(text);
      if (before !== null) return replaceFile(target, bytes, undefined, { beforeCommit: ready });
      const part = join(root, ".orbit-" + randomUUID() + ".part");
      try {
        await replaceFile(part, bytes);
        await ready();
        await link(part, target);
      } finally { await rm(part, { force: true }); }
    },
  };
}

function recognized(value: unknown) {
  return plain(value) && ("enabled" in value || value.letObsidianGit === true || plain(value.obsidianGit)) &&
    ["enabled", "letObsidianGit"].every(k => !(k in value) || typeof value[k] === "boolean") &&
    ["branch", "upstream", "gitBinary"].every(k => !(k in value) || typeof value[k] === "string") &&
    (!("fetchSeconds" in value) || Number.isFinite(value.fetchSeconds)) && (value.obsidianGit == null || plain(value.obsidianGit));
}

export function deviceSync({ root, configDir }: Device, preserve: (version: string, bytes: Uint8Array) => Promise<void>): SyncDevice {
  const device = settingsFile(root, configDir + "/plugins/orbit-sync/device.json");
  const signature = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  return {
    async inspect() {
      let raw: Uint8Array | null;
      try { raw = await device.read(); }
      catch { return settingsUnavailable; }
      if (!raw) return null;
      try {
        const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
        return recognized(value) ? null : signature(raw);
      } catch { return signature(raw); }
    },
    async preserve(version) {
      const raw = await device.read();
      if (!raw || version !== signature(raw)) changed();
      await preserve(version, new Uint8Array(raw));
    },
  };
}

export function object(text: string) {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) changed();
  return value as Settings;
}

function picked(settings: Settings) {
  const values: Settings = {};
  for (const key of keys) {
    const value = settings[key];
    if (value === undefined) continue;
    if (typeof value !== typeof paused[key] || typeof value === "number" && (!Number.isFinite(value) || value < 0)) changed();
    values[key] = value;
  }
  return values;
}

function assign(settings: Settings, values: Settings) {
  for (const key of keys) {
    if (Object.hasOwn(values, key)) settings[key] = values[key];
    else delete settings[key];
  }
}

export async function importGitTimers(options: Device, signal: AbortSignal) {
  const device = await deviceFiles(options);
  const copied = device.key + "-timers-imported";
  if (await device.storage.read(copied)) return;
  const check = () => signal.throwIfAborted();
  const { root, configDir } = options;
  let source = (await file(root, configDir + "/plugins/orbit-sync/device.json")).before;
  if (source === null) {
    const git = await lstat(join(root, ".git")).catch(error => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (git?.isDirectory()) source = (await file(root, ".git/orbit-sync/local.json")).before;
  }
  if (source !== null) {
    const held = object(source)["obsidianGit"];
    if (held != null && !await device.storage.read(device.timers)) {
      const previous = picked(object(JSON.stringify(held)));
      if (Object.keys(previous).length) await device.storage.write(device.timers, JSON.stringify({ previous, running: null }), check);
    }
  }
  await device.storage.write(copied, "yes", check);
}

function programFrom(settings: Settings | undefined) {
  const value = settings?.["gitPath"];
  return typeof value === "string" ? value : "";
}

export async function preferredGit(options: GitCarrierOptions, configured = "") {
  const program = configured || programFrom(options.runningGit?.()?.settings);
  if (program) return program;
  const { before } = await file(options.root, options.configDir + "/plugins/obsidian-git/data.json");
  return before ? programFrom(object(before)) : "";
}

export async function automation(options: GitCarrierOptions) {
  const device = await deviceFiles(options);
  const saved = await device.storage.read(device.timers);
  const data = await file(options.root, options.configDir + "/plugins/obsidian-git/data.json");
  const live = options.runningGit?.() ?? null;
  if (live && (!live.settings || !live.automaticsManager?.reload && !options.reloadGit || data.before === null)) changed();
  const settings = data.before === null ? null : object(data.before);
  const previous = picked(settings ?? {}), running = live?.settings ? picked(live.settings) : null;
  const stamp = fingerprint(data.before, running, saved);
  const active = [previous, running].some(values => values && keys.some(key => values[key] !== undefined && values[key] !== paused[key]));
  const quiet = (values: Settings) => keys.every(key => values[key] === paused[key]);
  const canRestore = !!saved && !!settings && quiet(previous) && (!running || quiet(running));
  const program = programFrom(live?.settings) || programFrom(settings ?? undefined);

  async function apply(values: Settings, enabled: Settings, check?: () => void) {
    if (!settings) changed();
    const verify = () => {
      check?.();
      if ((options.runningGit?.() ?? null) !== live || live?.settings && fingerprint(picked(live.settings)) !== fingerprint(running)) changed();
    };
    const next = { ...settings };
    assign(next, values);
    await data.write(JSON.stringify(next, null, 2), verify);
    if (live?.settings) {
      assign(live.settings, enabled);
      if (live.automaticsManager?.reload) await live.automaticsManager.reload("commit", "push", "pull");
      else await options.reloadGit!();
    }
  }

  return {
    stamp, program, active, canRestore,
    async pause(check: () => void, start?: () => Promise<void>) {
      if (!active) return start?.();
      const copy = JSON.stringify({ previous, running });
      if (saved && saved !== copy) changed();
      check();
      if (!saved) await device.storage.write(device.timers, copy, check);
      try {
        await apply(paused, paused, check);
        await start?.();
      } catch (error) {
        const rollback = await automation(options);
        if (rollback.canRestore) await rollback.restore();
        throw error;
      }
    },
    async restore(check?: () => void) {
      if (!canRestore || !saved || await device.storage.read(device.timers) !== saved) changed();
      const copy = object(saved);
      const original = picked(object(JSON.stringify(copy["previous"])));
      const runtime = copy["running"] ? picked(object(JSON.stringify(copy["running"]))) : original;
      await apply(original, runtime, check);
      await device.storage.remove(device.timers);
    },
  };
}

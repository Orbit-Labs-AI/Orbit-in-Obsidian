import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, open, realpath, rm } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { Refusal } from "../../../kernel/index.ts";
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
    zh: "Git 设置已更改或无法读取。请检查后重新核对。",
  });
}

export async function deviceFiles(options: GitCarrierOptions) {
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

export async function file(root: string, path: string) {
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
        return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await handle.readFile());
      } finally { await handle.close(); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }
  const before = await read();
  return {
    before,
    async write(text: string, check: () => void) {
      const ready = async () => {
        if (await read() !== before) changed();
        check();
      };
      const bytes = Buffer.from(text);
      if (before !== null) return replaceFile(target, bytes, undefined, ready);
      const part = join(root, ".orbit-" + randomUUID() + ".part");
      try {
        await replaceFile(part, bytes);
        await ready();
        await link(part, target);
      } finally { await rm(part, { force: true }); }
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

export async function automation(options: GitCarrierOptions) {
  const device = await deviceFiles(options);
  const saved = await device.storage.read(device.timers);
  const data = await file(options.root, options.configDir + "/plugins/obsidian-git/data.json");
  const live = options.runningGit?.() ?? null;
  if (live && (!live.settings || !live.automaticsManager?.reload || data.before === null)) changed();
  const settings = data.before === null ? null : object(data.before);
  const previous = picked(settings ?? {}), running = live?.settings ? picked(live.settings) : null;
  const stamp = fingerprint(data.before, running, saved);
  const active = [previous, running].some(values => values && keys.some(key => values[key] !== undefined && values[key] !== paused[key]));
  const quiet = (values: Settings) => keys.every(key => values[key] === paused[key]);
  const canRestore = !!saved && !!settings && quiet(previous) && (!running || quiet(running));
  const path = live?.settings?.["gitPath"] ?? settings?.["gitPath"];
  const program = typeof path === "string" ? path : "";

  async function apply(values: Settings, enabled: Settings, check: () => void) {
    if (!settings) changed();
    const verify = () => {
      check();
      if ((options.runningGit?.() ?? null) !== live || live?.settings && fingerprint(picked(live.settings)) !== fingerprint(running)) changed();
    };
    const next = { ...settings };
    assign(next, values);
    await data.write(JSON.stringify(next, null, 2), verify);
    if (live?.settings) {
      assign(live.settings, enabled);
      await live.automaticsManager!.reload("commit", "push", "pull");
    }
  }

  return {
    stamp, program, active, canRestore,
    async pause(check: () => void) {
      if (!active) return;
      if (saved) changed();
      check();
      await device.storage.write(device.timers, JSON.stringify({ previous, running }), check);
      await apply(paused, paused, check);
    },
    async restore(check: () => void) {
      if (!canRestore || !saved) changed();
      const copy = object(saved);
      const original = picked(object(JSON.stringify(copy["previous"])));
      const runtime = copy["running"] ? picked(object(JSON.stringify(copy["running"]))) : original;
      await apply(original, runtime, check);
      await device.storage.remove(device.timers);
    },
  };
}

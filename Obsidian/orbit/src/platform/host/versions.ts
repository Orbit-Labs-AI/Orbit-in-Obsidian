import type { Version } from "../../contracts/guard.ts";
import { Refusal } from "../../kernel/index.ts";
import type { Local } from "./local.ts";

const index = "private/versions/", body = "private/bytes/", total = "private/version-room";
const lifetime = 30 * 86_400_000, room = 512 * 1024 * 1024;
const lock = <T>(work: () => Promise<T>) => navigator.locks.request("orbit:versions", work);
const missing = () => new Refusal("missing", { en: "This version is no longer on this device.", zh: "本机已没有这个版本。" });

interface Usage { used: number; count: number; oldest: number }

async function inventory(local: Local, now: number, list: boolean) {
  const stored = (await local.read([total])).get(total) as Usage | undefined;
  const usage = stored ?? { used: 0, count: 0, oldest: now };
  const keys: string[] = [], remove: string[] = [];
  if (list || usage.oldest + lifetime <= now) {
    usage.oldest = now;
    for (const key of await local.keys(index)) {
      const id = key.slice(index.length), at = Number(id.split("-")[0]);
      if (at + lifetime <= now) remove.push(key, body + id);
      else {
        keys.push(key);
        usage.oldest = Math.min(usage.oldest, at);
      }
    }
    if (remove.length) {
      const expired = await local.read(remove.filter(key => key.startsWith(index)));
      for (const entry of expired.values()) usage.used -= (entry as Version).bytes;
      usage.count -= expired.size;
    }
  }
  return { usage, keys, remove };
}

export async function keepVersion(local: Local, path: string, previous: Uint8Array, reason: Version["reason"], now: number, limit = room): Promise<void> {
  const bytes = previous.byteLength, snapshot = bytes <= limit ? new Blob([new Uint8Array(previous)]) : null;
  try {
    await lock(async () => {
      const { usage, remove } = await inventory(local, now, false);
      if (!snapshot || usage.used + bytes > limit || usage.count >= 20_000) throw new Refusal("full", {
        en: "There is no room for another 30-day copy. This file has not been replaced.",
        zh: "没有足够空间再保留一份 30 天的副本。此文件尚未替换。",
      }, { path, needed: bytes, available: limit - usage.used });
      const id = now + "-" + crypto.randomUUID();
      const info: Version = { id, path, at: new Date(now).toISOString(), reason, bytes };
      usage.used += bytes;
      usage.count++;
      usage.oldest = Math.min(usage.oldest, now);
      await local.write(new Map<string, unknown>([[index + id, info], [body + id, snapshot], [total, usage]]), remove);
    });
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal("full", {
      en: "Orbit could not keep a copy on this device. Check free space and retry. The file was not replaced.",
      zh: "无法在本机保留副本。请检查可用空间后重试。文件尚未替换。",
    }, { path, needed: bytes, cause: error instanceof Error ? error.name : "storage" });
  }
}

export function listVersions(local: Local, now: number, offset = 0) {
  return lock(async () => {
    const { usage, keys, remove } = await inventory(local, now, true);
    if (remove.length) await local.write(new Map([[total, usage]]), remove);
    const selected = keys.sort().reverse().slice(offset, offset + 100);
    const rows = await local.read(selected);
    return { versions: selected.map(key => rows.get(key) as Version), count: usage.count, used: usage.used, limit: room };
  });
}

export async function readVersion(local: Local, id: string, now: number, offset?: number) {
  if (!/^\d+-[a-f0-9-]{36}$/.test(id) || Number(id.split("-")[0]) + lifetime <= now) throw missing();
  const values = await local.read([index + id, body + id]);
  const info = values.get(index + id) as Version | undefined, saved = values.get(body + id);
  const bytes = saved instanceof Uint8Array ? new Blob([new Uint8Array(saved)]) : saved;
  if (info?.id !== id || !(bytes instanceof Blob) || bytes.size !== info.bytes) throw missing();
  const piece = offset === undefined ? bytes : bytes.slice(offset, offset + 49152);
  return { info, bytes: new Uint8Array(await piece.arrayBuffer()) };
}

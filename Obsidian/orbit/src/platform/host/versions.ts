import type { Version } from "../../contracts/guard.ts";
import { Refusal } from "../../kernel/index.ts";
import type { Local } from "./local.ts";

const index = "private/versions/", body = "private/bytes/", total = "private/version-room";
const lifetime = 30 * 86_400_000, room = 512 * 1024 * 1024;
const lock = <T>(work: () => Promise<T>) => navigator.locks.request("orbit:versions", work);
const missing = () => new Refusal("missing", { en: "This version is no longer on this device.", zh: "这台设备上已没有这个版本。" });

interface Usage { used: number; count: number; oldest: number; last?: number }
const jump = (usage: Usage, now: number) => Math.abs(now - (usage.last ?? usage.oldest)) > lifetime;

async function inventory(local: Local, now: number, list: boolean) {
  const stored = (await local.read([total])).get(total) as Usage | undefined;
  const usage: Usage = { ...stored ?? { used: 0, count: 0, oldest: now }, last: now };
  const put = new Map<string, unknown>([[total, usage]]), remove: string[] = [], versions: Version[] = [];
  const jumped = stored && jump(stored, now);
  if (list || jumped || usage.oldest + lifetime <= now) {
    usage.oldest = now;
    for (const [key, value] of await local.read(await local.keys(index))) {
      let info = value as Version, at = Date.parse(info.at);
      if (at > now || !Number.isFinite(at) || jumped && at + lifetime <= now) {
        at = now;
        info = { ...info, at: new Date(now).toISOString() };
        put.set(key, info);
      }
      if (at + lifetime <= now) {
        remove.push(key, body + info.id);
        usage.used -= info.bytes;
        usage.count--;
      } else {
        versions.push(info);
        usage.oldest = Math.min(usage.oldest, at);
      }
    }
  }
  return { usage, versions, put, remove };
}

export function versionCapacity(local: Local, now: number, limit: number) {
  return lock(async () => {
    const { usage } = await inventory(local, now, false);
    return { bytes: Math.max(0, Math.min(room, limit) - usage.used), slots: Math.max(0, 20_000 - usage.count) };
  });
}

export async function keepVersion(local: Local, path: string, previous: Uint8Array, reason: Version["reason"], now: number, limit = room): Promise<string> {
  const bytes = previous.byteLength, snapshot = bytes <= limit ? new Blob([new Uint8Array(previous)]) : null;
  try {
    return await lock(async () => {
      const { usage, put, remove } = await inventory(local, now, false);
      if (!snapshot || usage.used + bytes > limit || usage.count >= 20_000) throw new Refusal("full", {
        en: "There is no room for another 30-day copy. This file has not been replaced.",
        zh: "没有足够空间再保留一份 30 天的副本，这个文件尚未替换。",
      }, { path, needed: bytes, available: limit - usage.used });
      const id = now + "-" + crypto.randomUUID();
      const info: Version = { id, path, at: new Date(now).toISOString(), reason, bytes };
      usage.used += bytes;
      usage.count++;
      usage.oldest = Math.min(usage.oldest, now);
      await local.write(put.set(index + id, info).set(body + id, snapshot), remove);
      return id;
    });
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal("full", {
      en: "Orbit could not keep a copy on this device. Check free space and retry. The file was not replaced.",
      zh: "无法在这台设备上保留副本。请检查可用空间后重试，文件尚未替换。",
    }, { path, needed: bytes, cause: error instanceof Error ? error.name : "storage" });
  }
}

export function listVersions(local: Local, now: number, offset = 0) {
  return lock(async () => {
    const { usage, versions, put, remove } = await inventory(local, now, true);
    if (remove.length || put.size > 1) await local.write(put, remove);
    versions.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
    return { versions: versions.slice(offset, offset + 100), count: usage.count, used: usage.used, limit: room };
  });
}

export async function readVersion(local: Local, id: string, now: number, offset?: number) {
  if (!/^\d+-[a-f0-9-]{36}$/.test(id)) throw missing();
  const usage = (await local.read([total])).get(total) as Usage | undefined;
  if (usage && jump(usage, now)) await listVersions(local, now);
  const values = await local.read([index + id, body + id]);
  const info = values.get(index + id) as Version | undefined, saved = values.get(body + id);
  const bytes = saved instanceof Uint8Array ? new Blob([new Uint8Array(saved)]) : saved;
  if (info?.id !== id || Date.parse(info.at) + lifetime <= now || !(bytes instanceof Blob) || bytes.size !== info.bytes) throw missing();
  const piece = offset === undefined ? bytes : bytes.slice(offset, offset + 49152);
  return { info, bytes: new Uint8Array(await piece.arrayBuffer()) };
}

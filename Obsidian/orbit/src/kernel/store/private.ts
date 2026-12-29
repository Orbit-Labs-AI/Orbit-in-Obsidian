import type { Change } from "./act.ts";
import { writeWhole, type Disk, type Host } from "./host.ts";
import type { Health } from "./record.ts";
import { PRIVATE_FILE, Refusal } from "./schema.ts";

export const personal = new WeakSet<Change>();
export const MAX_PRIVATE_FILE_BYTES = 20_000_000;
export const SYNC_STANDARD_BYTES = 5_000_000;
export const PRIVATE_FILE_RETENTION_MS = 30 * 86_400_000;
const PRIVATE_FILE_REFRESH_MS = 25 * 86_400_000;
const PRIVATE_FILE_PATH = /^private\/files\/([0-9a-f]{64})\.bin$/;
const OWNED_PREFIX = "private/owned/";

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

function isDiskFull(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current && typeof current === "object"; depth++) {
    const info = current as { code?: unknown; name?: unknown; message?: unknown; cause?: unknown };
    if (info.code === "ENOSPC" || info.code === "EDQUOT" || info.name === "QuotaExceededError") return true;
    if (typeof info.message === "string" && /\b(?:ENOSPC|EDQUOT|QuotaExceededError)\b/.test(info.message)) return true;
    current = info.cause;
  }
  return false;
}

function writeFailure(error: unknown): Refusal {
  if (error instanceof Refusal) return error;
  if (isDiskFull(error)) return new Refusal("full", {
    en: "There is not enough storage space on this device to save this file. Free space and try again.",
    zh: "这台设备的存储空间不足，无法保存此文件。请腾出空间后重试。",
  });
  return new Refusal("failed", {
    en: "Orbit could not save this private file.",
    zh: "Orbit 无法保存此私密文件。",
  });
}

export function refers(value: unknown, hidden?: (id: string) => boolean): boolean {
  if (typeof value === "string") {
    if (/(?:orbit[\\/]private[\\/](?=\S)|\bprivate[\\/](?:files|log|conflicts)[\\/])/i.test(value)) return true;
    if (!hidden) return false;
    if (hidden(value) || hidden(value.slice(value.indexOf("/") + 1))) return true;
    for (const [id] of value.matchAll(/[a-zA-Z0-9_.:@-]+/g)) if (hidden(id)) return true;
    return false;
  }
  return !!value && typeof value === "object" && Object.entries(value).some(([key, item]) => refers(key, hidden) || refers(item, hidden));
}
export function separate(): never {
  throw new Refusal("private", {
    en: "Keep private and shared changes separate. Save one first, then make the other without private links.",
    zh: "请分开保存私密和共享内容。先保存一项，再去掉私密链接并保存另一项。",
  });
}

export const beforeSharing = {
  en: "Anyone you share this vault or its history with can see what it contains, including any copies of Orbit/private/. Check both before connecting a team.",
  zh: "共享仓库或其历史后，对方能看到其中的内容，包括 Orbit/private/ 的任何副本。连接团队前请检查仓库及其历史。",
};
const here = {
  en: "This vault is shared. Private work stays on this device only.",
  zh: "此仓库由团队共享。私密内容仅保存在这台设备上。",
};
const excluded = { en: "Private files are not shared.", zh: "私密文件不会共享。" };
const syncLimit = {
  en: "This file is larger than 5 MB. Obsidian Sync’s Standard plan does not carry files above 5 MB, so it may stay on this device.",
  zh: "此文件超过 5 MB。Obsidian Sync 标准版不同步超过 5 MB 的文件，因此它可能仅留在这台设备上。",
};
const damagedSays = {
  en: "A private file on this device is damaged and cannot be read.",
  zh: "这台设备上的一个私密文件已损坏，无法读取。",
};
export function privatePath(path: string): boolean { return /^(?:Orbit\/)?private(?:\/|$)/i.test(path.replaceAll("\\", "/")); }

export class PrivateFolder {
  readonly #host: Host;
  readonly owner: string | undefined;
  #told = false;
  readonly #damaged = new Map<string, "local" | "disk">();
  readonly #recent = new Map<string, number>();
  readonly #writing = new Set<string>();

  constructor(host: Host, owner: string | undefined) {
    this.#host = host;
    this.owner = owner;
  }

  get carried(): boolean {
    return this.owner === undefined && (this.#host.carrier?.kind !== "git" || this.#host.privacy?.includeInBackup === true);
  }

  get reach(): "this-device" | "my-devices" {
    return this.carried && this.#host.carrier?.kind !== "none" ? "my-devices" : "this-device";
  }

  carries(path: string, bytes: number) {
    if (privatePath(path) && !this.carried) return { yes: false as const, why: "private", says: excluded };
    return this.#host.carrier?.carries(path, bytes);
  }

  async destination(): Promise<Disk> {
    const { privacy, disk, local } = this.#host;
    if (this.owner === undefined) return disk;
    const sync = () => privacy?.sharedSync || this.#host.carrier?.kind === "obsidian-sync";
    if (!sync() && (this.#host.carrier?.kind === "git" || privacy?.git)) {
      if (!privacy?.git) throw new Refusal("private", {
        en: "Private work is not available in this Git team yet. Orbit cannot verify that Orbit/private/ is excluded.",
        zh: "此 Git 团队暂不支持私密内容。Orbit 无法确认已排除 Orbit/private/。",
      });
      const proof = await Promise.resolve().then(privacy.git).catch(() => "unknown");
      if (!sync()) {
        if (proof === "excluded") return disk;
        throw new Refusal("private", {
          en: "Orbit could not verify that Orbit/private/ is excluded from team Git and its history. Nothing private was written.",
          zh: "无法确认团队 Git 及其历史已排除 Orbit/private/。未写入私密内容。",
        });
      }
    }
    if (!this.#told) {
      if (!privacy?.tell) throw new Refusal("private", here);
      privacy.tell(here);
      this.#told = true;
    }
    return local;
  }

  async write(path: string, text: string): Promise<void> {
    if (!(path.startsWith("files/") || /^conflicts\/[a-zA-Z0-9_-]+\.json$/.test(path)) || path.split("/").some(p => !p || p === "." || p === ".." || /[\\:\0]/.test(p))) throw new Refusal("invalid", "invalid private file name");
    await writeWhole(await this.destination(), "private/" + path, text);
    if (this.carried) this.#host.carrier?.nudge();
  }

  async putBytes(bytes: Uint8Array): Promise<string> {
    if (!(bytes instanceof Uint8Array)) throw new Refusal("invalid", {
      en: "Expected file bytes.",
      zh: "需要文件字节数据。",
    });
    if (bytes.byteLength > MAX_PRIVATE_FILE_BYTES) throw new Refusal("too-large", {
      en: "This file is larger than 20 MB and cannot be attached.",
      zh: "此文件超过 20 MB，无法附加。",
    }, { bytes: bytes.byteLength, max: MAX_PRIVATE_FILE_BYTES });
    const copy = new Uint8Array(bytes);
    const name = await sha256Hex(copy);
    const rel = "private/files/" + name + ".bin";
    const dest = await this.destination();
    if (!dest.writeBytes) throw new Refusal("off", {
      en: "This device can’t keep private files yet.",
      zh: "这台设备暂时不能保存私密文件。",
    });
    this.#writing.add(name);
    try {
      const now = this.#host.clock.now();
      let valid = false;
      if (dest.readBytes) {
        try {
          const existing = await dest.readBytes(rel);
          if (existing && await sha256Hex(existing) === name) valid = true;
        } catch { valid = false; }
      }
      let needWrite = !valid;
      if (valid && dest.stat) {
        const info = await dest.stat(rel).catch(() => undefined);
        if (info && info.changed > 0 && now - info.changed > PRIVATE_FILE_REFRESH_MS) needWrite = true;
      }
      let wroteNew = false;
      if (needWrite) {
        try {
          await dest.writeBytes(rel, copy, now);
          wroteNew = !valid;
        } catch (error) { throw writeFailure(error); }
      }
      if (this.owner !== undefined && dest !== this.#host.local) {
        try { await writeWhole(this.#host.local, OWNED_PREFIX + name, this.owner); }
        catch (error) {
          if (wroteNew) await dest.remove(rel).catch(() => {});
          throw writeFailure(error);
        }
      }
      this.#damaged.delete(rel);
      this.#recent.set(name, now);
      if (copy.byteLength > SYNC_STANDARD_BYTES && this.reach === "my-devices" && this.#host.carrier?.kind !== "git") {
        this.#host.privacy?.tell?.(syncLimit);
      }
      if (this.carried) this.#host.carrier?.nudge();
      return name;
    } finally {
      this.#writing.delete(name);
    }
  }

  async #readChecked(disk: Disk, rel: string, name: string, source: "local" | "disk"): Promise<Uint8Array | undefined> {
    if (!disk.readBytes) return undefined;
    try {
      const raw = await disk.readBytes(rel);
      if (raw === undefined) return undefined;
      if (await sha256Hex(raw) === name) {
        this.#damaged.delete(rel);
        return new Uint8Array(raw);
      }
      this.#damaged.set(rel, source);
      return undefined;
    } catch {
      this.#damaged.set(rel, source);
      return undefined;
    }
  }

  async getBytes(name: string, ownedOnDisk?: (name: string) => Promise<boolean> | boolean): Promise<Uint8Array | undefined> {
    if (typeof name !== "string" || !PRIVATE_FILE.test(name)) return undefined;
    const rel = "private/files/" + name + ".bin";
    const here = await this.#readChecked(this.#host.local, rel, name, "local");
    if (here) return here;
    if (!this.#host.disk.readBytes) return undefined;
    if (this.owner !== undefined) {
      if (this.#host.disk.stat) {
        const info = await this.#host.disk.stat(rel).catch(() => ({ bytes: 1, changed: 0 }));
        if (!info) return undefined;
      }
      const owned = this.#recent.has(name) || (await this.#host.local.read(OWNED_PREFIX + name)) !== undefined || Boolean(await ownedOnDisk?.(name));
      if (!owned) return undefined;
    }
    return this.#readChecked(this.#host.disk, rel, name, "disk");
  }

  async damagedFiles(): Promise<Health["aside"]> {
    const out: Health["aside"][number][] = [];
    for (const [rel, source] of [...this.#damaged]) {
      const match = PRIVATE_FILE_PATH.exec(rel);
      if (!match) { this.#damaged.delete(rel); continue; }
      const name = match[1]!, disk = source === "local" ? this.#host.local : this.#host.disk;
      let broken = false;
      try {
        const raw = disk.readBytes ? await disk.readBytes(rel) : undefined;
        if (raw === undefined || await sha256Hex(raw) === name) {
          this.#damaged.delete(rel);
          continue;
        }
        broken = true;
      } catch { broken = true; }
      if (broken) out.push({ path: rel, why: "altered", says: damagedSays });
    }
    return out;
  }

  async heldFiles(): Promise<Health["held"]> {
    if (!this.carried || !this.#host.carrier) return [];
    const names = await this.#host.disk.list("private/files");
    const out: Health["held"][number][] = [];
    for (const rel of names) {
      const match = PRIVATE_FILE_PATH.exec(rel);
      if (!match) continue;
      const name = match[1]!;
      const info = this.#host.disk.stat ? await this.#host.disk.stat(rel).catch(() => undefined) : undefined;
      if (!info) continue;
      if (this.#host.carrier.arrived({ path: rel, bytes: info.bytes, sum: name }) === "yes") continue;
      const can = this.carries(rel, info.bytes);
      if (can?.yes === false) out.push({ path: rel, why: can.why, says: can.says });
    }
    return out;
  }

  async hasExpiredFiles(now: number): Promise<boolean> {
    const cutoff = now - PRIVATE_FILE_RETENTION_MS;
    for (const disk of [this.#host.local, this.#host.disk]) {
      if (!disk.stat) continue;
      const names = await disk.list("private/files");
      for (const rel of names) {
        if (!PRIVATE_FILE_PATH.test(rel)) continue;
        const info = await disk.stat(rel).catch(() => undefined);
        if (info && info.changed > 0 && info.changed <= cutoff) return true;
      }
    }
    return false;
  }

  async sweepFiles(keep: ReadonlySet<string>, ownedExpired: ReadonlySet<string>, now: number, foreignPrivateLogs = false): Promise<number> {
    const cutoff = now - PRIVATE_FILE_RETENTION_MS;
    let removed = 0;
    const isExpired = async (disk: Disk, rel: string, name: string): Promise<boolean> => {
      if (keep.has(name) || this.#writing.has(name)) return false;
      const recent = this.#recent.get(name);
      if (recent !== undefined && recent > cutoff) return false;
      if (!disk.stat) return false;
      const info = await disk.stat(rel).catch(() => undefined);
      return !!info && info.changed > 0 && info.changed <= cutoff;
    };
    const stillFree = (name: string) => !this.#writing.has(name) && !((this.#recent.get(name) ?? -Infinity) > cutoff);
    const safeRemove = async (disk: Disk, rel: string): Promise<boolean> => {
      try { await disk.remove(rel); return true; }
      catch (error) {
        if (disk.stat && !await disk.stat(rel).catch(() => undefined)) return true;
        throw error;
      }
    };

    for (const rel of await this.#host.local.list("private/files")) {
      const match = PRIVATE_FILE_PATH.exec(rel);
      if (!match) continue;
      const name = match[1]!;
      if (!await isExpired(this.#host.local, rel, name) || !stillFree(name)) continue;
      await safeRemove(this.#host.local, rel);
      this.#damaged.delete(rel);
      this.#recent.delete(name);
      removed++;
    }

    for (const rel of await this.#host.disk.list("private/files")) {
      const match = PRIVATE_FILE_PATH.exec(rel);
      if (!match) continue;
      const name = match[1]!;
      if (!await isExpired(this.#host.disk, rel, name) || !stillFree(name)) continue;
      if (this.owner !== undefined) {
        const marker = (await this.#host.local.read(OWNED_PREFIX + name)) !== undefined;
        if (!marker && !ownedExpired.has(name)) continue;
        if (!stillFree(name)) continue;
        if (marker) await this.#host.local.remove(OWNED_PREFIX + name).catch(() => {});
        if (foreignPrivateLogs) {
          this.#recent.delete(name);
          continue;
        }
      }
      if (!stillFree(name)) continue;
      await safeRemove(this.#host.disk, rel);
      this.#damaged.delete(rel);
      this.#recent.delete(name);
      removed++;
    }

    return removed;
  }
}

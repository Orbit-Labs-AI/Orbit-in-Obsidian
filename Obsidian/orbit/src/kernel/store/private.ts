import { isPrivateVaultPath, legacyPrivateFolder, mentionsPrivateFolder, privateFolder } from "../../shared/orbit-root.ts";
import type { Change } from "./act.ts";
import { decoded, writeWhole, type Disk, type Host } from "./host.ts";
import type { Health } from "./record.ts";
import { PRIVATE_FILE, Refusal, type Words } from "./schema.ts";

export const personal = new WeakSet<Change>();
const DAY = 86_400_000;
export const MAX_PRIVATE_FILE_BYTES = 20_000_000, SYNC_STANDARD_BYTES = 5_000_000, PRIVATE_FILE_RETENTION_MS = 30 * DAY;
const FILE_PATH = /^private\/files\/([0-9a-f]{64})\.bin$/, OWNED = "private/owned/";
interface StoredFile { readonly disk: Disk; readonly rel: string; readonly name: string }
interface Age { readonly since: number; readonly checked?: number }
export const privateFileHash = (path: string) => FILE_PATH.exec(path)?.[1];

export interface FileRemoval { readonly at: number; readonly trash: boolean }
interface Sweep {
  readonly keep: ReadonlySet<string>;
  readonly dropped: ReadonlyMap<string, FileRemoval>;
  readonly foreign: boolean;
  readonly current: () => boolean;
}

export const sha256Hex = async (bytes: Uint8Array): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)), b => b.toString(16).padStart(2, "0")).join("");

function isDiskFull(error: unknown): boolean {
  for (let i = 0, cur: unknown = error; i < 6 && cur && typeof cur === "object"; i++) {
    const info = cur as { code?: unknown; name?: unknown; message?: unknown; cause?: unknown };
    if (info.code === "ENOSPC" || info.code === "EDQUOT" || info.name === "QuotaExceededError") return true;
    if (typeof info.message === "string" && /\b(?:ENOSPC|EDQUOT|QuotaExceededError)\b/.test(info.message)) return true;
    cur = info.cause;
  }
  return false;
}

const writeFailure = (error: unknown): Refusal => error instanceof Refusal ? error : isDiskFull(error)
  ? new Refusal("full", { en: "There is not enough storage space on this device to save this file. Free space and try again.", zh: "这台设备的存储空间不足，无法保存这个文件。请腾出空间后重试。" })
  : new Refusal("failed", { en: "Orbit could not save this private file.", zh: "Orbit 无法保存这个私密文件。" });

export function refers(value: unknown, hidden?: (id: string) => boolean): boolean {
  if (typeof value === "string") {
    if (mentionsPrivateFolder(value) || /\bprivate[\\/](?:files|log|conflicts)[\\/]/i.test(value)) return true;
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
  en: `Anyone you share this vault or its history with can see what it contains, including any copies of ${privateFolder} or ${legacyPrivateFolder}. Check both before connecting a team.`,
  zh: `共享仓库或其历史后，对方能看到其中的内容，包括 ${privateFolder} 和 ${legacyPrivateFolder} 的任何副本。连接团队前请检查仓库及其历史。`,
};
const here = { en: "This vault is shared. Private work stays on this device only.", zh: "这个仓库由团队共享。私密内容仅保存在这台设备上。" };
const excluded = { en: "Private files are not shared.", zh: "私密文件不会共享。" };
const syncLimit = { en: "This file is larger than 5 MB. Obsidian Sync’s Standard plan does not carry files above 5 MB, so it may stay on this device.", zh: "这个文件超过 5 MB。Obsidian Sync 标准版不同步超过 5 MB 的文件，因此它可能仅留在这台设备上。" };
const damagedSays = { en: "A private file on this device is damaged and cannot be read.", zh: "这台设备上的一个私密文件已损坏，无法读取。" };
function gitPrivateRefusal(proof: string): Words {
  if (proof === "missing") return {
    en: `Git on this computer does not exclude ${privateFolder} and ${legacyPrivateFolder}, and Orbit could not add the rules. Nothing private was written. Check whether .git/info/exclude can be changed and whether a .gitignore rule brings these folders back.`,
    zh: `这台电脑上的 Git 尚未排除 ${privateFolder} 和 ${legacyPrivateFolder}，Orbit 也未能自动添加规则。未写入私密内容。请检查 .git/info/exclude 是否可以修改，以及 .gitignore 中是否有规则重新包含了这些文件夹。`,
  };
  if (proof === "tracked") return {
    en: `Private files in ${privateFolder} or ${legacyPrivateFolder} are already in team Git. Nothing private was written. A maintainer has to remove them from Git first.`,
    zh: `${privateFolder} 或 ${legacyPrivateFolder} 中已有私密文件在团队 Git 里。未写入私密内容。维护者需要先将它们从 Git 中移除。`,
  };
  if (proof === "history") return {
    en: `Private files in ${privateFolder} or ${legacyPrivateFolder} were once in the history of team Git, or this computer has only part of that history. Nothing private was written. If the history is incomplete, fetch all of it first; otherwise a maintainer has to remove the files from the history.`,
    zh: `${privateFolder} 或 ${legacyPrivateFolder} 中的私密文件曾进入团队 Git 历史，或这台电脑只有部分历史。未写入私密内容。如果历史不完整，请先拉取完整历史；否则需由维护者将这些文件从历史中移除。`,
  };
  return {
    en: `Orbit could not verify that ${privateFolder} and ${legacyPrivateFolder} are excluded from team Git and its history. Nothing private was written. Check the Git backups page.`,
    zh: `无法确认团队 Git 及其历史已排除 ${privateFolder} 和 ${legacyPrivateFolder}。未写入私密内容。请查看“Git 备份”页。`,
  };
}
export function privatePath(path: string): boolean { return isPrivateVaultPath(path) || /^private(?:[\\/]|$)/i.test(path); }

export class PrivateFolder {
  readonly #host: Host;
  readonly owner: string | undefined;
  #told = false;
  readonly #damaged = new Map<string, "local" | "disk">();
  readonly #busy = new Map<string, Promise<void>>();

  constructor(host: Host, owner: string | undefined) { this.#host = host; this.owner = owner; }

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
    if (!sync() && (this.#host.carrier?.kind === "git" || privacy?.git || privacy?.ensureGit)) {
      const verify = privacy?.ensureGit ?? privacy?.git;
      if (!verify) throw new Refusal("private", {
        en: `Private work is not available in this Git team yet. Orbit cannot verify that ${privateFolder} and ${legacyPrivateFolder} are excluded.`,
        zh: `这个 Git 团队暂不支持私密内容。Orbit 无法确认已排除 ${privateFolder} 和 ${legacyPrivateFolder}。`,
      });
      const proof = await Promise.resolve().then(verify).catch(() => "unknown");
      if (!sync()) {
        if (proof === "excluded") return disk;
        throw new Refusal("private", gitPrivateRefusal(proof));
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

  #retentionPath(disk: Disk, name: string): string {
    return "private/retention/" + (disk === this.#host.local ? "local/" : "vault/") + name;
  }

  async #exclusive<T>(name: string, run: () => Promise<T>): Promise<T> {
    const previous = this.#busy.get(name), { promise, resolve } = Promise.withResolvers<void>();
    this.#busy.set(name, promise);
    if (previous) await previous;
    try { return await run(); }
    finally {
      if (this.#busy.get(name) === promise) this.#busy.delete(name);
      resolve();
    }
  }

  async putBytes(bytes: Uint8Array): Promise<string> {
    if (!(bytes instanceof Uint8Array)) throw new Refusal("invalid", { en: "Expected file bytes.", zh: "需要文件字节数据。" });
    if (bytes.byteLength > MAX_PRIVATE_FILE_BYTES) throw new Refusal("too-large", { en: "This file is larger than 20 MB and cannot be attached.", zh: "这个文件超过 20 MB，无法附加。" }, { bytes: bytes.byteLength, max: MAX_PRIVATE_FILE_BYTES });
    const copy = new Uint8Array(bytes), name = await sha256Hex(copy), rel = "private/files/" + name + ".bin", dest = await this.destination();
    const write = dest.writeBytes?.bind(dest);
    if (!write || !dest.readBytes) throw new Refusal("off", { en: "This device cannot save private files yet.", zh: "这台设备暂时无法保存私密文件。" });
    return this.#exclusive(name, async () => {
      const now = this.#host.clock.now();
      try {
        const existing = await dest.readBytes!(rel);
        if (!existing || await sha256Hex(existing) !== name) await write(rel, copy, now);
        await writeWhole(this.#host.local, this.#retentionPath(dest, name), JSON.stringify({ since: now }));
        if (this.owner !== undefined && dest !== this.#host.local) await writeWhole(this.#host.local, OWNED + name, this.owner);
      } catch (error) { throw writeFailure(error); }
      this.#damaged.delete(rel);
      if (copy.byteLength > SYNC_STANDARD_BYTES && this.reach === "my-devices" && this.#host.carrier?.kind !== "git") this.#host.privacy?.tell?.(syncLimit);
      if (this.carried) this.#host.carrier?.nudge();
      return name;
    });
  }

  async #readChecked(disk: Disk, rel: string, name: string, source: "local" | "disk"): Promise<Uint8Array | undefined> {
    if (!disk.readBytes) return undefined;
    try {
      const raw = await disk.readBytes(rel);
      if (raw === undefined) return undefined;
      if (await sha256Hex(raw) === name) { this.#damaged.delete(rel); return new Uint8Array(raw); }
    } catch {}
    this.#damaged.set(rel, source);
    return undefined;
  }

  async getBytes(name: string, ownedOnDisk?: (name: string) => Promise<boolean> | boolean): Promise<Uint8Array | undefined> {
    if (typeof name !== "string" || !PRIVATE_FILE.test(name)) return undefined;
    const rel = "private/files/" + name + ".bin";
    const here = await this.#readChecked(this.#host.local, rel, name, "local");
    if (here || !this.#host.disk.readBytes) return here;
    if (this.owner !== undefined) {
      if (this.#host.disk.stat && !await this.#host.disk.stat(rel).catch(() => ({ bytes: 1, changed: 0 }))) return undefined;
      if (await this.#host.local.read(OWNED + name) === undefined && !await ownedOnDisk?.(name)) return undefined;
    }
    return this.#readChecked(this.#host.disk, rel, name, "disk");
  }

  async damagedFiles(): Promise<Health["aside"]> {
    const out: Health["aside"][number][] = [];
    for (const [rel, source] of [...this.#damaged]) {
      const name = privateFileHash(rel), disk = source === "local" ? this.#host.local : this.#host.disk;
      if (!name) { this.#damaged.delete(rel); continue; }
      try {
        const raw = disk.readBytes ? await disk.readBytes(rel) : undefined;
        if (raw === undefined || await sha256Hex(raw) === name) { this.#damaged.delete(rel); continue; }
      } catch {}
      out.push({ path: rel, why: "altered", says: damagedSays });
    }
    return out;
  }

  async heldFiles(): Promise<Health["held"]> {
    if (!this.carried || !this.#host.carrier) return [];
    const out: Health["held"][number][] = [];
    for (const rel of await this.#host.disk.list("private/files")) {
      const name = privateFileHash(rel), info = name && this.#host.disk.stat ? await this.#host.disk.stat(rel).catch(() => undefined) : undefined;
      if (!name || !info || this.#host.carrier.arrived({ path: rel, bytes: info.bytes, sum: name }) === "yes") continue;
      const can = this.carries(rel, info.bytes);
      if (can?.yes === false) out.push({ path: rel, why: can.why, says: can.says });
    }
    return out;
  }

  async candidates(): Promise<StoredFile[]> {
    const files: StoredFile[] = [];
    const nearExpiry = this.#host.clock.now() - PRIVATE_FILE_RETENTION_MS + DAY;
    for (const disk of [this.#host.local, this.#host.disk]) if (disk.stat) {
      for (const rel of await disk.list("private/files")) {
        const name = privateFileHash(rel);
        if (!name) continue;
        const age: Age | null = decoded(await this.#host.local.read(this.#retentionPath(disk, name)));
        if (age && age.since > nearExpiry) continue;
        files.push({ disk, rel, name });
      }
    }
    return files;
  }

  async sweepFiles(files: readonly StoredFile[], { keep, dropped, foreign, current }: Sweep): Promise<void> {
    const { local } = this.#host, now = this.#host.clock.now(), cutoff = now - PRIVATE_FILE_RETENTION_MS;
    for (const { disk, rel, name } of files) {
      if (!current()) return;
      await this.#exclusive(name, async () => {
        if (!current()) return;
        const path = this.#retentionPath(disk, name);
        const raw = await local.read(path);
        if (keep.has(name)) {
          if (raw !== undefined) await local.remove(path);
          return;
        }
        const drop = dropped.get(name), onTeamDisk = disk !== local && this.owner !== undefined;
        const owned = onTeamDisk && await local.read(OWNED + name) !== undefined;
        if (onTeamDisk && !owned && !drop) return;
        const info = await disk.stat!(rel);
        if (!info || !Number.isFinite(info.changed)) return;
        const age: Age | null = decoded(raw);
        if (raw !== undefined && (!age || !Number.isFinite(age.since))) return;
        if (!age && !drop) {
          await writeWhole(local, path, JSON.stringify({ since: now }));
          return;
        }
        const since = Math.max(info.changed, age?.since ?? 0, drop?.at ?? 0);
        const preserveOtherOwner = onTeamDisk && foreign;
        if (drop?.trash && !preserveOtherOwner) {
          const due = since + PRIVATE_FILE_RETENTION_MS;
          if (now < due - DAY) return;
          const checked = age?.checked;
          if (checked === undefined || !Number.isFinite(checked) || checked < due - DAY || checked > now || checked <= cutoff) {
            await writeWhole(local, path, JSON.stringify({ since, checked: now }));
            return;
          }
          if (checked >= due && now - checked < DAY) return;
        }
        if (since > cutoff || !current()) return;
        if (!preserveOtherOwner) {
          try { await disk.remove(rel); }
          catch (error) { if (await disk.stat!(rel)) throw error; }
          this.#damaged.delete(rel);
        }
        if (owned) await local.remove(OWNED + name);
        if (raw !== undefined) await local.remove(path);
      });
    }
  }

  async eraseFiles(hashes: readonly string[]): Promise<number> {
    const unique = [...new Set(hashes)].filter(name => typeof name === "string" && PRIVATE_FILE.test(name));
    let removed = 0;
    const disks = this.#host.local === this.#host.disk ? [this.#host.local] : [this.#host.local, this.#host.disk];
    for (const name of unique) {
      await this.#exclusive(name, async () => {
        const rel = "private/files/" + name + ".bin";
        let dropped = false;
        for (const disk of disks) {
          const exists = disk.stat
            ? await disk.stat(rel).catch(() => undefined) !== undefined
            : disk.readBytes
              ? await disk.readBytes(rel).catch(() => undefined) !== undefined
              : await disk.read(rel).catch(() => undefined) !== undefined;
          if (exists) {
            try { await disk.remove(rel); dropped = true; }
            catch (error) {
              const still = disk.stat ? await disk.stat(rel).catch(() => undefined) !== undefined : false;
              if (still) throw error;
            }
            this.#damaged.delete(rel);
          }
          const ret = this.#retentionPath(disk, name);
          if (await this.#host.local.read(ret) !== undefined) await this.#host.local.remove(ret);
          if (disk !== this.#host.local && await this.#host.local.read(OWNED + name) !== undefined) {
            await this.#host.local.remove(OWNED + name);
          }
        }
        if (dropped) removed++;
      });
    }
    return removed;
  }
}

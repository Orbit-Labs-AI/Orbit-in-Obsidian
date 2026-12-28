import type { Change } from "./act.ts";
import { writeWhole, type Disk, type Host } from "./host.ts";
import { Refusal } from "./schema.ts";

export const personal = new WeakSet<Change>();

export function refers(value: unknown, hidden?: (id: string) => boolean): boolean {
  if (typeof value === "string") {
    if (/orbit[\\/]private[\\/]/i.test(value)) return true;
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
  en: "Your team shares this vault through Obsidian Sync. Private work stays on this device only.",
  zh: "团队通过 Obsidian Sync 共享此仓库。私密内容仅保存在这台设备上。",
};
const excluded = { en: "Private files are not shared.", zh: "私密文件不会共享。" };
export function privatePath(path: string): boolean { return /^(?:Orbit\/)?private(?:\/|$)/i.test(path.replaceAll("\\", "/")); }

export class PrivateFolder {
  readonly disk: Disk;
  readonly carried: boolean;
  readonly #host: Host;
  readonly owner: string | undefined;
  readonly #local: boolean;
  #told = false;

  constructor(host: Host, owner: string | undefined) {
    const team = owner !== undefined;
    this.#host = host;
    this.owner = owner;
    this.#local = team && (host.privacy?.sharedSync === true || host.carrier?.kind === "obsidian-sync");
    this.disk = this.#local ? host.local : host.disk;
    this.carried = !team && (host.carrier?.kind !== "git" || host.privacy?.includeInBackup === true);
  }

  carries(path: string, bytes: number) {
    if (privatePath(path) && !this.carried) return { yes: false as const, why: "private", says: excluded };
    return this.#host.carrier?.carries(path, bytes);
  }

  async check(): Promise<void> {
    const { privacy, carrier } = this.#host;
    if (this.owner === undefined) return;
    if (this.#local) {
      if (!this.#told) {
        if (!privacy?.tell) throw new Refusal("private", here);
        privacy.tell(here);
        this.#told = true;
      }
    } else if (carrier?.kind !== "none" || privacy?.git) {
      const proof = await Promise.resolve().then(() => privacy?.git?.()).catch(() => "unknown");
      if (proof !== "excluded") throw new Refusal("private", {
        en: "Before saving, exclude Orbit/private/ from team Git and verify that neither the index nor history contains it.",
        zh: "保存前，请让团队 Git 忽略 Orbit/private/，并确认索引和历史中都没有该目录。",
      });
    }
  }

  async write(path: string, text: string): Promise<void> {
    if (!(path.startsWith("files/") || /^conflicts\/[a-zA-Z0-9_-]+\.json$/.test(path)) || path.split("/").some(p => !p || p === "." || p === ".." || /[\\:\0]/.test(p))) throw new Refusal("invalid", "invalid private file name");
    await this.check();
    await writeWhole(this.disk, "private/" + path, text);
    if (this.carried) this.#host.carrier?.nudge();
  }
}

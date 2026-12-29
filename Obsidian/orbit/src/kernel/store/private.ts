import type { Change } from "./act.ts";
import { writeWhole, type Disk, type Host } from "./host.ts";
import { Refusal } from "./schema.ts";

export const personal = new WeakSet<Change>();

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
export function privatePath(path: string): boolean { return /^(?:Orbit\/)?private(?:\/|$)/i.test(path.replaceAll("\\", "/")); }

export class PrivateFolder {
  readonly #host: Host;
  readonly owner: string | undefined;
  #told = false;

  constructor(host: Host, owner: string | undefined) {
    this.#host = host;
    this.owner = owner;
  }

  get carried(): boolean {
    return this.owner === undefined && (this.#host.carrier?.kind !== "git" || this.#host.privacy?.includeInBackup === true);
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
}

import type { HotkeysMap, Kept, TransferSupport } from "../../contracts/transfer.ts";
import { Refusal, type Stay } from "../../kernel/index.ts";
import { LEGACY_COMMAND_MAP, translateHotkeys } from "./commands.ts";
import { RETIRED_V001_PLUGIN_IDS } from "../../shared/install-preflight.ts";
import { isLegacyPluginId } from "./plugins.ts";
import { readSources } from "./surface.ts";

export interface Device {
  config: string;
  desktop: boolean;
  support: TransferSupport;
  installed(): string[];
  live(): string[];
  unsupported(): boolean;
  oldSyncActive?(): boolean;
  commands?(): readonly string[];
  prepare?(): Promise<void>;
  busy(): string;
  current(): boolean;
  read(path: string): Promise<string | null>;
  wait?(ms: number): Promise<void>;
  exists(path: string): Promise<boolean>;
  local(matches: (key: string) => boolean): Record<string, string | null>;
  saved(): Promise<Kept | undefined>;
  save(value: Kept): Promise<void>;
  replace(path: string, before: string, after: string, check: () => void): Promise<void>;
  refreshKeys(): Promise<void>;
  reload(): void;
}

const git = "obsidian-git";
const legacy = (id: string) => isLegacyPluginId(id) || id === git;
const changed = () => new Refusal("changed", { zh: "插件列表已修改，请重新加载 Obsidian。", en: "The plugin list has changed. Reload Obsidian." });
function parseList(raw: string | null): string[] {
  const value: unknown = raw && JSON.parse(raw);
  if (!Array.isArray(value) || !value.every(id => typeof id === "string" && id.length)) throw changed();
  return value;
}

const READ_AGAIN_MS = [100, 250, 500, 1000];

export class Switch {
  readonly device: Device;
  readonly path: string;
  readonly hotkeys: string;
  #switching = false;
  constructor(device: Device) {
    this.device = device;
    this.path = device.config + "/community-plugins.json";
    this.hotkeys = device.config + "/hotkeys.json";
  }

  installed() { return this.device.installed().filter(isLegacyPluginId); }
  owns(id: string) { return this.installed().includes(id); }
  async #listed(): Promise<{ ids: string[] } | { error: unknown }> {
    try {
      return { ids: parseList(await this.device.read(this.path)) };
    } catch (error) {
      return { error };
    }
  }

  async sleep(awake = false) {
    if (!this.installed().length) return false;
    let listed = await this.#listed();
    for (const delay of awake ? [] : READ_AGAIN_MS) {
      if ("ids" in listed) break;
      await this.device.wait?.(delay);
      listed = await this.#listed();
    }
    if ("error" in listed) {
      console.error(listed.error);
      return !awake;
    }
    return [...listed.ids, ...this.device.live()].some(id => this.owns(id));
  }

  async prepare() {
    await this.device.prepare?.();
  }

  async inspect() {
    return { installed: this.installed(), carrierRunning: !!this.device.support.carrierRunning?.() };
  }

  async unsupported() {
    return this.device.unsupported() || this.installed().some(id => RETIRED_V001_PLUGIN_IDS.has(id))
      || await this.device.exists("Orbit/store-v1.json") || await this.device.exists(".orbit-personal-v1");
  }

  check() {
    const d = this.device, proof = d.support;
    if (!d.current()) throw changed();
    if (!d.desktop) throw new Refusal("desktop", { zh: "请在电脑上切换插件。", en: "Switch plugins on a computer." });
    const busy = d.busy();
    if (busy) {
      const sync = busy === "Orbit Sync" || busy === "orbit-sync";
      throw new Refusal("busy", {
        zh: busy + " 尚未保存或同步完毕，请稍后重试。" + (sync ? "如果一直如此，请在“设置 → 第三方插件”中关闭 Orbit Sync，再点“刷新”。" : ""),
        en: busy + " has not finished saving or syncing. Try again shortly." + (sync ? " If it stays like this, turn off Orbit Sync under Settings → Community plugins, then press Refresh." : ""),
      });
    }
    if (!proof.carrierReady?.()) throw new Refusal("preview", proof.carrierProblem?.() ?? (proof.carrierRunning?.() ? {
      zh: "同步正在运行，但还不能由新版接管。", en: "Sync is running but is not ready for the switch.",
    } : { zh: "尚未确认需要的同步服务正在运行。", en: "The required sync service is not confirmed running." }));
    if (!proof.recordsReady?.()) {
      const missing = proof.missingReader?.();
      throw new Refusal("preview", missing ? {
        zh: "这个版本还不能导入“" + missing.zh + "”。", en: "This build cannot yet import “" + missing.en + "”.",
      } : { zh: "旧记录导入尚未就绪。", en: "Import of earlier records is not ready." });
    }
    if (!proof.allSent?.()) throw new Refusal("pending", { zh: "请等所有修改都同步后再切换。", en: "Wait until all changes have been sent." });
    if (!proof.listIsLocal?.()) throw new Refusal("shared", { zh: "请先停止在设备间同步插件列表。", en: "Stop sharing the active plugin list between devices first." });
  }

  async verify() {
    this.check();
    const turn = await this.device.support.turn?.();
    if (turn?.is === "after") {
      const names = turn.maintainers.join(", ");
      throw new Refusal("turn", {
        zh: names ? "请先由维护者（" + names + "）完成切换。" : "请先由团队维护者完成切换。",
        en: names ? "A maintainer (" + names + ") needs to switch first." : "A team maintainer needs to switch first.",
      });
    }
    const unread = await this.device.support.unread?.();
    if (unread && unread.length > 0) {
      throw new Refusal("unread", {
        zh: "当前版本尚不能读取：" + unread.map(one => one.zh).join("、") + "。",
        en: "This build cannot read yet: " + unread.map(one => one.en).join(", ") + ".",
      });
    }
  }

  async shortcuts() {
    const raw = await this.device.read(this.hotkeys);
    const map: HotkeysMap = JSON.parse(raw ?? "{}");
    if (!map || Array.isArray(map) || typeof map !== "object" || Object.values(map).some(keys => !Array.isArray(keys))) {
      throw new Refusal("hotkeys", { zh: "无法读取快捷键设置。", en: "Could not read the hotkey settings." });
    }
    return { raw, map };
  }

  async previousGuide(person: string) {
    const old = (await this.device.saved())?.localGuide;
    return old?.person === person ? old.path : undefined;
  }

  async awake(stay?: Stay, pendingIdentity = false) {
    if (pendingIdentity) return;
    const d = this.device, ids = this.installed();
    if (!ids.length || !d.desktop || !d.current()) return;
    const kept = await d.saved() ?? {};
    const known = d.commands?.();
    const available = known ? new Set(known) : undefined;
    const readyPending = Boolean(
      kept.pendingKeys?.length && available && kept.pendingKeys.some(oldId => {
        const target = LEGACY_COMMAND_MAP.get(oldId)?.newFullId;
        return target ? available.has(target) : false;
      }),
    );
    if (kept.sources && !readyPending) return;
    const old = kept.sources ? { sources: kept.sources, takeSettings: undefined } : await readSources(d, ids);
    const { raw, map } = await this.shortcuts();
    const { next, record, untranslatable } = translateHotkeys(map, available);
    const pendingKeys = untranslatable.filter(item => item.fate === "unavailable").map(item => item.oldFullId);
    if (!d.current() || await this.sleep()) throw changed();
    if (raw && Object.keys(record).length) {
      await d.replace(this.hotkeys, raw, JSON.stringify(next, null, 2), () => {
        if (!d.current() || d.live().some(id => this.owns(id))) throw changed();
      });
      await d.refreshKeys();
    }
    const localGuide = stay && await old.takeSettings?.(stay);
    const saved: Kept = { ...kept, sources: old.sources, ...localGuide && { localGuide } };
    if (pendingKeys.length) saved.pendingKeys = pendingKeys;
    else delete saved.pendingKeys;
    await d.save(saved);
  }

  async take() {
    if (this.#switching) throw changed();
    this.#switching = true;
    try {
      const d = this.device;
      for (let attempt = 0; ; attempt++) {
        await this.prepare();
        const raw = await d.read(this.path), list = parseList(raw);
        await this.verify();
        if (!list.some(id => this.owns(id)) || !list.includes("orbit")) throw changed();
        if (await this.unsupported()) throw new Refusal("unsupported", { zh: "不支持旧版 0.0.1。", en: "Version 0.0.1 is not supported." });
        await this.shortcuts();
        const next = list.filter(id => !legacy(id));
        try {
          await d.replace(this.path, raw!, JSON.stringify(next, null, 2), () => this.check());
          break;
        } catch (error) {
          if (!(error instanceof Refusal) || error.code !== "destination-changed") throw error;
          if (attempt > 0) throw new Refusal("plugin-list-changed", {
            zh: "插件列表刚刚有变化，请再按一次。", en: "The plugin list has just changed. Press once more.",
          });
          await d.wait?.(300);
        }
      }
      d.reload();
    } catch (error) {
      this.#switching = false;
      throw error;
    }
  }
}

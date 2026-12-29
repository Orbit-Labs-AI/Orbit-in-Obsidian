import type { HotkeysMap, Kept, TransferSupport } from "../../contracts/transfer.ts";
import { Refusal } from "../../kernel/index.ts";
import { restoreHotkeys, translateHotkeys } from "./commands.ts";
import { isLegacyPluginId, RETIRED_V001_PLUGIN_IDS } from "./plugins.ts";
import { readSources } from "./surface.ts";

export interface Device {
  config: string;
  desktop: boolean;
  support: TransferSupport;
  installed(): string[];
  live(): string[];
  unsupported(): boolean;
  busy(): string;
  current(): boolean;
  read(path: string): Promise<string | null>;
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
const changed = () => new Refusal("changed", { zh: "插件列表已变化，请重新加载 Obsidian。", en: "The plugin list changed. Reload Obsidian." });
function parseList(raw: string | null): string[] {
  const value: unknown = raw && JSON.parse(raw);
  if (!Array.isArray(value) || !value.every(id => typeof id === "string" && id.length)) throw changed();
  return value;
}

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
  owns(id: string) { return isLegacyPluginId(id) || (id === git && this.installed().length > 0); }
  async sleep() {
    try {
      const raw = await this.device.read(this.path);
      const ids = raw === null && !this.installed().length ? [] : parseList(raw);
      return [...ids, ...this.device.live()].some(id => this.owns(id));
    } catch (error) {
      console.error(error);
      return true;
    }
  }

  async inspect() {
    return { installed: this.installed(), carrierRunning: !!this.device.support.carrierRunning?.() };
  }

  async unsupported() {
    return this.device.unsupported() || this.installed().some(id => RETIRED_V001_PLUGIN_IDS.has(id))
      || await this.device.exists("Orbit/store-v1.json") || await this.device.exists(".orbit-personal-v1");
  }

  check(taking: boolean) {
    const d = this.device, proof = d.support;
    if (!d.current()) throw changed();
    if (!d.desktop) throw new Refusal("desktop", { zh: "请在电脑上切换插件。", en: "Switch plugins on a computer." });
    const busy = d.busy();
    if (busy) throw new Refusal("busy", { zh: busy + " 尚未保存或同步完毕，请稍后重试。", en: busy + " has not finished saving or syncing. Try again shortly." });
    if (!taking) return;
    if (!proof.carrierReady?.() || !proof.recordsReady?.()) throw new Refusal("preview", {
      zh: "新版同步和旧记录导入尚未全部就绪。旧版将继续运行。", en: "Sync and record import are not both ready. The old plugins will keep running.",
    });
    if (!proof.allSent?.()) throw new Refusal("pending", { zh: "请等所有修改都同步后再切换。", en: "Wait until all changes have been sent." });
    if (!proof.listIsLocal?.()) throw new Refusal("shared", { zh: "请先停止在设备间同步插件列表。", en: "Stop sharing the active plugin list between devices first." });
  }

  async shortcuts() {
    const raw = await this.device.read(this.hotkeys);
    const map: HotkeysMap = JSON.parse(raw ?? "{}");
    if (!map || Array.isArray(map) || typeof map !== "object" || Object.values(map).some(keys => !Array.isArray(keys))) {
      throw new Refusal("hotkeys", { zh: "无法读取快捷键设置。", en: "Could not read the hotkey settings." });
    }
    return { raw, map };
  }

  async awake() {
    const d = this.device, ids = this.installed();
    if (!ids.length) return;
    const kept = await d.saved() ?? {};
    if (kept.sources || !d.desktop || !d.current()) return;
    const [sources, { raw, map }] = await Promise.all([readSources(d, ids), this.shortcuts()]);
    const { next, record } = translateHotkeys(map);
    const added = { ...kept.added, ...record };
    if (!d.current() || await this.sleep()) throw changed();
    if (raw && Object.keys(record).length) {
      await d.save({ ...kept, added });
      await d.replace(this.hotkeys, raw, JSON.stringify(next, null, 2), () => {
        if (!d.current() || d.live().some(id => this.owns(id))) throw changed();
      });
      await d.refreshKeys();
    }
    await d.save({ ...kept, added, sources });
  }

  take() { return this.#change(true); }
  back() { return this.#change(false); }

  async #change(taking: boolean) {
    if (this.#switching) throw changed();
    this.#switching = true;
    try {
      const d = this.device;
      const raw = await d.read(this.path);
      const list = parseList(raw);
      const check = () => this.check(taking);
      check();
      let next: string[];
      if (taking) {
        if (!list.some(isLegacyPluginId) || !list.includes("orbit") || !this.installed().length) throw changed();
        if (await this.unsupported()) throw new Refusal("unsupported", { zh: "不支持旧版 0.0.1。", en: "Version 0.0.1 is not supported." });
        await this.shortcuts();
        await d.save({ list: list.filter(id => id !== "orbit") });
        next = list.filter(id => !legacy(id));
      } else {
        if (!list.includes("orbit") || list.some(isLegacyPluginId)) throw changed();
        const kept = await d.saved();
        const restored = kept?.list ?? d.installed().filter(legacy);
        if (!restored.some(isLegacyPluginId)) throw changed();
        const others = list.filter(id => id !== "orbit" && !legacy(id));
        next = [...new Set(kept?.list ? [...restored.filter(id => legacy(id) || others.includes(id)), ...others] : [...others, ...restored])];
        if (kept?.added && Object.keys(kept.added).length) {
          const { raw: before, map } = await this.shortcuts();
          const { next: after } = restoreHotkeys(map, kept.added);
          if (before && Object.keys(after).length < Object.keys(map).length) {
            await d.replace(this.hotkeys, before, JSON.stringify(after, null, 2), check);
          }
        }
      }
      await d.replace(this.path, raw!, JSON.stringify(next, null, 2), check);
      d.reload();
    } catch (error) {
      this.#switching = false;
      throw error;
    }
  }
}

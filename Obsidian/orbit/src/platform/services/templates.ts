import type { App, TFile } from "obsidian";
import type { TemplateHost } from "../../contracts/template.ts";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const pad2 = (value: number) => String(value).padStart(2, "0");

export function formatMoment(at: number, format: string): string {
  const d = new Date(at);
  const year = d.getFullYear();
  const month = d.getMonth();
  const day = d.getDate();
  const weekDay = d.getDay();
  const hours = d.getHours();
  const hours12 = hours % 12 || 12;
  const minutes = d.getMinutes();
  const seconds = d.getSeconds();
  return format.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|m|ss|s|A|a/g, (token, escaped?: string) => {
    if (escaped !== undefined) return escaped;
    switch (token) {
      case "YYYY": return String(year).padStart(4, "0");
      case "YY": return String(year).slice(-2);
      case "MMMM": return MONTHS[month]!;
      case "MMM": return MONTHS_SHORT[month]!;
      case "MM": return pad2(month + 1);
      case "M": return String(month + 1);
      case "DD": return pad2(day);
      case "D": return String(day);
      case "dddd": return DAYS[weekDay]!;
      case "ddd": return DAYS_SHORT[weekDay]!;
      case "HH": return pad2(hours);
      case "H": return String(hours);
      case "hh": return pad2(hours12);
      case "h": return String(hours12);
      case "mm": return pad2(minutes);
      case "m": return String(minutes);
      case "ss": return pad2(seconds);
      case "s": return String(seconds);
      case "A": return hours >= 12 ? "PM" : "AM";
      case "a": return hours >= 12 ? "pm" : "am";
      default: return token;
    }
  });
}

interface InternalPluginsLike {
  getPluginById?(id: string): { readonly enabled?: boolean; readonly instance?: { readonly options?: { readonly folder?: string; readonly dateFormat?: string; readonly timeFormat?: string } } } | undefined;
}

interface CommunityPluginsLike {
  readonly plugins?: Readonly<Record<string, {
    readonly settings?: {
      readonly templates_folder?: string;
      readonly trigger_on_file_creation?: boolean;
      readonly enable_file_templates?: boolean;
      readonly enable_folder_templates?: boolean;
      readonly folder_templates?: readonly { readonly folder?: string; readonly template?: string }[];
    };
  }>>;
}

const cleanFolder = (raw: string | undefined) => (raw ?? "").replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");

interface ObsidianAppWithPlugins extends App {
  readonly internalPlugins?: InternalPluginsLike;
  readonly plugins?: CommunityPluginsLike;
}

export function createObsidianTemplateHost(
  app: ObsidianAppWithPlugins,
  momentFn?: (at: number) => { format(fmt: string): string },
): TemplateHost & { reserved(path: string): boolean; created(file: TFile): void } {
  const newlyCreated = new WeakMap<TFile, string>();
  const internal = app.internalPlugins;
  const community = app.plugins;

  const coreOptions = () => internal?.getPluginById?.("templates")?.instance?.options;
  const templaterSettings = () => community?.plugins?.["templater-obsidian"]?.settings;

  return {
    created(file) { newlyCreated.set(file, file.path); },
    takeLocalCreation(path) {
      const file = app.vault.getFileByPath(path);
      if (!file || newlyCreated.get(file) !== path) return false;
      newlyCreated.delete(file);
      return file.stat.size === 0;
    },
    reserved(path) {
      const under = (folder: string) => !folder || path.normalize("NFC").toLowerCase().startsWith(folder.normalize("NFC").toLowerCase() + "/");
      const tp = templaterSettings();
      return this.folders.some(under) || !!(tp?.trigger_on_file_creation && (tp.enable_file_templates ||
        tp.enable_folder_templates !== false && Array.isArray(tp.folder_templates) && tp.folder_templates.some(entry => entry.template && under(cleanFolder(entry.folder)))));
    },
    get folders() {
      const list: string[] = [];
      const core = cleanFolder(coreOptions()?.folder);
      const tp = cleanFolder(templaterSettings()?.templates_folder);
      if (core) list.push(core);
      if (tp && !list.includes(tp)) list.push(tp);
      return list;
    },
    get dayFormat() {
      return coreOptions()?.dateFormat?.trim() || "YYYY-MM-DD";
    },
    get timeFormat() {
      return coreOptions()?.timeFormat?.trim() || "HH:mm";
    },
    get ofFolders() {
      const tp = templaterSettings();
      const map: Record<string, string> = {};
      if (!tp?.enable_folder_templates || !Array.isArray(tp.folder_templates)) return map;
      for (const entry of tp.folder_templates) {
        const folder = cleanFolder(entry.folder);
        const template = cleanFolder(entry.template);
        if (folder && template) map[folder] = template;
      }
      return map;
    },
    write(at: number, format: string) {
      const fmt = format || "YYYY-MM-DD";
      if (typeof momentFn === "function") return momentFn(at).format(fmt);
      return formatMoment(at, fmt);
    },
  };
}

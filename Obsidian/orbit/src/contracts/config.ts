import { recordRule, type MayChange } from "./access-records.ts";
import { PRODUCT_NAME } from "../kernel/brand.ts";
import {
  type Point,
  collection,
  command,
  contract as declare,
  flag as yesNo,
  json as rawJson,
  list as many,
  maybe,
  moment,
  one as oneOf,
  operation,
  point,
  service,
  setting as declareSetting,
  settingsPart,
  shape,
  updateSettings,
  way,
  text as line,
  whole as count,
  writes,
  give,
  type Revision,
  type Explained,
  type SettingConflict as KernelSettingConflict,
  type Sample,
  type Type,
} from "../kernel/index.ts";

export interface Name {
  readonly zh: string;
  readonly en: string;
}

export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json };

export type Feature = `${string}.${string}`;
export type OldKey = `${"team" | "personal"}/${string}/${"setting" | "command" | "view" | "property" | "record"}/${string}`;
export type Stop = () => void;

export interface When {
  readonly workspace?: "solo" | "team";
  readonly device?: "computer" | "phone";
  readonly carrier?: "git" | "obsidian-sync";
  readonly role?: "maintainer";
  readonly module?: { readonly id: string };
}

export type Workspace =
  | { readonly kind: "solo" }
  | { readonly kind: "team"; readonly name: string; readonly role: "maintainer" | "member" };

export interface Stamp {
  readonly act: string;
  readonly at: number;
  readonly by:
    | { readonly kind: "person"; readonly id: string; readonly name?: string }
    | { readonly kind: "agent"; readonly id: string; readonly owner: string; readonly name?: string };
  readonly device: string;
}

export type FlagType = {
  readonly kind: "flag";
  readonly _type?: boolean;
};

export type WholeType = {
  readonly kind: "whole";
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly unit?: Name;
  readonly _type?: number;
};

export type TextType = {
  readonly kind: "text";
  readonly max: number;
  readonly placeholder?: Name;
  readonly multiline?: boolean;
  readonly _type?: string;
};

export type OneType<O extends Readonly<Record<string, Name>> = Readonly<Record<string, Name>>> = {
  readonly kind: "one";
  readonly options: O;
  readonly _type?: keyof O & string;
};

export type ListType<Item = string> = {
  readonly kind: "list";
  readonly of: SettingType<Item>;
  readonly max: number;
  readonly _type?: readonly Item[];
};

export type SettingType<T = any> =
  [T] extends [boolean] ? FlagType
  : [T] extends [number] ? WholeType
  : [T] extends [string] ? (string extends T ? TextType : OneType<Readonly<Record<T, Name>>>)
  : [T] extends [readonly (infer Item)[]] ? ListType<Item>
  : FlagType | WholeType | TextType | OneType | ListType;

export const flag = (): FlagType => ({ kind: "flag" });

export const whole = (
  min: number,
  max: number,
  more?: { readonly step?: number; readonly unit?: Name },
): WholeType => ({ kind: "whole", min, max, ...more });

export const text = (
  max: number,
  more?: { readonly placeholder?: Name; readonly multiline?: boolean },
): TextType => ({ kind: "text", max, ...more });

export const one = <const O extends Readonly<Record<string, Name>>>(options: O): OneType<O> => ({
  kind: "one",
  options,
});

export const list = <Item = string>(of: SettingType<Item>, max: number): ListType<Item> => ({
  kind: "list",
  of,
  max,
});

export const places = {
  general: ["basics", "window", "work"],
  features: [],
  sync: ["method", "protection", "git"],
  files: ["file-list", "file-list-more", "search", "search-more", "folders", "into-notes"],
  writing: ["everyday", "comments", "reviews", "citations", "card-look", "card-x", "card-load", "diagrams", "export"],
  notify: ["banners", "kinds", "tuning"],
  agents: ["answers", "starting", "chat", "runs"],
  github: ["connection"],
  identity: [],
  team: ["rules", "team-ways"],
  maintenance: ["usage", "tools"],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type PageId = keyof typeof places;
export const pageIds = Object.keys(places) as [PageId, ...PageId[]];
export type Place = { readonly [P in PageId]: `${P}/${(typeof places)[P][number]}` }[PageId];

export type As = "sentences" | "lines" | "checks";

export interface GroupPartRef {
  readonly part: string;
  readonly after?: string;
}

export interface Group {
  readonly id: string;
  readonly level: "main" | "advanced";
  readonly as?: As;
  readonly name?: Name;
  /** One sentence below its heading, where the names of its rows don't say it. */
  readonly says?: Name;
  /** For whom all of its rows count: it stands at the right of the heading, and so at none of them. */
  readonly scope?: "device" | "person" | "team";
  readonly module?: string;
  readonly parts?: readonly GroupPartRef[];
}

/** What the line below the name of a page speaks of, for what stands on it: settings and parts whose ID is one of `of` or begins with it. Without `of` it is always said. */
export interface Topic extends Name {
  readonly of?: readonly string[];
}

export interface Page {
  readonly id: PageId;
  readonly icon: string;
  readonly name: Name;
  readonly what: readonly Topic[];
  /** What the page governs, in two sentences at its top. */
  readonly lead?: Name;
  readonly when?: When;
  readonly module?: string;
  readonly tells?: string;
  readonly parts?: readonly string[];
  readonly advanced?: readonly Topic[];
  readonly groups: readonly Group[];
}

export type Says<T> =
  0 extends 1 & T ? Readonly<Record<string, Name | undefined>>
  : [T] extends [boolean] ? { readonly on: Name; readonly off: Name }
  : [T] extends [string] ? (string extends T ? { readonly some: Name; readonly none?: Name } : { readonly [Option in T]: Name })
  : [T] extends [string | null] ? { readonly some: Name; readonly none: Name; readonly undecided: Name }
  : [T] extends [number] ? { readonly some: Name; readonly none?: Name }
  : { readonly none: Name; readonly one: Name; readonly some: Name };

export interface Shown<T> {
  readonly at: Place;
  readonly order: number;
  readonly says: Says<T>;
  readonly short?: Name;
  readonly first?: number;
}

export interface Setting<T = any> {
  readonly kind: "setting";
  readonly id: string;
  readonly feature: Feature;
  readonly name: Name;
  readonly what: Name;
  readonly type: SettingType<T> | Type<T>;
  readonly normal: T;
  readonly locks?: readonly T[];
  readonly for: "team" | "person" | "device";
  readonly private?: true;
  readonly level: "main" | "advanced";
  readonly at?: Place;
  readonly order?: number;
  readonly says?: Says<T>;
  readonly short?: Name;
  readonly first?: number;
  readonly words?: readonly Name[];
  readonly when?: When;
  readonly optionWhen?: Readonly<Record<string, When>>;
  /** What a list chooses from: all that modules give to this point, by its name. Then each of them stands there with a switch, and nobody has to know a name. */
  readonly among?: { readonly of: Point; readonly listed: "on" | "off" };
  /** What the two sides of a switch are called where they are two ways and not on and off. */
  readonly optionName?: Readonly<Record<string, Name>>;
  /** What each option does. With it the choice stands on the page as a list in which one compares them. */
  readonly optionWhat?: Readonly<Record<string, Name>>;
  readonly restarts?: true;
  readonly replaces?: readonly (OldKey | { readonly key: string; readonly read?: (old: Json) => T | undefined })[];
  readonly fromOld?: (old: Json) => T | undefined;
  readonly agent?: "may" | "asks";
}

type ValueOfType<S> =
  S extends FlagType ? boolean
  : S extends WholeType ? number
  : S extends OneType<infer O> ? keyof O & string
  : S extends TextType ? string
  : S extends ListType<infer Item> ? readonly Item[]
  : never;

export function setting<
  const S extends FlagType | WholeType | TextType | OneType | ListType,
  const M extends { readonly id: string; readonly feature: Feature },
>(
  spec: Omit<Setting<ValueOfType<S>>, "kind" | "type" | "normal"> & {
    readonly type: S;
    readonly normal: NoInfer<ValueOfType<S>>;
  } & M,
): Setting<ValueOfType<S>> & M {
  return { ...spec, kind: "setting" } as unknown as Setting<ValueOfType<S>> & M;
}

export const shown = <const S extends Setting>(
  of: S,
  on: Shown<S extends Setting<infer T> ? T : never>,
): S & Shown<S extends Setting<infer T> ? T : never> => ({ ...of, ...on });

export type Press =
  | { readonly by: { readonly id: string }; readonly input?: Json; readonly expect?: Revision | readonly Revision[]; readonly name?: Name; readonly icon?: string }
  | { readonly opens: { readonly id: string }; readonly input?: Json; readonly name?: Name; readonly icon?: string };

export type Act = Press;

export type LineWord =
  | { readonly words: Name; readonly act?: Press }
  | {
      readonly now: string;
      readonly name: Name;
      readonly offer?: string;
      readonly choose: readonly {
        readonly id: string;
        readonly words: Name;
        readonly caption: Name;
        readonly act: Press;
        readonly sample?: Sample;
      }[];
    };

export type Word = LineWord;

export type Line =
  | { readonly kind: "says"; readonly id: string; readonly says: Name; readonly places: Readonly<Record<string, LineWord>> }
  | {
      readonly kind: "item";
      readonly id: string;
      readonly icon?: string;
      readonly name: Name;
      readonly beside?: Name;
      readonly waits?: true;
      readonly opens?: Press;
      readonly acts?: readonly Press[];
    }
  | { readonly kind: "todo"; readonly id: string; readonly says: Name; readonly act?: Press; readonly or?: readonly Press[] }
  | { readonly kind: "act"; readonly id: string; readonly act: Press }
  /** How it stands with what the page governs, at its top, with the act that runs or mends it. */
  | { readonly kind: "state"; readonly id: string; readonly tone: "good" | "warn" | "busy" | "off"; readonly name: Name; readonly says?: Name; readonly act?: Press; readonly or?: readonly Press[] }
  /** A heading; what follows stands in its box. */
  | { readonly kind: "section"; readonly id: string; readonly name: Name; readonly says?: Name; readonly scope?: "device" | "person" | "team" }
  /** As a setting stands: its name, the full explanation, and its control at the right. */
  | { readonly kind: "row"; readonly id: string; readonly name: Name; readonly what: Name; readonly control: LineWord; readonly note?: Name };

export type Lines = (stay: SettingsStay, show: (lines: readonly Line[]) => void) => Stop | void;

export interface PartData {
  readonly id: string;
  readonly name?: Name;
  readonly words?: readonly Name[];
  readonly at: Place | PageId;
  readonly order: number;
  readonly first?: number;
  /** Its state in a few words, for the list of pages. */
  readonly tells?: (here: Workspace) => Name;
  readonly warns?: () => boolean;
  readonly warnsWhenWaiting?: true;
  readonly when?: When;
}

export type SettingConflict<T = Json> = KernelSettingConflict<T, Stamp>;
export type SettingExplain<T = Json> = Explained<T, Stamp>;

export interface ModuleState {
  readonly id: string;
  readonly name: Name;
  readonly what?: Name;
  readonly fixed?: true;
  readonly reachable?: boolean;
  readonly state: "off" | "idle" | "starting" | "running" | "failed";
  readonly says?: Name;
  readonly takes: readonly string[];
  readonly needs?: readonly string[];
  readonly settings?: readonly Setting[];
}

export interface SettingsPartItem {
  readonly id: string;
  readonly module: string;
  readonly data: PartData;
  readonly order?: number;
  readonly code: Lines | undefined;
  load(): Promise<Lines>;
}

export interface SettingsWatch {
  readonly me: string;
  readonly workspace: Workspace;
  readonly form: "computer" | "phone";
  readonly carrier?: "git" | "obsidian-sync" | null;
  readonly signal: AbortSignal;
  setting<T>(of: Setting<T>): T;
  explain<T>(of: Setting<T>): SettingExplain<T>;
  settings(of: readonly Setting[], show: () => void): Stop;
  modules(show: (all: readonly ModuleState[]) => void): Stop;
  parts(show: (items: readonly SettingsPartItem[]) => void): Stop;
}

export interface SettingsStay extends SettingsWatch {
  leaving(last: () => void | Promise<void>): void;
  update(id: string, value: Json, scope: "team" | "person" | "device", lock?: boolean): Promise<void>;
  restart?(moduleId: string): Promise<void>;
  /** What there is to choose from for a setting that says so. */
  among?(of: Setting, show: (all: readonly { readonly id: string; readonly name: Name }[]) => void): Stop | void;
  /** What the check of a module finds, or nothing where the package does not have it. */
  check?(id: string): Promise<readonly Finding[] | undefined>;
  /** `from` is the press, for what only a person may start. */
  invoke?(act: Press, from?: { readonly event: unknown }): Promise<void>;
}

export interface Finding {
  readonly id: string;
  readonly fine: boolean;
  readonly says: Name;
  readonly fix?: {
    readonly operation: string;
    readonly input: Json;
    readonly name: Name;
  };
}

export type Cause =
  | { readonly off: string }
  | {
      readonly setting: Setting;
      readonly is: readonly Json[] | "some";
      readonly to: Json;
      readonly says: Name;
      readonly fix: Name;
    }
  | { readonly ask: { readonly id: string }; readonly looks: Name };

export const because = <T>(
  of: Setting<T>,
  is: readonly NoInfer<T>[] | "some",
  to: NoInfer<T> | null,
  says: Name,
  fix: Name,
): Cause => ({
  setting: of,
  is: is as readonly Json[] | "some",
  to: to as Json,
  says,
  fix,
});

export interface Complaint {
  readonly says: Name;
  readonly words: Name;
  readonly causes: readonly [Cause, ...Cause[]];
}

export interface Moved {
  readonly name: Name;
  readonly words: Name;
  readonly now: Name;
  readonly act?: Press;
}

export type Found =
  | { readonly kind: "setting"; readonly of: Setting & Shown<any> }
  | { readonly kind: "module"; readonly module: string }
  | { readonly kind: "page"; readonly page: PageId }
  | { readonly kind: "command"; readonly way: { readonly id: string } }
  | { readonly kind: "complaint"; readonly of: Complaint }
  | { readonly kind: "moved"; readonly of: Moved };

export interface TabRow {
  readonly id: string;
  readonly name: string;
  readonly desc: string;
  readonly aliases: readonly string[];
  readonly searchable: boolean;
  readonly shown: () => boolean;
  readonly draw: (into: unknown) => () => void;
}

export interface TabPage {
  readonly id: string;
  readonly icon?: string;
  readonly name: string;
  readonly desc: string;
  readonly value: () => string;
  readonly warns: () => boolean;
  readonly shown: () => boolean;
  readonly groups: readonly TabGroup[];
}

export interface TabGroup {
  readonly id?: string;
  readonly heading?: string;
  readonly features?: readonly string[];
  /** A sentence below the heading, and for whom all of it counts, at its right. */
  readonly says?: string;
  readonly scope?: string;
  /** "plain" has no box around its rows; "advanced" shows its first row alone until that one is opened. */
  readonly look?: "plain" | "advanced";
  readonly rows: readonly (TabRow | TabPage)[];
}

export interface ObsidianFilesPort {
  readonly configDir: string;
  read(path: string): Promise<string | undefined>;
  write(path: string, content: string, expected: string | undefined): Promise<void>;
  list(folder: string): Promise<readonly string[]>;
}

export const obsidianSettings = service<ObsidianFilesPort>("config.obsidian-files", {
  zh: "无法访问此仓库的 Obsidian 设置文件。", en: "The Obsidian settings files of this vault are unavailable.",
}, ["config"]);

export interface SettingsTab {
  readonly device: { readonly form: "computer" | "phone"; readonly carrier: "git" | "obsidian-sync" | null };
  fill(groups: readonly TabGroup[]): void;
  refresh(): void;
  /** Shows and hides rows as they say now, and draws none again. */
  settle(): void;
  close(): void;
  open(path: readonly string[], row?: string): Promise<void>;
}

export const settingsTab = service<SettingsTab>("settingsTab", { zh: "Obsidian 的设置现在打不开。", en: "Obsidian's settings can't be opened now." });

export interface SettingRows {
  explain<T>(of: Setting<T>): SettingExplain<T>;
  draw(of: Setting, options?: { readonly as?: As; readonly feature?: Name; readonly onChanged?: () => void }): (into: unknown) => () => void;
}
export const settingRows = point<Record<never, never>, SettingRows>({
  id: "config.setting-rows",
  feature: "config.unified-settings",
  name: { zh: "绘制设置项", en: "Draw setting rows" },
});

/** What gives this is started with Orbit instead of at its first use. */
export const startsWithOrbit = point<null>({ id: "config.starts-with-orbit", feature: "config.unified-settings", eager: true });

export const keepOwnAppearance = declareSetting({
  id: "config.keep-own-appearance",
  feature: "config.own-appearance",
  type: yesNo(),
  normal: false,
  for: "device",
  level: "advanced",
  agent: "may",
  when: { workspace: "team" },
  name: { zh: "保留这台设备的外观", en: "Keep this device's appearance" },
  what: { zh: "启用后，这台设备的主题、配色、字体与 CSS 片段不再跟随团队统一配置。停用后将恢复跟随团队外观设置。", en: "Keeps this device's theme, colors, fonts, and CSS snippets independent from team appearance updates. Disable to follow the team's appearance again." },
  replaces: [{ key: "team/orbit-sync/setting/keepsAppearance", read: old =>
    old === true
    || old === "true"
    || (typeof old === "object" && old !== null && !Array.isArray(old)
      && Object.values(old).some(v => v !== null && v !== undefined && (!Array.isArray(v) || v.length > 0))) }],
  words: [{"zh":"主题 外观 字体 配色 覆盖 恢复团队外观","en":"theme appearance fonts css snippets reset team theme"},{"zh":"我的主题总被团队覆盖掉","en":"team keeps resetting my obsidian theme"}],
  at: "general/window",
  order: 20,
  says: {
    on: { zh: "团队更换外观时，这台设备{保留自己的外观}。", en: "When the team changes its appearance, this device {keeps its own}." },
    off: { zh: "团队更换外观时，这台设备{跟着换}。", en: "When the team changes its appearance, this device {follows}." },
  },
});

export const lookChanged: Complaint = {
  says: { zh: "主题被改回去了", en: "My theme was changed back" },
  words: { zh: "主题变了 外观被团队改了 颜色不对", en: "theme reset appearance changed by team" },
  causes: [
    because(
      keepOwnAppearance,
      [false],
      true,
      { zh: "团队更换外观时，这台设备跟着换。", en: "When the team changes its appearance, this device follows." },
      { zh: "保留自己的外观", en: "Keep my own" },
    ),
  ],
};

const about = { feature: "config.unified-settings", agent: "may" } as const;

export const openSettings = operation({
  ...about,
  id: "config.open",
  name: { zh: "在设置中查找", en: "Find in settings" },
  what: { zh: `打开 Obsidian 设置里的 ${PRODUCT_NAME}，可以直接到某一页或某一项设置。`, en: `Opens ${PRODUCT_NAME} in Obsidian's settings, at a page or a setting if one is named.` },
  does: "read",
  input: shape({ page: maybe(line(40)), setting: maybe(line(160)) }),
});

const ids = many(line(160), 200);

/**
 * What this device has seen of the first page. `told` holds the settings that stood on it when it was closed: what must not begin before
 * somebody has read of it, such as usage data, asks whether its own setting is among them. `on` is what stands there now or stood there
 * when Obsidian ended, and `shown` how often it did.
 */
export const start = collection({
  id: "config.start",
  feature: "config.first-start",
  place: "device",
  name: { zh: "首次启动", en: "First start" },
  key: { key: oneOf("here") },
  fields: { told: ids, on: ids, shown: count(0, 2), seen: maybe(moment()) },
});

const starts = { feature: "config.first-start", does: "write", silent: true, agent: "may", input: shape({ settings: ids }), writes: [writes(start, { create: true, fields: ["told", "on", "shown", "seen"] })] } as const;

export const beginStart = operation({
  ...starts,
  id: "config.begin-start",
  name: { zh: "开始首次启动", en: "Begin the first start" },
  what: { zh: "判断这台设备还有哪些设置没在首页上说过；没关掉就退出时，只再显示一次。", en: "Says which settings this device has not yet been told of on the first page; if Obsidian ended before it was closed, it comes once more." },
  output: shape({ show: yesNo(), again: yesNo(), settings: ids }),
});

export const finishStart = operation({
  ...starts,
  id: "config.finish-start",
  name: { zh: "完成首次启动", en: "Finish the first start" },
  what: { zh: "记下关闭首页时上面有哪些设置；说过使用数据之后才会发送。", en: "Notes which settings stood on the first page when it was closed; usage data is sent only after it was told of." },
});

export const sharedObsidian = collection({
  id: "config.obsidian-shared",
  teamRight: "maintainer",
  feature: "config.obsidian-shared",
  name: { zh: "团队共享的 Obsidian 设置", en: "Shared Obsidian settings" },
  key: { path: line(240) },
  fields: { kind: oneOf("config", "snippet", "theme"), content: maybe(line(500_000)) },
});

const appearanceFields = {
  overrides: maybe(rawJson(100_000)), base: maybe(rawJson(100_000)),
  saved: maybe(rawJson(100_000)), hotkeysBase: maybe(rawJson(200_000)),
};

export const appearanceState = collection({
  id: "config.appearance-state",
  feature: "config.own-appearance",
  place: "device",
  name: { zh: "本机外观差异", en: "Device appearance overrides" },
  key: { key: oneOf("here") },
  fields: appearanceFields,
});

export const shareObsidianFile = operation({
  id: "config.share-obsidian",
  feature: "config.obsidian-shared",
  when: { workspace: "team", role: "maintainer" },
  does: "write",
  agent: "asks",
  name: { zh: "共享 Obsidian 设置文件", en: "Share an Obsidian settings file" },
  what: { zh: "由维护者把已清理敏感信息的 Obsidian 设置、主题或代码片段共享给团队。", en: "Shares a scrubbed Obsidian settings file, theme, or snippet with the team." },
  input: shape({ path: line(240), content: maybe(line(500_000)) }),
  output: shape({ path: line(240), removed: many(line(200), 1000) }),
  writes: [writes(sharedObsidian, { create: true, fields: ["kind", "content"] })],
  says: ({ path }, language) => language === "en" ? `Share Obsidian settings file ${path}.` : `共享 Obsidian 设置文件 ${path}。`,
});

export const saveAppearanceState = operation({
  id: "config.save-appearance-state",
  feature: "config.own-appearance",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "保存本机外观差异", en: "Save device appearance overrides" },
  what: { zh: "记录这台设备相对团队外观保留的个人调整。", en: "Saves this device's personal appearance overrides on top of team appearance." },
  input: shape(appearanceFields),
  writes: [writes(appearanceState, { create: true, fields: ["overrides", "base", "hotkeysBase", "saved"] })],
});

export const revertAppearance = operation({
  id: "config.revert-appearance",
  feature: "config.own-appearance",
  does: "write",
  agent: "may",
  name: { zh: "恢复为团队外观", en: "Revert to team appearance" },
  what: { zh: "清除本机的个人外观覆盖，恢复跟随团队共享外观。", en: "Clears local appearance overrides and follows the team appearance again." },
  input: shape({}),
  writes: [],
  with: [updateSettings],
  says: (_, language) => language === "en" ? "Revert this device to the team's appearance." : "恢复这台设备为团队外观。",
});

export const sharedPart = settingsPart({
  id: "config.shared",
  feature: "config.obsidian-shared",
  name: { zh: "团队共享的 Obsidian 设置", en: "Team Obsidian settings" },
  icon: "sliders-horizontal",
  at: "team",
  order: 10,
  when: { workspace: "team" },
});

export const revertAppearancePart = settingsPart({
  id: "config.revert-appearance",
  feature: "config.own-appearance",
  name: { zh: "恢复团队外观", en: "Revert to team appearance" },
  icon: "rotate-ccw",
  at: "general/window",
  order: 25,
  when: { workspace: "team" },
});

export const mayChangeSharedObsidian: MayChange<typeof sharedObsidian> = (_, by) => by.maintains && !by.solo ? { yes: true } : {
  yes: false, code: "not-allowed", says: { zh: "只有维护者可以共享 Obsidian 设置。", en: "Only maintainers can share Obsidian settings." },
};

export const config = declare({
  id: "config",
  name: { zh: "设置", en: "Settings" },
  what: { zh: "一个入口，一页一类，用自己的话就能找到。", en: "One entry, one page for each kind, found in one's own words." },
  fixed: true,
  settings: [keepOwnAppearance],
  collections: [appearanceState, sharedObsidian, start],
  operations: { beginStart, finishStart, open: openSettings, revertAppearance, saveAppearanceState, shareObsidian: shareObsidianFile },
  points: [settingRows],
  gives: [
    recordRule(sharedObsidian, mayChangeSharedObsidian),
    command(openSettings, { icon: "settings" }),
    give(startsWithOrbit, { id: "config.pages", feature: "config.unified-settings", data: null }),
    way("menu", openSettings, { id: "config.places", at: "places", icon: "settings", name: { zh: "Orbit 的设置", en: "Settings of Orbit" } }),
    revertAppearancePart,
    give(settingRows, { id: "config.setting-rows", feature: "config.unified-settings", data: {} }),
    sharedPart,
  ],
  skill: {
    zh: "用户说设置不对或某个功能不工作时，先用 config.open 查看设置，再用 config.update 修改。",
    en: "When somebody says that a setting is wrong or something doesn't work, use config.open to inspect settings and config.update to change them.",
  },
});

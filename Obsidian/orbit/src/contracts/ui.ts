import { collection, command, contract, flag, give, list, maybe, one, operation, setting, settingsPart, shape, text, writes, type Name } from "../kernel/index.ts";
import { startsWithOrbit } from "./config.ts";
import { surroundings, themeFiles, themes } from "./services.ts";

/** What Orbit's own look is called among the themes of Obsidian. */
export const orbitTheme = "Orbit";

export function physicalKeyboard(platform: object): boolean | undefined {
  if ("hasPhysicalKeyboard" in platform && typeof platform.hasPhysicalKeyboard === "boolean") return platform.hasPhysicalKeyboard;
}

const looksOf = {
  orbit: { zh: "Orbit 的外观，有浅色和深色", en: "Orbit's own look, light and dark" },
  own: { zh: "本人自己的主题，或 Obsidian 自带的外观", en: "The person's own theme, or Obsidian's own look" },
};

/** What this device keeps for the way back. What the window wears is never kept: Obsidian says it. */
export const looks = collection({
  id: "ui.looks", feature: "ui.look", place: "device", name: { zh: "自己的主题", en: "One's own theme" },
  key: { key: one(["here"]) },
  fields: {
    own: text(300, { zh: "使用 Orbit 的外观之前的主题；空着是 Obsidian 自带的外观", en: "The theme from before Orbit's look; empty for Obsidian's own" }),
    told: maybe(text(40, { zh: "已经说过哪个版本的外观没有替换改动过的文件", en: "The version of the look of which was said that it left changed files alone" })),
  },
});

export const setLook = operation({
  id: "ui.set-look", feature: "ui.look", does: "reach", stays: "here", agent: "asks", uses: [themes, surroundings],
  name: { zh: "更换窗口的外观", en: "Change the look of the window" },
  what: {
    zh: "让 Obsidian 的窗口使用 Orbit 自己的外观，或换回本人自己的主题。返回之前用的是哪一个；已经是它时什么也不改变。失败时一切保持原样。",
    en: "Puts Orbit's own look on the window of Obsidian, or the person's own theme again. Answers which one was on before; if it is on already, nothing changes. If it fails, everything stays as it was.",
  },
  input: shape({ look: one(looksOf, { zh: "换成哪一个", en: "Which one to wear" }) }),
  output: shape({
    before: one(looksOf, { zh: "之前用的是哪一个", en: "Which one was on before" }),
    theme: text(300, { zh: "之前的主题在 Obsidian 里的名称；空着是 Obsidian 自带的外观", en: "The theme from before by its name in Obsidian; empty for Obsidian's own look" }),
    kept: list(one(themeFiles), 2, { zh: "主题文件夹 Orbit 里本人改动过的文件，没有替换", en: "Files in the theme folder Orbit that the person has changed; they were left as they are" }),
  }),
  says: ({ look }, language) => look === "orbit"
    ? language === "zh" ? "让窗口使用 Orbit 的外观" : "Put Orbit's own look on the window"
    : language === "zh" ? "让窗口换回自己的主题" : "Put one's own theme back on the window",
  refuses: {
    off: { zh: "这个版本的 Obsidian 不让 Orbit 更换主题；要在它的设置里选。", en: "This version of Obsidian doesn't let Orbit change the theme; it is chosen in its settings." },
    failed: { zh: "文件写不进去，或 Obsidian 没有换上主题。什么都没有改变。", en: "The files could not be written, or Obsidian did not put the theme on. Nothing has changed." },
  },
  example: { input: { look: "orbit" } },
});

export const updateLook = operation({
  id: "ui.update-look", feature: "ui.look", does: "write", silent: true, agent: "may",
  name: { zh: "记住自己的主题", en: "Remember one's own theme" },
  what: { zh: "在这台设备上记下使用 Orbit 的外观之前的主题，以便换回。", en: "Notes on this device which theme was there before Orbit's look, for the way back." },
  input: shape({ own: maybe(looks.fields.own), told: maybe(text(40)) }),
  writes: [writes(looks, { create: true, fields: ["own", "told"] })],
});

const languages = {
  obsidian: { zh: "与 Obsidian 相同", en: "Same as Obsidian" },
  "zh-CN": { zh: "简体中文", en: "Simplified Chinese" },
  en: { zh: "英文", en: "English" },
};
export type LanguageChoice = keyof typeof languages;
function oldLanguage(value: unknown): LanguageChoice {
  if (value === "zh" || value === "zh-CN") return "zh-CN";
  return value === "en" ? "en" : "obsidian";
}

export const newestMessage = operation({
  id: "ui.newest-message", feature: "ui.components", does: "reach", agent: "never",
  name: { zh: "到最新一条消息", en: "Go to the newest message" },
  what: {
    zh: "把键盘焦点移到窗口里最新的一条消息上，消息上的操作（例如撤销）于是用键盘也能按到，在笔记里也一样。",
    en: "Moves the keyboard focus to the newest message in the window, so its action (such as Undo) can be used with the keyboard too, also from a note.",
  },
  input: shape({}),
  output: shape({ focused: flag({ zh: "是否有一条消息", en: "Whether there was a message" }) }),
  says: (_input, language) => language === "zh" ? "到最新一条消息" : "Go to the newest message",
  example: { input: {} },
});

export const uiLanguage = setting({
  id: "ui.language", feature: "ui.language", type: one(languages), normal: "obsidian",
  for: "person", level: "main", agent: "may", at: "general/basics", order: 10,
  name: { zh: "界面语言", en: "Interface language" },
  what: { zh: "设置 Orbit 的按钮、菜单和提示所使用的语言。", en: "Sets the language of Orbit's buttons, menus and messages." },
  says: {
    obsidian: { zh: "Orbit 的界面使用{与 Obsidian 相同的语言}，笔记内容不会被翻译。", en: "Orbit speaks {the same language as Obsidian}; notes are never translated." },
    "zh-CN": { zh: "Orbit 的界面使用{简体中文}，笔记内容不会被翻译。", en: "Orbit speaks {Simplified Chinese}; notes are never translated." },
    en: { zh: "Orbit 的界面使用{英文}，笔记内容不会被翻译。", en: "Orbit speaks {English}; notes are never translated." },
  },
  words: [
    { zh: "中文 英文 切换语言 翻译 菜单乱码", en: "chinese english locale translation switch language" },
    { zh: "界面还是英文 怎么改成中文", en: "interface is in wrong language" },
  ],
  replaces: [
    { key: "team/orbit-identity/setting/language", read: oldLanguage },
    { key: "personal/orbit-personal/setting/language", read: oldLanguage },
    { key: "team/orbit-split-explorer/setting/language", read: oldLanguage },
    { key: "personal/orbit-split-explorer/setting/language", read: oldLanguage },
    { key: "team/orbit-diagrams/setting/language", read: oldLanguage },
    { key: "team/orbit-tweet-card/setting/language", read: oldLanguage },
  ],
});

export const lookPart = settingsPart({
  id: "ui.look", feature: "ui.look", name: { zh: "窗口的外观", en: "Look of the window" }, icon: "palette", at: "general/basics", order: 20,
});

/** Who somebody is that a field offers, and by what else he is found. The module that owns the field gives one with each of its choices. */
export interface Face {
  readonly kind: "me" | "person" | "agent";
  /** His login and the names he had before, as they were written. Whoever types one of them finds him under the name he has now. */
  readonly also?: readonly string[];
  /** Whose agent it is, when it isn't mine. */
  readonly of?: string;
  readonly stands?: "left" | "not-joined";
}

export interface Somebody<Value> {
  readonly value: Value;
  readonly name: string;
  readonly face: Face;
  readonly note?: Name;
  /** Why he can't be chosen now. He stands there all the same. */
  readonly refused?: Name;
}

/** All that was ticked and taken off, for one act. Somebody who was chosen and whom no list names any more is in `remove` only if the person took him off himself. */
export interface Changes<Value> {
  readonly add: readonly Value[];
  readonly remove: readonly Value[];
}

interface Choosing<Change> {
  readonly label: Name;
  /** Why this field takes only some, or only so many. */
  readonly about?: Name;
  readonly most?: number;
  /** Runs once, with the press or the key. False or a Refusal: nothing was taken, and the slip stays open with every tick and the reason. */
  readonly onApply: (change: Change, event: Event) => unknown;
}

export interface PeopleSpec<Value> extends Choosing<Changes<Value>> {
  /** One: a press chooses and closes. Several: the ticks wait for Done. */
  readonly takes: "one" | "several";
  readonly people: () => readonly Somebody<Value>[];
  readonly chosen: () => readonly Value[];
  /** For somebody who is chosen and stands no longer among `people`. */
  readonly nameOf: (value: Value) => string;
  /** The first row, which clears the field. Without it the field is never empty. */
  readonly nobody?: Name;
}

/** Only adds: a note that is linked shows its own way to be taken off. The paths come in the order in which they were ticked; `document.ensure-key` gives their lasting keys within the act of the module. */
export interface NotesSpec extends Choosing<readonly string[]> {
  readonly archived?: (path: string) => boolean;
  readonly linked: () => readonly string[];
}

export interface NoteChoice {
  readonly headings?: readonly { readonly name: string; readonly from: number }[];
  readonly path: string;
  readonly changed: number;
  readonly also?: readonly string[];
}

/**
 * How a page looks when it opens, drawn off on this device. It is another copy of somebody's words, so it never outlives them: it is there only
 * while the page stands in a tab, and goes as soon as the page hears anything new, whatever that is.
 */
export interface LastPicture {
  /** The view and the key of its tab: two boards have two pictures. */
  readonly of: string;
  readonly at: number;
  /** What must be the same now, or it isn't shown: the build of Orbit, the workspace, the language. */
  readonly under: { readonly build: string; readonly workspace: string; readonly language: "zh" | "en" };
  readonly width: number;
  /** Shapes, classes and text of what was on the screen: no link, no address, no field, no handler, and nothing that stands in an element with `fromAccount`. */
  readonly markup: string;
}

/** The attribute of a row that came from an account or the web, for a page whose other rows lie in the vault. */
export const fromAccount = "data-account";

/** The pictures of the person who is here now, in his own area of this device's storage. It is known who he is before the kernel runs; another person has other pictures. */
export interface LastPictures {
  read(of: string): Promise<LastPicture | null>;
  write(picture: LastPicture): Promise<void>;
  forget(of: string): Promise<void>;
  /** Once the kernel runs: only pages that stand in a tab now keep theirs. */
  keepOnly(of: readonly string[]): Promise<void>;
}

export const pictureLimits = {
  letters: 64_000,
  /** By how many pixels a tab may be wider or narrower than its picture. */
  width: 48,
  /** A page is quiet for so long before it is drawn off, and nothing arrives for so long before Orbit says so. */
  quietMs: 2_000,
  stalledMs: 15_000,
} as const;

export const uiWords = {
  pictured: { zh: "这是上次的画面，正在更新…", en: "This is how it last looked. Updating…" },
  stalled: { zh: "15 秒内没有读到内容。下面是上次的画面。", en: "Nothing has arrived for 15 seconds. Below is how it last looked." },
  nobody: { zh: "未分配", en: "Unassigned", feature: "ui.member-picker" },
  "not-joined": { zh: "未加入", en: "Not joined yet", feature: "ui.member-picker" },
  former: { zh: "以前叫 {name}", en: "formerly {name}" },
  unknown: { zh: "名单里已经没有", en: "no longer on the list" },
  full: { zh: "最多 {most} 个", en: "{most} at most" },
  findNote: { zh: "查找笔记", en: "Find a note" },
  noNotes: { zh: "没有可以关联的笔记", en: "No notes to add" },
} as const satisfies Record<string, Name & { readonly feature?: string }>;

export const uiModule = contract({
  id: "ui",
  name: { zh: "界面基础", en: "UI kit" },
  what: { zh: "Orbit 的界面和窗口的外观。", en: "Orbit's interface and the look of the window." },
  fixed: true,
  labels: uiWords,
  collections: [looks],
  settings: [uiLanguage],
  operations: { newestMessage, setLook, updateLook },
  gives: [
    lookPart,
    give(startsWithOrbit, { id: "ui.look-files", feature: "ui.look", data: null }),
    command(newestMessage, { icon: "corner-down-right" }),
    command(setLook, { id: "ui.use-orbit-look", input: { look: "orbit" }, name: { zh: "使用 Orbit 的外观", en: "Use Orbit's own look" }, icon: "palette" }),
    command(setLook, { id: "ui.use-own-theme", input: { look: "own" }, name: { zh: "换回我自己的主题", en: "Go back to my own theme" }, icon: "palette" }),
  ],
  skill: {
    zh: "用户想让窗口使用 Orbit 的外观，或想换回自己的主题时，用 ui.set-look。它不改变浅色和深色，也不安装别的主题；这些在 Obsidian 的设置里。",
    en: "Use ui.set-look when somebody wants Orbit's look on the window, or his own theme back. It doesn't switch between light and dark and installs no other theme; that is in Obsidian's settings.",
  },
});

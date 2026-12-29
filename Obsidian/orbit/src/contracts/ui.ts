import { collection, command, contract, give, list, maybe, one, operation, setting, settingsPart, shape, text, writes } from "../kernel/index.ts";
import { startsWithOrbit } from "./config.ts";
import { surroundings, themeFiles, themes } from "./services.ts";

/** What Orbit's own look is called among the themes of Obsidian. */
export const orbitTheme = "Orbit";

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
  id: "ui.set-look", feature: "ui.look", does: "reach", agent: "asks", uses: [themes, surroundings],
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

export const uiLanguage = setting({
  id: "ui.language", feature: "ui.language", type: one(languages), normal: "obsidian",
  for: "person", level: "main", agent: "may", at: "general/basics", order: 10,
  name: { zh: "界面语言", en: "Interface language" },
  what: { zh: "决定 Orbit 的按钮、菜单和提示用哪种语言。", en: "Sets the language of Orbit's buttons, menus and messages." },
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
  id: "ui.look", feature: "ui.look", name: { zh: "窗口的外观", en: "Look of the window" }, icon: "palette", at: "general/basics", order: 20, first: 20,
});

export const uiModule = contract({
  id: "ui",
  name: { zh: "界面基础", en: "UI kit" },
  what: { zh: "Orbit 的界面和窗口的外观。", en: "Orbit's interface and the look of the window." },
  fixed: true,
  collections: [looks],
  settings: [uiLanguage],
  operations: { setLook, updateLook },
  gives: [
    lookPart,
    give(startsWithOrbit, { id: "ui.look-files", feature: "ui.look", data: null }),
    command(setLook, { id: "ui.use-orbit-look", input: { look: "orbit" }, name: { zh: "使用 Orbit 的外观", en: "Use Orbit's own look" }, icon: "palette" }),
    command(setLook, { id: "ui.use-own-theme", input: { look: "own" }, name: { zh: "换回我自己的主题", en: "Go back to my own theme" }, icon: "palette" }),
  ],
  skill: {
    zh: "用户想让窗口使用 Orbit 的外观，或想换回自己的主题时，用 ui.set-look。它不改变浅色和深色，也不安装别的主题；这些在 Obsidian 的设置里。",
    en: "Use ui.set-look when somebody wants Orbit's look on the window, or his own theme back. It doesn't switch between light and dark and installs no other theme; that is in Obsidian's settings.",
  },
});

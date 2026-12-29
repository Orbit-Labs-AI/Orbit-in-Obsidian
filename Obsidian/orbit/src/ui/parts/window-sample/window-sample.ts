import { createElement } from "preact";
import { component } from "../../component.ts";
import { s } from "../../schema.ts";

export type WindowColors = Readonly<Record<`--${string}`, string>>;

const FOLDERS = ["journal", "projects", "reading", "archive"] as const;

export const WindowSample = component({
  id: "window-sample",
  name: ["窗口小样", "Window sample"],
  purpose: ["一扇小窗口：文件夹、一页笔记和一项任务，用某个外观的颜色画出来，让人先看到再选。", "A small window with folders, a note and a task in the colors of a look, so that one sees it before choosing it."],
  props: {
    /** Colors by their names in Obsidian. Without them the window is drawn as it is now. */
    colors: s.optional(s.own<WindowColors>()),
  },
  words: {
    journal: ["日记", "Journal"],
    projects: ["项目", "Projects"],
    reading: ["阅读", "Reading"],
    archive: ["归档", "Archive"],
    title: ["这个星期", "This week"],
    text: ["先写完第二章，再回复编辑。", "Chapter two, then the mail."],
    task: ["写完第二章", "Chapter two"],
    done: ["完成", "Done"],
  },
  role: "presentation",
  keys: [],
  states: { rest: ["窗口现在的样子", "The window as it is now"], colors: ["另一个外观的样子", "As it is with another look"] },
}, ui => ({ colors }) => createElement("span", { ...ui.at(undefined, { custom: Boolean(colors) }), "aria-hidden": true, style: colors as Record<string, string> | undefined },
  createElement("span", ui.at("inside"),
    createElement("span", ui.at("side"), FOLDERS.map(folder => createElement("span", { ...ui.at("folder", { open: folder === "projects" }), key: folder, "data-word": ui.say(folder) }))),
    createElement("span", ui.at("page"),
      createElement("span", { ...ui.at("title"), "data-word": ui.say("title") }),
      createElement("span", { ...ui.at("text"), "data-word": ui.say("text") }),
      createElement("span", ui.at("card"),
        createElement("i", ui.at("ring")),
        createElement("span", { ...ui.at("task"), "data-word": ui.say("task") }),
        createElement("span", { ...ui.at("press"), "data-word": ui.say("done") }))))));

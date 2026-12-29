import { createElement } from "preact";
import { component } from "../../component.ts";
import { s } from "../../schema.ts";

const MAC: Readonly<Record<string, string>> = { Mod: "⌘", Alt: "⌥", Shift: "⇧", Ctrl: "⌃", Enter: "↵", Escape: "esc", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Backspace: "⌫" };
const OTHER: Readonly<Record<string, string>> = { ...MAC, Mod: "Ctrl", Alt: "Alt", Shift: "Shift", Ctrl: "Ctrl", Enter: "Enter", Escape: "Esc", Backspace: "Backspace" };

/** As the member's own keyboard shows it. */
export const keysOn = (mac: boolean, keys: string): string => keys.split("+").map(key => (mac ? MAC : OTHER)[key] ?? key.toUpperCase()).join(mac ? "" : "+");

export const KeyHint = component({
  id: "key-hint",
  name: ["快捷键提示", "Key hint"],
  purpose: ["菜单和弹窗里，一个操作的快捷键，按这台电脑的写法；手指操作时不出现。", "The keys of an action in a menu or a dialog, as this computer writes them. It is not there where fingers are used."],
  props: { keys: s.text() },
  words: {},
  role: "none",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => ({ keys }) => ui.host.hands.value.keyboard === "keys" && createElement("kbd", { ...ui.at(), "aria-hidden": "true" }, keysOn(ui.host.mod ? ui.host.mod === "⌘" : ui.ground.win.value.document.body.classList.contains("mod-macos"), keys)));

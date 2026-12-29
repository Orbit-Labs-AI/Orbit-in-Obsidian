import { createElement } from "preact";
import { component } from "../../component.ts";
import { Icon } from "../../icon.ts";
import type { From } from "../../press.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";
import { Button } from "../button/button.ts";

export type EmptyExit = {
  readonly label: Words;
  readonly onPress: (from: From) => unknown;
  readonly icon?: string | undefined;
  readonly blocked?: Words | undefined;
};

const FALLBACK_ICON: Readonly<Record<string, string | undefined>> = {
  empty: undefined,
  filtered: "list-filter",
  off: "power-off",
  locked: "lock",
  elsewhere: "monitor",
};

export const EmptyState = component({
  id: "empty-state",
  name: ["空状态", "Empty state"],
  purpose: ["没有内容可显示时的一句实话，说明原因并给出退路；不用于加载失败或正在加载。", "One plain sentence when nothing is shown, telling why and offering a way out; never for a failure or a load in progress."],
  props: {
    reason: s.words(),
    detail: s.optional(s.words()),
    icon: s.optional(s.icon()),
    kind: s.preset(s.choice("empty", "filtered", "off", "locked", "elsewhere"), "empty"),
    density: s.preset(s.choice("page", "inline"), "page"),
    primary: s.optional(s.own<EmptyExit>()),
    exits: s.optional(s.own<readonly EmptyExit[]>()),
    announce: s.preset(s.flag(), false),
  },
  words: {},
  role: "region",
  keys: [{ press: "Tab", does: ["移到退路按钮", "Moves to the exit buttons"] }],
  states: {
    empty: ["还没有内容", "Nothing here yet"],
    filtered: ["筛选后没有结果", "No matches for filters"],
    off: ["模块已停用", "Module switched off"],
    locked: ["维护者已锁定停用", "Locked off by maintainer"],
    elsewhere: ["这台设备用不了", "Works on another device"],
    inline: ["窄栏或块内的紧凑态", "Compact inside a column or block"],
    busy: ["正在执行退路操作", "Exit action running"],
  },
}, ui => ({ reason, detail, icon, kind, density, primary, exits, announce }) => {
  const glyph = icon ?? FALLBACK_ICON[kind];
  const quiet = exits?.slice(0, 2) ?? [];
  const hasActions = Boolean(primary) || quiet.length > 0;
  const note = detail ?? primary?.blocked;
  return createElement("div", {
    ...ui.at(undefined, { kind, density }),
    role: announce ? "status" : "region",
    "aria-live": announce ? "polite" : undefined,
    "aria-labelledby": ui.id("reason"),
  },
  glyph && createElement("span", ui.at("icon"), createElement(Icon, { name: glyph })),
  createElement("p", { ...ui.at("reason"), id: ui.id("reason") }, ui.say(reason)),
  note && createElement("p", ui.at("detail"), ui.say(note)),
  hasActions && createElement("div", ui.at("exits"),
    primary && createElement(Button, { label: primary.label, tone: kind === "empty" ? "main" : "quiet", icon: primary.icon, blocked: primary.blocked, onPress: primary.onPress }),
    quiet.map((exit, index) => createElement(Button, { key: index, label: exit.label, tone: "quiet", icon: exit.icon, blocked: exit.blocked, onPress: exit.onPress }))));
});

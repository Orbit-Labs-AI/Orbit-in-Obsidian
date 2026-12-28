import { createElement, createRef } from "preact";
import { component, derived, state } from "../../component.ts";
import { Icon } from "../../icon.ts";
import { composing, openLayer, roomOf, type Layer } from "../../layers.ts";
import type { End } from "../../life.ts";
import { opensOf, type From, type Opens } from "../../press.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";
import { KeyHint } from "../key-hint/key-hint.ts";
import { arrange, narrow, startingWith, type Line } from "./lines.ts";

/** From this many lines on, typing narrows the menu. */
const MANY = 9;
/** A pointer may cross other lines on its way into a menu beside. */
const CROSS_MS = 220;
const TYPED_MS = 700;
const BESIDE_PX = 240;

export type Lines = readonly Line[] | (() => readonly Line[]);
/** The menu from which another one opens beside its line. The one beside it shows what this line offers now, and nothing without it. */
type Above = { readonly root: Layer; readonly origin: From; readonly keys: boolean; line(): Line | undefined; ask(): void };
type Nested = From & { readonly above?: Above };
const linesOf = (line: Line | undefined) => (line?.onPress as { readonly lines?: Lines } | undefined)?.lines;

export const Menu = component({
  id: "menu",
  name: ["菜单", "Menu"],
  purpose: ["一列命令，选一个就收起。几个模块的命令合成一份，顺序总是一样。", "A list of commands that closes with the choice. Commands of several modules make one list, always in the same order."],
  props: {
    lines: s.own<Lines>(),
    /** Without it the menu is called like the button that opened it. */
    label: s.optional(s.words()),
    layer: s.own<Layer>(),
    from: s.own<Nested>(),
  },
  words: { search: ["搜索", "Search"], nothing: ["没有匹配的选项", "No matching commands"] },
  role: "menu",
  keys: [
    { press: "ArrowDown", does: ["到下一行", "Goes to the next line"] }, { press: "ArrowUp", does: ["到上一行", "Goes to the line before"] },
    { press: "Home", does: ["到第一行", "Goes to the first line"] }, { press: "End", does: ["到最后一行", "Goes to the last line"] },
    { press: "ArrowRight", does: ["打开旁边的菜单", "Opens the menu beside"] }, { press: "ArrowLeft", does: ["收起旁边的菜单", "Closes the menu beside"] },
    { press: "Enter", does: ["执行这一行", "Does what the line says"] }, { press: " ", does: ["执行这一行", "Does what the line says"] },
    { press: "Escape", does: ["收起，不执行", "Closes without doing anything"] },
  ],
  states: {
    rest: ["分成几组，会删除东西的在最后", "In sections; what destroys comes last"],
    checked: ["可以打开和关闭的选项", "Lines that switch something on and off"],
    blocked: ["有一行暂时不能用，并说明原因", "One line cannot be used now, with the reason"],
    beside: ["一行带着自己的菜单", "A line with a menu of its own"],
    searched: ["选项多时可以查找", "With many lines, a field to search"],
  },
}, ui => {
  const { layer, from } = ui.props.peek(), { life } = ui, root = from.above?.root ?? layer, origin = from.above?.origin ?? from;
  const list = createRef<HTMLElement>(), asked = state(""), on = state<string | null>(null), keyed = state(from.above?.keys ?? from.at.matches(":focus-visible")), beside = state<string | null>(null), asks = state(0);
  const given = () => linesOf(from.above?.line()) ?? ui.props.value.lines;
  const all = derived(() => { void asks.value; const lines = given(); return arrange(typeof lines === "function" ? lines() : lines); });
  const lineOf = (id: string) => all.value.flat().find(line => line.id === id);
  const headOf = (id: string) => { const line = lineOf(id); return line && !line.blocked && opensOf(line.onPress) === "menu" ? line : undefined; };
  /** What may be done is asked at the moment of the act, from the first menu to this one; whether this one is still there is the answer of those above. */
  const ask = () => { from.above?.ask(); asks.value += 1; return layer.open; };
  const shown = derived(() => narrow(all.value, asked.value)), flat = derived(() => shown.value.flat());
  const searched = all.peek().flat().length >= MANY, touch = ui.ground.win.peek().matchMedia("(hover: none)").matches;
  const now = derived(() => flat.value.find(line => line.id === on.value) ?? (asked.value ? flat.value[0] : undefined));
  if (keyed.peek()) on.value = flat.peek()[0]?.id ?? null;
  let inner: Layer | null = null, crossing: End | null = null, typed = "", forget: End | null = null, last = "";
  const elementOf = (id: string) => list.current?.querySelector<HTMLElement>(`[data-line="${CSS.escape(id)}"]`) ?? null;
  life.effect(() => { if (beside.value !== null && !headOf(beside.value)) inner?.close("closed"); });

  const openBeside = (id: string, keys: boolean, event: Event) => {
    const line = ask() ? headOf(id) : undefined, at = elementOf(id);
    if (!line || !at || beside.peek() === id) return;
    const below: Nested = { at, ground: ui.ground, life, event, above: { root, origin, keys, line: () => headOf(id), ask } }, opened = (line.onPress as Opens)(below);
    if (!opened) return;
    inner = opened;
    beside.value = on.value = id;
    opened.life.own(() => { if (inner === opened) { inner = null; beside.value = null; } });
  };
  const choose = (id: string, keys: boolean, event: Event) => {
    const line = ask() ? lineOf(id) : undefined;
    if (!line || line.blocked) return;
    if (opensOf(line.onPress) === "menu") return openBeside(id, keys, event);
    const stays = line.checked !== undefined && typeof given() === "function";
    if (!stays) root.close("done");
    try { void Promise.resolve(line.onPress({ ...origin, event })).catch(error => origin.ground.host.report(error, origin.ground)); } catch (error) { origin.ground.host.report(error, origin.ground); }
  };
  const go = (line: Line | undefined) => {
    if (!line) return;
    keyed.value = true;
    on.value = line.id;
    elementOf(line.id)?.scrollIntoView({ block: "nearest" });
  };
  const byKey = (event: KeyboardEvent) => {
    if (composing(event) || event.ctrlKey || event.metaKey || event.altKey) return;
    const field = event.target instanceof (ui.ground.win.peek().HTMLInputElement) ? event.target : null;
    const lines = flat.peek(), line = now.peek(), at = line ? lines.indexOf(line) : -1, { key } = event;
    if (key === "Tab") return root.close("closed");
    if (key === "ArrowDown") go(lines[(at + 1) % lines.length]);
    else if (key === "ArrowUp") go(lines.at(at < 0 ? -1 : at - 1));
    else if (key === "Home" && !field) go(lines[0]);
    else if (key === "End" && !field) go(lines.at(-1));
    else if (key === "Enter" || key === " " && !field) { if (line && !event.repeat) choose(line.id, true, event); }
    else if (key === "ArrowRight" && line && opensOf(line.onPress) === "menu" && (!field || field.selectionStart === field.value.length)) openBeside(line.id, true, event);
    else if (key === "ArrowLeft" && from.above && !field) layer.close("closed");
    else if (key.length === 1 && !field) {
      forget?.();
      forget = life.after(TYPED_MS, () => { typed = ""; });
      go(startingWith(lines, typed += key, at));
    } else return;
    event.preventDefault();
  };
  const cross = (line: Line) => (event: PointerEvent) => {
    const place = `${event.clientX} ${event.clientY}`;
    if (event.pointerType !== "mouse" || place === last) return;
    last = place;
    if (on.peek() === line.id && !keyed.peek()) return;
    keyed.value = false;
    on.value = line.id;
    crossing?.();
    crossing = life.after(CROSS_MS, () => { if (beside.peek() !== line.id) inner?.close("closed"); openBeside(line.id, false, event); });
  };
  const leave = () => { crossing?.(); crossing = null; last = ""; if (!searched) on.value = beside.peek(); };

  let kept = false;
  ui.drawn(() => {
    if (kept || !list.current) return;
    kept = true;
    if (searched) Object.assign(list.current.style, { minWidth: `${list.current.offsetWidth}px`, minHeight: `${Math.min(list.current.offsetHeight, roomOf(ui.ground.win.peek()).height / 2)}px` });
  });
  return ({ label }) => {
    const current = now.value, sections = shown.value, marks = all.value.flat().some(line => line.icon || line.checked !== undefined);
    const idOf = (line: Line) => ui.id(`line-${line.id.replace(/\s/g, "-")}`);
    const line = (one: Line) => {
      const opens = opensOf(one.onPress) === "menu", more = one.blocked ?? one.note, id = idOf(one);
      return createElement("div", {
        ...ui.at("line", { line: one.id, on: current === one && (keyed.value ? "keys" : "pointer"), blocked: Boolean(one.blocked), danger: one.section === "danger" }),
        key: one.id, id, role: searched ? "option" : one.checked === undefined ? "menuitem" : "menuitemcheckbox",
        "aria-labelledby": `${id}-name`, "aria-describedby": more ? `${id}-more` : undefined, "aria-disabled": one.blocked ? true : undefined, "aria-checked": one.checked, "aria-selected": searched ? current === one : undefined,
        "aria-haspopup": opens ? "menu" : undefined, "aria-expanded": opens ? beside.value === one.id : undefined,
        onPointerMove: cross(one), onClick: (event: MouseEvent) => choose(one.id, false, event),
      },
      marks && createElement("span", ui.at("sign"), one.checked ? createElement(Icon, { name: "check" }) : one.icon ? createElement(Icon, { name: one.icon }) : null),
      createElement("span", ui.at("words"), createElement("span", { class: "orbit", id: `${id}-name` }, ui.say(one.label)), more && createElement("span", { ...ui.at("note"), id: `${id}-more` }, ui.say(more))),
      one.keys && createElement(KeyHint, { keys: one.keys }),
      opens && createElement("span", ui.at("beside"), createElement(Icon, { name: "chevron-right" })));
    };
    const active = current && idOf(current);
    return createElement("div", { ...ui.at(), role: "none", onKeyDown: byKey, onPointerLeave: leave },
      createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, label ? ui.say(label) : from.at.textContent),
      searched && createElement("input", {
        ...ui.at("search"), type: "text", role: "combobox", value: asked.value, placeholder: ui.say("search"), autocomplete: "off", spellcheck: false, "data-first": touch ? undefined : "",
        "aria-labelledby": ui.id("label"), "aria-expanded": true, "aria-controls": ui.id("list"), "aria-autocomplete": "list", "aria-activedescendant": active,
        onInput: (event: InputEvent) => { inner?.close("closed"); asked.value = (event.currentTarget as HTMLInputElement).value; on.value = null; },
      }),
      createElement("div", { ...ui.at("list"), ref: list, id: ui.id("list"), role: searched ? "listbox" : "menu", tabIndex: -1, "data-first": searched && !touch ? undefined : "", "aria-labelledby": ui.id("label"), "aria-activedescendant": searched ? undefined : active },
        sections.map(lines => createElement("div", { ...ui.at("section", { last: lines[0]!.section === "danger" }), key: lines[0]!.section ?? "other", role: "none" }, lines.map(line))),
        !sections.length && createElement("p", { ...ui.at("nothing"), role: "status" }, ui.say("nothing"))));
  };
});

/** Which side of a line has room for a menu; on a phone neither has, so it lies below. */
function sideOf(from: From): "after" | "below" {
  const room = roomOf(from.ground.win.peek()), { left, right } = from.at.getBoundingClientRect();
  return room.left + room.width - right < BESIDE_PX && left - room.left < BESIDE_PX ? "below" : "after";
}

/** What an action or a line does that opens a menu. Lines given as a function follow what they read while the menu is open, so one that switches something leaves it open. */
export function menu(lines: Lines, { label }: { readonly label?: Words } = {}): Opens {
  const open = (from: Nested) => {
    const layer = openLayer(from.ground, from.life, { kind: "menu", anchor: from.at, spot: from.spot, side: from.above ? sideOf(from) : "below", draw: layer => createElement(Menu, { lines, label, layer, from }) });
    layer?.element.setAttribute("role", "none");
    return layer;
  };
  return Object.assign(open, { opens: "menu", lines } as const);
}

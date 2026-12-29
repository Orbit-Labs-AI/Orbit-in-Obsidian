import { createElement, createRef } from "preact";
import { component, derived, state } from "../../component.ts";
import { Icon } from "../../icon.ts";
import { composing, openLayer, roomOf, type Layer } from "../../layers.ts";
import type { End } from "../../life.ts";
import { follow, opensOf, type From, type Opens } from "../../press.ts";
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
type Offer = { readonly lines: Lines; readonly label?: Words | undefined };
/** The menu from which another one opens beside its line. */
type Above = { readonly root: Layer; readonly origin: From; readonly keys: boolean; ask(): void };
type Nested = From & { readonly above?: Above };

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
  words: { search: ["搜索", "Search"], nothing: ["没有匹配的命令", "No matching commands"] },
  role: "menu",
  keys: [
    { press: "ArrowDown", does: ["到下一行", "Goes to the next line"] }, { press: "ArrowUp", does: ["到上一行", "Goes to the line before"] },
    { press: "Home", does: ["到第一行", "Goes to the first line"] }, { press: "End", does: ["到最后一行", "Goes to the last line"] },
    { press: "ArrowRight", does: ["打开旁边的菜单，或到右边一列", "Opens the menu beside, or goes to the column at the right"] }, { press: "ArrowLeft", does: ["收起旁边的菜单，或到左边一列", "Closes the menu beside, or goes to the column at the left"] },
    { press: "Enter", does: ["执行这一行", "Does what the line says"] }, { press: " ", does: ["执行这一行", "Does what the line says"] },
    { press: "Escape", does: ["收起，不执行", "Closes without doing anything"] },
  ],
  states: {
    rest: ["分成几组，会删除东西的在最后", "In sections; what destroys comes last"],
    checked: ["可以打开和关闭的选项，打开的在行尾有勾", "Lines that switch something on and off, with a check at the end of those that are on"],
    chosen: ["每行保留图标，选中的在行尾有勾；其他页面排成两列", "Every line keeps its sign, and a check at its end marks what is chosen; other pages stand in two columns"],
    blocked: ["有一行暂时不能用，并说明原因", "One line cannot be used now, with the reason"],
    beside: ["一行带着自己的菜单", "A line with a menu of its own"],
    searched: ["选项多时可以查找", "With many lines, a field to search"],
  },
}, ui => {
  const { layer, from } = ui.props.peek(), { life } = ui, root = from.above?.root ?? layer, origin = from.above?.origin ?? from;
  const list = createRef<HTMLElement>(), asked = state(""), on = state<string | null>(null), keyed = state(from.above?.keys ?? from.at.matches(":focus-visible")), beside = state<string | null>(null), asks = state(0);
  const offer = () => layer.offer.value as Offer | null ?? ui.props.value;
  const all = derived(() => { void asks.value; const { lines } = offer(); return arrange(typeof lines === "function" ? lines() : lines); });
  const lineOf = (id: string) => all.value.flat().find(line => line.id === id);
  const headOf = (id: string) => { const line = lineOf(id); return line && !line.blocked && opensOf(line.onPress) === "menu" ? line : undefined; };
  /** What may be done is asked at the moment of the act, from the first menu to this one; whether this one is still there is the answer of those above. */
  const ask = () => { from.above?.ask(); asks.value += 1; return layer.open; };
  const shown = derived(() => narrow(all.value, asked.value)), flat = derived(() => shown.value.flat());
  const searched = all.peek().flat().length >= MANY, touch = ui.host.hands.peek().keyboard === "screen";
  const now = derived(() => flat.value.find(line => line.id === on.value) ?? (asked.value ? flat.value[0] : undefined));
  if (keyed.peek()) on.value = flat.peek()[0]?.id ?? null;
  let inner: Layer | null = null, crossing: End | null = null, typed = "", forget: End | null = null, last = "";
  const elementOf = (id: string) => list.current?.querySelector<HTMLElement>(`[data-line="${CSS.escape(id)}"]`) ?? null;
  life.effect(() => { if (beside.value !== null && inner) follow(inner, headOf(beside.value)?.onPress); });

  const openBeside = (id: string, keys: boolean, event: Event) => {
    const line = ask() ? headOf(id) : undefined, at = elementOf(id);
    if (!line || !at || beside.peek() === id) return;
    const below: Nested = { at, ground: ui.ground, life, event, above: { root, origin, keys, ask } }, opened = (line.onPress as Opens)(below);
    if (!opened) return;
    inner = opened;
    beside.value = on.value = id;
    opened.life.own(() => { if (inner === opened) { inner = null; beside.value = null; } });
  };
  const choose = (id: string, keys: boolean, event: Event) => {
    const line = ask() ? lineOf(id) : undefined;
    if (!line || line.blocked) return;
    if (opensOf(line.onPress) === "menu") return openBeside(id, keys, event);
    const stays = line.checked !== undefined && typeof offer().lines === "function";
    if (!stays) root.close("done");
    try { void Promise.resolve(line.onPress({ ...origin, event })).catch(error => origin.ground.host.report(error, origin.ground)); } catch (error) { origin.ground.host.report(error, origin.ground); }
  };
  const go = (line: Line | undefined) => {
    if (!line) return;
    keyed.value = true;
    on.value = line.id;
    elementOf(line.id)?.scrollIntoView({ block: "nearest" });
  };
  /** Where a line stands in its section, which may have more than one column. */
  const placeOf = (line: Line) => {
    const block = shown.peek().find(lines => lines.includes(line))!, box = elementOf(line.id)?.parentElement;
    return { block, at: block.indexOf(line), wide: box ? ui.ground.win.peek().getComputedStyle(box).gridTemplateColumns.split(" ").length : 1 };
  };
  const down = (lines: readonly Line[], line: Line | undefined) => {
    if (!line) return lines[0];
    const { block, at, wide } = placeOf(line), end = block.length - 1;
    return Math.floor(at / wide) < Math.floor(end / wide) ? block[Math.min(at + wide, end)] : lines[(lines.indexOf(block[end]!) + 1) % lines.length];
  };
  const up = (lines: readonly Line[], line: Line | undefined) => {
    if (!line) return lines.at(-1);
    const { block, at, wide } = placeOf(line);
    return at >= wide ? block[at - wide] : lines.at(lines.indexOf(block[0]!) - 1);
  };
  const across = (line: Line, by: 1 | -1) => {
    const { block, at, wide } = placeOf(line), to = at + by;
    return to >= 0 && Math.floor(to / wide) === Math.floor(at / wide) ? block[to] : undefined;
  };
  const byKey = (event: KeyboardEvent) => {
    if (composing(event) || event.ctrlKey || event.metaKey || event.altKey) return;
    const field = event.target instanceof (ui.ground.win.peek().HTMLInputElement) ? event.target : null;
    const lines = flat.peek(), line = now.peek(), at = line ? lines.indexOf(line) : -1, { key } = event;
    const beyond = line && (key === "ArrowRight" && (!field || field.selectionStart === field.value.length) ? across(line, 1) : key === "ArrowLeft" && !field?.selectionStart ? across(line, -1) : undefined);
    if (key === "Tab") return root.close("closed");
    if (key === "ArrowDown") go(down(lines, line));
    else if (key === "ArrowUp") go(up(lines, line));
    else if (beyond) go(beyond);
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
  return () => {
    const { label } = offer(), current = now.value, sections = shown.value, every = all.value.flat(), marks = every.some(line => line.icon), ticks = every.some(line => line.checked !== undefined || line.current);
    const idOf = (line: Line) => ui.id(`line-${line.id.replace(/\s/g, "-")}`);
    const line = (one: Line) => {
      const opens = opensOf(one.onPress) === "menu", more = one.blocked ?? one.note, id = idOf(one);
      return createElement("div", {
        ...ui.at("line", { line: one.id, on: current === one && (keyed.value ? "keys" : "pointer"), blocked: Boolean(one.blocked), danger: one.section === "danger", level: one.level }),
        key: one.id, id, role: searched ? "option" : one.checked === undefined ? "menuitem" : "menuitemcheckbox",
        "aria-labelledby": `${id}-name`, "aria-describedby": more ? `${id}-more` : undefined, "aria-disabled": one.blocked ? true : undefined, "aria-checked": one.checked, "aria-current": one.current ? "page" : undefined, "aria-selected": searched ? current === one : undefined,
        "aria-haspopup": opens ? "menu" : undefined, "aria-expanded": opens ? beside.value === one.id : undefined,
        onPointerMove: cross(one), onClick: (event: MouseEvent) => choose(one.id, false, event),
      },
      marks && createElement("span", ui.at("sign"), one.icon ? createElement(Icon, { name: one.icon }) : null),
      createElement("span", ui.at("words"), createElement("span", { class: "orbit", id: `${id}-name` }, ui.say(one.label)), more && createElement("span", { ...ui.at("note"), id: `${id}-more` }, ui.say(more))),
      one.keys && createElement(KeyHint, { keys: one.keys }),
      ticks && createElement("span", ui.at("check"), one.checked || one.current ? createElement(Icon, { name: "check" }) : null),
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
        sections.map(lines => createElement("div", { ...ui.at("section", { last: lines[0]!.section === "danger" || lines[0]!.section === "places", places: lines[0]!.section === "places" }), key: lines[0]!.section ?? "other", role: "none" }, lines.map(line))),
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
  return Object.assign(open, { opens: "menu", lines, label } as const);
}

import { createElement, createRef } from "preact";
import { component, derived, state } from "../../component.ts";
import { hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { pressing } from "../../press.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
import { choiceMenu } from "../menu/choices.ts";

export type IconChoice = {
  readonly id: string;
  readonly label: Words;
  /** Without one the name's first letters stand there, so that two choices can be told apart. */
  readonly icon?: string | undefined;
};

/** Nobody swipes past more signs than this; the rest is found by name. */
const MOST = 40;
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}]/u;

/** One wide sign or two narrow ones: 项, 🌱, Pr, 02. */
export function lettersOf(name: string): string {
  const [first = "", second = ""] = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(name.trim())].map(({ segment }) => segment);
  const wide = (sign: string) => WIDE.test(sign) && !/^\d/.test(sign);
  return wide(first) || wide(second) || !second.trim() ? first : first + second;
}

export const IconRow = component({
  id: "icon-row",
  name: ["图标行", "Icon row"],
  purpose: ["一排图标，最多选中一个；选中的写出名字，再按一下就取消。后面的用手指或滚轮划过去，看不到的在“+4”里按名字列出。", "A row of icons of which one at most is chosen. The chosen one says its name, and pressing it again takes the choice back. A finger or the wheel moves on to the rest, and “+4” lists by name what is out of sight."],
  props: {
    /** What is chosen here; read aloud, not shown. */
    label: s.words(),
    choices: s.own<readonly IconChoice[]>(),
    chosen: s.own<string | null>(),
    /** With null when the chosen one is pressed again. */
    onChoose: s.act<[id: string | null]>(),
  },
  words: { more: ["另有 {count} 个", "{count} more"] },
  role: "toolbar",
  keys: [
    { press: "ArrowRight", does: ["到下一个", "Goes to the next"] }, { press: "ArrowLeft", does: ["到上一个", "Goes to the one before"] },
    { press: "Home", does: ["到第一个", "Goes to the first"] }, { press: "End", does: ["到最后一个", "Goes to the last"] },
    { press: "Enter", does: ["选中，或取消选中", "Chooses it, or takes the choice back"] },
  ],
  states: {
    rest: ["没有选中的", "None is chosen"],
    chosen: ["选中的写出名字", "The chosen one says its name"],
    letters: ["没有图标的写出名字的头一两个字", "Without an icon, the first letters of the name"],
    more: ["放不下的在“+4”里", "What has no room is behind “+4”"],
  },
}, ui => {
  const bar = createRef<HTMLElement>(), track = createRef<HTMLElement>(), group = createRef<HTMLElement>();
  const unseen = state<readonly string[]>([]), stop = state<string | null>(null);
  const shown = () => {
    const { choices, chosen } = ui.props.value, first = choices.slice(0, MOST), far = choices.slice(MOST).find(({ id }) => id === chosen);
    return far ? [...first, far] : first;
  };
  const buttons = () => [...group.current?.children ?? []] as HTMLElement[];
  let sought: string | null = null;
  const look = () => {
    if (!bar.current || !track.current) return;
    const at = track.current, all = buttons(), { chosen } = ui.props.peek(), { left, right } = at.getBoundingClientRect();
    if (chosen !== sought) {
      sought = chosen;
      const box = all.find(({ dataset }) => dataset.choice === chosen)?.getBoundingClientRect();
      if (box && (box.left < left || box.right > right)) at.scrollLeft += box.left < left || box.width > right - left ? box.left - left : box.right - right;
    }
    const out = at.scrollWidth <= bar.current.clientWidth ? [] : all.filter(button => {
      const box = button.getBoundingClientRect();
      return box.left < left - 1 || box.right > right + 1;
    }).map(({ dataset }) => dataset.choice!);
    if (out.join("\n") !== unseen.peek().join("\n")) unseen.value = out;
  };
  const choices = pressing(ui, () => ({ blocked: undefined, onPress: ({ at }) => {
    const id = (at as HTMLElement).dataset.choice!, { chosen, onChoose } = ui.props.peek();
    return onChoose(id === chosen ? null : id);
  } }));
  const outside = derived(() => {
    const near = new Set(shown().map(({ id }) => id)), out = new Set(unseen.value);
    return ui.props.value.choices.filter(({ id }) => out.has(id) || !near.has(id));
  });
  const rest = derived(() => choiceMenu(ui.props.value.label, outside.value, ({ id, label, icon }) => ({
    id, label, icon, checked: ui.props.value.chosen === id || undefined, onPress: () => ui.props.peek().onChoose(ui.props.peek().chosen === id ? null : id),
  })));
  const more = pressing(ui, () => ({ blocked: undefined, onPress: rest.value }));
  const byKey = (event: KeyboardEvent) => {
    const all = [...bar.current!.querySelectorAll<HTMLElement>("button")], at = all.indexOf(event.target as HTMLElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    all[(to + all.length) % all.length]!.focus();
  };
  const come = (event: FocusEvent) => { stop.value = (event.target as HTMLElement).dataset.choice ?? ""; };
  let watched = false;
  ui.drawn(() => {
    if (ui.props.peek().chosen !== sought) look();
    if (watched || !bar.current || !track.current || !group.current) return;
    watched = true;
    const sizes = ui.life.sizes(look);
    for (const element of [bar.current, track.current, group.current]) sizes.add(element);
    ui.life.on(track.current, "wheel", event => {
      const at = track.current!;
      if (at.scrollWidth <= at.clientWidth + 1 || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      at.scrollLeft += event.deltaY;
    }, { passive: false });
    hint(ui.ground, ui.life, group.current, {
      at: target => target.closest<HTMLElement>("[data-choice]"),
      text: part => { const words = part.lastElementChild as HTMLElement; return part.dataset.chosen === undefined || words.getClientRects().length === 0 || words.scrollWidth > words.clientWidth + 1 ? words.textContent : null; },
    });
  });
  return ({ label, chosen }) => {
    const all = shown(), count = outside.value.length, first = all.some(({ id }) => id === chosen) ? chosen : all[0]?.id;
    const at = stop.value === "" && count > 0 || all.some(({ id }) => id === stop.value) ? stop.value : first;
    return createElement("div", { ...ui.at(), ref: bar, role: "toolbar", "aria-labelledby": ui.id("label"), onKeyDown: byKey, onFocusIn: come },
      createElement("span", { id: ui.id("label"), hidden: true, class: "orbit" }, ui.say(label)),
      createElement("div", { ...ui.at("track"), ref: track, "data-ignore-swipe": "true", onScroll: look },
        createElement("div", { ...ui.at("group"), ref: group }, all.map(({ id, icon, label }) => createElement("button", {
          ...ui.at("choice", { choice: id, chosen: id === chosen, out: unseen.value.includes(id) }), key: id, type: "button", "aria-pressed": id === chosen, tabIndex: id === at ? undefined : -1, onClick: choices.press,
        },
        icon ? createElement(Icon, { name: icon }) : createElement("span", { ...ui.at("letters"), "aria-hidden": "true" }, lettersOf(ui.say(label))),
        createElement("span", { ...ui.at("name"), "data-unseen": id === chosen ? undefined : "" }, ui.say(label)))))),
      count > 0 && createElement("button", { ...ui.at("more"), type: "button", tabIndex: at === "" ? undefined : -1, onClick: more.press, ...more.popup() },
        createElement("span", { class: "orbit", "aria-hidden": "true" }, `+${count}`),
        createElement("span", { class: "orbit", "data-unseen": "" }, ui.say(fill(ui.words("more"), { count })))));
  };
});

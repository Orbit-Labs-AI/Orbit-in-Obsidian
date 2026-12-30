import { createElement, createRef } from "preact";
import { component, type Child, state } from "../../component.ts";
import { Icon } from "../../icon.ts";
import { s } from "../../schema.ts";
import { written } from "../../written.ts";
import { fill, type Words } from "../../words.ts";

/** While the answers are being written: the field that stands in place of the words, and what takes them away. */
type Writing = { readonly field?: Child; readonly end?: Child };
export type Answer = Writing & {
  readonly id: string;
  readonly words: Words;
  /** What speaks for and against it, below the words. */
  readonly note?: Words | undefined;
  /** What speaks for and against it, each in a line of its own. */
  readonly points?: readonly ({ readonly side: "for" | "against"; readonly words: Words } & Writing)[] | undefined;
  /** How many gave it, with the unit, their part of all who answered from 0 to 1, and who they are. As long as nobody may know, it is left out: then nothing takes room or tells it. */
  readonly tally?: { readonly count: Words; readonly share: number; readonly names: readonly Words[] } | undefined;
  /** It can't be given any more, such as one that isn't among the tied. */
  readonly out?: boolean | undefined;
  /** It is what was decided. */
  readonly won?: boolean | undefined;
};

export const Answers = component({
  id: "answers",
  name: ["选项", "Answers"],
  purpose: ["一个问题的各个答案，选一个或几个，按一下就算数；每一项都能写明多少人选、占多大比例、是谁。不能再选以后原样留着，并标出结果。", "The answers to a question, of which one or several can be chosen; a press counts at once. Each can say how many gave it, which part of all that is, and who. When nothing can be chosen anymore they stay as they are, with the outcome marked."],
  props: {
    label: s.words(),
    answers: s.own<readonly Answer[]>(),
    /** What this person has chosen. Whoever draws it decides what a press does: give the answer, change it or take it back. */
    chosen: s.own<readonly string[]>(),
    several: s.preset(s.flag(), false),
    /** Without it the answers are only shown. */
    onPick: s.optional(s.act<[id: string, event: Event]>()),
  },
  words: { more: ["另有 {n} 人", "and {n} more"], people: ["{n} 人", "{n} people"], won: ["（结果）", "(the outcome)"], for: ["优点：", "For: "], against: ["缺点：", "Against: "] },
  role: "radiogroup",
  keys: [
    { press: "ArrowDown", does: ["只能选一个时：到下一个，不改变选择", "Where one can be chosen: goes to the next, without choosing it"] }, { press: "ArrowUp", does: ["到上一个", "Goes to the one before"] },
    { press: " ", does: ["选它；可选几个时再按一次取消", "Chooses it; where several can be chosen, a second time takes it back"] },
  ],
  states: {
    one: ["选一个，写明票数、比例和姓名", "One can be chosen; with count, part and names"],
    several: ["可以选几个", "Several can be chosen"],
    shown: ["只显示，结果带勾", "Only shown; a check marks the outcome"],
    hidden: ["还不能知道票数，什么也不透露", "Nobody may know the count yet, and nothing gives it away"],
    out: ["有的已经不能选", "Some can no longer be chosen"],
    long: ["很长的选项和很多姓名", "Long answers and many names"],
  },
}, ui => {
  const root = createRef<HTMLElement>(), open = state<ReadonlySet<string>>(new Set()), fits = state<ReadonlyMap<string, number>>(new Map());
  let watched = false;
  const byKey = (event: KeyboardEvent) => {
    const all = [...root.current!.querySelectorAll<HTMLElement>("[role=radio]")], at = all.indexOf(event.target as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    all[(to + all.length) % all.length]!.focus();
  };
  /** Asked again at the moment of the press: since it was drawn the vote may have ended or the answer gone. */
  const pick = (id: string, event: Event) => {
    const { answers, onPick } = ui.props.peek();
    if (answers.some(one => one.id === id && !one.out)) onPick?.(id, event);
  };
  const unfold = (id: string) => { const next = new Set(open.peek()); if (!next.delete(id)) next.add(id); open.value = next; };
  const wide = (element: Element) => element.getBoundingClientRect().width;
  /** No name is ever cut: as many as fit stand in the line, before the number of the others. What is measured never depends on what was found, or the page would go on measuring for ever. */
  const measure = () => {
    const found = new Map<string, number>();
    for (const line of root.current!.querySelectorAll<HTMLElement>("[data-of]")) {
      const [names, [more]] = [...line.children].slice(0, 2).map(one => [...one.children].map(wide)) as [number[], [number]], room = wide(line.parentElement!) - parseFloat(ui.ground.win.peek().getComputedStyle(line).marginInlineStart) - 1;
      let fit = names.length, used = names.reduce((sum, one) => sum + one, 0);
      if (used > room) for (used += more; fit > 0 && used > room;) used -= names[--fit]!;
      found.set(line.dataset["of"]!, fit);
    }
    if (JSON.stringify([...found]) !== JSON.stringify([...fits.peek()])) fits.value = found;
  };
  ui.drawn(() => {
    if (!root.current) return;
    measure();
    if (!watched) ui.life.size(root.current, measure);
    watched = true;
  });

  return ({ label, answers, chosen, several, onPick }) => {
    const live = onPick !== undefined, signs = live || answers.some(one => one.won), first = answers.findIndex(one => chosen.includes(one.id)), stop = first < 0 ? answers.findIndex(one => !one.out) : first;
    return createElement("div", { ...ui.at(undefined, { signs }), ref: root, role: !live ? "list" : several ? "group" : "radiogroup", "aria-labelledby": ui.id("label"), onKeyDown: live && !several ? byKey : undefined },
      createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
      answers.map(({ id, words, note, points = [], tally, out, won, field, end }, index) => {
        if (field) return createElement("div", { ...ui.at("answer", { writing: true }), key: id, role: "listitem" },
          createElement("div", ui.at("row"), field, end && createElement("span", ui.at("end"), end)),
          points.map(({ side, field, end }, at) => createElement("div", { ...ui.at("row"), key: at }, createElement(Icon, { name: side === "for" ? "plus" : "minus" }), field, end && createElement("span", ui.at("end"), end))));
        const mine = chosen.includes(id), of = (part: string) => ui.id(`${part}-${index}`), all = (tally?.names ?? []).map(one => ui.say(one)), comma = ui.say(["、", ", "]);
        const unfolded = open.value.has(id), fit = fits.value.get(id) ?? all.length, rest = all.length - fit, says = all.length > 0, unfolds = unfolded || rest > 0;
        const told = (word: "more" | "people", n: number) => ui.say(fill(ui.words(word), { n }));
        const inside = [
          signs && createElement("i", { ...ui.at("sign"), key: "sign", "aria-hidden": "true" }, (won || several && mine) && createElement(Icon, { name: "check" })),
          createElement("span", { ...ui.at("words"), key: "words", id: of("words") }, written(ui.say(words), ui.host), won && createElement("span", { class: "orbit", "data-unseen": "" }, " ", ui.say(ui.words("won")))),
          tally && createElement("span", { ...ui.at("count"), key: "count", id: of("count") }, ui.say(tally.count)),
          note && createElement("span", { ...ui.at("note"), key: "note", id: of("note") }, written(ui.say(note), ui.host, "short")),
          points.length > 0 && createElement("span", { ...ui.at("points"), key: "points", id: of("points") }, points.map(({ side, words }, at) => createElement("span", { ...ui.at("point"), key: at },
            createElement(Icon, { name: side === "for" ? "plus" : "minus" }), createElement("span", { class: "orbit", "data-unseen": "" }, ui.say(ui.words(side))), createElement("span", ui.at("said"), written(ui.say(words), ui.host))))),
          tally && createElement("i", { ...ui.at("share"), key: "share", "aria-hidden": "true", style: { "--orbit-share": tally.share } }),
        ];
        return createElement("div", { ...ui.at("answer", { mine, won: Boolean(won), out: Boolean(out) }), key: id, role: live ? "none" : "listitem" },
          !live ? createElement("div", ui.at("press"), inside) : createElement("button", {
            ...ui.at("press"), type: "button", role: several ? "checkbox" : "radio", "aria-checked": mine, "aria-disabled": out ? true : undefined, tabIndex: several || index === stop ? 0 : -1,
            "aria-labelledby": of("words"), "aria-describedby": [tally && of("count"), note && of("note"), points.length > 0 && of("points"), says && of("names")].filter(Boolean).join(" ") || undefined, onClick: (event: Event) => { pick(id, event); },
          }, inside),
          tally && live && !says && createElement("span", { ...ui.at("names"), "aria-hidden": "true" }),
          says && createElement(unfolds ? "button" : "p", {
            ...ui.at("names", { open: unfolded }), "data-of": id, ...unfolds && { type: "button", "aria-expanded": unfolded, onClick: () => { unfold(id); } },
          },
          createElement("span", { ...ui.at("all"), id: of("names"), "data-unseen": "" }, all.map((one, at) => createElement("span", { class: "orbit", key: at }, one, at < all.length - 1 && comma))),
          createElement("span", { ...ui.at("probe"), "data-unseen": "", "aria-hidden": "true" }, createElement("span", { class: "orbit" }, "\u00a0", told("more", all.length))),
          createElement("span", { ...ui.at("line"), "aria-hidden": "true" }, (unfolded ? all : all.slice(0, fit)).join(comma), rest > 0 && !unfolded && (fit ? " " + told("more", rest) : told("people", rest)))));
      }));
  };
});

import type { LineWord, Press, SettingsStay } from "../../contracts/config.ts";
import { component, h, s, SettingIntro, Segmented, state, WindowSample, type WindowColors, type Words } from "../../ui/index.ts";
import { toWords } from "./sentence.ts";

export type Choice = Extract<LineWord, { readonly choose: readonly unknown[] }>;
/** What the button that ends the first page does, for each choice that is marked and not made yet. */
export type Offers = Map<string, Press>;

/** The choice of a line whose every option can be shown. */
export const picturedIn = (places: Readonly<Record<string, LineWord>>): Choice | undefined =>
  Object.values(places).find((word): word is Choice => "choose" in word && word.choose.every(({ sample }) => sample !== undefined));

const fill = ([zh, en]: Words, [name, english]: Words): Words => [zh.replace("{name}", name), en.replace("{name}", english)];

export const PicturedChoice = component({
  id: "config-pictured-choice",
  name: ["带小图的选择", "Choice with pictures"],
  purpose: ["首页上让人先看到再选：点一下，窗口就换上；事先选中的那一项，按“开始使用”才换上。", "Shows on the first page what can be chosen. A press puts it on the window; what is marked beforehand is put on only by the button that ends the page."],
  props: {
    id: s.text(),
    word: s.own<Choice>(),
    offers: s.own<Offers>(),
    /** Answers whether it was done. */
    choose: s.own<(act: Press) => Promise<boolean>>(),
  },
  words: {
    here: ["点一下即可预览效果，以后也能在设置里更换。", "Select one to apply it right away. You can change it in Settings later."],
    offered: ["点击“开始使用”会应用“{name}”，也可以先点选预览，以后还能在设置里更换。", "Select Start to apply “{name}”, or choose either option to preview it first. You can change it in Settings later."],
  },
  role: "group",
  keys: [],
  states: { rest: ["窗口现在的外观选中", "What the window wears is marked"], offered: ["事先选中另一种", "The other one is marked beforehand"] },
}, ui => {
  const { id, word, offers } = ui.props.peek(), marked = state(word.offer ?? word.now), before = state<Readonly<Record<string, WindowColors>>>({});
  const offer = word.choose.find(one => one.id === word.offer);
  if (offer) offers.set(id, offer.act);
  ui.life.own(() => { offers.delete(id); });
  let now = word.now;
  /** The window is about to change: what it looks like at this moment is kept for its picture. */
  const keepColors = () => {
    const { word } = ui.props.peek(), names = word.choose.flatMap(({ sample }) => typeof sample === "object" ? Object.keys(sample) : []);
    const seen = ui.ground.win.peek().getComputedStyle(ui.ground.win.peek().document.body);
    before.value = Object.fromEntries(word.choose.filter(({ sample }) => sample === "now").map(one => [one.id, Object.fromEntries(names.map(name => [name, seen.getPropertyValue(name)]))]));
  };
  const pick = async (to: string) => {
    const { word, choose } = ui.props.peek(), option = word.choose.find(one => one.id === to);
    offers.delete(id);
    if (!option || to === word.now) return;
    keepColors();
    if (!await choose(option.act)) marked.value = ui.props.peek().word.now;
  };
  return ({ word }) => {
    if (now !== word.now) { now = word.now; marked.value = now; offers.delete(id); }
    const asked = marked.value !== word.now && offers.has(id) ? word.choose.find(one => one.id === marked.value) : undefined;
    return [
      h(Segmented, {
        key: "choice", label: toWords(word.name), along: "pictures", value: marked,
        options: word.choose.map(({ id, caption, sample }) => {
          const colors = typeof sample === "object" ? sample : sample === "now" ? undefined : before.value[id];
          return { id, label: toWords(caption), picture: h(WindowSample, colors ? { colors } : {}) };
        }),
        onPick: to => { void pick(to); },
      }),
      h(SettingIntro, { key: "hint", text: asked ? fill(ui.words("offered"), toWords(asked.words)) : ui.words("here") }),
    ];
  };
});

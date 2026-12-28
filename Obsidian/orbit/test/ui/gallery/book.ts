import { createElement } from "preact";
import { component, state, type State } from "../../../src/ui/component.ts";
import { EditableWord, Native, Segmented, asWritten, s, sentence, type Option, type Words } from "../../../src/ui/index.ts";
import { groups, stock } from "../../../src/ui/stock.ts";
import { openGallery } from "./gallery.ts";
import { Rules } from "./rules.ts";
import { Sample } from "./sample.ts";
import { open as openWhole } from "./whole.ts";
import whole from "./whole.ts?text";

export type Settings = { readonly theme: State<string>; readonly language: State<string>; readonly size: State<string>; readonly width: State<string>; readonly page: State<string> };
const THEMES: Readonly<Record<string, Words>> = {
  orbit: ["Orbit", "Orbit"], default: ["Obsidian 默认", "Obsidian’s default"], minimal: ["Minimal", "Minimal"], "blue-topaz": ["Blue Topaz", "Blue Topaz"], things: ["Things", "Things"], anuppuccin: ["AnuPpuccin", "AnuPpuccin"], border: ["Border", "Border"],
};
const PAGES: Readonly<Record<string, Words>> = { start: ["样子", "How it looks"], rules: ["规则", "Rules"], whole: ["整段例子", "A whole example"] };
const plain = (text: string) => text.toLowerCase().replace(/[\s-]+/g, "");

/** A place to look things up: a list that finds by name and purpose, and beside it one page. */
export const Book = component({
  id: "gallery-book", name: ["素材库", "Gallery"], purpose: ["", ""], role: "main", props: { settings: s.own<Settings>() },
  words: { find: ["按名字或用途查找", "Find by name or purpose"], nothing: ["没有这样的组件。需要它的话，告诉 @coord-ui。", "There is no such component. If you need it, tell @coord-ui."] }, keys: [], states: {},
}, ui => {
  const asked = state("");
  const e = (tag: string, name: string, ...kids: unknown[]) => createElement(tag, { class: `orbit gallery-${name}` }, ...kids as never[]);
  const pick = (name: Words, options: readonly Option[], value: State<string>) => createElement(EditableWord, { name, change: { options, value } });
  return ({ settings: { theme, language, size, width, page } }) => {
    const wanted = plain(asked.value), [look, mode] = [theme.value.replace(/-(light|dark)$/, ""), theme.value.endsWith("dark") ? "dark" : "light"];
    const fits = ({ declaration }: typeof stock[number]) => !wanted || [declaration.id, ...declaration.name, ...declaration.purpose, ...Object.values(declaration.states).flat()].some(text => plain(text).includes(wanted));
    const found = stock.filter(fits), open = (id: string) => { page.value = id; ui.ground.win.peek().scrollTo(0, 0); };
    const entry = (id: string, name: Words, purpose?: Words) => createElement("li", { key: id, class: "orbit" }, createElement("a", { class: "orbit gallery-entry", href: `#${id}`, "aria-current": page.value === id ? "page" : undefined, onClick: (event: MouseEvent) => { event.preventDefault(); open(id); } }, ui.say(name), purpose && e("span", "entry-purpose", ui.say(purpose))));
    return e("div", "book",
      e("nav", "list",
        createElement("input", { class: "orbit gallery-find", type: "search", value: asked.value, placeholder: ui.say("find"), "aria-labelledby": ui.id("find"), onInput: (event: InputEvent) => { asked.value = (event.currentTarget as HTMLInputElement).value; }, onKeyDown: (event: KeyboardEvent) => { if (event.key === "Enter" && !event.isComposing && found[0]) open(found[0].declaration.id); } }),
        createElement("span", { class: "orbit", id: ui.id("find"), hidden: true }, ui.say("find")),
        !wanted && createElement("ul", { class: "orbit gallery-entries" }, Object.entries(PAGES).map(([id, name]) => entry(id, name))),
        Object.entries(groups).map(([group, name]) => { const own = found.filter(one => one.group === group); return own.length > 0 && createElement("section", { key: group, class: "orbit gallery-group" }, e("h2", "group-name", ui.say(name)), createElement("ul", { class: "orbit gallery-entries" }, own.map(({ declaration }) => entry(declaration.id, declaration.name, wanted ? declaration.purpose : undefined)))); }),
        !found.length && e("p", "quiet", ui.say("nothing"))),
      e("div", "main",
        e("div", "settings", sentence(["看{look}的{mode}外观，用{language}，字号 {size}，{width}。", "Shown in {look}, {mode}, in {language}, at size {size}, {width}."], {
          look: createElement(EditableWord, { name: ["外观", "Look"], value: THEMES[look], change: { slip: close => createElement(Looks, { theme, onPick: close }) } }),
          mode: createElement(EditableWord, { name: ["明暗", "Light or dark"], value: mode === "light" ? ["浅色", "light"] : ["深色", "dark"], change: { turn: () => { theme.value = `${look}-${mode === "light" ? "dark" : "light"}`; } } }),
          language: createElement(EditableWord, { name: ["语言", "Language"], value: language.value === "zh" ? ["中文", "Chinese"] : ["英文", "English"], change: { turn: () => { language.value = language.peek() === "zh" ? "en" : "zh"; } } }),
          size: pick(["字号", "Size"], ["14", "16", "18", "20"].map(id => ({ id, label: asWritten(id) })), size),
          width: pick(["宽度", "Width"], [{ id: "", label: ["占满整个窗口", "as wide as the window"] }, ...["1100", "760", "360"].map(id => ({ id, label: [`宽 ${id} 像素`, `${id} pixels wide`] as Words }))], width),
        }, "side")),
        createElement("div", { class: "orbit gallery-stage", style: width.value ? { maxInlineSize: `${width.value}px` } : {} },
          page.value === "start" ? createElement(Sample, {}) : page.value === "rules" ? createElement(Rules, {}) : page.value === "whole" ? e("article", "whole",
            e("h1", "title", ui.say(["从引入到显示，整段可以照抄", "From the import to the page, ready to copy"])),
            e("p", "purpose", ui.say(["这一段就是下面显示的东西，项目每次检查类型时都会查它。在模块里把最后一行换成 mount(screen, stay, surface => …)，状态就来自 surface.live 和 surface.setting。", "This is the source of what stands below it, and every type check of the project covers it. In a module the last line is mount(screen, stay, surface => …), and the state comes from surface.live and surface.setting."])),
            createElement(Native, { key: language.value, mount: (element, life) => { const shown = openWhole(ui.host, element); life.own(shown.end); } }),
            createElement("pre", { class: "orbit gallery-code gallery-code-whole" }, whole)) : createElement(Native, { key: `${page.value} ${language.value}`, mount: (element, life) => { const shown = openGallery(ui.host, element, page.peek().split(","), true); life.own(() => shown.end()); } }))));
  };
});
/** The looks without their two modes, which are a word of their own. */
const Looks = component({ id: "gallery-looks", name: ["外观", "Looks"], purpose: ["", ""], role: "group", props: { theme: s.own<State<string>>(), onPick: s.act() }, words: {}, keys: [], states: {} }, ui => {
  const [, look, mode] = /^(.*)-(light|dark)$/.exec(ui.props.peek().theme.peek())!, value = state(look!);
  return ({ theme, onPick }) => createElement(Segmented, { label: ["外观", "Look"], options: Object.entries(THEMES).map(([id, label]) => ({ id, label })), value, along: "column", onPick: id => { theme.value = `${id}-${mode}`; onPick(); } });
});

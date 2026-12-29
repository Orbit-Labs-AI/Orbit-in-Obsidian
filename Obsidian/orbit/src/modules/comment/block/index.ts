import { commentModule } from "../../../contracts/comment.ts";
import type { Name } from "../../../kernel/index.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { minimalChange, type Block, type Span } from "../../../shared/markdown/tree.ts";
import {
  ActionRow, Button, counted, fill, h, menu, mount, sentence, state, UnfoldingAction,
  type Child, type Host, type NotePointing, type Words,
} from "../../../ui/index.ts";
import { Blocks, type Chosen, type Step } from "./choose.ts";

const { labels } = commentModule, both = ({ zh, en }: Name): Words => [zh, en];
const words = {
  pick: both(labels["pick-block"]), keys: both(labels["pick-keys"]), take: both(labels.send), leave: ["取消", "Cancel"],
  larger: ["选外面一层", "Outer block"], smaller: ["选里面一层", "Inner block"], more: ["下一块也选上", "Add the next block"], where: ["{what} · {where}", "{what} · {where}"],
} as const satisfies Record<string, Words>;
const kinds: Readonly<Record<Block["kind"] | "embed", Words>> = {
  heading: ["章节", "Section"], paragraph: ["段落", "Paragraph"], list: ["列表", "List"], item: ["列表项", "List item"], table: ["表格", "Table"], row: ["表格行", "Table row"], cell: ["单元格", "Cell"],
  code: ["代码块", "Code block"], formula: ["公式", "Formula"], callout: ["标注", "Callout"], quote: ["引用", "Quote"], footnote: ["脚注", "Footnote"], embed: ["嵌入内容", "Embed"],
  html: ["HTML 块", "HTML block"], comment: ["隐藏注释", "Hidden comment"], rule: ["分隔线", "Divider"], properties: ["属性", "Properties"], linkDefinition: ["链接定义", "Link definition"],
};
const STEPS: Readonly<Record<string, Step>> = { ArrowDown: "next", ArrowUp: "before", ArrowLeft: "out", ArrowRight: "in", Home: "first", End: "last" };

/** Where this place of the old text stands in the new one; what was replaced goes to the edge on its side. */
function moved(before: string, after: string, { from, to }: Span): Span {
  const change = minimalChange(before, after), by = change.insert.length - (change.to - change.from);
  const at = (one: number, edge: number) => one <= change.from ? one : one >= change.to ? one + by : edge;
  return { from: at(from, change.from), to: at(to, change.from + change.insert.length) };
}

/** Somebody chooses a block of the note, or several in a row, by key, with the pointer or by finger. Nothing is written. False where there is nothing to choose. */
export function chooseBlock(host: Host, pointing: NotePointing, take: (text: string, span: Span) => void): boolean {
  const { life, text, strip, place } = pointing;
  let blocks = new Blocks(parse(text.peek())), held: Block | null = null;
  const chosen = state<Chosen | null>(null);
  const show = (next: Chosen | null, reveal: boolean) => { if (next) { chosen.value = next; pointing.frame(blocks.span(next), reveal); } };
  const step = (by: Step, more = false) => show(blocks.step(chosen.peek(), by, more), true);
  const go = () => {
    const now = chosen.peek();
    if (!now) return;
    const { tree } = blocks, span = blocks.span(now);
    life.end();
    take(tree.text, span);
  };

  show(blocks.near(pointing.begin), true);
  if (!chosen.peek()) { life.end(); return false; }
  life.effect(() => {
    const now = text.value, before = blocks.tree.text, was = chosen.peek();
    if (now === before || !was) return;
    const span = moved(before, now, blocks.span(was));
    blocks = new Blocks(parse(now));
    held = null;
    const next = blocks.again(span) ?? blocks.near(span.from);
    if (next) show(next, false); else life.end();
  });

  const nameOf = (now: Chosen): Words => {
    const count = blocks.count(now), only = blocks.tree.inline(now.first)[0], at = blocks.extent(now.first);
    const embed = now.first.kind === "paragraph" && only && "embed" in only && only.embed && only.from === at.from && only.to === at.to;
    const what = now.first !== now.last ? counted(count, "个相邻的块", "block", "blocks") : kinds[embed ? "embed" : now.first.kind], where = blocks.trail(now).join(" › ");
    return where ? fill(words.where, { what, where }) : what;
  };
  const say = ([zh, en]: Words) => host.language.value === "zh" ? zh : en;
  strip.setAttribute("role", "application");
  strip.setAttribute("aria-live", "polite");
  life.effect(() => { strip.ariaLabel = `${say(words.pick)}. ${say(words.keys)}`; });
  const compact = state((strip.clientWidth || pointing.ground.win.peek().innerWidth) < 600);
  life.size(strip, ({ width }) => { compact.value = width < 600; });
  const steps = [
    { id: "larger", icon: "maximize-2", label: words.larger, onPress: () => step("out") },
    { id: "smaller", icon: "minimize-2", label: words.smaller, onPress: () => step("in") },
    { id: "more", icon: "list-plus", label: words.more, onPress: () => show(blocks.step(blocks.ordered(chosen.peek()!), "next", true), true) },
  ];
  const strips = mount(host, strip, (): Child => chosen.value && [
    h(ActionRow, {
      key: "row", label: words.pick,
      end: [
        h(UnfoldingAction, { key: "leave", icon: "x", words: compact.value ? "icon" : "unfold", label: words.leave, toward: "start", onPress: () => { life.end(); } }),
        h(Button, { key: "take", label: words.take, tone: "main", onPress: go }),
      ],
    }, compact.value
      ? h(UnfoldingAction, { icon: "chevron-down", words: "shown", label: nameOf(chosen.value), onPress: menu(steps) })
      : [sentence(["{name}", "{name}"], { name: nameOf(chosen.value) }),
        ...steps.map(({ id, ...act }) => h(UnfoldingAction, { key: id, words: "shown", ...act }))]),
    !compact.value && pointing.ground.win.value.matchMedia("(hover: hover)").matches && sentence(words.keys, {}, "side"),
  ]);
  life.own(() => { strips.end(); });

  life.on(strip, "keydown", event => {
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    const by = event.target === strip ? STEPS[event.key] : undefined;
    if (event.key === "Escape") life.end();
    else if (event.key === "Enter" && event.target === strip) go();
    else if (by) step(by, event.shiftKey && (by === "next" || by === "before"));
    else return;
    event.preventDefault();
    event.stopPropagation();
  });

  const mine = (event: Event) => { event.preventDefault(); event.stopPropagation(); };
  const under = (event: MouseEvent) => { const at = pointing.at(event); return at === null ? null : blocks.at(at); };
  life.on(place, "pointerdown", event => { event.stopPropagation(); }, { capture: true });
  life.on(place, "mousedown", event => {
    mine(event);
    const at = event.button === 0 ? under(event) : null;
    if (!at) return;
    held = event.shiftKey || event.metaKey || event.ctrlKey ? chosen.peek()!.first : at;
    show({ first: held, last: at }, false);
  }, { capture: true });
  life.on(place, "mousemove", event => {
    const at = held && event.buttons & 1 ? under(event) : null;
    if (at && at !== chosen.peek()!.last) show({ first: held!, last: at }, false);
  }, { capture: true });
  life.on(place, "click", event => { mine(event); held = null; if (event.detail === 2) go(); }, { capture: true });
  for (const type of ["dblclick", "auxclick", "contextmenu"] as const) life.on(place, type, mine, { capture: true });
  return true;
}

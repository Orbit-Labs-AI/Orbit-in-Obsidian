import { Component, createElement, createRef } from "preact";
import { state, type Child, type Example } from "../../../../src/ui/component.ts";
import type { Life } from "../../../../src/ui/life.ts";
import { Thread } from "../../../../src/ui/parts/thread/thread.ts";
import { inLanguage } from "../../../../src/ui/words.ts";
import { Places, type Room } from "../../../../src/ui/parts/margin/layout.ts";
import { Margin, type MarginCard, type MarginContent, type MarginLines } from "../../../../src/ui/parts/margin/margin.ts";

const ROW = 27, TEXT = 420;
const card = (index: number, at: number | null, more: Partial<MarginCard> = {}): MarginCard => ({
  id: `c${index}`, at, mark: { text: String(1 + index % 4), name: [`第 ${index + 1} 张卡片`, `Card ${index + 1}`] },
  brief: { by: index % 2 ? "Lin" : "周文", at: "2026-12-28T09:00:00Z", text: index % 2 ? "Count the birds again at low tide, the second time from the dyke." : "低潮时再数一遍，第二次从堤上数。", facts: index % 3 ? [] : [["2 条回复", "2 replies"]] },
  draw: () => createElement("div", { class: "orbit", style: { minHeight: "140px" } }, "低潮时再数一遍，第二次从堤上数。这里是整段讨论。"), ...more,
});

type Look = { readonly life: Life; readonly rows: number; readonly cards: readonly MarginCard[]; readonly width: string; readonly open?: string; readonly height?: string; readonly head?: MarginContent["head"] };
/** Paragraphs of one row each, so that a line is known without an editor: `at` counts them. */
class Sheet extends Component<Look> {
  readonly #box = createRef<HTMLDivElement>();
  readonly #text = createRef<HTMLDivElement>();
  readonly #lines = state<MarginLines | null>(null);
  readonly #room = state<Room>("none");
  readonly #inUse = state(false);
  readonly #rests = state(false);
  readonly #content = state<MarginContent | null>({ cards: this.props.cards, head: this.props.head, open: this.props.open ?? null, width: 240, collapsed: false });
  override componentDidMount() {
    const { life } = this.props, scroller = this.#box.current!, text = this.#text.current!;
    this.#lines.value = {
      scroller, text, places: new Places(), width: () => TEXT, topOf: at => (text.children[at] as HTMLElement | undefined)?.offsetTop ?? null,
      soon: read => { life.frame(() => read()()); }, onMoved: () => () => {},
    };
  }
  #change(change: Partial<MarginContent>) { this.#content.value = { ...this.#content.peek()!, ...change }; }
  override render({ rows, width, height = "320px" }: Look) {
    return createElement("div", { ref: this.#box, class: "orbit orbit-margin-ground", tabIndex: 0, style: { position: "relative", overflow: "auto", height, width, maxWidth: "100%" } },
      createElement("div", { ref: this.#text, class: "orbit", style: { maxWidth: `${TEXT}px`, margin: "0 auto" } }, Array.from({ length: rows }, (_, index) => createElement("div", { key: index, class: "orbit", style: { height: `${ROW}px`, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" } }, `${index + 1}. 崇明东滩的潮沟在清晨退水。`))),
      createElement(Margin, { content: this.#content, lines: this.#lines, room: this.#room, inUse: this.#inUse, rests: this.#rests, onOpen: open => { this.#change({ open }); }, onWidth: to => { this.#change({ width: to }); } }));
  }
}
const sheet = (life: Life, rows: number, cards: readonly MarginCard[], look: Omit<Look, "life" | "rows" | "cards">): Child => createElement(Sheet, { life, rows, cards, ...look });

export const examples: readonly Example[] = [
  { name: ["旁边有地方", "Room beside the text"], shows: ["cards"], draw: (_, life) => sheet(life, 40, [card(0, 1), card(1, 8), card(2, 20)], { width: "1000px" }) },
  { name: ["一张打开着，别的让开", "One is open and the others make room"], shows: ["cards", "open"], draw: (_, life) => sheet(life, 40, [card(0, 2), card(1, 4), card(2, 5)], { width: "1000px", open: "c1" }) },
  { name: ["相邻的行上有十张", "Ten at neighbouring lines"], shows: ["cards"], draw: (_, life) => sheet(life, 60, Array.from({ length: 10 }, (_, index) => card(index, 2 + index)), { width: "1000px", height: "600px" }) },
  { name: ["窄处只有标记", "Only marks in a narrow place"], shows: ["marks", "warn"], draw: (_, life) => sheet(life, 40, [card(0, 1), card(1, 2, { mark: { text: "!", name: ["原文不见了", "Its words are gone"], tone: "warn" } }), card(2, 9)], { width: "min(480px, 100%)" }) },
  {
    name: ["短笔记上方的表格原文", "A table passage at the top of a short note"], shows: ["cards", "open"],
    draw: (ground, life) => sheet(life, 3, [card(0, null, {
      draw: () => createElement(Thread, {
        label: ["船费", "Boat fees"], entries: [],
        passages: [{ key: "fees", text: "Boat\nFee\nAnna…", full: "Boat\nFee\nAnna\n40" }],
      }),
    })], { width: "100%", open: "c0", head: () => createElement("span", { class: "orbit" }, inLanguage(["0 条待处理", "0 open"], ground.host.language.value)) }),
  },
];

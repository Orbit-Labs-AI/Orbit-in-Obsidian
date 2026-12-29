import { createElement, createRef } from "preact";
import { state, type Child, type Example, type Ground } from "../../../../src/ui/component.ts";
import type { Life } from "../../../../src/ui/life.ts";
import { Places, type Room } from "../../../../src/ui/parts/margin/layout.ts";
import { Margin, type MarginCard, type MarginContent, type MarginLines } from "../../../../src/ui/parts/margin/margin.ts";

const ROW = 27, TEXT = 420;
export const card = (index: number, at: number | null, more: Partial<MarginCard> = {}): MarginCard => ({
  id: `c${index}`, at, mark: { text: String(1 + index % 4), name: [`第 ${index + 1} 张卡片`, `Card ${index + 1}`] },
  brief: { by: index % 2 ? "Lin" : "周文", at: "2026-12-28T09:00:00Z", text: index % 2 ? "Count the birds again at low tide, the second time from the dyke." : "低潮时再数一遍，第二次从堤上数。", facts: index % 3 ? [] : [["2 条回复", "2 replies"]] },
  draw: () => createElement("div", { style: { minHeight: "140px" } }, "低潮时再数一遍，第二次从堤上数。这里是整段讨论。"), ...more,
});

/** Paragraphs of one row each, so that a line is known without an editor: `at` counts them. */
export function sheet(ground: Ground, life: Life, rows: number, cards: readonly MarginCard[], look: { width: string; open?: string; collapsed?: boolean; height?: string }): Child {
  const box = createRef<HTMLDivElement>(), text = createRef<HTMLDivElement>(), lines = state<MarginLines | null>(null), room = state<Room>("none"), inUse = state(false), places = new Places();
  const content = state<MarginContent | null>({ cards, open: look.open ?? null, width: 240, collapsed: look.collapsed ?? false });
  life.frame(() => {
    const scroller = box.current!, page = text.current!;
    lines.value = { scroller, text: page, places, width: () => TEXT, topOf: at => (page.children[at] as HTMLElement | undefined)?.offsetTop ?? null, soon: read => { life.frame(() => read()()); }, onMoved: () => () => {} };
  });
  return createElement("div", { ref: box, class: "orbit-margin-ground", tabIndex: 0, style: { position: "relative", overflow: "auto", height: look.height ?? "320px", width: look.width } },
    createElement("div", { ref: text, style: { maxWidth: `${TEXT}px`, margin: "0 auto" } }, Array.from({ length: rows }, (_, index) => createElement("div", { key: index, style: { height: `${ROW}px`, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" } }, `${index + 1}. 崇明东滩的潮沟在清晨退水。`))),
    createElement(Margin, { content, lines, room, inUse, onOpen: id => { content.value = { ...content.peek()!, open: id }; }, onWidth: width => { content.value = { ...content.peek()!, width }; } }));
}

export const examples: readonly Example[] = [
  { name: ["旁边有地方", "Room beside the text"], shows: ["cards"], draw: (ground, life) => sheet(ground, life, 40, [card(0, 1), card(1, 8), card(2, 20)], { width: "1000px" }) },
  { name: ["一张打开着，别的让开", "One is open and the others make room"], shows: ["cards", "open"], draw: (ground, life) => sheet(ground, life, 40, [card(0, 2), card(1, 4), card(2, 5)], { width: "1000px", open: "c1" }) },
  { name: ["相邻的行上有十张", "Ten at neighbouring lines"], shows: ["cards"], draw: (ground, life) => sheet(ground, life, 60, Array.from({ length: 10 }, (_, index) => card(index, 2 + index)), { width: "1000px", height: "600px" }) },
  { name: ["窄处只有标记", "Only marks in a narrow place"], shows: ["marks", "warn"], draw: (ground, life) => sheet(ground, life, 40, [card(0, 1), card(1, 2, { mark: { text: "!", name: ["原文不见了", "Its words are gone"], tone: "warn" } }), card(2, 9)], { width: "min(480px, 100%)" }) },
];

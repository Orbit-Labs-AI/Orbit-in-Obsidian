import { settingTextWidthDefault, TEXT_WIDTH_BASE_PX, TEXT_WIDTH_MAX_PX, TEXT_WIDTH_STEP_PX, type ResolvedTextWidth } from "../../contracts/layout.ts";
import { ActionRow, component, h, pair, PlainField, popover, s, state, UnfoldingAction, type Opens } from "../../ui/index.ts";
import { scaleToPixels } from "./text-width.ts";

export interface Widths {
  now(): ResolvedTextWidth;
  /** Shows a width on the notes without storing it; null shows again what is stored. */
  preview(pixels: number | null): void;
  store(pixels: number): Promise<unknown>;
  reset(): Promise<unknown>;
}

const WidthSlip = component({
  id: "layout-width-slip",
  name: ["正文宽度浮卡", "Text width slip"],
  purpose: ["在状态栏上方拖动滑块，笔记当场变宽或变窄，松手才存下。", "A slider above the status bar: the notes follow while one drags, and the width is stored when it is let go."],
  props: { widths: s.own<Widths>() },
  words: {
    unit: ["像素", "px"],
    reset: ["用默认宽度", "Use the default width"],
    own: ["这篇笔记自己定了宽度，这里只改其他笔记。", "This note has a width of its own; a change here reaches the others."],
  },
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"], own: ["打开的笔记有自己的宽度", "The open note has a width of its own"] },
}, ui => {
  const { widths } = ui.props.peek(), stored = () => String(scaleToPixels(widths.now().fallbackValue)), width = state(stored());
  const follow = async (work: Promise<unknown>) => { await work; width.value = stored(); };
  ui.life.own(() => widths.preview(null));
  return () => {
    void width.value;
    const { fallbackSource, noteOverride } = widths.now();
    return [
      h(PlainField, {
        key: "width", label: pair(settingTextWidthDefault.name), value: width, kind: "slider", place: "slip", unit: ui.words("unit"), first: true,
        min: TEXT_WIDTH_BASE_PX, max: TEXT_WIDTH_MAX_PX, step: TEXT_WIDTH_STEP_PX,
        onSlide: value => widths.preview(Number(value)),
        onCommit: value => follow(widths.store(Number(value))),
        ...noteOverride !== null && { note: ui.words("own") },
      }),
      fallbackSource === "device" && h(ActionRow, { key: "reset", label: pair(settingTextWidthDefault.name) }, h(UnfoldingAction, { icon: "undo-2", label: ui.words("reset"), words: "shown", onPress: () => follow(widths.reset()) })),
    ];
  };
});

export const widthSlip = (widths: Widths): Opens => popover({ title: ["正文宽度", "Text width"], draw: () => h(WidthSlip, { widths }) });

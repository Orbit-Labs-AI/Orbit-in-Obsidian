import { createElement as el, type ComponentChildren } from "preact";
import { component, derived, state } from "../../component.ts";
import { long } from "../../long.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
import { computeDiff, rowsOf, wordRanges, type WordRange } from "./engine.ts";

type Names = { readonly before: Words; readonly after: Words };
const versions: Names = { before: ["原文", "Before"], after: ["改后", "After"] };

function marked(text: string, ranges: readonly WordRange[], style: { class: string }) {
  const parts: ComponentChildren[] = [];
  let at = 0;
  for (const [from, to] of ranges) {
    parts.push(text.slice(at, from), el("mark", style, text.slice(from, to)));
    at = to;
  }
  return [...parts, text.slice(at)];
}

function display(raw: string | undefined, other: string | undefined) {
  if (raw === undefined) return "";
  const text = raw.replace(/[\r\n]+$/, ""), ending = raw.slice(text.length);
  const peer = other?.replace(/[\r\n]+$/, "");
  const spaces = text !== peer && text.replace(/\s/g, "") === (peer ?? "").replace(/\s/g, "");
  const show = spaces ? text.replace(/ /g, "·").replace(/\t/g, "⇥") : text;
  if (other === undefined ? text || !ending : ending === other.slice(peer!.length)) return show;
  return show + " " + (ending === "\r\n" ? "CRLF" : ending === "\n" ? "LF" : ending === "\r" ? "CR" : "∅");
}

export const Diff = component({
  id: "diff",
  name: ["版本对比", "Diff"],
  purpose: ["逐行对比笔记全文，标出改动的字词。", "Compare complete notes line by line and highlight the words that changed."],
  props: { before: s.text(), after: s.text(), names: s.optional(s.own<Names>()) },
  words: {
    region: ["版本差异", "Version differences"], same: ["文本无差异。", "No text differences."],
    show: ["展开 {n} 行未改动的内容", "Show {n} unchanged lines"], hide: ["收起 {n} 行未改动的内容", "Hide {n} unchanged lines"],
  },
  role: "region",
  keys: [{ press: "Enter", does: ["展开或收起未改动的行", "Show or hide unchanged lines"] }],
  states: { same: ["文本相同", "Equal texts"], review: ["对比全文", "Compare notes"] },
}, ui => {
  const before = derived(() => ui.props.value.before), after = derived(() => ui.props.value.after);
  const diff = derived(() => computeDiff(before.value, after.value));
  const open = state(new Set<string>());
  const rows = derived(() => rowsOf(diff.value, open.value));
  const view = long(ui, derived(() => rows.value.map(row => row.key)), { guess: state(28) });
  ui.drawn(view.settle);

  return ({ names = versions }) => {
    const { identical, beforeLines, afterLines, additions, deletions } = diff.value;
    const { from, to, above, below } = view.span.value;
    const label = (side: keyof Names, count: number) => el("span", ui.at("version", { side }),
      ui.say(names[side]), " ", side === "before" ? "−" : "+", count);
    return el("section", { ...ui.at(), role: "region", "aria-labelledby": ui.id("heading") },
      el("span", { ...ui.at("heading"), id: ui.id("heading"), "data-unseen": "" }, ui.say("region")),
      identical ? el("p", ui.at("same"), ui.say("same")) : el("header", ui.at("head"), label("before", deletions), label("after", additions)),
      el("div", { ...ui.at("body"), ref: view.body },
        el("div", { ...ui.at("space"), key: "above", ref: view.above, style: { blockSize: above + "px" } }),
        rows.value.slice(from, to).map(row => {
          const identity = { key: row.key, "data-id": row.key };
          if (row.kind === "folded") {
            const shown = open.value.has(row.key);
            return el("details", { ...ui.at("gap"), ...identity, open: shown },
              el("summary", { ...ui.at("fold"), onClick: (event: MouseEvent) => {
                event.preventDefault();
                const next = new Set(open.peek());
                if (shown) next.delete(row.key); else next.add(row.key);
                open.value = next;
              } }, ui.say(fill(ui.words(shown ? "hide" : "show"), { n: row.count }))));
          }
          const { a, b, change } = row;
          const left = display(beforeLines[a], afterLines[b]), right = display(afterLines[b], beforeLines[a]);
          const ranges = change && a >= 0 && b >= 0 && left.length + right.length < 4000 ? wordRanges(left, right) : { removed: [], added: [] };
          const line = (side: keyof Names, index: number, text: string, marks: readonly WordRange[]) => index < 0 ? null :
            el("div", ui.at("line", { side }),
              el("span", ui.at("no"), index + 1, " ", change ? side === "before" ? "−" : "+" : " "),
              el("span", ui.at("text"), marked(text, marks, ui.at("mark"))));
          return el("div", { ...ui.at("row", { changed: !!change }), ...identity },
            line("before", a, left, ranges.removed), line("after", b, right, ranges.added));
        }),
        el("div", { ...ui.at("space"), key: "below", ref: view.below, style: { blockSize: below + "px" } })));
  };
});

import { createElement as el, type ComponentChildren } from "preact";
import { component, derived, state, type Live } from "../../component.ts";
import { long } from "../../long.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { computeDiff, rowsOf, wordRanges, type Decision, type Passage, type WordRange } from "./engine.ts";

type Answer = Decision | { readonly passage: Passage; readonly pending: true } | { readonly passage: Passage; readonly reason: string };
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
  purpose: ["逐行对比笔记全文，标出修改的字词。", "Compare complete notes line by line and highlight the words that changed."],
  props: {
    before: s.text(), after: s.text(), names: s.optional(s.own<Names>()),
    decide: s.optional(s.own<(passage: Passage, choice: Decision["choice"]) => Promise<void>>()),
    decided: s.optional(s.own<Live<readonly Decision[]>>()),
    /** A few sentences: without line numbers, and one version below the other. */
    brief: s.preset(s.flag(), false),
    /** One of two versions of equal rank by itself: what differs is marked in the same quiet way on both sides, and none reads as deleted. */
    alone: s.optional(s.choice("before", "after")),
  },
  words: {
    keep: ["保留{version}", "Keep {version}"], take: ["采用{version}", "Use {version}"],
    kept: ["已拒绝修改，保留{version}。", "Kept {version}."], taken: ["已采用{version}。", "Chose {version}."],
    waiting: ["正在保存选择。", "Saving your choice."], refused: ["未能保存，请重新选择。", "Could not save. Please choose again."],
    reopened: ["原先选择的段落有变，请重新核对。", "A passage you chose has changed. Please review it again."],
    region: ["版本差异", "Version differences"], same: ["文本无差异。", "No text differences."],
    show: ["展开 {n} 行未修改的内容", "Show {n} unchanged lines"], hide: ["收起 {n} 行未修改的内容", "Hide {n} unchanged lines"],
  },
  role: "region",
  keys: [{ press: "Enter", does: ["展开或收起未修改的行", "Show or hide unchanged lines"] }],
  states: { same: ["文本相同", "Equal texts"], review: ["对比全文", "Compare notes"], choose: ["逐段选择", "Choose per passage"], brief: ["几句话，上下对照", "A few sentences, one version below the other"], alone: ["两个同等的版本各自显示", "Each of two equal versions by itself"] },
}, ui => {
  if (ui.props.peek().brief) return ({ before, after, names = versions }) => {
    const { removed, added } = wordRanges(before, after);
    const version = (side: keyof Names, text: string, ranges: readonly WordRange[]) => el("div", { ...ui.at("line", { side }), key: side },
      el("div", ui.at("version", { side }), ui.say(names[side])), el("div", { ...ui.at("text"), dir: "auto" }, marked(text, ranges, ui.at("mark"))));
    return el("section", { ...ui.at(undefined, { brief: true }), role: "region", "aria-labelledby": ui.id("heading") },
      el("span", { ...ui.at("heading"), id: ui.id("heading"), "data-unseen": "" }, ui.say("region")), version("before", before, removed), version("after", after, added));
  };
  const before = derived(() => ui.props.value.before), after = derived(() => ui.props.value.after);
  const diff = derived(() => computeDiff(before.value, after.value));
  const open = state(new Set<string>()), split = state(false), selecting = state<keyof Names | null>(null);
  let watching = false;
  const rows = derived(() => {
    const all = rowsOf(diff.value, open.value), { alone } = ui.props.value;
    return alone ? all.filter(row => row.kind === "folded" || (alone === "before" ? row.a : row.b) >= 0) : all;
  });
  const view = long(ui, derived(() => rows.value.map(row => row.key)), { guess: state(28) });
  const local = state<readonly Answer[]>([]), reopened = state(false);
  const replies = derived(() => {
    const { current } = diff.value;
    const found = new Map<Passage, Answer>();
    let stale = false;
    for (const answer of [...(ui.props.value.decided?.value ?? []), ...local.value]) {
      const here = current(answer.passage);
      if (here) found.set(here, answer);
      else stale = true;
    }
    return { found, stale };
  });
  ui.drawn(() => {
    if (!watching && view.body.current) {
      watching = true;
      ui.life.size(view.body.current, ({ width }) => { split.value = width >= 680; });
    }
    view.settle();
    if (!replies.peek().stale) return;
    const kept = local.peek().filter(answer => diff.peek().current(answer.passage));
    if (kept.length !== local.peek().length) {
      reopened.value = true;
      local.value = kept;
    }
  });

  async function choose(passage: Passage, choice: Decision["choice"]) {
    const { decide } = ui.props.peek(), { current } = diff.peek();
    const previous = replies.peek().found.get(passage);
    if (!decide || current(passage) !== passage || previous && "pending" in previous) return;
    const pending = { passage, pending: true } as const;
    local.value = [...local.peek().filter(item => item !== previous), pending];
    let answer: Answer | undefined;
    try {
      await decide(passage, choice);
      if (!ui.props.peek().decided) answer = { passage, choice };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error ?? "");
      answer = { passage, reason };
    }
    if (ui.life.ended || !local.peek().includes(pending)) return;
    if (!answer || "choice" in answer) reopened.value = false;
    local.value = local.peek().flatMap(item => item !== pending ? [item] : answer ? [answer] : []);
  }

  return ({ names = versions, decide, decided, alone }) => {
    const { found, stale } = replies.value;
    const actions = (passage: Passage) => {
      const reply = found.get(passage);
      const blocked = reply && "pending" in reply ? ui.words("waiting") : undefined;
      const button = (choice: Decision["choice"]) => el(Button, {
        label: fill(ui.words(choice === "before" ? "keep" : "take"), { version: names[choice] }),
        blocked, onPress: () => choose(passage, choice),
      });
      if (!reply && !decide) return null;
      return el("div", { ...ui.at("hunk"), key: passage },
        decide && button("before"), decide && button("after"),
        reply && "reason" in reply && el("span", { ...ui.at("refused"), role: "alert" }, reply.reason || ui.say("refused")),
        reply && "choice" in reply && el("span", { ...ui.at("chosen"), role: "status" },
          ui.say(fill(ui.words(reply.choice === "before" ? "kept" : "taken"), { version: names[reply.choice] }))));
    };
    const { identical, beforeLines, afterLines, additions, deletions } = diff.value;
    const { from, to, above, below } = view.span.value;
    const label = (side: keyof Names, count: number) => el("span", ui.at("version", { side }),
      ui.say(names[side]), " ", side === "before" ? "−" : "+", count);
    return el("section", { ...ui.at(undefined, { split: split.value && !alone, alone: !!alone, "select-side": selecting.value }), role: "region", "aria-labelledby": ui.id("heading") },
      el("span", { ...ui.at("heading"), id: ui.id("heading"), "data-unseen": "" }, ui.say("region")),
      identical ? el("p", ui.at("same"), ui.say("same")) : !alone && el("header", ui.at("head"), label("before", deletions), label("after", additions)),
      (stale || reopened.value) && !identical && el("p", { ...ui.at("reopened"), role: "status" }, ui.say("reopened")),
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
          const ranges = change && a >= 0 && b >= 0 && left.length + right.length < 4000 ? wordRanges(left, right) : alone && change ? { removed: [[0, left.length]] as const, added: [[0, right.length]] as const } : { removed: [], added: [] };
          const line = (side: keyof Names, index: number, text: string, marks: readonly WordRange[]) => index < 0 || alone && alone !== side ? null :
            el("div", { ...ui.at("line", { side }), onPointerDown: () => { selecting.value = side; } },
              !alone && el("span", ui.at("no"), index + 1, " ", change ? side === "before" ? "−" : "+" : " "),
              el("span", ui.at("text"), marked(text, marks, ui.at("mark"))));
          return el("div", { ...ui.at("row", { changed: !!change }), ...identity },
            change && (decide || decided) && (a === change.a0 || b === change.b0) && actions(change.passage),
            line("before", a, left, ranges.removed), (split.value || change || alone) && line("after", b, right, ranges.added));
        }),
        el("div", { ...ui.at("space"), key: "below", ref: view.below, style: { blockSize: below + "px" } })));
  };
});

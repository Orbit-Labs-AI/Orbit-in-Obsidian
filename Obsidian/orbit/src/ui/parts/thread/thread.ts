import { createElement, createRef } from "preact";
import { component, state, type Child } from "../../component.ts";
import { Icon } from "../../icon.ts";
import { composing } from "../../layers.ts";
import { px } from "../../place.ts";
import { Heights, seen } from "../../rows.ts";
import { s } from "../../schema.ts";
import { fill, inLanguage, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { EmptyState } from "../empty-state/empty-state.ts";
import { PersonMark } from "../person-mark/person-mark.ts";
import { StateMark } from "../state-mark/state-mark.ts";
import { Time } from "../time/time.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export type ThreadAuthor = {
  readonly name: string;
  readonly kind: "person" | "me" | "agent";
  readonly behalf?: string | undefined;
  readonly model?: string | undefined;
  readonly left?: boolean | undefined;
};

export type ThreadStepItem = {
  readonly title: Words;
  readonly detail?: string | undefined;
  readonly duration?: string | undefined;
};

export type ThreadSteps = {
  readonly summary: Words;
  readonly items: readonly ThreadStepItem[];
};

export type ThreadReaction = {
  readonly id: string;
  readonly mark: string;
  readonly count: number;
  readonly mine?: boolean | undefined;
  readonly onToggle?: (() => unknown) | undefined;
};

export type ThreadEntryAction = {
  readonly id: string;
  readonly icon: string;
  readonly label: Words;
  readonly onPress: () => unknown;
};

export type ThreadEntry = {
  readonly id: string;
  readonly author: ThreadAuthor;
  readonly at: string;
  readonly body: string;
  readonly anchor?: { readonly passage: string; readonly onJump?: (() => unknown) | undefined } | undefined;
  readonly steps?: ThreadSteps | undefined;
  readonly streaming?: boolean | undefined;
  readonly summary?: { readonly label: Words; readonly body: string } | undefined;
  readonly reactions?: readonly ThreadReaction[] | undefined;
  readonly actions?: readonly ThreadEntryAction[] | undefined;
  readonly block?: Child | undefined;
};

export type ThreadPassage = {
  readonly text: string;
  readonly state?: "anchored" | "moved" | "detached" | undefined;
  readonly onJump?: (() => unknown) | undefined;
  readonly onReattach?: (() => unknown) | undefined;
};

export type ThreadEmpty = {
  readonly reason: Words;
  readonly starters?: readonly { readonly label: Words; readonly onPick: () => unknown }[] | undefined;
};

const VIRTUALIZE_AFTER = 24;
const ROW_GUESS_PX = 96;
const NEAR_BOTTOM_PX = 48;
const BUFFER_ROWS = 6;

export function isNearBottom(scrollTop: number, clientHeight: number, scrollHeight: number): boolean {
  return scrollHeight - (scrollTop + clientHeight) <= NEAR_BOTTOM_PX;
}

export const Thread = component({
  id: "thread",
  name: ["讨论", "Thread"],
  purpose: ["评论、消息话题与 Agent 对话流：一眼区分人与 Agent、原文定位、折叠工具步骤、流式回答不打断阅读、长讨论按需绘制。", "Chronological exchange for comments, topics, and agent chats: people and agents distinct at first sight, passage anchor jump, folded tool steps, non-jumping streaming, and windowed rendering for long threads."],
  props: {
    label: s.words(),
    entries: s.own<readonly ThreadEntry[]>(),
    passage: s.optional(s.own<ThreadPassage>()),
    status: s.preset(s.choice("open", "resolved", "working", "waiting"), "open"),
    place: s.optional(s.text()),
    empty: s.optional(s.own<ThreadEmpty>()),
    onResolve: s.optional(s.act()),
    onReopen: s.optional(s.act()),
    onStop: s.optional(s.act()),
    footer: s.optional(s.slot()),
  },
  words: {
    resolve: ["解决", "Resolve"],
    reopen: ["重新打开", "Reopen"],
    resolvedLine: ["此讨论已标为已解决。", "This thread is resolved."],
    detached: ["原位置已找不到对应文字，可以重新锚定到选中内容。", "The original passage could not be found; reattach it to a selection."],
    moved: ["原文位置已移动", "Passage moved"],
    reattach: ["重新锚定", "Reattach"],
    jumpPassage: ["跳到原文", "Jump to passage"],
    jumpLatest: ["回到最新", "Jump to latest"],
    writing: ["正在回答…", "Writing…"],
    stop: ["停止", "Stop"],
    steps: ["工具步骤", "Agent steps"],
    summaryDone: ["已收到完整回答。", "Response complete."],
    waiting: ["等待批准", "Waiting approval"],
  },
  role: "feed",
  keys: [
    { press: "ArrowDown", does: ["移到下一条", "Moves to next entry"] },
    { press: "ArrowUp", does: ["移到上一条", "Moves to previous entry"] },
    { press: "r", does: ["移到撰写框回复", "Focuses the reply composer"] },
  ],
  states: {
    exchange: ["人与 Agent 同场讨论，带原文锚点与折叠步骤", "People and agents together with passage anchor and folded steps"],
    streaming: ["流式回答进行中，上翻阅读时不跳走", "Live streaming answer without jumping scrolled readers"],
    long: ["四十条以上的长讨论按需绘制，撰写框常驻底部", "40+ entry thread windowed smoothly with composer pinned"],
    resolved: ["已解决讨论收起为一行，可重新打开", "Resolved thread collapsed with Reopen"],
    detached: ["锚点脱离时的诚实提示与重新锚定", "Detached anchor notice with Reattach"],
    empty: ["空白讨论与快捷起步提示", "Empty thread ready to start"],
  },
}, ui => {
  const rootRef = createRef<HTMLElement>();
  const streamRef = createRef<HTMLElement>();
  const heights = new Heights<string>(ROW_GUESS_PX);
  const scrollTop = state(0);
  const viewHeight = state(420);
  const followBottom = state(true);
  const showLatest = state(false);
  const announcement = state("");

  const readFolded = (): Readonly<Record<string, boolean>> => {
    const place = ui.props.peek().place;
    const saved = place ? ui.host.keep.read(`threadSteps:${place}`) : null;
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, boolean> : {};
  };
  const openSteps = state<Readonly<Record<string, boolean>>>(readFolded());
  const openSummaries = state<Readonly<Record<string, boolean>>>({});

  const toggleStep = (id: string) => {
    const next = { ...openSteps.peek(), [id]: !openSteps.peek()[id] };
    openSteps.value = next;
    const place = ui.props.peek().place;
    if (place) ui.host.keep.write(`threadSteps:${place}`, next);
  };

  let wasStreaming = false;
  let prevSig = "";
  let watched: ReturnType<typeof ui.life.sizes> | null = null;
  let observedStream = false;

  const scrollToBottom = () => {
    const el = streamRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    scrollTop.value = el.scrollTop;
    followBottom.value = true;
    showLatest.value = false;
  };

  ui.drawn(() => {
    const el = streamRef.current;
    if (!el) return;
    if (!observedStream) {
      observedStream = true;
      viewHeight.value = Math.max(160, el.clientHeight || 420);
      ui.life.size(el, ({ height }) => { if (height > 0) viewHeight.value = height; });
      watched = ui.life.sizes(measured => {
        const pairs: [string, number][] = [];
        for (const [node, size] of measured) {
          const id = (node as HTMLElement).dataset.entry;
          if (id && size.height > 0) pairs.push([id, size.height]);
        }
        if (!pairs.length) return;
        const anchor = heights.at(scrollTop.peek());
        const { changed, moved } = heights.measure(pairs, anchor);
        if (changed && !followBottom.peek() && moved !== 0) {
          el.scrollTop += moved;
          scrollTop.value = el.scrollTop;
        }
      });
    }
    const items = el.querySelectorAll<HTMLElement>("[data-entry]");
    for (const item of items) watched?.add(item);

    const entries = ui.props.peek().entries;
    const streamingNow = entries.some(entry => entry.streaming);
    const sig = `${entries.length}:${entries.at(-1)?.body.length ?? 0}`;
    if (sig !== prevSig) {
      const hadPrev = prevSig !== "";
      prevSig = sig;
      if (hadPrev) {
        if (followBottom.peek()) {
          el.scrollTop = el.scrollHeight;
          scrollTop.value = el.scrollTop;
        } else {
          showLatest.value = true;
        }
      }
    }
    if (wasStreaming && !streamingNow) {
      announcement.value = ui.say("summaryDone");
    }
    wasStreaming = streamingNow;
  });

  const onStreamScroll = () => {
    const el = streamRef.current;
    if (!el) return;
    scrollTop.value = el.scrollTop;
    const near = isNearBottom(el.scrollTop, el.clientHeight, el.scrollHeight);
    followBottom.value = near;
    if (near) showLatest.value = false;
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (composing(event)) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable)) return;
    if (event.key === "r" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const input = rootRef.current?.querySelector<HTMLElement>(".orbit-composer-input, [contenteditable='true']");
      if (input) { event.preventDefault(); input.focus(); }
      return;
    }
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && streamRef.current) {
      const articles = [...streamRef.current.querySelectorAll<HTMLElement>("[data-entry]")];
      const at = articles.indexOf(target?.closest<HTMLElement>("[data-entry]") ?? target!);
      if (at < 0) return;
      event.preventDefault();
      const next = event.key === "ArrowDown" ? Math.min(articles.length - 1, at + 1) : Math.max(0, at - 1);
      articles[next]?.focus();
    }
  };

  const drawBody = (text: string) => {
    const blocks = text.split(/\n\n+/).filter(Boolean);
    return blocks.map((block, index) => {
      if (block.startsWith("```")) {
        const lines = block.split("\n");
        const code = lines.slice(1, lines.at(-1)?.startsWith("```") ? -1 : undefined).join("\n");
        return createElement("pre", { ...ui.at("code"), key: index }, code);
      }
      return createElement("p", { ...ui.at("para"), key: index }, block);
    });
  };

  const drawEntry = (entry: ThreadEntry, lang: "zh" | "en") => {
    const isAgent = entry.author.kind === "agent";
    const stepsOpen = Boolean(openSteps.value[entry.id]);
    const summaryOpen = Boolean(openSummaries.value[entry.id]);
    return [
      entry.summary && createElement("div", { ...ui.at("divider"), key: `sum-${entry.id}` },
        createElement("button", {
          ...ui.at("divider-btn"),
          type: "button",
          "aria-expanded": summaryOpen,
          onClick: () => { openSummaries.value = { ...openSummaries.peek(), [entry.id]: !summaryOpen }; },
        },
        createElement(Icon, { name: summaryOpen ? "chevron-down" : "chevron-right" }),
        createElement("span", { class: "orbit" }, inLanguage(entry.summary.label, lang))),
        summaryOpen && createElement("p", ui.at("divider-body"), entry.summary.body)),
      createElement("article", {
        ...ui.at("entry", { author: isAgent ? "agent" : entry.author.kind, streaming: Boolean(entry.streaming) }),
        key: entry.id,
        "data-entry": entry.id,
        tabIndex: 0,
        "aria-labelledby": ui.id(`by-${entry.id}`),
      },
      createElement("header", ui.at("entry-head"),
        createElement("span", { ...ui.at("who"), id: ui.id(`by-${entry.id}`) },
          createElement(PersonMark, {
            name: entry.author.name,
            kind: entry.author.kind,
            behalf: entry.author.behalf,
            model: entry.author.model,
            left: entry.author.left,
            seal: true,
          })),
        entry.streaming
          ? createElement("span", ui.at("writing"), ui.say("writing"))
          : createElement(Time, { at: entry.at }),
        entry.streaming && ui.props.peek().onStop && createElement(UnfoldingAction, {
          icon: "square",
          label: ["停止", "Stop"],
          tone: "danger",
          words: "shown",
          onPress: () => ui.props.peek().onStop?.(),
        }),
        entry.actions && entry.actions.length > 0 && createElement("div", ui.at("entry-actions"),
          entry.actions.map(action => createElement(UnfoldingAction, {
            key: action.id,
            icon: action.icon,
            label: action.label,
            words: "unfold",
            toward: "start",
            onPress: action.onPress,
          })))),
      entry.anchor && createElement("button", {
        ...ui.at("quote"),
        type: "button",
        onClick: () => entry.anchor?.onJump?.(),
      },
      createElement("span", ui.at("quote-text"), `「${entry.anchor.passage}」`)),
      entry.steps && createElement("div", ui.at("steps", { open: stepsOpen }),
        createElement("button", {
          ...ui.at("steps-head"),
          type: "button",
          "aria-expanded": stepsOpen,
          "aria-controls": ui.id(`steps-${entry.id}`),
          onClick: () => toggleStep(entry.id),
        },
        createElement("span", ui.at("steps-chevron"), createElement(Icon, { name: "chevron-right" })),
        createElement("span", { class: "orbit" }, inLanguage(entry.steps.summary, lang))),
        stepsOpen && createElement("ul", { ...ui.at("steps-list"), id: ui.id(`steps-${entry.id}`) },
          entry.steps.items.map((step, sIdx) => createElement("li", { ...ui.at("step-item"), key: sIdx },
            createElement("span", ui.at("step-title"), inLanguage(step.title, lang)),
            step.detail && createElement("span", ui.at("step-detail"), step.detail),
            step.duration && createElement("span", ui.at("step-dur"), step.duration))))),
      createElement("div", ui.at("entry-body"), drawBody(entry.body)),
      entry.block && createElement("div", ui.at("entry-block"), entry.block),
      entry.reactions && entry.reactions.length > 0 && createElement("div", ui.at("reactions"),
        entry.reactions.map(r => createElement("button", {
          ...ui.at("reaction", { mine: Boolean(r.mine) }),
          key: r.id,
          type: "button",
          "aria-pressed": Boolean(r.mine),
          onClick: () => r.onToggle?.(),
        }, r.mark, " ", r.count)))),
    ];
  };

  return ({ label, entries, passage, status, empty, onResolve, onReopen, onStop, footer }) => {
    const lang = ui.host.language.value;
    if (status === "resolved") {
      return createElement("div", {
        ...ui.at(undefined, { status }),
        ref: rootRef,
        role: "region",
        "aria-labelledby": ui.id("label"),
      },
      createElement("span", { class: "orbit", id: ui.id("label"), "data-unseen": "" }, ui.say(label)),
      createElement("div", ui.at("resolved"),
        createElement(StateMark, { state: "done", label: ["已解决", "Resolved"] }),
        createElement("span", ui.at("resolved-text"),
          ui.say(fill(["{count} 条记录已归档为已解决。", "{count} entries resolved."], { count: entries.length }))),
        onReopen && createElement(Button, { label: ["重新打开", "Reopen"], tone: "quiet", onPress: onReopen })));
    }

    const useWindow = entries.length > VIRTUALIZE_AFTER;
    let slice = entries;
    let padTop = 0;
    let padBottom = 0;
    if (useWindow) {
      heights.setKeys(entries.map(e => e.id));
      const [from, to] = seen(heights, scrollTop.value, viewHeight.value, BUFFER_ROWS);
      slice = entries.slice(from, to);
      padTop = heights.top(from);
      padBottom = Math.max(0, heights.total - heights.top(to));
    }

    const hasHeader = Boolean(passage) || status === "working" || status === "waiting" || Boolean(onResolve);

    return createElement("div", {
      ...ui.at(undefined, { status }),
      ref: rootRef,
      role: "region",
      "aria-labelledby": ui.id("label"),
      onKeyDown,
    },
    createElement("span", { class: "orbit", id: ui.id("label"), "data-unseen": "" }, ui.say(label)),
    createElement("span", { class: "orbit", "data-unseen": "", role: "status", "aria-live": "polite" }, announcement.value),
    hasHeader && createElement("header", ui.at("head"),
      passage && createElement("div", ui.at("passage", { state: passage.state ?? "anchored" }),
        passage.state === "detached"
          ? [
            createElement("span", ui.at("detached-text"), ui.say("detached")),
            passage.onReattach && createElement(Button, { label: ["重新锚定", "Reattach"], tone: "quiet", icon: "pin", onPress: passage.onReattach }),
          ]
          : [
            createElement("button", {
              ...ui.at("passage-btn"),
              type: "button",
              onClick: () => passage.onJump?.(),
            },
            createElement(Icon, { name: "file-text" }),
            createElement("span", ui.at("passage-text"), `「${passage.text}」`)),
            passage.state === "moved" && createElement(StateMark, { state: "waiting", label: ["原文位置已移动", "Passage moved"] }),
          ]),
      createElement("div", ui.at("head-tools"),
        status === "working" && createElement(StateMark, { state: "running" }),
        status === "waiting" && createElement(StateMark, { state: "waiting", label: ["等待批准", "Waiting approval"] }),
        status === "working" && onStop && createElement(UnfoldingAction, { icon: "square", label: ["停止", "Stop"], tone: "danger", words: "shown", onPress: onStop }),
        onResolve && createElement(UnfoldingAction, { icon: "check", label: ["解决", "Resolve"], words: "unfold", toward: "start", onPress: onResolve }))),
    createElement("div", {
      ...ui.at("stream"),
      ref: streamRef,
      role: "feed",
      "aria-labelledby": ui.id("label"),
      onScroll: onStreamScroll,
    },
    entries.length === 0
      ? createElement(EmptyState, {
        density: "inline",
        reason: empty?.reason ?? ["还没有评论，可以从下面写下第一条。", "No entries yet. Start the thread below."],
        exits: empty?.starters?.slice(0, 2).map(s => ({ label: s.label, onPress: s.onPick })),
      })
      : [
        padTop > 0 && createElement("div", { ...ui.at("spacer"), style: { blockSize: px(padTop) }, "aria-hidden": "true" }),
        slice.map(entry => drawEntry(entry, lang)),
        padBottom > 0 && createElement("div", { ...ui.at("spacer"), style: { blockSize: px(padBottom) }, "aria-hidden": "true" }),
      ]),
    showLatest.value && createElement("div", ui.at("latest-wrap"),
      createElement(Button, {
        label: ["回到最新", "Jump to latest"],
        tone: "main",
        icon: "chevron-down",
        onPress: scrollToBottom,
      })),
    footer && createElement("div", ui.at("foot"), footer));
  };
});

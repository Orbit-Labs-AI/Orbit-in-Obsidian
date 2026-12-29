import { createElement, createRef } from "preact";
import { component, derived, state, type Child } from "../../component.ts";
import { hint, isCut } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { composing } from "../../layers.ts";
import type { Life } from "../../life.ts";
import type { From } from "../../press.ts";
import { long } from "../../long.ts";
import { Native } from "../../native.ts";
import { s } from "../../schema.ts";
import { fill, inLanguage, type Words } from "../../words.ts";
import { AlertBar } from "../alert-bar/alert-bar.ts";
import { Button } from "../button/button.ts";
import { Disclosure } from "../disclosure/disclosure.ts";
import { EmptyState } from "../empty-state/empty-state.ts";
import type { Section } from "../menu/lines.ts";
import { menu } from "../menu/menu.ts";
import { PersonMark } from "../person-mark/person-mark.ts";
import { StateMark } from "../state-mark/state-mark.ts";
import { Time } from "../time/time.ts";
import { Toolbar } from "../toolbar/toolbar.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export type ThreadAuthor = {
  readonly name: string;
  readonly kind: "person" | "me" | "agent";
  readonly behalf?: string | undefined;
  readonly model?: string | undefined;
  readonly hue?: number | undefined;
  readonly left?: boolean | undefined;
  /** Shows who that is. */
  readonly onOpen?: (() => unknown) | undefined;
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
  readonly onPress: (from: From) => unknown;
  readonly blocked?: Words | undefined;
  readonly danger?: boolean | undefined;
  readonly section?: Section | undefined;
  readonly stays?: boolean | undefined;
};

export type ThreadDraw = (element: HTMLElement, life: Life) => void;

export type ThreadBody = {
  readonly key: string;
  readonly draw: ThreadDraw;
};

export type ThreadComposer = {
  readonly mount: (element: HTMLElement, life: Life) => (() => void) | void;
  readonly key?: string | undefined;
};

export type ThreadEntry = {
  readonly id: string;
  readonly author?: ThreadAuthor | undefined;
  /** Unknown for some of what an earlier version wrote. */
  readonly at?: string | undefined;
  readonly body: ThreadBody;
  readonly fold?: ThreadBody | undefined;
  readonly anchor?: { readonly passage: string; readonly onJump?: (() => unknown) | undefined } | undefined;
  readonly steps?: ThreadSteps | undefined;
  readonly streaming?: boolean | undefined;
  readonly summary?: { readonly label: Words; readonly body: string } | undefined;
  readonly reactions?: readonly ThreadReaction[] | undefined;
  readonly actions?: readonly ThreadEntryAction[] | undefined;
  readonly block?: Child | undefined;
};

export type ThreadPassage = {
  readonly key: string;
  /** The words as they were read when somebody pointed at them. */
  readonly text: string;
  readonly full?: string | undefined;
  /** What became of them since; nothing where they stand as they were. */
  readonly says?: Words | undefined;
  /** Nobody can say where it stands now. */
  readonly lost?: boolean | undefined;
  readonly onJump?: (() => unknown) | undefined;
  readonly onChoose?: (() => unknown) | undefined;
  readonly onRemove?: (() => unknown) | undefined;
  /** What can be read about that; a press on what is said opens it below. */
  readonly unfold?: { readonly open: boolean; readonly onToggle: () => unknown; readonly draw: () => Child } | undefined;
};

export type ThreadEmpty = {
  readonly reason: Words;
  readonly starters?: readonly { readonly label: Words; readonly onPick: () => unknown }[] | undefined;
};

const NEAR_BOTTOM_PX = 48;

export function isNearBottom(scrollTop: number, clientHeight: number, scrollHeight: number): boolean {
  return scrollHeight - (scrollTop + clientHeight) <= NEAR_BOTTOM_PX;
}

export function openingTarget(
  entries: readonly { readonly id: string }[],
  firstUnread: string | undefined,
  at?: string | undefined,
): { readonly kind: "end" } | { readonly kind: "unread" | "at"; readonly index: number; readonly id: string } {
  if (at) {
    const index = entries.findIndex(entry => entry.id === at);
    if (index >= 0) return { kind: "at", index, id: at };
  }
  if (firstUnread) {
    const index = entries.findIndex(entry => entry.id === firstUnread);
    if (index >= 0) return { kind: "unread", index, id: firstUnread };
  }
  return { kind: "end" };
}

export const Thread = component({
  id: "thread",
  name: ["讨论", "Thread"],
  purpose: ["评论、消息话题与 Agent 对话流：一眼区分人与 Agent、原文定位、折叠工具步骤、流式回答不打断阅读、长讨论按需绘制。", "Chronological exchange for comments, topics, and agent chats: people and agents distinct at first sight, passage anchor jump, folded tool steps, non-jumping streaming, and windowed rendering for long threads."],
  props: {
    label: s.words(),
    entries: s.own<readonly ThreadEntry[]>(),
    firstUnread: s.optional(s.text()),
    at: s.optional(s.text()),
    /** What it is about, in the order in which it was pointed at; none for a whole note. */
    passages: s.preset(s.own<readonly ThreadPassage[]>(), []),
    passageSummary: s.optional(s.words()),
    status: s.preset(s.choice("open", "resolved", "working", "waiting"), "open"),
    /** "exchange": one person and his agent. Question and answer stand as text on the ground, the names are only read aloud, and what one can do with an answer is one quiet line below it. */
    look: s.preset(s.choice("talk", "exchange"), "talk"),
    place: s.optional(s.text()),
    empty: s.optional(s.own<ThreadEmpty>()),
    onResolve: s.optional(s.act()),
    onReopen: s.optional(s.act()),
    onStop: s.optional(s.act()),
    announce: s.optional(s.words()),
    composer: s.optional(s.own<ThreadComposer>()),
    footer: s.optional(s.slot()),
    /** What there is to know about the whole discussion, in the line that says what it is about. */
    says: s.optional(s.slot()),
    /** The way to what stands around this discussion, at the end of that line. */
    aside: s.optional(s.slot()),
  },
  words: {
    resolve: ["解决", "Resolve"],
    reopen: ["重新打开", "Reopen"],
    resolvedLine: ["这段讨论已标为已解决。", "This thread is resolved."],
    unread: ["以下为未读", "Unread below"],
    lost: ["未找到原文", "Passage not found"],
    choose: ["重新选择原文", "Choose the passage again"],
    remove: ["去掉这处原文", "Take this passage out"],
    passages: ["所指的原文", "Passages it points at"],
    jumpLatest: ["回到最新", "Jump to latest"],
    writing: ["正在回答…", "Writing…"],
    stop: ["停止", "Stop"],
    steps: ["工具步骤", "Agent steps"],
    moreActions: ["更多操作", "More actions"],
    entryActions: ["条目操作", "Entry actions"],
    summaryDone: ["已收到完整回答。", "Response complete."],
    waiting: ["等待批准", "Waiting for approval"],
    showMore: ["展开更多", "Show more"],
    showLess: ["收起", "Show less"],
    expandQuote: ["展开原文", "Expand full text"],
    collapseQuote: ["收起原文", "Collapse quote"],
  },
  role: "feed",
  keys: [
    { press: "ArrowDown", does: ["移到下一条", "Moves to next entry"] },
    { press: "ArrowUp", does: ["移到上一条", "Moves to previous entry"] },
    { press: "Home", does: ["移到第一条", "Moves to the first entry"] },
    { press: "End", does: ["移到最后一条", "Moves to the last entry"] },
    { press: "r", does: ["移到撰写框回复", "Focuses the reply composer"] },
  ],
  states: {
    exchange: ["人与 Agent 同场讨论，带原文锚点与折叠步骤", "People and agents together with passage anchor and folded steps"],
    passages: ["几处原文：没变的、改过的和找不到的，各说各的", "Several passages: the same, changed and lost, each for itself"],
    streaming: ["流式回答进行中，上翻阅读时不跳走", "Live streaming answer without jumping scrolled readers"],
    questions: ["与 Agent 一问一答：问与答直接写在页面上，没有头像和边框，操作在回答下面一行", "Question and answer with an agent: text on the ground without marks or frames, the acts in one line below the answer"],
    long: ["长讨论随页面滚动，按需绘制，回复框固定在可见区域底部", "Long threads scroll with the page, draw only nearby entries and keep Reply in view"],
    resolved: ["已解决讨论收起为一行，展开可直接阅读而不重新打开", "Resolved thread collapsed to one line, expandable for reading without reopening"],
    empty: ["空白讨论与快捷起步提示", "Empty thread ready to start"],
  },
}, ui => {
  const rootRef = createRef<HTMLElement>();
  const foot = state<HTMLElement | null>(null);
  const setFoot = (element: HTMLElement | null) => { foot.value = element; };
  const showLatest = state(false), announcement = state(""), resolvedOpen = state(false);
  let opening = true, following = true, wasStreaming = false;
  let previous: readonly ThreadEntry[] = [];
  let prevStatus = ui.props.peek().status;
  let stream: HTMLElement | null = null;
  let composerFocusHandle: (() => void) | null = null;
  let pendingFocus: "reopen" | "composer" | null = null, focusEntry: string | undefined;

  const rows = long(ui, derived(() => ui.props.value.entries.map(entry => entry.id)), {
    guess: state(96),
    floor: () => foot.peek()?.getBoundingClientRect().height ?? 0,
    followEnd(top, height, total) {
      opening = false;
      following = isNearBottom(top, height, total);
      if (following) showLatest.value = false;
      return following;
    },
  });
  ui.life.effect(() => {
    const page = rows.scroller.value, bar = foot.value;
    if (!page) return;
    const watching = ui.life.child();
    const outside = (event: Event) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      opening = following = false;
      focusEntry = undefined;
      rows.release();
    };
    watching.on(page, "focusin", outside, { capture: true });
    watching.on(page, "pointerdown", outside, { capture: true });
    if (bar) {
      const before = page.style.scrollPaddingBottom;
      const reset = () => { page.style.scrollPaddingBottom = before; };
      const pad = () => {
        if (!rows.body.current?.contains(page.ownerDocument.activeElement)) return reset();
        page.style.scrollPaddingBottom = `calc(${bar.getBoundingClientRect().height}px + 2lh)`;
      };
      const measure = () => {
        bar.style.setProperty("--orbit-thread-inset", ui.ground.win.peek().getComputedStyle(page).paddingBottom);
        pad();
        rows.settle();
      };
      watching.on(page, "focusin", pad, { capture: true });
      watching.on(page, "focusout", reset, { capture: true });
      watching.size(page, measure);
      watching.size(bar, measure);
      watching.own(reset);
    }
    return () => watching.end();
  });

  const releaseHold = () => {
    opening = false;
    const { at, firstUnread, entries } = ui.props.peek();
    if (!following && (at ?? firstUnread) === entries.at(-1)?.id && rows.rest.peek() === entries.length) following = true;
    if (!following) rows.release();
  };

  const readFolded = (place: string | undefined): Readonly<Record<string, boolean>> => {
    const saved = place ? ui.host.keep.read(`threadSteps:${place}`) : null;
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, boolean> : {};
  };

  let currentPlace: string | undefined = ui.props.peek().place;
  let currentAt: string | undefined = ui.props.peek().at;
  const openSteps = state<Readonly<Record<string, boolean>>>(readFolded(currentPlace));
  const openSummaries = state<Readonly<Record<string, boolean>>>({});
  const openBodies = state<Readonly<Record<string, boolean>>>({});
  const openPassages = state<Readonly<Record<string, boolean>>>({});

  const toggleStep = (id: string) => {
    const next = { ...openSteps.peek(), [id]: !openSteps.peek()[id] };
    openSteps.value = next;
    const place = ui.props.peek().place;
    if (place) ui.host.keep.write(`threadSteps:${place}`, next);
  };

  const focusComposer = (): boolean => {
    if (composerFocusHandle) {
      composerFocusHandle();
      return true;
    }
    const input = foot.peek()?.querySelector<HTMLElement>("[contenteditable='true'], textarea, input:not([type='hidden'])");
    if (input) {
      input.focus();
      return true;
    }
    return false;
  };

  const followLatest = () => {
    opening = false;
    following = true;
    showLatest.value = false;
    rows.go(ui.props.peek().entries.length - 1, undefined, "end");
  };
  const scrollToBottom = () => {
    focusEntry = ui.props.peek().entries.at(-1)?.id;
    followLatest();
  };

  const applyPendingFocus = (status: string) => {
    const root = rootRef.current;
    if (!root) return;
    const doc = root.ownerDocument;
    if (status === "resolved" && (pendingFocus === "reopen" || prevStatus !== "resolved" && doc.activeElement === doc.body)) {
      pendingFocus = null;
      (root.querySelector<HTMLElement>("[data-reopen] button") ?? root.querySelector<HTMLElement>(".orbit-thread-resolved-toggle"))?.focus();
    } else if (pendingFocus === "composer" && status !== "resolved" && status !== "working") {
      pendingFocus = null;
      if (!focusComposer()) {
        const last = [...root.querySelectorAll<HTMLElement>("[data-entry]")].at(-1);
        (last ?? root.querySelector<HTMLElement>("button:not([disabled])"))?.focus();
      }
    } else if (focusEntry) {
      const article = rows.element(focusEntry)?.querySelector<HTMLElement>("[data-entry]");
      if (article) {
        article.focus({ preventScroll: true });
        focusEntry = undefined;
      }
    }
  };

  let told = false;
  ui.drawn(() => {
    if (!told && rootRef.current) {
      told = true;
      hint(ui.ground, ui.life, rootRef.current, {
        at: target => target.closest<HTMLElement>(".orbit-thread-passage-btn")?.querySelector<HTMLElement>(".orbit-thread-passage-text") ?? null,
        text: words => isCut(words) ? words.textContent : null,
      });
    }
    const { entries, firstUnread, at, status, place, announce } = ui.props.peek();
    if (place !== currentPlace) {
      currentPlace = place;
      openSteps.value = readFolded(place);
      openSummaries.value = {};
      openBodies.value = {};
      openPassages.value = {};
      resolvedOpen.value = false;
      announcement.value = "";
      previous = [];
      wasStreaming = false;
      opening = true;
    }
    if (stream !== rows.body.current || (at && at !== currentAt)) opening = true;
    currentAt = at;
    stream = rows.body.current;
    if (stream) {
      rows.settle();
      if (opening && entries.length) {
        const target = openingTarget(entries, firstUnread, at);
        following = target.kind === "end";
        showLatest.value = false;
        focusEntry = target.kind === "at" ? target.id : undefined;
        opening = at ? target.kind !== "at" : Boolean(firstUnread && following);
        if (target.kind === "end") rows.go(entries.length - 1, undefined, "end");
        else rows.go(target.index, undefined, "start");
      } else if (previous !== entries && previous.length) {
        const was = previous.at(-1)!, last = entries.at(-1);
        if (following) rows.go(entries.length - 1, undefined, "end");
        else if (last && (last.id === was.id ? last.body.key !== was.body.key || Boolean(last.block) !== Boolean(was.block)
          : !previous.some(entry => entry.id === last.id))) showLatest.value = true;
      }
    }
    if (previous !== entries) {
      const streaming = entries.some(entry => entry.streaming);
      if (streaming && !wasStreaming) announcement.value = "";
      if (wasStreaming && !streaming) announcement.value = announce ? ui.say(announce) : ui.say("summaryDone");
      wasStreaming = streaming;
      previous = entries;
    }
    applyPendingFocus(status);
    prevStatus = status;
  });

  const onFocusIn = (event: FocusEvent) => {
    const element = event.target as HTMLElement;
    const entry = element.closest<HTMLElement>("[data-entry]")?.dataset.entry;
    if (!entry || entry === focusEntry || !element.matches(":focus-visible")) return;
    opening = false;
    following = entry === ui.props.peek().entries.at(-1)?.id;
    rows.go(rows.index(entry));
    if (element.dataset.entry !== entry) rows.reveal(element);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    releaseHold();
    if (composing(event)) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable)) return;
    if (event.key === "r" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (focusComposer()) event.preventDefault();
      return;
    }
    const id = target?.closest<HTMLElement>("[data-entry]")?.dataset.entry;
    if (!id || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const { entries, status } = ui.props.peek();
    let index: number;
    switch (event.key) {
      case "ArrowDown": index = rows.index(id) + 1; break;
      case "ArrowUp": index = rows.index(id) - 1; break;
      case "Home": index = 0; break;
      case "End": index = entries.length - 1; break;
      default: return;
    }
    event.preventDefault();
    focusEntry = entries[index]?.id;
    if (!focusEntry) return;
    following = index === entries.length - 1;
    rows.go(index, undefined, event.key === "Home" ? "start" : event.key === "End" ? "end" : undefined);
    applyPendingFocus(status);
  };

  const markOf = ({ name, kind, behalf, model, hue, left }: ThreadAuthor) => createElement(PersonMark, { name, kind, behalf, model, hue, left, seal: true });
  const drawEntryActions = (actions: readonly ThreadEntryAction[] | undefined, newest?: boolean) => {
    if (!actions?.length) return null;
    const finger = ui.ground.win.value.matchMedia("(hover: none)").matches, line = newest !== undefined, most = finger ? 2 : 3;
    const waiting = line ? actions.slice(0, most) : actions.filter(({ stays }) => stays);
    const quiet = line ? actions.slice(most) : actions.filter(({ stays }) => !stays);
    const toward = line ? "end" : "start";
    const sign = ({ id, icon, label, blocked, danger, onPress }: ThreadEntryAction) =>
      createElement(UnfoldingAction, { key: id, icon, label, words: finger ? line ? "shown" : "icon" : "unfold", toward, blocked, tone: danger ? "danger" : undefined, onPress });
    const more = () => createElement(UnfoldingAction, {
      key: "more", icon: "ellipsis", label: ui.words("moreActions"), words: "icon", toward,
      onPress: menu(quiet.map(({ id, icon, label, blocked, danger, section, onPress }) => ({ id, icon, label, blocked, section: section ?? (danger ? "danger" : "other"), onPress })), { label: ui.words("entryActions") }),
    });
    return createElement("div", ui.at("entry-actions", { line, newest: newest === true }),
      waiting.map(sign),
      quiet.length > 0 && (line ? more() : createElement("div", ui.at("entry-quiet"), !finger
        ? createElement(Toolbar, { label: ui.words("entryActions"), actions: quiet.map(({ id, icon, label, blocked, danger, onPress }) => ({ id, icon, label, blocked, tone: danger ? "danger" as const : undefined, onPress })) })
        : quiet.length === 1 ? sign(quiet[0]!) : more())));
  };

  const drawEntry = (entry: ThreadEntry, lang: "zh" | "en", isUnreadStart: boolean, away: number | null) => {
    const { author } = entry, { look, entries } = ui.props.value, plain = look === "exchange";
    const stepsOpen = Boolean(openSteps.value[entry.id]);
    const summaryOpen = Boolean(openSummaries.value[entry.id]);
    return createElement("div", {
      ...ui.at("item", { away: away !== null, first: entry.id === entries[0]?.id }),
      style: { insetBlockStart: away === null ? null : `${away}px` },
      key: entry.id,
      "data-id": entry.id,
    },
    isUnreadStart && createElement("div", { ...ui.at("unread"), role: "separator" },
      createElement("span", ui.at("unread-label"), ui.say("unread"))),
    entry.summary && createElement("div", ui.at("divider"),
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
      ...ui.at("entry", { author: author?.kind ?? "status", streaming: Boolean(entry.streaming) }),
      "data-entry": entry.id,
      tabIndex: 0,
      "aria-labelledby": author ? ui.id(`by-${entry.id}`) : undefined,
    },
    author && plain && createElement("span", { class: "orbit", id: ui.id(`by-${entry.id}`), "data-unseen": "" }, author.name),
    author && !plain && createElement("header", ui.at("entry-head"),
      createElement("span", { ...ui.at("who"), id: ui.id(`by-${entry.id}`) },
        author.onOpen
          ? createElement("button", { ...ui.at("who-btn"), type: "button", "aria-haspopup": "dialog", onClick: () => { void (async () => author.onOpen!())().catch(error => ui.ground.report(error)); } }, markOf(author))
          : markOf(author)),
      entry.streaming
        ? createElement("span", ui.at("writing"), ui.say("writing"))
        : entry.at !== undefined && createElement("span", ui.at("time"), createElement(Time, { at: entry.at })),
      drawEntryActions(entry.actions)),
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
    (() => {
      const foldable = Boolean(entry.fold);
      const expanded = Boolean(openBodies.value[entry.id]);
      const activeBody = foldable && !expanded ? entry.fold! : entry.body;
      return createElement("div", ui.at("entry-body"),
        createElement(Native, { key: activeBody.key, mount: activeBody.draw }),
        foldable && createElement("button", {
          ...ui.at("fold-btn"),
          type: "button",
          "aria-expanded": expanded,
          onClick: () => { openBodies.value = { ...openBodies.peek(), [entry.id]: !expanded }; },
        }, ui.say(expanded ? "showLess" : "showMore")));
    })(),
    plain ? drawEntryActions(entry.actions, entry.id === entries.findLast(one => one.actions?.length)?.id) : !author && drawEntryActions(entry.actions),
    entry.block && createElement("div", ui.at("entry-block"), entry.block),
    entry.reactions && entry.reactions.length > 0 && createElement("div", ui.at("reactions"),
      entry.reactions.map(r => createElement("button", {
        ...ui.at("reaction", { mine: Boolean(r.mine) }),
        key: r.id,
        type: "button",
        "aria-pressed": Boolean(r.mine),
        onClick: () => r.onToggle?.(),
      }, r.mark, " ", r.count)))));
  };

  const drawPassage = ({ key, text, full, says, lost = false, onJump, onChoose, onRemove, unfold }: ThreadPassage) => {
    const expandable = Boolean(full && full !== text);
    const expanded = Boolean(openPassages.value[key]);
    const shown = expandable && expanded ? full! : text;
    const note = says ?? (lost ? ui.words("lost") : null), quote = [createElement(Icon, { name: "file-text" }), createElement("span", ui.at("passage-text", { expanded }), shown)];
    return createElement("li", { ...ui.at("passage", { lost }), key },
      createElement("div", ui.at("passage-line"),
        onJump
          ? createElement("button", { ...ui.at("passage-btn"), type: "button", onClick: () => { void (async () => onJump())().catch(error => ui.ground.report(error)); } }, quote)
          : createElement("div", ui.at("passage-btn", { still: true }), quote),
        !lost && onChoose && createElement(UnfoldingAction, { icon: "pencil", label: ui.words("choose"), toward: "start", onPress: onChoose }),
        onRemove && createElement(UnfoldingAction, { icon: "x", label: ui.words("remove"), toward: "start", onPress: onRemove })),
      (note || expandable) && createElement("div", ui.at("passage-note"),
        expandable && createElement("button", {
          ...ui.at("fold-btn"),
          type: "button",
          "aria-expanded": expanded,
          onClick: () => { openPassages.value = { ...openPassages.peek(), [key]: !expanded }; },
        }, ui.say(expanded ? "collapseQuote" : "expandQuote")),
        note && (unfold ? createElement("button", { ...ui.at("passage-unfold"), type: "button", "aria-expanded": unfold.open, onClick: () => unfold.onToggle() },
          lost ? createElement(StateMark, { state: "failed", label: note }) : createElement("span", ui.at("passage-says"), ui.say(note)), createElement(Icon, { name: unfold.open ? "chevron-down" : "chevron-right" }))
          : lost ? createElement(StateMark, { state: "failed", label: note }) : createElement("span", ui.at("passage-says"), ui.say(note))),
        lost && onChoose && createElement(Button, { label: ui.words("choose"), tone: "quiet", onPress: onChoose })),
      note && unfold?.open && createElement("div", ui.at("passage-more"), unfold.draw()));
  };
  const drawPassages = (passages: readonly ThreadPassage[]) => createElement("ul", { ...ui.at("passages"), "aria-labelledby": ui.id("passages") },
    createElement("span", { class: "orbit", id: ui.id("passages"), hidden: true }, ui.say("passages")), passages.map(drawPassage));

  return ({ label, entries, firstUnread, passages, passageSummary, status, look, place, empty, onResolve, onReopen, onStop, composer, footer, says, aside }) => {
    const lang = ui.host.language.value;
    const drawStream = () => {
      const { above, below } = rows.span.value;
      const active = rows.body.current?.ownerDocument.activeElement?.closest<HTMLElement>("[data-entry]");
      const focused = active && rows.body.current?.contains(active) ? rows.index(active.dataset.entry!) : -1;
      return createElement("div", {
        ...ui.at("stream"), id: ui.id("stream"), ref: rows.body, role: "feed", "aria-labelledby": ui.id("label"), onFocusIn,
      },
      createElement("div", { ...ui.at("spacer"), ref: rows.above, style: { blockSize: `${above}px` }, "aria-hidden": "true" }),
      entries.length === 0
        ? [createElement(EmptyState, {
          key: "empty",
          density: "inline",
          reason: empty?.reason ?? ["还没有评论，可以从下面写下第一条。", "No entries yet. Start the thread below."],
          exits: look === "talk" ? empty?.starters?.slice(0, 2).map(starter => ({ label: starter.label, onPress: starter.onPick })) : undefined,
        }), look === "exchange" && empty?.starters?.length && createElement("div", { ...ui.at("starters"), key: "starters" },
          empty.starters.slice(0, 3).map((starter, at) => createElement(Button, { key: at, label: starter.label, onPress: starter.onPick })))]
        : rows.drawn(focused).map(({ index, away }) => drawEntry(entries[index]!, lang, entries[index]!.id === firstUnread, away)),
      createElement("div", { ...ui.at("spacer"), ref: rows.below, style: { blockSize: `${below}px` }, "aria-hidden": "true" }));
    };

    const open = status === "resolved" && resolvedOpen.value;
    const region = {
      ...ui.at(undefined, { status, look, open }), ref: rootRef, role: "region", "aria-labelledby": ui.id("label"),
      onKeyDown, onPointerDown: releaseHold, onClick: releaseHold, onInput: releaseHold, onCompositionStart: releaseHold,
    };
    const name = createElement("span", { class: "orbit", id: ui.id("label"), "data-unseen": "" }, ui.say(label));
    if (status === "resolved") {
      return createElement("div", region, name,
      createElement("div", ui.at("resolved"),
        createElement("button", {
          ...ui.at("resolved-toggle"),
          type: "button",
          "aria-expanded": open,
          "aria-controls": ui.id("stream"),
          onClick: () => { resolvedOpen.value = !open; },
        },
        createElement("span", ui.at("resolved-chevron"), createElement(Icon, { name: "chevron-right" })),
        createElement(StateMark, { state: "done", label: ["已解决", "Resolved"] }),
        createElement("span", ui.at("resolved-text"),
          ui.say(fill(["{count} 条记录已归档为已解决。", "{count} entries resolved."], { count: entries.length })))),
        onReopen && createElement("span", { class: "orbit", "data-reopen": "" },
          createElement(Button, { label: ui.words("reopen"), tone: "quiet", onPress: () => { pendingFocus = "composer"; onReopen(); } }))),
      open && passages.length > 0 && createElement("header", ui.at("head"), drawPassages(passages)),
      open && drawStream());
    }

    const shownPassages = () => passageSummary ? createElement(Disclosure, {
      label: ui.words("passages"), place: "thread.passages",
      folds: [{ id: "passages", says: passageSummary, draw: () => drawPassages(passages) }],
    }) : drawPassages(passages);
    const hasHeader = passages.length > 0 || Boolean(says) || Boolean(aside) || status === "working" || status === "waiting" || Boolean(onResolve);
    const composerKey = composer ? (composer.key ?? place ?? "") : "";
    const hasFoot = footer || composer || showLatest.value;

    return createElement("div", region, name,
    createElement("span", { class: "orbit", "data-unseen": "", role: "status", "aria-live": "polite" }, announcement.value),
    hasHeader && createElement("header", ui.at("head", { wide: passages.some(({ unfold }) => unfold?.open) }),
      createElement("div", ui.at("about"), passages.length > 0 && shownPassages(), says),
      createElement("div", ui.at("head-tools"),
        status === "working" && createElement(StateMark, { state: "running" }),
        status === "waiting" && createElement(StateMark, { state: "waiting", label: ui.words("waiting") }),
        status === "working" && onStop && createElement(UnfoldingAction, { icon: "square", label: ui.words("stop"), words: "shown", onPress: () => { pendingFocus = "composer"; onStop(); } }),
        onResolve && createElement(UnfoldingAction, { icon: "check", label: ui.words("resolve"), words: "unfold", toward: "start", onPress: () => { pendingFocus = "reopen"; onResolve(); } }),
        aside)),
    drawStream(),
    hasFoot && createElement("div", { ...ui.at("foot"), ref: setFoot },
      showLatest.value && createElement("div", ui.at("latest-wrap"),
        createElement(Button, { label: ui.words("jumpLatest"), tone: "main", icon: "chevron-down", onPress: scrollToBottom })),
      composer && createElement("div", ui.at("composer"), createElement(Native, {
        key: composerKey,
        mount(element, life) {
          life.on(element as EventTarget, "orbit-sent", followLatest);
          composerFocusHandle = composer.mount(element, life) ?? null;
          life.own(() => { composerFocusHandle = null; });
        },
      })),
      footer && createElement("div", ui.at("foot-extra", { inside: composer !== undefined }), footer)));
  };
});

import { createElement, createRef, type ComponentChildren } from "preact";
import { component, derived, state, type Child } from "../../component.ts";
import { hasReadingRoom } from "../../frame.ts";
import { hint, isCut } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { composing, keyboardRaised } from "../../layers.ts";
import type { Life } from "../../life.ts";
import type { From } from "../../press.ts";
import { long } from "../../long.ts";
import { Native } from "../../native.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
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
  /** Quiet provenance mark shown directly behind the name. */
  readonly mark?: Child | undefined;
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
  readonly mark: string | Child;
  readonly label?: Words;
  readonly title?: string;
  readonly count?: number;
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
  readonly notes?: Child;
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
  for (const [kind, id] of [["at", at], ["unread", firstUnread]] as const) {
    if (!id) continue;
    const index = entries.findIndex(entry => entry.id === id);
    if (index >= 0) return { kind, index, id };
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
    undrawn: ["这条记录的内容没能显示。", "The text of this entry could not be shown."],
    unread: ["以下为未读", "Unread below"],
    lost: ["未找到原文", "Passage not found"],
    choose: ["重新选择原文", "Choose the passage again"],
    remove: ["去掉这处原文", "Take this passage out"],
    passages: ["所指的原文", "Passages it points at"],
    jumpLatest: ["回到最新", "Jump to latest"],
    writing: ["正在回答…", "Writing…"],
    stop: ["停止", "Stop"],
    steps: ["工具步骤", "Agent steps"],
    moreActions: ["更多", "More"],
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
  const { at: part, id: elementId, props, host, ground, life, say, words } = ui;
  const span = (name: string, content: ComponentChildren) => createElement("span", part(name), content);
  const unseen = (id: string, label: string) => createElement("span", { class: "orbit", id, "data-unseen": "" }, label);
  const chevron = (name: string) => span(name, createElement(Icon, { name: "chevron-right" }));
  const run = (action: () => unknown) => () => { void (async () => action())().catch(error => ground.report(error)); };
  const rootRef = createRef<HTMLElement>(), head = createRef<HTMLElement>();
  const foot = state<HTMLElement | null>(null), writing = state<HTMLElement | null>(null);
  const floor = () => foot.peek()?.getBoundingClientRect().height || writing.peek()?.getBoundingClientRect().height || 0;
  const setWriting = (element: HTMLElement | null) => { writing.value = element; };
  const setFoot = (element: HTMLElement | null) => { foot.value = element; };
  const showLatest = state(false), announcement = state(""), resolvedOpen = state(false);
  const resumeAfter = (target: NonNullable<typeof pendingFocus>, action: () => unknown) => () => { pendingFocus = target; action(); };
  let opening = true, following = true, wasStreaming = false;
  let previous: readonly ThreadEntry[] = [];
  let prevStatus = props.peek().status;
  let stream: HTMLElement | null = null;
  let composerFocusHandle: (() => void) | null = null;
  let pendingFocus: "reopen" | "composer" | null = null, focusEntry: string | undefined;
  let held: { readonly element: HTMLElement; readonly entry: string } | null = null;

  const rows = long(ui, derived(() => props.value.entries.map(entry => entry.id)), {
    guess: state(96),
    lid: () => head.current && !head.current.closest(".orbit-dialog[data-short]") ? head.current.offsetHeight : 0,
    floor,
    followEnd(top, height, total) {
      opening = false;
      following = isNearBottom(top, height, total);
      if (following) showLatest.value = false;
      return following;
    },
  });
  life.effect(() => {
    const page = rows.scroller.value, bar = foot.value, editor = writing.value;
    if (!page) return;
    const watching = life.child();
    const outside = (event: Event) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      opening = following = false;
      focusEntry = undefined;
      held = null;
      rows.release();
    };
    watching.on(page, "focusin", outside, { capture: true });
    watching.on(page, "pointerdown", outside, { capture: true });
    const measure = () => {
      const style = ground.win.peek().getComputedStyle(page);
      rootRef.current?.style.setProperty("--orbit-thread-top", style.paddingTop);
      if (bar) {
        bar.style.setProperty("--orbit-thread-inset", style.paddingBottom);
        bar.toggleAttribute("data-shallow", !hasReadingRoom(page.clientHeight - floor(), style));
      }
      pad();
      rows.settle();
    };
    const before = page.style.scrollPaddingBottom;
    let replying = false;
    const reset = () => { page.style.scrollPaddingBottom = before; };
    const pad = () => {
      if (!bar) return;
      const active = page.ownerDocument.activeElement;
      const now = Boolean(editor?.contains(active) && editor.closest(".orbit-dialog[data-page]") && keyboardRaised(ground.win.peek()));
      if (now && !replying) followLatest();
      replying = now;
      if (!rows.body.current?.contains(active)) return reset();
      page.style.scrollPaddingBottom = `calc(${floor()}px + 2lh)`;
    };
    watching.size(page, measure);
    if (bar) {
      watching.on(page, "focusin", pad, { capture: true });
      watching.on(page, "focusout", reset, { capture: true });
      watching.size(bar, measure);
      if (editor) watching.size(editor, measure);
      watching.own(reset);
    }
    return () => watching.end();
  });

  const releaseHold = () => {
    opening = false;
    const { at, firstUnread, entries } = props.peek();
    if (!following && (at ?? firstUnread) === entries.at(-1)?.id && rows.rest.peek() === entries.length) following = true;
    if (!following) rows.release();
  };

  const readFolded = (place: string | undefined): Readonly<Record<string, boolean>> => {
    const saved = place ? host.keep.read(`threadSteps:${place}`) : null;
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, boolean> : {};
  };

  let currentPlace: string | undefined = props.peek().place;
  let currentAt: string | undefined = props.peek().at;
  const openSteps = state<Readonly<Record<string, boolean>>>(readFolded(currentPlace));
  const openSummaries = state<Readonly<Record<string, boolean>>>({});
  const openBodies = state<Readonly<Record<string, boolean>>>({});
  const openPassages = state<Readonly<Record<string, boolean>>>({});
  const disclosure = (open: typeof openBodies, key: string, expanded: boolean) => ({
    type: "button" as const,
    "aria-expanded": expanded,
    onClick: () => { open.value = { ...open.peek(), [key]: !expanded }; },
  });
  const foldButton = (open: typeof openBodies, key: string, expanded: boolean, quote = false) =>
    createElement("button", { ...part("fold-btn"), ...disclosure(open, key, expanded) },
      say(quote ? expanded ? "collapseQuote" : "expandQuote" : expanded ? "showLess" : "showMore"));

  const toggleStep = (id: string) => {
    const next = { ...openSteps.peek(), [id]: !openSteps.peek()[id] };
    openSteps.value = next;
    const place = props.peek().place;
    if (place) host.keep.write(`threadSteps:${place}`, next);
  };

  const focusComposer = (): boolean => {
    if (composerFocusHandle) {
      composerFocusHandle();
      return true;
    }
    const input = foot.peek()?.querySelector<HTMLElement>("[contenteditable='true'], textarea, input:not([type='hidden'])");
    input?.focus();
    return !!input;
  };

  const end = (entries: readonly ThreadEntry[]) => rows.go(entries.length - 1, undefined, "end");
  const followLatest = () => {
    opening = false;
    following = true;
    showLatest.value = false;
    end(props.peek().entries);
  };
  const scrollToBottom = () => {
    focusEntry = props.peek().entries.at(-1)?.id;
    followLatest();
  };

  const applyPendingFocus = (status: string) => {
    const root = rootRef.current;
    if (!root) return;
    const doc = root.ownerDocument;
    if (held && !held.element.isConnected) {
      if (doc.activeElement === doc.body) focusEntry ??= held.entry;
      held = null;
    }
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
      hint(ground, life, rootRef.current, {
        at: target => target.closest(".orbit-thread-who")?.querySelector<HTMLElement>(".orbit-person-mark") ?? target.closest<HTMLElement>(".orbit-thread-passage-btn")?.querySelector<HTMLElement>(".orbit-thread-passage-text") ?? null,
        text: words => isCut(words) ? words.textContent : null,
      });
    }
    const { entries, firstUnread, at, status, place, announce } = props.peek();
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
        if (target.kind === "end") end(entries);
        else rows.go(target.index, undefined, "start");
      } else if (previous !== entries && previous.length) {
        const was = previous.at(-1)!, last = entries.at(-1);
        if (following) end(entries);
        else if (last && (last.id === was.id ? last.body.key !== was.body.key || Boolean(last.block) !== Boolean(was.block)
          : !previous.some(entry => entry.id === last.id))) showLatest.value = rows.rest.peek() < entries.length;
      }
    }
    if (previous !== entries) {
      const streaming = entries.some(entry => entry.streaming);
      if (streaming && !wasStreaming) announcement.value = "";
      if (wasStreaming && !streaming) announcement.value = announce ? say(announce) : say("summaryDone");
      wasStreaming = streaming;
      previous = entries;
    }
    applyPendingFocus(status);
    prevStatus = status;
  });

  const onFocusIn = (event: FocusEvent) => {
    const element = event.target as HTMLElement;
    const entry = element.closest<HTMLElement>("[data-entry]")?.dataset.entry;
    held = entry ? { element, entry } : null;
    if (!entry || entry === focusEntry || !element.matches(":focus-visible")) return;
    opening = false;
    following = entry === props.peek().entries.at(-1)?.id;
    rows.go(rows.index(entry));
    if (element.dataset.entry !== entry) rows.reveal(element);
  };

  /** An act that is gone after its press, such as a reaction given or withdrawn, leaves the keyboard with its entry. */
  const onFocusOut = (event: FocusEvent) => { if (event.relatedTarget) held = null; };
  const onPointerDown = () => { held = null; releaseHold(); };

  const onKeyDown = (event: KeyboardEvent) => {
    releaseHold();
    if (composing(event)) return;
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable)) return;
    if (event.key === "r" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (focusComposer()) event.preventDefault();
      return;
    }
    const id = target?.closest<HTMLElement>("[data-entry]")?.dataset.entry;
    if (!id || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const { entries, status } = props.peek();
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
    const finger = ground.win.value.matchMedia("(hover: none)").matches, line = newest !== undefined, most = finger ? 2 : 3;
    const waiting = line ? actions.slice(0, most) : actions.filter(({ stays }) => stays);
    const quiet = line ? actions.slice(most) : actions.filter(({ stays }) => !stays);
    const toward = line ? "end" : "start";
    const sign = ({ id, icon, label, blocked, danger, onPress }: ThreadEntryAction) =>
      createElement(UnfoldingAction, { key: id, icon, label, words: finger ? line ? "shown" : "icon" : "unfold", toward, blocked, tone: danger ? "danger" : undefined, onPress });
    const more = () => createElement(UnfoldingAction, {
      key: "more", icon: "ellipsis", label: words("moreActions"), words: "icon", toward,
      onPress: menu(quiet.map(({ id, icon, label, blocked, danger, section, onPress }) => ({ id, icon, label, blocked, section: section ?? (danger ? "danger" : "other"), onPress })), { label: words("entryActions") }),
    });
    return createElement("div", part("entry-actions", { line, newest: newest === true }),
      waiting.map(sign),
      quiet.length > 0 && (line ? more() : createElement("div", part("entry-quiet"), quiet.length === 1 ? sign(quiet[0]!) : !finger
        ? createElement(Toolbar, { label: words("entryActions"), actions: quiet.map(({ id, icon, label, blocked, danger, onPress }) => ({ id, icon, label, blocked, tone: danger ? "danger" as const : undefined, onPress })) })
        : more())));
  };

  const drawEntry = (entry: ThreadEntry, isUnreadStart: boolean, away: number | null) => {
    const { author, id, steps, summary, actions, reactions, fold, streaming } = entry;
    const { look, entries } = props.value, plain = look === "exchange";
    const stepsOpen = Boolean(openSteps.value[id]), summaryOpen = Boolean(openSummaries.value[id]);
    const expanded = Boolean(openBodies.value[id]), activeBody = fold && !expanded ? fold : entry.body;
    const authorId = author ? elementId(`by-${id}`) : undefined, stepsId = steps && elementId(`steps-${id}`);
    const reactionLabel = (r: ThreadReaction) => elementId(`reaction-${id}-${r.id}`);
    const headed = Boolean(author) && !plain, given = reactions?.length ? createElement("span", part("reactions"),
      reactions.map(r => createElement("button", {
        ...part("reaction", { mine: Boolean(r.mine) }),
        key: r.id,
        type: "button",
        "aria-labelledby": r.label && reactionLabel(r),
        "aria-pressed": Boolean(r.mine),
        "aria-description": r.label && ([r.count, r.title].filter(value => value !== undefined).join(" · ") || undefined),
        title: r.title ?? (r.label && say(r.label)),
        disabled: !r.onToggle,
        onClick: r.onToggle && run(r.onToggle),
      }, r.mark, r.count)),
      reactions.map(r => r.label && unseen(reactionLabel(r), say(r.label)))) : null;
    return createElement("div", {
      ...part("item", { away: away !== null, first: id === entries[0]?.id }),
      style: { insetBlockStart: away === null ? null : `${away}px` },
      key: id,
      "data-id": id,
    },
    isUnreadStart && createElement("div", { ...part("unread"), role: "separator" },
      span("unread-label", say("unread"))),
    summary && createElement("div", part("divider"),
      createElement("button", { ...part("divider-btn"), ...disclosure(openSummaries, id, summaryOpen) },
      createElement(Icon, { name: summaryOpen ? "chevron-down" : "chevron-right" }),
      createElement("span", { class: "orbit" }, say(summary.label))),
      summaryOpen && createElement("p", part("divider-body"), summary.body)),
    createElement("article", {
      ...part("entry", { author: author?.kind ?? "status", streaming: Boolean(streaming) }),
      "data-entry": id,
      tabIndex: 0,
      "aria-labelledby": authorId,
    },
    author && plain && unseen(authorId!, author.name),
    author && !plain && createElement("header", part("entry-head"),
      createElement("span", { ...part("who"), id: authorId },
        author.onOpen
          ? createElement("button", { ...part("who-btn"), type: "button", "aria-haspopup": "dialog", onClick: run(() => author.onOpen!()) }, markOf(author))
          : markOf(author),
        author.mark),
      streaming
        ? span("writing", say("writing"))
        : entry.at !== undefined && span("time", createElement(Time, { at: entry.at })),
      given,
      drawEntryActions(actions)),
    entry.anchor && createElement("button", {
      ...part("quote"),
      type: "button",
      onClick: () => entry.anchor?.onJump?.(),
    },
    span("quote-text", `「${entry.anchor.passage}」`)),
    steps && createElement("div", part("steps", { open: stepsOpen }),
      createElement("button", {
        ...part("steps-head"),
        type: "button",
        "aria-expanded": stepsOpen,
        "aria-controls": stepsId,
        onClick: () => toggleStep(id),
      },
      chevron("steps-chevron"),
      createElement("span", { class: "orbit" }, say(steps.summary))),
      stepsOpen && createElement("ul", { ...part("steps-list"), id: stepsId },
        steps.items.map((step, sIdx) => createElement("li", { ...part("step-item"), key: sIdx },
          span("step-title", say(step.title)),
          step.detail && span("step-detail", step.detail),
          step.duration && span("step-dur", step.duration))))),
    createElement("div", part("entry-body"), createElement(Native, { key: activeBody.key, mount: (element, life) => {
      try { activeBody.draw(element, life); }
      catch (error) { ground.report(error); element.textContent = say(words("undrawn")); }
    } }),
      Boolean(fold) && foldButton(openBodies, id, expanded)),
    plain ? drawEntryActions(actions, id === entries.findLast(one => one.actions?.length)?.id) : !author && drawEntryActions(actions),
    entry.block && createElement("div", part("entry-block"), entry.block),
    (entry.notes || !headed && given) && createElement("div", part("notes"), !headed && given, entry.notes)));
  };

  const drawPassage = ({ key, text, full, says, lost = false, onJump, onChoose, onRemove, unfold }: ThreadPassage) => {
    const expandable = Boolean(full && full !== text);
    const expanded = Boolean(openPassages.value[key]);
    const shortLines = full && full.length <= 80 && text.endsWith("…") && full.startsWith(text.slice(0, -1) + "\n");
    const shown = expandable && (expanded || shortLines) ? full! : text;
    const note = says ?? (lost ? words("lost") : null), quote = createElement("span", part("passage-text", { expanded, expandable }), shown);
    return createElement("li", { ...part("passage", { lost }), key },
      createElement("div", part("passage-line"),
        onJump
          ? createElement("button", { ...part("passage-btn"), type: "button", onClick: run(onJump) }, quote)
          : createElement("div", part("passage-btn", { still: true }), quote),
        !lost && onChoose && createElement(UnfoldingAction, { icon: "pencil", label: words("choose"), toward: "start", onPress: onChoose }),
        onRemove && createElement(UnfoldingAction, { icon: "x", label: words("remove"), toward: "start", onPress: onRemove })),
      (note || expandable) && createElement("div", part("passage-note"),
        expandable && foldButton(openPassages, key, expanded, true),
        note && (unfold ? createElement("button", { ...part("passage-unfold"), type: "button", "aria-expanded": unfold.open, onClick: () => unfold.onToggle() },
          lost ? createElement(StateMark, { state: "failed", label: note }) : span("passage-says", say(note)), createElement(Icon, { name: unfold.open ? "chevron-down" : "chevron-right" }))
          : lost ? createElement(StateMark, { state: "failed", label: note }) : span("passage-says", say(note))),
        lost && onChoose && createElement(Button, { label: words("choose"), tone: "quiet", onPress: onChoose })),
      note && unfold?.open && createElement("div", part("passage-more"), unfold.draw()));
  };
  const drawPassages = (passages: readonly ThreadPassage[]) => createElement("ul", { ...part("passages"), "aria-labelledby": elementId("passages") },
    createElement("span", { class: "orbit", id: elementId("passages"), hidden: true }, say("passages")), passages.map(drawPassage));

  return ({ label, entries, firstUnread, passages, passageSummary, status, look, place, empty, onResolve, onReopen, onStop, composer, footer, says, aside }) => {
    const spacer = (ref: typeof rows.above, size: number) =>
      createElement("div", { ...part("spacer"), ref, style: { blockSize: `${size}px` }, "aria-hidden": "true" });
    const drawStream = () => {
      const { above, below } = rows.span.value;
      const active = rows.body.current?.ownerDocument.activeElement?.closest<HTMLElement>("[data-entry]");
      const focused = active && rows.body.current?.contains(active) ? rows.index(active.dataset.entry!) : -1;
      return createElement("div", {
        ...part("stream"), id: elementId("stream"), ref: rows.body, role: "feed", "aria-labelledby": elementId("label"), onFocusIn, onFocusOut,
      },
        spacer(rows.above, above),
      entries.length === 0
        ? [createElement(EmptyState, {
          key: "empty",
          density: "inline",
          reason: empty?.reason ?? ["还没有评论，可以从下面写下第一条。", "No entries yet. Start the thread below."],
          exits: look === "talk" ? empty?.starters?.slice(0, 2).map(starter => ({ label: starter.label, onPress: starter.onPick })) : undefined,
        }), look === "exchange" && !!empty?.starters?.length && createElement("div", { ...part("starters"), key: "starters" },
          empty.starters.slice(0, 3).map((starter, at) => createElement(Button, { key: at, label: starter.label, onPress: starter.onPick })))]
        : rows.drawn(focused).map(({ index, away }) => drawEntry(entries[index]!, entries[index]!.id === firstUnread, away)),
        spacer(rows.below, below));
    };

    const open = status === "resolved" && resolvedOpen.value;
    const region = {
      ...part(undefined, { status, look, open, pointed: passages.length > 0 }), ref: rootRef, role: "region", "aria-labelledby": elementId("label"),
      onKeyDown, onPointerDown, onClick: releaseHold, onInput: releaseHold, onCompositionStart: releaseHold,
    };
    const name = unseen(elementId("label"), say(label));
    if (status === "resolved") {
      return createElement("div", region, name,
      createElement("div", part("resolved"),
        createElement("button", {
          ...part("resolved-toggle"),
          type: "button",
          "aria-expanded": open,
          "aria-controls": elementId("stream"),
          onClick: () => { resolvedOpen.value = !open; },
        },
          chevron("resolved-chevron"),
        createElement(StateMark, { state: "done", label: ["已解决", "Resolved"] }),
        span("resolved-text",
          say(fill(["{count} 条记录", "{count} entries"], { count: entries.length })))),
        onReopen && createElement("span", { class: "orbit", "data-reopen": "" },
          createElement(Button, { label: words("reopen"), tone: "quiet", onPress: resumeAfter("composer", onReopen) }))),
      open && passages.length > 0 && createElement("header", { ...part("head"), ref: head }, drawPassages(passages)),
      open && drawStream());
    }

    const shownPassages = () => passageSummary ? createElement(Disclosure, {
      label: words("passages"), place: "thread.passages",
      folds: [{ id: "passages", says: passageSummary, draw: () => drawPassages(passages) }],
    }) : drawPassages(passages);
    const hasHeader = passages.length > 0 || Boolean(says) || Boolean(aside) || status === "working" || status === "waiting" || Boolean(onResolve);
    const composerKey = composer ? (composer.key ?? place ?? "") : "";
    const hasFoot = footer || composer || showLatest.value;

    return createElement("div", region, name,
    createElement("span", { class: "orbit", "data-unseen": "", role: "status", "aria-live": "polite" }, announcement.value),
    hasHeader && createElement("header", { ...part("head"), ref: head },
      createElement("div", part("about"), says,
        says && passageSummary && createElement("span", { class: "orbit" }, " · "),
        passages.length > 0 && shownPassages()),
      createElement("div", part("head-tools"),
        status === "working" && createElement(StateMark, { state: "running" }),
        status === "waiting" && createElement(StateMark, { state: "waiting", label: words("waiting") }),
        status === "working" && onStop && createElement(UnfoldingAction, { icon: "square", label: words("stop"), words: "shown", onPress: resumeAfter("composer", onStop) }),
        onResolve && createElement(UnfoldingAction, { icon: "check", label: words("resolve"), words: "unfold", toward: "start", onPress: resumeAfter("reopen", onResolve) }),
        aside)),
    drawStream(),
    hasFoot && createElement("div", { ...part("foot"), ref: setFoot },
      showLatest.value && createElement("div", part("latest-wrap"),
        createElement(Button, { label: words("jumpLatest"), tone: "main", icon: "chevron-down", onPress: scrollToBottom })),
      composer && createElement("div", { ...part("composer"), ref: setWriting }, createElement(Native, {
        key: composerKey,
        mount(element, life) {
          life.on(element as EventTarget, "orbit-sent", followLatest);
          composerFocusHandle = composer.mount(element, life) ?? null;
          life.own(() => { composerFocusHandle = null; });
        },
      })),
      footer && createElement("div", part("foot-extra"), footer)));
  };
});

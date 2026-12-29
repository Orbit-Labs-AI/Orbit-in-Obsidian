import { Component, createElement, createRef, type ComponentType } from "preact";
import { component, state, type Child, type Ground } from "../../component.ts";
import { Icon } from "../../icon.ts";
import { composing } from "../../layers.ts";
import type { Life } from "../../life.ts";
import { px } from "../../place.ts";
import type { From } from "../../press.ts";
import { Heights, seen } from "../../rows.ts";
import { s } from "../../schema.ts";
import { fill, inLanguage, type Words } from "../../words.ts";
import { AlertBar } from "../alert-bar/alert-bar.ts";
import { Button } from "../button/button.ts";
import { EmptyState } from "../empty-state/empty-state.ts";
import type { Section } from "../menu/lines.ts";
import { menu } from "../menu/menu.ts";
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
  readonly onPress: (from: From) => unknown;
  readonly blocked?: Words | undefined;
  readonly danger?: boolean | undefined;
  readonly section?: Section | undefined;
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
  readonly author: ThreadAuthor;
  /** Unknown for some of what an earlier version wrote. */
  readonly at?: string | undefined;
  readonly body: ThreadBody;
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
  /** What became of them since; nothing where they stand as they were. */
  readonly says?: Words | undefined;
  /** Nobody can say where it stands now. */
  readonly lost?: boolean | undefined;
  readonly onJump?: (() => unknown) | undefined;
  readonly onChoose?: (() => unknown) | undefined;
  readonly onRemove?: (() => unknown) | undefined;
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

type BodyHostProps = {
  readonly body: ThreadBody;
  readonly life: Life;
  readonly ground: Ground;
  readonly attrs: { readonly class: string };
};

class BodyHost extends Component<BodyHostProps> {
  #el: HTMLElement | null = null;
  #child: Life | null = null;
  #drawnKey: string | null = null;

  #ref = (node: HTMLElement | null) => {
    this.#el = node;
  };

  #sync() {
    if (!this.#el || this.#drawnKey === this.props.body.key) return;
    this.#child?.end();
    this.#child = null;
    this.#el.replaceChildren();
    const child = this.props.life.child();
    this.#child = child;
    this.#drawnKey = this.props.body.key;
    try {
      this.props.body.draw(this.#el, child);
    } catch (error) {
      this.props.ground.report(error);
    }
  }

  override shouldComponentUpdate(next: Readonly<BodyHostProps>): boolean {
    return next.body.key !== this.props.body.key || next.life !== this.props.life;
  }

  override componentDidMount() {
    this.#sync();
  }

  override componentDidUpdate() {
    this.#sync();
  }

  override componentWillUnmount() {
    this.#child?.end();
    this.#child = null;
    this.#drawnKey = null;
  }

  override render() {
    return createElement("div", { ...this.props.attrs, ref: this.#ref });
  }
}

const BodyPlace = BodyHost as unknown as ComponentType<BodyHostProps>;

type ComposerHostProps = {
  readonly composer: ThreadComposer;
  readonly mountKey: string;
  readonly life: Life;
  readonly ground: Ground;
  readonly attrs: { readonly class: string };
  readonly onFocusHandle: (fn: (() => void) | null) => void;
};

class ComposerHost extends Component<ComposerHostProps> {
  #el: HTMLElement | null = null;
  #child: Life | null = null;
  #mountedKey: string | null = null;

  #ref = (node: HTMLElement | null) => {
    this.#el = node;
  };

  #sync() {
    if (!this.#el || this.#mountedKey === this.props.mountKey) return;
    this.#child?.end();
    this.#child = null;
    this.props.onFocusHandle(null);
    this.#el.replaceChildren();
    const child = this.props.life.child();
    this.#child = child;
    this.#mountedKey = this.props.mountKey;
    try {
      const handle = this.props.composer.mount(this.#el, child);
      this.props.onFocusHandle(typeof handle === "function" ? handle : null);
    } catch (error) {
      this.props.ground.report(error);
    }
  }

  override shouldComponentUpdate(next: Readonly<ComposerHostProps>): boolean {
    return next.mountKey !== this.props.mountKey || next.life !== this.props.life;
  }

  override componentDidMount() {
    this.#sync();
  }

  override componentDidUpdate() {
    this.#sync();
  }

  override componentWillUnmount() {
    this.#child?.end();
    this.#child = null;
    this.#mountedKey = null;
    this.props.onFocusHandle(null);
  }

  override render() {
    return createElement("div", { ...this.props.attrs, ref: this.#ref });
  }
}

const ComposerPlace = ComposerHost as unknown as ComponentType<ComposerHostProps>;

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
    status: s.preset(s.choice("open", "resolved", "working", "waiting"), "open"),
    place: s.optional(s.text()),
    empty: s.optional(s.own<ThreadEmpty>()),
    onResolve: s.optional(s.act()),
    onReopen: s.optional(s.act()),
    onStop: s.optional(s.act()),
    announce: s.optional(s.words()),
    composer: s.optional(s.own<ThreadComposer>()),
    footer: s.optional(s.slot()),
  },
  words: {
    resolve: ["解决", "Resolve"],
    reopen: ["重新打开", "Reopen"],
    resolvedLine: ["此讨论已标为已解决。", "This thread is resolved."],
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
    passages: ["几处原文：没变的、改过的和找不到的，各说各的", "Several passages: the same, changed and lost, each for itself"],
    streaming: ["流式回答进行中，上翻阅读时不跳走", "Live streaming answer without jumping scrolled readers"],
    long: ["四十条以上的长讨论按需绘制，撰写框常驻底部", "40+ entry thread windowed smoothly with composer pinned"],
    resolved: ["已解决讨论收起为一行，展开可直接阅读而不重新打开", "Resolved thread collapsed to one line, expandable for reading without reopening"],
    empty: ["空白讨论与快捷起步提示", "Empty thread ready to start"],
  },
}, ui => {
  const rootRef = createRef<HTMLElement>();
  const streamRef = createRef<HTMLElement>();
  const footRef = createRef<HTMLElement>();
  const heights = new Heights<string>(ROW_GUESS_PX);
  const viewHeight = state(420);
  const scrollTop = state(0);
  const followBottom = state(true);
  const showLatest = state(false);
  const announcement = state("");
  const resolvedOpen = state(false);
  const layoutTick = state(0);

  const readFolded = (place: string | undefined): Readonly<Record<string, boolean>> => {
    const saved = place ? ui.host.keep.read(`threadSteps:${place}`) : null;
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, boolean> : {};
  };

  let currentPlace: string | undefined = ui.props.peek().place;
  let currentAt: string | undefined = ui.props.peek().at;
  const openSteps = state<Readonly<Record<string, boolean>>>(readFolded(currentPlace));
  const openSummaries = state<Readonly<Record<string, boolean>>>({});

  const seedPosition = (entries: readonly ThreadEntry[], firstUnread: string | undefined, at: string | undefined) => {
    heights.setKeys(entries.map(entry => entry.id));
    const target = openingTarget(entries, firstUnread, at);
    if (entries.length > VIRTUALIZE_AFTER) {
      if (target.kind !== "end") {
        scrollTop.value = heights.top(target.index);
        followBottom.value = false;
      } else {
        scrollTop.value = Math.max(0, heights.total - viewHeight.peek());
        followBottom.value = true;
      }
    } else {
      scrollTop.value = 0;
      followBottom.value = target.kind === "end";
    }
  };

  seedPosition(ui.props.peek().entries, ui.props.peek().firstUnread, ui.props.peek().at);

  const toggleStep = (id: string) => {
    const next = { ...openSteps.peek(), [id]: !openSteps.peek()[id] };
    openSteps.value = next;
    const place = ui.props.peek().place;
    if (place) ui.host.keep.write(`threadSteps:${place}`, next);
  };

  type Hold =
    | { readonly kind: "end" }
    | { readonly kind: "at" | "unread"; readonly id: string; focused: HTMLElement | null };

  let wasStreaming = false;
  let prevIds = new Set<string>();
  let prevLast: { readonly id: string; readonly bodyKey: string; readonly hasBlock: boolean } | null = null;
  let prevKeys: readonly string[] = [];
  let pendingKeyDelta = 0;
  let prevStatus = ui.props.peek().status;
  let holding = true;
  let holdTarget: Hold | null = null;
  let expectedScroll: number | null = null;
  let lastScrollTop = 0;
  let lastMaxScroll = 0;
  let composerFocusHandle: (() => void) | null = null;
  let pendingFocus: null | "reopen" | "composer" | "latest" = null;

  let observedStreamEl: HTMLElement | null = null;
  let stopStreamWatch: (() => void) | null = null;
  let watched: ReturnType<Life["sizes"]> | null = null;
  const observedItems = new Set<HTMLElement>();

  const beginHold = () => {
    holding = true;
    holdTarget = null;
    expectedScroll = null;
  };

  const releaseHold = () => {
    holding = false;
    holdTarget = null;
  };

  const setScroll = (el: HTMLElement, top: number) => {
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    const clamped = Math.max(0, Math.min(top, max));
    const moved = Math.abs(el.scrollTop - clamped) >= 0.5;
    const browserClamped = Math.abs(el.scrollTop - lastScrollTop) >= 0.5;
    if (moved) el.scrollTop = clamped;
    if (moved || browserClamped || expectedScroll !== null) expectedScroll = el.scrollTop;
    lastScrollTop = el.scrollTop;
    lastMaxScroll = max;
    if (Math.abs(scrollTop.peek() - el.scrollTop) >= 0.5) scrollTop.value = el.scrollTop;
  };

  const applyHold = (el: HTMLElement) => {
    if (!holding) return;
    const { entries, firstUnread, at } = ui.props.peek();
    if (entries.length === 0) return;
    if (holdTarget === null) {
      const target = openingTarget(entries, firstUnread, at);
      holdTarget = target.kind === "end"
        ? { kind: "end" }
        : { kind: target.kind, id: target.id, focused: null };
    }
    const held = holdTarget;
    if (held.kind === "end") {
      followBottom.value = true;
      showLatest.value = false;
      setScroll(el, el.scrollHeight);
      return;
    }
    const index = entries.findIndex(entry => entry.id === held.id);
    if (index < 0) {
      releaseHold();
      return;
    }
    followBottom.value = false;
    let node: HTMLElement | null = null;
    for (const item of el.querySelectorAll<HTMLElement>("[data-item]")) {
      if (item.dataset.item === held.id) { node = item; break; }
    }
    if (node) {
      const offset = el.scrollTop + (node.getBoundingClientRect().top - el.getBoundingClientRect().top);
      setScroll(el, offset);
      if (held.kind === "at" && (!held.focused || !held.focused.isConnected && el.ownerDocument.activeElement === el.ownerDocument.body)) {
        const article = node.querySelector<HTMLElement>("[data-entry]");
        if (article) {
          held.focused = article;
          article.focus({ preventScroll: true });
        }
      }
    } else {
      setScroll(el, heights.top(index));
    }
  };

  const focusComposer = (): boolean => {
    if (composerFocusHandle) {
      composerFocusHandle();
      return true;
    }
    const input = footRef.current?.querySelector<HTMLElement>("[contenteditable='true'], textarea, input:not([type='hidden'])");
    if (input) {
      input.focus();
      return true;
    }
    return false;
  };

  const focusFallbackInThread = () => {
    const root = rootRef.current;
    if (!root) return;
    if (focusComposer()) return;
    const entries = root.querySelectorAll<HTMLElement>("[data-entry]");
    const last = entries[entries.length - 1];
    if (last) {
      last.focus();
      return;
    }
    const btn = root.querySelector<HTMLElement>("button:not([disabled])");
    btn?.focus();
  };

  const scrollToBottom = () => {
    const el = streamRef.current;
    if (!el) return;
    releaseHold();
    followBottom.value = true;
    showLatest.value = false;
    setScroll(el, el.scrollHeight);
    pendingFocus = "latest";
  };

  const handleResolve = () => {
    pendingFocus = "reopen";
    ui.props.peek().onResolve?.();
  };

  const handleReopen = () => {
    pendingFocus = "composer";
    ui.props.peek().onReopen?.();
  };

  const handleStop = () => {
    pendingFocus = "composer";
    ui.props.peek().onStop?.();
  };

  const applyPendingFocus = (status: string) => {
    const root = rootRef.current;
    if (!root) return;
    const doc = root.ownerDocument;
    if (pendingFocus === "reopen" && status === "resolved") {
      pendingFocus = null;
      const target = root.querySelector<HTMLElement>("[data-reopen] button") ?? root.querySelector<HTMLElement>(".orbit-thread-resolved-toggle");
      target?.focus();
      return;
    }
    if (pendingFocus === "composer" && status !== "resolved" && status !== "working") {
      pendingFocus = null;
      focusFallbackInThread();
      return;
    }
    if (pendingFocus === "latest" && !showLatest.peek()) {
      pendingFocus = null;
      const articles = root.querySelectorAll<HTMLElement>("[data-entry]");
      const last = articles[articles.length - 1];
      if (last) last.focus();
      else focusFallbackInThread();
      return;
    }
    if (prevStatus !== "resolved" && status === "resolved" && (!doc.activeElement || doc.activeElement === doc.body)) {
      const target = root.querySelector<HTMLElement>("[data-reopen] button") ?? root.querySelector<HTMLElement>(".orbit-thread-resolved-toggle");
      target?.focus();
    }
  };

  const syncMeasurements = (el: HTMLElement, pairs: readonly (readonly [string, number])[], fromObserver: boolean) => {
    if (!pairs.length) return;
    const anchor = heights.at(el.scrollTop);
    const { changed, moved } = heights.measure(pairs, anchor);
    if (holding) {
      applyHold(el);
      if (changed && fromObserver) layoutTick.value = layoutTick.peek() + 1;
      return;
    }
    if (!changed) return;
    if (followBottom.peek()) {
      setScroll(el, el.scrollHeight);
    } else if (moved !== 0) {
      setScroll(el, el.scrollTop + moved);
    } else if (fromObserver) {
      layoutTick.value = layoutTick.peek() + 1;
    }
  };

  ui.drawn(() => {
    const { entries, firstUnread, at, status, place, announce } = ui.props.peek();

    if (place !== currentPlace) {
      currentPlace = place;
      currentAt = at;
      openSteps.value = readFolded(place);
      openSummaries.value = {};
      resolvedOpen.value = false;
      showLatest.value = false;
      announcement.value = "";
      beginHold();
      prevIds = new Set();
      prevLast = null;
      prevKeys = [];
      pendingKeyDelta = 0;
      wasStreaming = false;
      seedPosition(entries, firstUnread, at);
    } else if (at !== currentAt) {
      currentAt = at;
      if (at) {
        beginHold();
        seedPosition(entries, firstUnread, at);
      }
    }

    const el = streamRef.current;
    if (el !== observedStreamEl) {
      stopStreamWatch?.();
      stopStreamWatch = null;
      watched = null;
      observedItems.clear();
      observedStreamEl = el;
      beginHold();
      if (el) {
        const streamLife = ui.life.child();
        stopStreamWatch = () => streamLife.end();
        const releaseOnGesture = () => {
          releaseHold();
          expectedScroll = null;
        };
        streamLife.on(el, "wheel", releaseOnGesture, { passive: true });
        streamLife.on(el, "touchstart", releaseOnGesture, { passive: true });
        if (el.clientHeight > 0) viewHeight.value = el.clientHeight;
        streamLife.size(el, ({ height }) => {
          if (height <= 0) return;
          if (Math.abs(viewHeight.peek() - height) >= 0.5) viewHeight.value = height;
          if (holding) {
            applyHold(el);
          } else if (followBottom.peek()) {
            setScroll(el, el.scrollHeight);
          }
        });
        watched = streamLife.sizes(measured => {
          const pairs: [string, number][] = [];
          for (const [node, size] of measured) {
            const id = (node as HTMLElement).dataset.item;
            if (id && size.height > 0) pairs.push([id, size.height]);
          }
          syncMeasurements(el, pairs, true);
        });
      }
    }

    if (el && watched) {
      const items = [...el.querySelectorAll<HTMLElement>("[data-item]")];
      const live = new Set(items);
      for (const old of observedItems) {
        if (!live.has(old)) {
          watched.delete(old);
          observedItems.delete(old);
        }
      }
      const initialPairs: [string, number][] = [];
      for (const item of items) {
        if (!observedItems.has(item)) {
          observedItems.add(item);
          watched.add(item);
        }
        const id = item.dataset.item;
        const h = item.getBoundingClientRect().height;
        if (id && h > 0) initialPairs.push([id, h]);
      }

      if (holding) {
        if (initialPairs.length) heights.measure(initialPairs, 0);
        applyHold(el);
      }
      if (pendingKeyDelta !== 0) {
        const delta = pendingKeyDelta;
        pendingKeyDelta = 0;
        if (!holding && !followBottom.peek()) setScroll(el, el.scrollTop + delta);
      }
      if (!holding) {
        syncMeasurements(el, initialPairs, false);
      }
    } else {
      pendingKeyDelta = 0;
    }

    const streamingNow = entries.some(entry => entry.streaming);
    const last = entries.at(-1);
    const hadEntries = prevIds.size > 0;
    const hasNewLatest = Boolean(last) && (
      !prevIds.has(last!.id)
      || (prevLast !== null && last!.id === prevLast.id && (last!.body.key !== prevLast.bodyKey || Boolean(last!.block) !== prevLast.hasBlock))
    );
    prevIds = new Set(entries.map(e => e.id));
    prevLast = last ? { id: last.id, bodyKey: last.body.key, hasBlock: Boolean(last.block) } : null;
    if (hadEntries && hasNewLatest && el) {
      if (followBottom.peek()) {
        setScroll(el, el.scrollHeight);
      } else {
        showLatest.value = true;
      }
    }

    if (streamingNow && !wasStreaming) {
      announcement.value = "";
    } else if (wasStreaming && !streamingNow) {
      announcement.value = announce ? ui.say(announce) : ui.say("summaryDone");
    }
    wasStreaming = streamingNow;

    applyPendingFocus(status);
    prevStatus = status;
  });

  const onStreamScroll = () => {
    const el = streamRef.current;
    if (!el) return;
    const nowTop = el.scrollTop;
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    const wasExpected = expectedScroll !== null && Math.abs(nowTop - expectedScroll) <= 2;
    expectedScroll = null;
    const wasClamped = holding && max < lastMaxScroll - 1 && nowTop < lastScrollTop - 1 && Math.abs(nowTop - max) <= 2;
    const stayed = holding && Math.abs(nowTop - lastScrollTop) < 0.5;
    lastScrollTop = nowTop;
    lastMaxScroll = max;
    if (Math.abs(scrollTop.peek() - nowTop) >= 0.5) scrollTop.value = nowTop;
    if (wasExpected || wasClamped || stayed) return;
    releaseHold();
    const near = isNearBottom(nowTop, el.clientHeight, el.scrollHeight);
    followBottom.value = near;
    if (near) showLatest.value = false;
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
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && streamRef.current) {
      const articles = [...streamRef.current.querySelectorAll<HTMLElement>("[data-entry]")];
      const current = target?.closest<HTMLElement>("[data-entry]") ?? target;
      const at = current ? articles.indexOf(current) : -1;
      if (at < 0) return;
      event.preventDefault();
      const next = event.key === "ArrowDown" ? Math.min(articles.length - 1, at + 1) : Math.max(0, at - 1);
      articles[next]?.focus();
    }
  };

  const drawEntryActions = (actions: readonly ThreadEntryAction[] | undefined) => {
    if (!actions || actions.length === 0) return null;
    const first = actions[0]!;
    const rest = actions.slice(1);
    return createElement("div", ui.at("entry-actions"),
      createElement(UnfoldingAction, {
        key: first.id,
        icon: first.icon,
        label: first.label,
        words: "unfold",
        toward: "start",
        blocked: first.blocked,
        tone: first.danger ? "danger" : undefined,
        onPress: first.onPress,
      }),
      rest.length > 0 && createElement(UnfoldingAction, {
        key: "more",
        icon: "ellipsis",
        label: ui.words("moreActions"),
        words: "unfold",
        toward: "start",
        onPress: menu(rest.map(action => ({
          id: action.id,
          label: action.label,
          icon: action.icon,
          section: action.section ?? (action.danger ? "danger" : "other"),
          blocked: action.blocked,
          onPress: action.onPress,
        })), { label: ui.words("entryActions") }),
      }));
  };

  const drawEntry = (entry: ThreadEntry, lang: "zh" | "en", isUnreadStart: boolean) => {
    const isAgent = entry.author.kind === "agent";
    const stepsOpen = Boolean(openSteps.value[entry.id]);
    const summaryOpen = Boolean(openSummaries.value[entry.id]);
    return createElement("div", {
      ...ui.at("item"),
      key: entry.id,
      "data-item": entry.id,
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
      ...ui.at("entry", { author: isAgent ? "agent" : entry.author.kind, streaming: Boolean(entry.streaming) }),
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
    createElement(BodyPlace, {
      body: entry.body,
      life: ui.life,
      ground: ui.ground,
      attrs: ui.at("entry-body"),
    }),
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

  const drawPassage = ({ key, text, says, lost = false, onJump, onChoose, onRemove }: ThreadPassage) => {
    const note = says ?? (lost ? ui.words("lost") : null), quote = [createElement(Icon, { name: "file-text" }), createElement("span", ui.at("passage-text"), text)];
    return createElement("li", { ...ui.at("passage", { lost }), key },
      createElement("div", ui.at("passage-line"),
        onJump
          ? createElement("button", { ...ui.at("passage-btn"), type: "button", onClick: () => { void (async () => onJump())().catch(error => ui.ground.report(error)); } }, quote)
          : createElement("div", ui.at("passage-btn", { still: true }), quote),
        !lost && onChoose && createElement(UnfoldingAction, { icon: "pencil", label: ui.words("choose"), toward: "start", onPress: onChoose }),
        onRemove && createElement(UnfoldingAction, { icon: "x", label: ui.words("remove"), toward: "start", onPress: onRemove })),
      note && createElement("div", ui.at("passage-note"),
        lost ? createElement(StateMark, { state: "failed", label: note }) : createElement("span", ui.at("passage-says"), ui.say(note)),
        lost && onChoose && createElement(Button, { label: ui.words("choose"), tone: "quiet", onPress: onChoose })));
  };
  const drawPassages = (passages: readonly ThreadPassage[]) => createElement("ul", { ...ui.at("passages"), "aria-labelledby": ui.id("passages") },
    createElement("span", { class: "orbit", id: ui.id("passages"), hidden: true }, ui.say("passages")), passages.map(drawPassage));

  return ({ label, entries, firstUnread, passages, status, place, empty, onResolve, onReopen, onStop, composer, footer }) => {
    const lang = ui.host.language.value;
    layoutTick.value;

    const drawStream = () => {
      const nextKeys = entries.map(e => e.id);
      const keysChanged = nextKeys.length !== prevKeys.length || nextKeys.some((id, idx) => id !== prevKeys[idx]);
      let keyDelta = 0;
      if (keysChanged) {
        const el = streamRef.current;
        const nextSet = new Set(nextKeys);
        const keepPlace = el && prevKeys.length > 0 && !followBottom.peek()
          && (!holding || (holdTarget !== null && holdTarget.kind !== "end" && !nextSet.has(holdTarget.id)));
        let anchorId: string | undefined;
        let oldTop = 0;
        if (keepPlace) {
          const start = heights.at(el.scrollTop);
          for (let i = start; i < prevKeys.length; i += 1) {
            const id = prevKeys[i]!;
            if (nextSet.has(id)) { anchorId = id; oldTop = heights.top(i); break; }
          }
        }
        heights.setKeys(nextKeys);
        if (anchorId !== undefined) {
          const newIdx = nextKeys.indexOf(anchorId);
          if (newIdx >= 0) {
            keyDelta = heights.top(newIdx) - oldTop;
            pendingKeyDelta += keyDelta;
          }
        }
        prevKeys = nextKeys;
      }
      const useWindow = entries.length > VIRTUALIZE_AFTER;
      let slice = entries;
      let padTop = 0;
      let padBottom = 0;
      if (useWindow) {
        const [from, to] = seen(heights, Math.max(0, scrollTop.value + keyDelta), viewHeight.value, BUFFER_ROWS);
        slice = entries.slice(from, to);
        padTop = heights.top(from);
        padBottom = Math.max(0, heights.total - heights.top(to));
      }
      return createElement("div", {
        ...ui.at("stream"),
        id: ui.id("stream"),
        ref: streamRef,
        role: "feed",
        "aria-labelledby": ui.id("label"),
        onScroll: onStreamScroll,
      },
      entries.length === 0
        ? createElement(EmptyState, {
          density: "inline",
          reason: empty?.reason ?? ["还没有评论，可以从下面写下第一条。", "No entries yet. Start the thread below."],
          exits: empty?.starters?.slice(0, 2).map(starter => ({ label: starter.label, onPress: starter.onPick })),
        })
        : [
          padTop > 0 && createElement("div", { ...ui.at("spacer"), key: "top", style: { blockSize: px(padTop) }, "aria-hidden": "true" }),
          slice.map(entry => drawEntry(entry, lang, Boolean(firstUnread && entry.id === firstUnread))),
          padBottom > 0 && createElement("div", { ...ui.at("spacer"), key: "bottom", style: { blockSize: px(padBottom) }, "aria-hidden": "true" }),
        ]);
    };

    if (status === "resolved") {
      const open = resolvedOpen.value;
      return createElement("div", {
        ...ui.at(undefined, { status, open }),
        ref: rootRef,
        role: "region",
        "aria-labelledby": ui.id("label"),
        onKeyDown,
        onPointerDown: releaseHold,
        onClick: releaseHold,
        onInput: releaseHold,
        onCompositionStart: releaseHold,
      },
      createElement("span", { class: "orbit", id: ui.id("label"), "data-unseen": "" }, ui.say(label)),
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
          createElement(Button, { label: ui.words("reopen"), tone: "quiet", onPress: handleReopen }))),
      open && passages.length > 0 && createElement("header", ui.at("head"), drawPassages(passages)),
      open && drawStream());
    }

    const hasHeader = passages.length > 0 || status === "working" || status === "waiting" || Boolean(onResolve);
    const composerKey = composer ? (composer.key ?? place ?? "") : "";
    const hasFoot = Boolean(footer) || Boolean(composer);

    return createElement("div", {
      ...ui.at(undefined, { status }),
      ref: rootRef,
      role: "region",
      "aria-labelledby": ui.id("label"),
      onKeyDown,
      onPointerDown: releaseHold,
      onClick: releaseHold,
      onInput: releaseHold,
      onCompositionStart: releaseHold,
    },
    createElement("span", { class: "orbit", id: ui.id("label"), "data-unseen": "" }, ui.say(label)),
    createElement("span", { class: "orbit", "data-unseen": "", role: "status", "aria-live": "polite" }, announcement.value),
    hasHeader && createElement("header", ui.at("head"),
      passages.length > 0 && drawPassages(passages),
      createElement("div", ui.at("head-tools"),
        status === "working" && createElement(StateMark, { state: "running" }),
        status === "waiting" && createElement(StateMark, { state: "waiting", label: ui.words("waiting") }),
        status === "working" && onStop && createElement(UnfoldingAction, { icon: "square", label: ui.words("stop"), words: "shown", onPress: handleStop }),
        onResolve && createElement(UnfoldingAction, { icon: "check", label: ui.words("resolve"), words: "unfold", toward: "start", onPress: handleResolve }))),
    drawStream(),
    showLatest.value && createElement("div", ui.at("latest-wrap"),
      createElement(Button, {
        label: ui.words("jumpLatest"),
        tone: "main",
        icon: "chevron-down",
        onPress: scrollToBottom,
      })),
    hasFoot && createElement("div", { ...ui.at("foot"), ref: footRef },
      footer && createElement("div", ui.at("foot-extra"), footer),
      composer && createElement(ComposerPlace, {
        composer,
        mountKey: composerKey,
        life: ui.life,
        ground: ui.ground,
        attrs: ui.at("composer"),
        onFocusHandle: fn => { composerFocusHandle = fn; },
      })));
  };
});

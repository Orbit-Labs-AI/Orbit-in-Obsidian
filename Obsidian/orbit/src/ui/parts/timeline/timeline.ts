import { createElement } from "preact";
import { component, state, type Child } from "../../component.ts";
import { Icon } from "../../icon.ts";
import type { From } from "../../press.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
import { AlertBar } from "../alert-bar/alert-bar.ts";
import { Button } from "../button/button.ts";
import { EmptyState } from "../empty-state/empty-state.ts";
import { PersonMark } from "../person-mark/person-mark.ts";
import { Time } from "../time/time.ts";

export type TimelineMark =
  | "ask" | "revise" | "reopen" | "withdraw" | "give-back" | "people"
  | "approve" | "send-back" | "version" | "file" | "comment" | "reply";

export interface TimelineStep {
  readonly id: string;
  readonly actor: string;
  readonly actorName: string;
  readonly actorKind?: "me" | "person" | "agent" | "system";
  readonly mark: TimelineMark;
  readonly kindLabel: Words;
  readonly words?: string;
  readonly at: string | null;
  readonly round?: number;
  readonly counts?: boolean;
  readonly onOpen?: (from: From) => void | Promise<unknown>;
}

export interface TimelineMissing {
  readonly source: string;
  readonly why: string;
}

export interface TimelineProps {
  readonly label: Words;
  readonly steps: readonly TimelineStep[];
  readonly empty?: Words;
  readonly missing?: readonly TimelineMissing[];
  readonly more?: boolean;
  readonly onMore?: (from: From) => void | Promise<unknown>;
  readonly pageSize?: number;
}

const ICONS: Readonly<Record<TimelineMark, string>> = {
  ask: "send",
  revise: "pencil",
  reopen: "rotate-ccw",
  withdraw: "circle-slash",
  "give-back": "undo-2",
  people: "users",
  approve: "check",
  "send-back": "circle-alert",
  version: "git-branch",
  file: "file-text",
  comment: "message-square",
  reply: "messages-square",
};

const TONES: Partial<Record<TimelineMark, "good" | "warn" | "crit" | "ai">> = {
  approve: "good",
  "send-back": "warn",
  withdraw: "crit",
  version: "ai",
};

const WORDS = {
  empty: ["还没有记录", "No steps yet"],
  round: ["第 {n} 轮", "Round {n}"],
  before: ["发起之前", "Before first request"],
  notCounted: ["不计入当前结果", "Does not count now"],
  more: ["显示更早的记录", "Show earlier steps"],
  moreLocal: ["再显示 {count} 条", "Show {count} more"],
  missingOne: ["未完整读取（{source}：{why}）", "{source} could not be read in full ({why})"],
  missingMany: ["有 {count} 个来源未完整读取：{list}", "{count} sources could not be read in full: {list}"],
  stepSummary: ["{actor}，{kind}，第 {round} 轮，{when}", "{actor}, {kind}, round {round}, {when}"],
  stepSummaryNoRound: ["{actor} 记录：{kind}，{when}", "{actor}, {kind}, {when}"],
  unknownTime: ["时间未知", "unknown time"],
} as const satisfies Record<string, Words>;

const DEFAULT_WINDOW = 60;
const MAX_LANES = 6;

function lanesOf(steps: readonly TimelineStep[]): readonly { readonly id: string; readonly name: string; readonly kind: "me" | "person" | "agent" | "system" }[] {
  const seen = new Map<string, { readonly id: string; readonly name: string; readonly kind: "me" | "person" | "agent" | "system" }>();
  for (const step of steps) {
    if (!seen.has(step.actor)) {
      seen.set(step.actor, { id: step.actor, name: step.actorName, kind: step.actorKind ?? "person" });
    }
  }
  return [...seen.values()];
}

function formatDate(at: string | null): string {
  if (!at) return "";
  const parsed = Date.parse(at);
  if (Number.isNaN(parsed)) return at;
  return new Date(parsed).toISOString().slice(0, 10);
}

export const Timeline = component({
  id: "timeline",
  name: ["时间线", "Timeline"],
  purpose: ["按时间顺序与参与者泳道展示版本、审阅结论与评论，窄屏时自动合并为单列并保留轮次分隔线。", "Displays versions, verdicts and comments chronologically with actor lanes, collapsing lanes inline on narrow panes while keeping round dividers."],
  props: {
    label: s.words(),
    steps: s.own<readonly TimelineStep[]>(),
    empty: s.optional(s.words()),
    missing: s.optional(s.own<readonly TimelineMissing[]>()),
    more: s.preset(s.flag(), false),
    onMore: s.optional(s.act<[from: From]>()),
    pageSize: s.preset(s.number(), DEFAULT_WINDOW),
  },
  words: WORDS,
  role: "region",
  keys: [
    { press: "ArrowDown", does: ["移到下一条记录", "Moves to the next step"] },
    { press: "ArrowUp", does: ["移到上一条记录", "Moves to the previous step"] },
    { press: "Home", does: ["移到第一条记录", "Moves to the first step"] },
    { press: "End", does: ["移到最后一条记录", "Moves to the last step"] },
    { press: "Enter", does: ["打开这一条对应的内容", "Opens what this step refers to"] },
  ],
  states: {
    rest: ["有记录的时间线", "Timeline with steps"],
    empty: ["还没有记录", "No steps yet"],
    missing: ["部分来源不可读时给出说明", "Names sources that could not be read"],
  },
}, ui => {
  const shownCount = state(DEFAULT_WINDOW);
  const activeId = state<string | null>(null);

  return ({ label, steps, empty, missing, more, onMore, pageSize }) => {
    const winSize = pageSize;
    const limit = Math.max(1, Math.max(winSize, shownCount.value));
    const visible = steps.length > limit ? steps.slice(0, limit) : steps;
    const remaining = steps.length - visible.length;
    const lanes = lanesOf(visible);
    const useLanes = lanes.length > 0 && lanes.length <= MAX_LANES;
    const laneIndex = new Map(lanes.map((lane, index) => [lane.id, index]));
    const laneGrid = "repeat(" + String(lanes.length) + ", minmax(0, 1fr))";

    const missingBar = missing && missing.length > 0
      ? createElement(AlertBar, {
          tone: "warn",
          text: missing.length === 1
            ? fill(WORDS.missingOne, { source: missing[0]!.source, why: missing[0]!.why })
            : fill(WORDS.missingMany, {
                count: missing.length,
                list: missing.map(one => one.source + ": " + one.why).join("; "),
              }),
        })
      : null;

    if (!visible.length) {
      return createElement("section", { ...ui.at(undefined, { empty: true }), role: "region", "aria-labelledby": ui.id("label") },
        createElement("span", { id: ui.id("label"), class: "orbit", "data-unseen": "" }, ui.say(label)),
        missingBar,
        createElement(EmptyState, { reason: empty ?? WORDS.empty, icon: "history", density: "inline" }),
      );
    }

    const moveFocus = (delta: number, event: KeyboardEvent) => {
      const target = event.currentTarget as HTMLElement | null;
      const listEl = target?.closest("[data-timeline-list]");
      if (!listEl) return;
      const items = [...listEl.querySelectorAll<HTMLElement>("[data-timeline-step]")];
      if (!items.length) return;
      const index = items.indexOf(target!);
      const next = delta === -Infinity ? 0 : delta === Infinity ? items.length - 1 : Math.max(0, Math.min(items.length - 1, index + delta));
      const picked = items[next];
      if (picked) {
        activeId.value = picked.getAttribute("data-step-id");
        picked.focus();
      }
    };

    const children: Child[] = [];
    let prevRound: number | undefined;

    for (const step of visible) {
      const round = step.round;
      if (round !== undefined && round !== prevRound) {
        prevRound = round;
        children.push(
          createElement("li", { key: "round:" + String(round) + ":" + step.id, ...ui.at("round"), role: "separator" },
            createElement("span", ui.at("round-label"), ui.say(round > 0 ? fill(WORDS.round, { n: round }) : WORDS.before)),
          ),
        );
      }

      const whenText = step.at ? formatDate(step.at) : ui.say(WORDS.unknownTime);
      const summary = ui.say(
        round && round > 0
          ? fill(WORDS.stepSummary, { actor: step.actorName, kind: ui.say(step.kindLabel), round, when: whenText })
          : fill(WORDS.stepSummaryNoRound, { actor: step.actorName, kind: ui.say(step.kindLabel), when: whenText }),
      );
      const tone = TONES[step.mark];
      const laneIdx = laneIndex.get(step.actor) ?? 0;
      const openable = Boolean(step.onOpen);
      const trigger = (event: Event) => {
        if (!step.onOpen) return;
        const element = event.currentTarget as HTMLElement;
        void step.onOpen({ at: element, ground: ui.ground, life: ui.life, event });
      };

      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "ArrowDown") { event.preventDefault(); moveFocus(1, event); }
        else if (event.key === "ArrowUp") { event.preventDefault(); moveFocus(-1, event); }
        else if (event.key === "Home") { event.preventDefault(); moveFocus(-Infinity, event); }
        else if (event.key === "End") { event.preventDefault(); moveFocus(Infinity, event); }
        else if ((event.key === "Enter" || event.key === " ") && openable) { event.preventDefault(); trigger(event); }
      };

      const dotStyle = { inlineSize: "22px", blockSize: "22px", minBlockSize: "22px", borderRadius: "999px", background: "var(--orbit-near)", ...(tone ? { color: `var(--orbit-${tone})` } : {}) };
      const kindStyle = { fontWeight: 600, ...(tone ? { color: `var(--orbit-${tone})` } : {}) };
      children.push(
        createElement("li", {
          key: step.id,
          ...ui.at("step", { muted: step.counts === false, openable, active: activeId.value === step.id }),
          ...(step.counts === false ? { style: { opacity: 0.72 } } : {}),
          "data-timeline-step": "",
          "data-step-id": step.id,
          "data-mark": step.mark,
          tabIndex: 0,
          role: openable ? "button" : "listitem",
          "aria-labelledby": ui.id("step-" + step.id),
          onClick: openable ? trigger : undefined,
          onKeyDown,
          onFocus: () => { activeId.value = step.id; },
        },
          useLanes
            ? createElement("div", { ...ui.at("lanes"), style: { gridTemplateColumns: laneGrid }, "aria-hidden": "true" },
                ...lanes.map((lane, index) =>
                  createElement("span", { key: lane.id, ...ui.at("cell", { here: index === laneIdx }) },
                    index === laneIdx
                      ? createElement("span", { ...ui.at("dot", tone ? { tone } : undefined), style: dotStyle },
                          createElement(Icon, { name: ICONS[step.mark] }),
                        )
                      : null,
                  ),
                ),
              )
            : createElement("span", { ...ui.at("dot", tone ? { tone } : undefined), style: dotStyle, "aria-hidden": "true" },
                createElement(Icon, { name: ICONS[step.mark] }),
              ),
          createElement("span", { id: ui.id("step-" + step.id), class: "orbit", "data-unseen": "" }, summary),
          createElement("div", ui.at("body"),
            createElement("div", ui.at("head"),
              createElement("span", ui.at("actor"),
                createElement(PersonMark, {
                  name: step.actorName,
                  kind: step.actorKind === "agent" ? "agent" : step.actorKind === "me" ? "me" : "person",
                  seal: true,
                }),
              ),
              createElement("span", { ...ui.at("kind", tone ? { tone } : undefined), style: kindStyle }, ui.say(step.kindLabel)),
              step.counts === false ? createElement("span", ui.at("ignored"), ui.say(WORDS.notCounted)) : null,
              step.at ? createElement("span", { ...ui.at("time"), style: { marginInlineStart: "auto" } }, createElement(Time, { at: step.at })) : null,
            ),
            step.words ? createElement("p", ui.at("words"), step.words) : null,
          ),
        ),
      );
    }

    return createElement("section", {
      ...ui.at(undefined, { lanes: useLanes }),
      style: { containerType: "inline-size", gap: "8px" },
      role: "region",
      "aria-labelledby": ui.id("label"),
    },
      createElement("span", { id: ui.id("label"), class: "orbit", "data-unseen": "" }, ui.say(label)),
      missingBar,
      useLanes
        ? createElement("div", { ...ui.at("header"), "aria-hidden": "true" },
            createElement("div", { ...ui.at("lane-heads"), style: { gridTemplateColumns: laneGrid } },
              ...lanes.map(lane =>
                createElement("span", { key: lane.id, ...ui.at("lane-head") },
                  createElement(PersonMark, {
                    name: lane.name,
                    kind: lane.kind === "agent" ? "agent" : lane.kind === "me" ? "me" : "person",
                    seal: true,
                  }),
                ),
              ),
            ),
          )
        : null,
      createElement("ol", { ...ui.at("list"), "data-timeline-list": "" }, ...children),
      remaining > 0
        ? createElement("div", ui.at("foot"),
            createElement(Button, {
              label: fill(WORDS.moreLocal, { count: Math.min(remaining, winSize) }),
              onPress: () => { shownCount.value = limit + winSize; },
            }),
          )
        : more && onMore
          ? createElement("div", ui.at("foot"),
              createElement(Button, { label: WORDS.more, onPress: onMore }),
            )
          : null,
    );
  };
});

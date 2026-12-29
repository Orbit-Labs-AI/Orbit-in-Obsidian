import { createElement, createRef } from "preact";
import { component, derived, state } from "../../component.ts";
import { s } from "../../schema.ts";
import { asWritten, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { FailedState } from "../failed-state/failed-state.ts";
import { StateMark } from "../state-mark/state-mark.ts";
import {
  LOAD_DEADLINE_MS,
  LOADING_ANNOUNCE_MS,
  LOADING_DELAY_MS,
  LOADING_SLOW_MS,
  clampSkeletonCount,
  progressPercent,
  type LoadingStage,
} from "./phase.ts";

const ROW_WIDTHS = [62, 48, 71, 55, 66, 42, 58, 74] as const;
const LINE_WIDTHS = [94, 86, 90, 56] as const;

export const LoadingState = component({
  id: "loading-state",
  name: ["加载状态", "Loading state"],
  purpose: ["300 毫秒内不闪烁；较慢时用对齐高度的骨架或顶部细进度线过渡，超过 3 秒说明进度并可取消，超时转为失败态。", "Stays invisible under 300 ms so fast reads never flash; uses height-matched skeletons or a hairline progress bar, shows a plain status with Cancel after 3 s, and turns into a Failed state on timeout."],
  props: {
    kind: s.preset(s.choice("skeleton", "line", "inline"), "skeleton"),
    shape: s.preset(s.choice("rows", "cards", "text", "detail"), "rows"),
    count: s.preset(s.number({ min: 1, max: 24 }), 4),
    label: s.preset(s.words(), ["正在读取…", "Loading…"]),
    status: s.optional(s.words()),
    done: s.optional(s.number({ min: 0 })),
    total: s.optional(s.number({ min: 1 })),
    progress: s.optional(s.number({ min: 0, max: 1 })),
    delay: s.preset(s.number({ min: 0 }), LOADING_DELAY_MS),
    slowAfter: s.preset(s.number({ min: 0 }), LOADING_SLOW_MS),
    deadline: s.preset(s.number({ min: 0 }), LOAD_DEADLINE_MS),
    onCancel: s.optional(s.act()),
    onRetry: s.optional(s.act()),
    onTimeout: s.optional(s.act()),
    children: s.optional(s.slot()),
  },
  words: {
    cancel: ["取消", "Cancel"],
    retry: ["重试", "Retry"],
    slow: ["仍在处理，可以继续等待或取消。", "Still working — wait a moment or cancel."],
    timeout: ["等待时间过长，未能完成加载。", "Loading took too long and did not finish."],
  },
  role: "status",
  keys: [{ press: "Tab", does: ["移到取消或重试按钮", "Moves to Cancel or Retry"] }],
  states: {
    grace: ["300 毫秒内不闪烁", "Quiet within 300 ms"],
    rows: ["列表骨架，对齐行高", "Row skeleton matching row height"],
    detail: ["详情骨架", "Detail skeleton"],
    line: ["顶部细进度线，不遮挡已有内容", "Hairline progress keeping content visible"],
    slow: ["超过 3 秒，显示说明与取消", "Slow load with plain status and Cancel"],
    "timed-out": ["超时后转为失败态并可重试", "Timed out into Failed state with Retry"],
  },
}, ui => {
  const rootRef = createRef<HTMLElement>();
  const contentRef = createRef<HTMLElement>();
  const initialStage = (): LoadingStage => {
    const { delay, slowAfter, deadline } = ui.props.peek();
    if (deadline > 0 && delay >= deadline) return "timed-out";
    if (delay > 0) return "grace";
    return slowAfter === 0 ? "slow" : "active";
  };

  const stage = state<LoadingStage>(initialStage());
  const announce = state(ui.props.peek().delay === 0 && ui.props.peek().slowAfter === 0);
  const runVersion = state(0);
  let focusAfterRetry = false;

  const timing = derived(() => {
    const { delay, slowAfter, deadline } = ui.props.value;
    return `${delay}:${slowAfter}:${deadline}`;
  });

  ui.life.effect(() => {
    runVersion.value;
    timing.value;
    const { delay, slowAfter, deadline } = ui.props.peek();
    const ends: (() => void)[] = [];
    const startStage: LoadingStage = deadline > 0 && delay >= deadline ? "timed-out" : delay > 0 ? "grace" : slowAfter === 0 ? "slow" : "active";
    stage.value = startStage;
    announce.value = startStage === "slow" || startStage === "timed-out";
    if (startStage === "timed-out") return;

    if (delay > 0) {
      ends.push(ui.life.after(delay, () => {
        if (stage.peek() === "grace") stage.value = slowAfter <= delay ? "slow" : "active";
      }));
    }
    if (LOADING_ANNOUNCE_MS > 0) {
      ends.push(ui.life.after(Math.max(delay, LOADING_ANNOUNCE_MS), () => {
        if (stage.peek() !== "timed-out") announce.value = true;
      }));
    }
    if (slowAfter > delay) {
      ends.push(ui.life.after(slowAfter, () => {
        if (stage.peek() !== "timed-out") {
          stage.value = "slow";
          announce.value = true;
        }
      }));
    }
    if (deadline > 0) {
      ends.push(ui.life.after(deadline, () => {
        stage.value = "timed-out";
        announce.value = true;
        ui.props.peek().onTimeout?.();
      }));
    }
    return () => { for (const end of ends) end(); };
  });

  ui.drawn(() => {
    if (!focusAfterRetry || stage.peek() === "timed-out") return;
    focusAfterRetry = false;
    const target = contentRef.current?.querySelector<HTMLElement>(
      "textarea:not([disabled]), input:not([disabled]):not([type='hidden']), [contenteditable='true'], button:not([disabled]), [tabindex]:not([tabindex='-1'])",
    ) ?? rootRef.current;
    target?.focus();
  });

  const retry = () => {
    focusAfterRetry = true;
    runVersion.value = runVersion.peek() + 1;
    ui.props.peek().onRetry?.();
  };

  return ({ kind, shape, count, label, status, done, total, progress, onCancel, children }) => {
    const now = stage.value;
    const visible = now !== "grace";
    const pct = progressPercent(done, total, progress);
    const countText: Words | null = done !== undefined && total !== undefined ? asWritten(`${done} / ${total}`) : null;
    const statusWords = status ?? (now === "slow" ? ui.words("slow") : label);
    const items = clampSkeletonCount(count);

    if (kind === "line") {
      return createElement("div", {
        ...ui.at(undefined, { kind, stage: now, visible }),
        ref: rootRef,
        tabIndex: -1,
        "aria-busy": now !== "timed-out" || undefined,
      },
      now === "timed-out"
        ? createElement(FailedState, {
          key: "failed",
          density: "inline",
          cause: ui.words("timeout"),
          retry: { label: ui.words("retry"), onPress: retry },
          exits: onCancel ? [{ label: ui.words("cancel"), onPress: onCancel }] : undefined,
        })
        : [
          visible && createElement("div", {
            ...ui.at("track", { determinate: pct !== null }),
            key: "track",
            role: "progressbar",
            "aria-valuemin": pct !== null ? 0 : undefined,
            "aria-valuemax": pct !== null ? 100 : undefined,
            "aria-valuenow": pct !== null ? pct : undefined,
            "aria-labelledby": ui.id("track-label"),
          },
          createElement("span", { ...ui.at("fill"), style: pct !== null ? { inlineSize: `${pct}%` } : undefined })),
          createElement("span", { class: "orbit", key: "track-label", id: ui.id("track-label"), "data-unseen": "" }, ui.say(label)),
          createElement("span", { class: "orbit", key: "sr", id: ui.id("sr"), "data-unseen": "", role: "status", "aria-live": "polite" }, announce.value ? ui.say(statusWords) : ""),
          now === "slow" && createElement("div", { ...ui.at("slow"), key: "slow" },
            createElement("span", ui.at("status"), ui.say(statusWords)),
            countText && createElement("span", ui.at("count"), ui.say(countText)),
            onCancel && createElement(Button, { label: ui.words("cancel"), tone: "quiet", onPress: onCancel })),
        ],
      children && createElement("div", { ...ui.at("content"), key: "content", ref: contentRef }, children));
    }

    if (now === "timed-out") {
      return createElement("div", { ...ui.at(undefined, { kind, stage: now }), ref: rootRef, tabIndex: -1 },
        createElement(FailedState, {
          density: kind === "inline" ? "inline" : "page",
          cause: ui.words("timeout"),
          retry: { label: ui.words("retry"), onPress: retry },
          exits: onCancel ? [{ label: ui.words("cancel"), onPress: onCancel }] : undefined,
        }));
    }

    if (!visible) {
      return createElement("div", { ...ui.at(undefined, { kind, stage: now }), ref: rootRef, tabIndex: -1, "aria-busy": true },
        createElement("span", { class: "orbit", "data-unseen": "", role: "status", "aria-live": "polite" }));
    }

    const drawSkeleton = () => {
      if (shape === "detail") {
        return createElement("div", { ...ui.at("skeleton", { shape }), "aria-hidden": "true" },
          createElement("span", { ...ui.at("bar", { heading: true }), style: { inlineSize: "48%" } }),
          createElement("div", ui.at("meta"),
            createElement("span", { ...ui.at("bar", { meta: true }), style: { inlineSize: "72px" } }),
            createElement("span", { ...ui.at("bar", { meta: true }), style: { inlineSize: "96px" } }),
            createElement("span", { ...ui.at("bar", { meta: true }), style: { inlineSize: "64px" } })),
          LINE_WIDTHS.map((width, index) => createElement("span", { ...ui.at("bar"), key: index, style: { inlineSize: `${width}%` } })));
      }
      if (shape === "text") {
        return createElement("div", { ...ui.at("skeleton", { shape }), "aria-hidden": "true" },
          Array.from({ length: items }, (_, index) => createElement("span", {
            ...ui.at("bar"),
            key: index,
            style: { inlineSize: `${index === items - 1 && items > 1 ? 54 : LINE_WIDTHS[index % LINE_WIDTHS.length]}%` },
          })));
      }
      if (shape === "cards") {
        return createElement("div", { ...ui.at("skeleton", { shape }), "aria-hidden": "true" },
          Array.from({ length: items }, (_, index) => createElement("div", { ...ui.at("card"), key: index },
            createElement("span", { ...ui.at("bar", { heading: true }), style: { inlineSize: `${ROW_WIDTHS[index % ROW_WIDTHS.length]}%` } }),
            createElement("span", { ...ui.at("bar"), style: { inlineSize: `${LINE_WIDTHS[index % LINE_WIDTHS.length]}%` } }))));
      }
      return createElement("div", { ...ui.at("skeleton", { shape }), "aria-hidden": "true" },
        Array.from({ length: items }, (_, index) => createElement("div", { ...ui.at("row"), key: index },
          createElement("span", { ...ui.at("bar"), style: { inlineSize: `${ROW_WIDTHS[index % ROW_WIDTHS.length]}%` } }),
          createElement("span", ui.at("dots")),
          createElement("span", { ...ui.at("bar", { meta: true }), style: { inlineSize: "64px" } }))));
    };

    return createElement("div", { ...ui.at(undefined, { kind, stage: now }), ref: rootRef, tabIndex: -1, "aria-busy": true },
      createElement("span", { class: "orbit", "data-unseen": "", role: "status", "aria-live": "polite" }, announce.value ? ui.say(statusWords) : ""),
      kind === "inline"
        ? createElement("div", ui.at("inline"),
          createElement(StateMark, { state: "running", words: "none" }),
          createElement("span", ui.at("status"), ui.say(statusWords)),
          countText && createElement("span", ui.at("count"), ui.say(countText)),
          now === "slow" && onCancel && createElement(Button, { label: ui.words("cancel"), tone: "quiet", onPress: onCancel }))
        : [
          drawSkeleton(),
          now === "slow" && createElement("div", ui.at("slow"),
            createElement("span", ui.at("status"), ui.say(statusWords)),
            countText && createElement("span", ui.at("count"), ui.say(countText)),
            onCancel && createElement(Button, { label: ui.words("cancel"), tone: "quiet", onPress: onCancel })),
        ]);
  };
});

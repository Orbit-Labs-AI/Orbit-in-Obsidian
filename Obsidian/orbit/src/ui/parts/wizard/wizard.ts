import { createElement, createRef } from "preact";
import { component, state, type Child } from "../../component.ts";
import { Icon } from "../../icon.ts";
import { composing } from "../../layers.ts";
import { s } from "../../schema.ts";
import { fill, inLanguage, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { FailedState } from "../failed-state/failed-state.ts";

export type WizardStep = {
  readonly id: string;
  readonly title: Words;
  readonly summary?: Words | undefined;
  readonly optional?: boolean | undefined;
  readonly nextLabel?: Words | undefined;
  readonly validate?: (() => Words | null) | undefined;
  readonly draw: () => Child;
};

const NARROW_PX = 560;

export function clampStep(index: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(total - 1, Math.floor(index)));
}

export const Wizard = component({
  id: "wizard",
  name: ["分步向导", "Wizard"],
  purpose: ["两到四步的线性引导流程：可见进度、逐步骤校验、已完成步骤可点回、底部操作常驻，不用空欢迎页凑步数。", "Linear 2–4 step guided flow with visible progress, per-step validation, clickable completed steps, pinned Back/Next/Skip footer, and safe cancel/resume."],
  props: {
    label: s.words(),
    steps: s.own<readonly WizardStep[]>(),
    step: s.optional(s.bound(s.number({ min: 0 }))),
    place: s.optional(s.text()),
    finishLabel: s.preset(s.words(), ["完成", "Finish"]),
    onFinish: s.act(),
    onCancel: s.optional(s.act()),
  },
  words: {
    progress: ["第 {now} 步（共 {total} 步）· {title}", "Step {now} of {total} · {title}"],
    compactProgress: ["第 {now}/{total} 步 · {title}", "Step {now} / {total} · {title}"],
    back: ["上一步", "Back"],
    cancel: ["取消", "Cancel"],
    skip: ["跳过", "Skip"],
    next: ["下一步", "Next"],
    failed: ["未能完成操作，已保留你填写的内容。", "Could not finish; your answers are kept."],
    retry: ["重试", "Retry"],
  },
  role: "region",
  keys: [
    { press: "Mod+Enter", does: ["前进到下一步或完成", "Advances or finishes"] },
    { press: "Escape", does: ["安全取消", "Cancels safely"] },
  ],
  states: {
    step: ["进行中的步骤，带进度与可点回的已完成步骤", "Active step with progress and clickable completed steps"],
    error: ["当前步骤校验未通过，就地提示不跳动", "Inline validation error on current step"],
    busy: ["最后一步提交中，保留全部答案", "Submitting final step while keeping answers"],
    narrow: ["360 px 窄屏简洁进度与固定底栏", "Narrow 360 px compact progress and pinned footer"],
  },
}, ui => {
  const rootRef = createRef<HTMLElement>();
  const headingRef = createRef<HTMLHeadingElement>();
  const placeKey = () => {
    const p = ui.props.peek().place;
    return p ? `wizard:${p}` : null;
  };
  const readInitial = () => {
    const { step, steps } = ui.props.peek();
    if (step) return clampStep(step.peek(), steps.length);
    const key = placeKey();
    const kept = key ? ui.host.keep.read(key) : null;
    if (typeof kept === "number" && Number.isFinite(kept)) return clampStep(kept, steps.length);
    return 0;
  };

  const ownStep = state(readInitial());
  const narrow = state(false);
  const focused = state(false);
  const stepError = state<Words | null>(null);
  const submitError = state<Words | null>(null);
  const busy = state(false);
  const notice = state("");
  let sized = false;

  const currentStep = () => {
    const { step, steps } = ui.props.peek();
    return clampStep(step ? step.peek() : ownStep.peek(), steps.length);
  };

  const goTo = (nextIndex: number) => {
    const { step, steps } = ui.props.peek();
    const clamped = clampStep(nextIndex, steps.length);
    stepError.value = null;
    submitError.value = null;
    if (step) step.value = clamped;
    else ownStep.value = clamped;
    const key = placeKey();
    if (key) ui.host.keep.write(key, clamped);
    const target = steps[clamped];
    if (target) {
      notice.value = ui.say(fill(["第 {now} 步（共 {total} 步）· {title}", "Step {now} of {total} · {title}"], {
        now: clamped + 1,
        total: steps.length,
        title: target.title,
      }));
    }
    ui.life.frame(() => { headingRef.current?.focus({ preventScroll: true }); });
  };

  const advance = async (skipValidation: boolean) => {
    if (busy.peek()) return;
    const { steps, onFinish } = ui.props.peek();
    const index = currentStep();
    const current = steps[index];
    if (!current) return;
    if (!skipValidation && current.validate) {
      const problem = current.validate();
      if (problem) {
        stepError.value = problem;
        return;
      }
    }
    stepError.value = null;
    if (index < steps.length - 1) {
      goTo(index + 1);
      return;
    }
    submitError.value = null;
    busy.value = true;
    try {
      await onFinish();
      const key = placeKey();
      if (key) ui.host.keep.write(key, null);
    } catch (error) {
      ui.ground.report(error);
      submitError.value = ["未能完成操作，已保留你填写的内容。", "Could not finish; your answers are kept."];
    } finally {
      busy.value = false;
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (composing(event)) return;
    if (event.key === "Escape" && ui.props.peek().onCancel && !rootRef.current?.closest('.orbit-layer[data-kind="dialog"]')) {
      event.preventDefault();
      event.stopPropagation();
      ui.props.peek().onCancel?.();
      return;
    }
    if (event.key === "Enter") {
      const target = event.target as HTMLElement | null;
      const onSingleInput = target?.tagName === "INPUT" && (target as HTMLInputElement).type !== "checkbox" && (target as HTMLInputElement).type !== "radio";
      if (event.metaKey || event.ctrlKey || onSingleInput) {
        event.preventDefault();
        if (event.metaKey || event.ctrlKey) event.stopPropagation();
        void advance(false);
      }
    }
  };

  ui.life.effect(() => {
    if (!focused.value) return;
    const el = rootRef.current;
    if (!el || el.closest('.orbit-layer[data-kind="dialog"]')) return;
    return ui.host.keys(ui.ground.win.value, false, event => {
      if (composing(event)) return false;
      if (!rootRef.current?.contains(event.target as Node)) return false;
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        void advance(false);
        return true;
      }
      return false;
    });
  });

  ui.drawn(() => {
    const el = rootRef.current;
    if (!el) return;
    if (!sized) {
      sized = true;
      const measure = (width: number) => { if (width > 0) narrow.value = width < NARROW_PX; };
      measure(el.getBoundingClientRect().width);
      ui.life.size(el, ({ width }) => measure(width));
      focused.value = el.contains(el.ownerDocument.activeElement);
      ui.life.on(el, "focusin", () => { focused.value = true; });
      ui.life.on(el, "focusout", event => {
        const next = (event as FocusEvent).relatedTarget as Node | null;
        if (!next || !el.contains(next)) focused.value = false;
      });
    } else if (focused.peek() && !el.contains(el.ownerDocument.activeElement)) {
      focused.value = false;
    }
  });

  return ({ label, steps, step, finishLabel, onCancel }) => {
    const lang = ui.host.language.value;
    const index = clampStep(step ? step.value : ownStep.value, steps.length);
    const active = steps[index];
    if (!active) return null;
    const total = steps.length;
    const isLast = index === total - 1;
    const pct = total > 0 ? Math.round(((index + 1) / total) * 100) : 100;
    const primaryLabel = active.nextLabel ?? (isLast ? finishLabel : ["下一步", "Next"]);
    const isNarrow = narrow.value;

    return createElement("section", {
      ...ui.at(undefined, { narrow: isNarrow, busy: busy.value }),
      ref: rootRef,
      "aria-labelledby": ui.id("label"),
      "aria-busy": busy.value || undefined,
      onKeyDown,
    },
    createElement("span", { class: "orbit", id: ui.id("label"), "data-unseen": "" }, ui.say(label)),
    createElement("span", { class: "orbit", "data-unseen": "", role: "status", "aria-live": "polite" }, notice.value),
    createElement("header", ui.at("head"),
      total > 1 && createElement("div", ui.at("progress-row"),
        createElement("span", ui.at("counter"), ui.say(fill(
          isNarrow ? ["第 {now}/{total} 步 · {title}", "Step {now} / {total} · {title}"] : ["第 {now} 步（共 {total} 步）· {title}", "Step {now} of {total} · {title}"],
          { now: index + 1, total, title: active.title },
        ))),
        !isNarrow && createElement("ol", ui.at("steps"),
          steps.map((item, sIdx) => {
            const done = sIdx < index;
            const current = sIdx === index;
            return createElement("li", { ...ui.at("step-item", { done, current }), key: item.id },
              done
                ? createElement("button", {
                  ...ui.at("step-btn"),
                  type: "button",
                  onClick: () => goTo(sIdx),
                },
                createElement(Icon, { name: "check" }),
                createElement("span", { class: "orbit" }, inLanguage(item.title, lang)))
                : createElement("span", { ...ui.at("step-label"), "aria-current": current ? "step" : undefined },
                  createElement("span", ui.at("step-num"), sIdx + 1),
                  createElement("span", { class: "orbit" }, inLanguage(item.title, lang))));
          }))),
      total > 1 && createElement("div", { ...ui.at("track"), "aria-hidden": "true" },
        createElement("span", { ...ui.at("fill"), style: { inlineSize: `${pct}%` } })),
      createElement("h2", { ...ui.at("title"), ref: headingRef, tabIndex: -1 }, inLanguage(active.title, lang)),
      active.summary && createElement("p", ui.at("summary"), inLanguage(active.summary, lang))),
    createElement("div", ui.at("body"),
      active.draw(),
      stepError.value && createElement("p", { ...ui.at("error"), role: "alert" }, ui.say(stepError.value)),
      submitError.value && createElement(FailedState, {
        density: "inline",
        live: "alert",
        cause: submitError.value,
        retry: { label: ["重试", "Retry"], onPress: () => advance(false) },
      })),
    createElement("footer", ui.at("foot"),
      createElement("div", ui.at("foot-left"),
        index > 0
          ? createElement(Button, { label: ["上一步", "Back"], tone: "quiet", onPress: () => goTo(index - 1) })
          : onCancel && createElement(Button, { label: ["取消", "Cancel"], tone: "quiet", onPress: onCancel })),
      createElement("div", ui.at("foot-right"),
        active.optional && !isLast && createElement(Button, { label: ["跳过", "Skip"], tone: "quiet", onPress: () => advance(true) }),
        createElement(Button, { label: primaryLabel, tone: "main", onPress: () => advance(false) }))));
  };
});

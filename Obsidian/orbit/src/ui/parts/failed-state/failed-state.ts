import { createElement } from "preact";
import { component, state } from "../../component.ts";
import { Icon } from "../../icon.ts";
import type { From } from "../../press.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export type FailedExit = {
  readonly label: Words;
  readonly onPress: (from: From) => unknown;
  readonly icon?: string | undefined;
  readonly blocked?: Words | undefined;
  readonly tone?: "main" | "quiet" | undefined;
};

export type FailedDetails = {
  readonly raw: string;
  readonly code?: string | undefined;
  readonly module?: string | undefined;
  readonly at?: string | undefined;
};

export function formatFailureDetails(details: FailedDetails): string {
  const lines: string[] = [];
  if (details.code) lines.push(`code: ${details.code}`);
  if (details.module) lines.push(`module: ${details.module}`);
  if (details.at) lines.push(`at: ${details.at}`);
  if (details.raw) lines.push(details.raw);
  return lines.join("\n");
}

export const FailedState = component({
  id: "failed-state",
  name: ["失败状态", "Failed state"],
  purpose: ["加载、同步或操作失败时，用平实的话说明原因并给出一键恢复，技术详情默认收起。", "Plain words telling what failed and offering one clear recovery action, with technical details folded away by default."],
  props: {
    cause: s.words(),
    tone: s.preset(s.choice("crit", "warn"), "crit"),
    density: s.preset(s.choice("page", "inline"), "page"),
    live: s.preset(s.choice("alert", "region"), "region"),
    retry: s.optional(s.own<FailedExit>()),
    primary: s.optional(s.own<FailedExit>()),
    exits: s.optional(s.own<readonly FailedExit[]>()),
    details: s.optional(s.own<FailedDetails>()),
    detailsOpen: s.preset(s.flag(), false),
    onCopy: s.optional(s.act<[text: string]>()),
  },
  words: {
    details: ["技术详情", "Technical details"],
    copy: ["复制详情", "Copy details"],
    copied: ["已复制", "Copied"],
    copyFailed: ["复制失败", "Copy failed"],
  },
  role: "region",
  keys: [
    { press: "Tab", does: ["移到恢复按钮和详情开关", "Moves to recovery action and details toggle"] },
    { press: "Enter", does: ["执行恢复或展开详情", "Runs recovery or toggles details"] },
  ],
  states: {
    page: ["整页加载失败", "Whole view failed"],
    warn: ["离线或过期提示", "Offline or expired warning"],
    inline: ["单块失败，不影响周围", "Inline block failure"],
    details: ["展开技术详情并可复制", "Technical details expanded"],
    retrying: ["正在重试", "Retrying"],
  },
}, ui => {
  const expanded = state(ui.props.peek().detailsOpen);
  const copyStatus = state<"idle" | "copied" | "failed">("idle");
  let clearCopied: (() => void) | null = null;

  const markCopy = (next: "copied" | "failed") => {
    if (ui.life.ended) return;
    copyStatus.value = next;
    clearCopied?.();
    clearCopied = ui.life.after(2000, () => {
      copyStatus.value = "idle";
      clearCopied = null;
    });
  };

  const copyDetails = async () => {
    const { details, onCopy } = ui.props.peek();
    if (!details) return;
    const text = formatFailureDetails(details);
    try {
      if (onCopy) {
        await Promise.resolve(onCopy(text));
        markCopy("copied");
        return;
      }
      const clip = ui.ground.win.peek().navigator?.clipboard;
      if (!clip || typeof clip.writeText !== "function") {
        markCopy("failed");
        return;
      }
      await clip.writeText(text);
      markCopy("copied");
    } catch {
      markCopy("failed");
    }
  };

  return ({ cause, tone, density, live, retry, primary, exits, details }) => {
    const lead = retry ?? primary;
    const quiet = exits?.slice(0, 2) ?? [];
    const hasActions = Boolean(lead) || quiet.length > 0;
    const detailText = details ? formatFailureDetails(details) : "";
    const status = copyStatus.value;
    const copyIcon = status === "copied" ? "check" : status === "failed" ? "circle-alert" : "copy";
    const copyLabel = status === "copied" ? ui.words("copied") : status === "failed" ? ui.words("copyFailed") : ui.words("copy");

    return createElement("div", {
      ...ui.at(undefined, { tone, density }),
      role: live,
      "aria-labelledby": ui.id("cause"),
    },
    createElement("div", ui.at("head"),
      createElement("span", ui.at("mark"), createElement(Icon, { name: "circle-alert" })),
      createElement("p", { ...ui.at("cause"), id: ui.id("cause") }, ui.say(cause))),
    hasActions && createElement("div", ui.at("actions"),
      lead && createElement(Button, {
        label: lead.label,
        tone: lead.tone ?? "main",
        icon: lead.icon ?? (lead === retry ? "refresh-cw" : undefined),
        blocked: lead.blocked,
        onPress: lead.onPress,
      }),
      quiet.map((exit, index) => createElement(Button, {
        key: index,
        label: exit.label,
        tone: exit.tone ?? "quiet",
        icon: exit.icon,
        blocked: exit.blocked,
        onPress: exit.onPress,
      }))),
    details && createElement("div", ui.at("details", { open: expanded.value }),
      createElement("button", {
        ...ui.at("toggle"),
        type: "button",
        "aria-expanded": expanded.value,
        "aria-controls": ui.id("panel"),
        onClick: () => { expanded.value = !expanded.peek(); },
      },
      createElement("span", ui.at("chevron"), createElement(Icon, { name: "chevron-right" })),
      createElement("span", ui.at("toggle-words"), ui.say("details"))),
      expanded.value && createElement("div", { ...ui.at("panel"), id: ui.id("panel") },
        createElement("pre", ui.at("raw"), detailText),
        createElement("div", ui.at("copy"),
          createElement(UnfoldingAction, {
            icon: copyIcon,
            label: copyLabel,
            words: "shown",
            onPress: copyDetails,
          })))),
    createElement("span", { class: "orbit", "data-unseen": "", role: "status", "aria-live": "polite" }, status === "idle" ? "" : ui.say(copyLabel)));
  };
});

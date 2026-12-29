import { createElement, createRef } from "preact";
import { component } from "../../component.ts";
import { Icon } from "../../icon.ts";
import { px } from "../../place.ts";
import { s } from "../../schema.ts";
import { inLanguage, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { Chip } from "../chip/chip.ts";
import { EmptyState, type EmptyExit } from "../empty-state/empty-state.ts";
import { FailedState, type FailedDetails } from "../failed-state/failed-state.ts";
import { PersonMark } from "../person-mark/person-mark.ts";
import { StateMark } from "../state-mark/state-mark.ts";
import type { ThreadAuthor } from "../thread/thread.ts";
import { Toolbar, type ToolbarAction } from "../toolbar/toolbar.ts";

export type BlockKind = "approval" | "decision" | "link" | "view" | "form";
export type BlockState = "live" | "streaming" | "waiting" | "applied" | "rejected" | "offline" | "error" | "empty" | "frozen";

export type BlockHeaderAction = {
  readonly id: string;
  readonly icon: string;
  readonly label: Words;
  readonly onPress: () => unknown;
};

export type BlockFooterAction = {
  readonly label: Words;
  readonly onPress: () => unknown;
  readonly icon?: string | undefined;
  readonly tone?: "main" | "quiet" | "danger" | undefined;
  readonly blocked?: Words | undefined;
};

const KIND_ICON: Readonly<Record<BlockKind, string>> = {
  approval: "git-branch",
  decision: "scale",
  link: "orbit-link-card",
  view: "table-2",
  form: "file-text",
};

const KIND_WORDS: Readonly<Record<BlockKind, Words>> = {
  approval: ["批准建议", "Approval"],
  decision: ["决策", "Decision"],
  link: ["链接卡片", "Link card"],
  view: ["视图", "View"],
  form: ["表单", "Form"],
};

export const InteractiveBlock = component({
  id: "interactive-block",
  name: ["交互块", "Interactive block"],
  purpose: ["嵌入笔记或讨论里等待确认或展示变化的结构化区块：上下两条细线、Agent 标记与名称、末尾操作、离线与错态回退、导出冻结快照。", "Inline block for notes and threads with one hairline above and one below, the agent's sign and name, actions at the end, offline and error fallbacks, and frozen export view."],
  props: {
    kind: s.choice("approval", "decision", "link", "view", "form"),
    title: s.words(),
    state: s.preset(s.choice("live", "streaming", "waiting", "applied", "rejected", "offline", "error", "empty", "frozen"), "live"),
    stateLabel: s.optional(s.words()),
    by: s.optional(s.own<ThreadAuthor>()),
    actions: s.optional(s.own<readonly BlockHeaderAction[]>()),
    onStop: s.optional(s.act()),
    onUndo: s.optional(s.act()),
    onRetry: s.optional(s.act()),
    onEditSource: s.optional(s.act()),
    error: s.optional(s.own<{ readonly cause: Words; readonly details?: FailedDetails | undefined }>()),
    empty: s.optional(s.own<{ readonly reason: Words; readonly primary?: EmptyExit | undefined }>()),
    primary: s.optional(s.own<BlockFooterAction>()),
    secondary: s.optional(s.own<readonly BlockFooterAction[]>()),
    maxBodyPx: s.preset(s.number({ min: 120, max: 800 }), 420),
    frozenNote: s.optional(s.words()),
    children: s.optional(s.slot()),
  },
  words: {
    waiting: ["等待批准", "Waiting for approval"],
    streaming: ["正在生成…", "Streaming…"],
    applied: ["已应用", "Applied"],
    rejected: ["已拒绝", "Rejected"],
    offline: ["离线副本", "Offline copy"],
    frozen: ["静态快照", "Static snapshot"],
    stop: ["停止", "Stop"],
    undo: ["撤销", "Undo"],
    retry: ["重试", "Retry"],
    editSource: ["编辑源码", "Edit source"],
    invalidDefault: ["这个交互块的配置有误，暂时无法显示。", "This interactive block has invalid configuration and cannot render."],
    emptyDefault: ["当前条件下没有可显示的内容。", "Nothing matches this block right now."],
  },
  role: "region",
  keys: [{ press: "Tab", does: ["在块内操作间移动", "Moves through actions inside the block"] }],
  states: {
    approval: ["Agent 修改批准块，带出处与操作底栏", "Agent approval block with provenance and Apply/Reject footer"],
    decision: ["决策投票块，由人做最终决定", "Decision block with human-only vote buttons"],
    streaming: ["流式预览，可随时停止", "Streaming live preview with Stop"],
    applied: ["已应用并可一键撤销", "Applied with one-click Undo"],
    offline: ["离线缓存副本与重试", "Offline cached snapshot with Retry"],
    error: ["配置出错时的块内失败态", "Schema invalid inline FailedState"],
    empty: ["空结果时的块内空状态", "Empty query inline EmptyState"],
    frozen: ["导出 PDF/Word 时的静态冻结快照", "Frozen static snapshot for export and GitHub"],
  },
}, ui => {
  const rootRef = createRef<HTMLElement>();
  let focusOnStop = false;

  ui.drawn(() => {
    if (!focusOnStop || ui.props.peek().state === "streaming") return;
    focusOnStop = false;
    const root = rootRef.current;
    if (!root) return;
    const target = root.querySelector<HTMLElement>("button:not([disabled])") ?? root;
    target.focus();
  });

  const handleStop = () => {
    focusOnStop = true;
    ui.props.peek().onStop?.();
  };

  return ({ kind, title, state: blockState, stateLabel, by, actions, onStop, onUndo, onRetry, onEditSource, error, empty, primary, secondary, maxBodyPx, frozenNote, children }) => {
  const lang = ui.host.language.value;
  const isFrozen = blockState === "frozen";
  const quietSecondary = secondary?.slice(0, 2) ?? [];
  const toolbarActions: readonly ToolbarAction[] = actions?.map(action => ({ id: action.id, icon: action.icon, label: action.label, onPress: action.onPress })) ?? [];
  const hasHeadActions = !isFrozen && ((blockState === "streaming" && Boolean(onStop)) || (blockState === "offline" && Boolean(onRetry)) || toolbarActions.length > 0);
  const showFooter = !isFrozen && (Boolean(by) || Boolean(primary) || quietSecondary.length > 0 || (blockState === "applied" && Boolean(onUndo)) || Boolean(frozenNote));

  const drawStateMark = () => {
    if (blockState === "streaming") return createElement(StateMark, { state: "running", label: stateLabel ?? ["正在生成…", "Streaming…"] });
    if (blockState === "waiting") return createElement(StateMark, { state: "waiting", label: stateLabel ?? ["等待批准", "Waiting for approval"] });
    if (blockState === "applied") return createElement(StateMark, { state: "done", label: stateLabel ?? ["已应用", "Applied"] });
    if (blockState === "rejected") return createElement(StateMark, { state: "canceled", label: stateLabel ?? ["已拒绝", "Rejected"] });
    if (blockState === "offline") return createElement(Chip, { label: stateLabel ?? ["离线副本", "Offline copy"] });
    if (blockState === "error") return createElement(StateMark, { state: "failed", label: stateLabel });
    if (blockState === "frozen") return createElement(Chip, { label: stateLabel ?? ["静态快照", "Static snapshot"] });
    return null;
  };

  const drawBody = () => {
    if (blockState === "error") {
      return createElement(FailedState, {
        density: "inline",
        cause: error?.cause ?? ["这个交互块的配置有误，暂时无法显示。", "This interactive block has invalid configuration and cannot render."],
        details: error?.details,
        retry: onEditSource
          ? { label: ["编辑源码", "Edit source"], icon: "pencil", onPress: onEditSource }
          : onRetry
            ? { label: ["重试", "Retry"], onPress: onRetry }
            : undefined,
        exits: onEditSource && onRetry ? [{ label: ["重试", "Retry"], icon: "refresh-cw", onPress: onRetry }] : undefined,
      });
    }
    if (blockState === "empty") {
      return createElement(EmptyState, {
        density: "inline",
        reason: empty?.reason ?? ["当前条件下没有可显示的内容。", "Nothing matches this block right now."],
        primary: empty?.primary,
      });
    }
    return children;
  };

  return createElement("section", {
    ...ui.at(undefined, { kind, state: blockState }),
    ref: rootRef,
    tabIndex: -1,
    "aria-labelledby": `${ui.id("kind")} ${ui.id("title")}`,
    "aria-busy": blockState === "streaming" || undefined,
  },
  createElement("header", ui.at("head"),
    createElement("div", ui.at("head-left"),
      createElement("span", ui.at("heading"),
        createElement("span", ui.at("icon"), createElement(Icon, { name: KIND_ICON[kind] })),
        createElement("span", { class: "orbit", id: ui.id("kind"), "data-unseen": "" }, inLanguage(KIND_WORDS[kind], lang)),
        createElement("h3", { ...ui.at("title"), id: ui.id("title") }, ui.say(title))),
      drawStateMark()),
    hasHeadActions && createElement("div", ui.at("head-actions"),
      blockState === "streaming" && onStop && createElement(Button, {
        icon: "square",
        label: ["停止", "Stop"],
        tone: "quiet",
        onPress: handleStop,
      }),
      blockState === "offline" && onRetry && createElement(Button, {
        icon: "refresh-cw",
        label: ["重试", "Retry"],
        tone: "quiet",
        onPress: onRetry,
      }),
      toolbarActions.length > 0 && createElement(Toolbar, {
        label: ["块操作", "Block actions"],
        actions: toolbarActions,
        along: "row",
        edge: "end",
      }))),
  createElement("div", {
    ...ui.at("body"),
    style: { maxBlockSize: px(maxBodyPx) },
    "aria-live": blockState === "streaming" ? "polite" : undefined,
  }, drawBody()),
  isFrozen && frozenNote && createElement("footer", ui.at("foot"),
    createElement("span", ui.at("frozen-note"), ui.say(frozenNote)),
    by && createElement(PersonMark, { name: by.name, kind: by.kind, behalf: by.behalf, model: by.model, seal: true })),
  showFooter && createElement("footer", ui.at("foot"),
    by && createElement("div", ui.at("by"),
      createElement(PersonMark, { name: by.name, kind: by.kind, behalf: by.behalf, model: by.model, seal: true })),
    primary?.blocked && createElement("span", ui.at("blocked-note"), ui.say(primary.blocked)),
    createElement("div", ui.at("foot-actions"),
      blockState === "applied" && onUndo && createElement(Button, { label: ["撤销", "Undo"], tone: "quiet", icon: "undo-2", onPress: onUndo }),
      quietSecondary.map((act, idx) => createElement(Button, {
        key: idx,
        label: act.label,
        tone: act.tone ?? "quiet",
        icon: act.icon,
        blocked: act.blocked,
        onPress: act.onPress,
      })),
      primary && blockState !== "applied" && blockState !== "rejected" && createElement(Button, {
        label: primary.label,
        tone: primary.tone ?? "main",
        icon: primary.icon,
        blocked: primary.blocked,
        onPress: primary.onPress,
      }))));
  };
});

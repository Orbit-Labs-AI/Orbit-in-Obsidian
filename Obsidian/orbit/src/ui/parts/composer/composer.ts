import { createElement, createRef } from "preact";
import { component, state, type Child, type Live, type State } from "../../component.ts";
import { Draft } from "../../draft.ts";
import { Icon } from "../../icon.ts";
import { composing, openLayer, type Layer } from "../../layers.ts";
import { s } from "../../schema.ts";
import { fill, inLanguage, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";
import { EditableWord } from "../editable-word/editable-word.ts";
import { FilterChip } from "../filter-chip/filter-chip.ts";
import { KeyHint } from "../key-hint/key-hint.ts";
import { PersonMark } from "../person-mark/person-mark.ts";
import { Segmented, type Option } from "../segmented/segmented.ts";
import { Toolbar, type ToolbarAction } from "../toolbar/toolbar.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export type ComposerAttachment = {
  readonly id: string;
  readonly kind: "note" | "passage" | "file" | "image";
  readonly label: Words;
  readonly excerpt?: string | undefined;
};

export type MentionChoice = {
  readonly id: string;
  readonly name: string;
  readonly kind: "person" | "agent" | "note";
  readonly behalf?: string | undefined;
  readonly model?: string | undefined;
  readonly remote?: boolean | undefined;
};

export type ComposerPick = {
  readonly id: string;
  readonly kind: MentionChoice["kind"];
  readonly name: string;
  readonly behalf?: string | undefined;
  readonly remote?: boolean | undefined;
};

export type ComposerAudience = {
  readonly options: readonly Option[];
  readonly value: State<string>;
};

export type ComposerSubmission = {
  readonly text: string;
  readonly attachments: readonly ComposerAttachment[];
  readonly picks: readonly ComposerPick[];
  readonly audience: string | undefined;
  readonly model: string | undefined;
  readonly thinking: string | undefined;
  readonly queued: boolean;
};

export type ComposerFieldApi = {
  readonly value: State<string>;
  readonly onInput: () => void;
  readonly onSubmit: () => void;
};

const MAX_INPUT_PX = 220;

export function findMentionTrigger(text: string, caret: number): { readonly start: number; readonly query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before[at - 1]!)) return null;
  const query = before.slice(at + 1);
  if (/\s/.test(query)) return null;
  return { start: at, query };
}

export function filterMentions(choices: readonly MentionChoice[], query: string, workspace: "personal" | "team"): readonly MentionChoice[] {
  const visible = workspace === "personal" ? choices.filter(item => item.kind !== "person") : choices;
  const needle = query.trim().toLowerCase();
  if (!needle) return visible;
  return visible.filter(item => item.name.toLowerCase().includes(needle) || (item.behalf?.toLowerCase().includes(needle) ?? false));
}

export const Composer = component({
  id: "composer",
  name: ["撰写框", "Composer"],
  purpose: ["讨论或对话末尾的撰写区：发给谁、附带页面与图片、模型与思考档位安静排在一行，草稿自动保存，发送与停止在同一位置。", "Authoring bar for threads and chats: audience, attached pages and pictures, model and thinking level in one quiet line, base-layer drafts, and Send/Stop in the same spot."],
  props: {
    label: s.words(),
    placeholder: s.preset(s.words(), ["写点什么，输入 @ 可提及人、Agent 或笔记…", "Write something, or type @ to mention people, agents, or notes…"]),
    draftKey: s.optional(s.text()),
    draftBase: s.optional(s.own<string | Live<string>>()),
    workspace: s.preset(s.choice("personal", "team"), "team"),
    audience: s.optional(s.own<ComposerAudience>()),
    attachments: s.optional(s.bound(s.own<readonly ComposerAttachment[]>())),
    onAttach: s.optional(s.act()),
    mentions: s.optional(s.own<readonly MentionChoice[]>()),
    models: s.optional(s.own<readonly Option[]>()),
    model: s.optional(s.bound(s.text())),
    thinkingLevels: s.optional(s.own<readonly Option[]>()),
    thinking: s.optional(s.bound(s.text())),
    sendMode: s.preset(s.choice("mod-enter", "enter"), "mod-enter"),
    sendLabel: s.preset(s.words(), ["发送", "Send"]),
    streaming: s.preset(s.flag(), false),
    failed: s.optional(s.words()),
    onSend: s.act<[payload: ComposerSubmission]>(),
    onStop: s.optional(s.act()),
    onCancel: s.optional(s.act()),
    field: s.optional(s.own<(api: ComposerFieldApi) => Child>()),
  },
  words: {
    audience: ["发给", "To"],
    attach: ["附带内容", "Attach"],
    mention: ["提及", "Mention"],
    model: ["模型", "Model"],
    thinking: ["思考档位", "Thinking"],
    stop: ["停止", "Stop"],
    cancel: ["取消", "Cancel"],
    queue: ["加入下一条", "Queue follow-up"],
    emptyHint: ["先写点内容或附带一项资料", "Write a message or attach context first"],
    draftRestored: ["已恢复上次未发送的草稿", "Restored unsaved draft"],
    draftSaved: ["草稿已保存", "Draft saved"],
    draftUnkept: ["这台设备存不下草稿，关闭程序后内容会丢失，请先发送或复制。", "This device has no room for your draft; send or copy it before closing."],
    draftNewer: ["已发送；之后输入的内容还没有发送。", "Sent; what you typed since has not been sent yet."],
    overtaken: ["别人也改了这条内容，现在是：", "Somebody else changed this text. It now says:"],
    overtakenChoose: ["先选好用哪一份，再发送。", "Choose which version to keep, then send."],
    keepMine: ["用我的", "Keep mine"],
    takeTheirs: ["用对方的", "Take theirs"],
    clearDraft: ["清除草稿", "Clear draft"],
    retry: ["重试发送", "Retry"],
    sendFailed: ["发送失败，已保留正文。", "Could not send; your text is kept."],
    sendFailedUnkept: ["发送失败；设备存不下草稿，文字仍留在输入框里。", "Could not send; this device could not store a draft, but your text stays here."],
    confirmRemote: ["将把这条请求发给 {target}，确认发送吗？", "This will wake {target}. Send now?"],
    confirmSend: ["确认发送", "Send now"],
    removed: ["已移除附件：{name}", "Removed attachment: {name}"],
    mentionMenu: ["提及列表", "Mention choices"],
    noMentions: ["没有可提及的对象", "No matching mentions"],
  },
  role: "form",
  keys: [
    { press: "Mod+Enter", does: ["发送内容", "Sends the message"] },
    { press: "Escape", does: ["关闭提及菜单或取消编辑", "Closes mention menu or cancels edit"] },
  ],
  states: {
    empty: ["空框，发送按钮标明缺少内容", "Empty, Send explains what is needed"],
    ready: ["写好内容并附带上下文，可发送", "Ready with text and attached context"],
    agent: ["面向 Agent：模型与思考档位排在一行", "Agent mode: model and thinking level in one quiet line"],
    streaming: ["回答生成中：同位置变为停止，仍可继续输入追问", "Streaming: Stop in the same place while follow-ups stay writable"],
    draft: ["恢复未发送草稿，提供清除入口", "Restored unsaved draft with Clear option"],
    failed: ["发送失败，保留正文并可重试", "Send failed: keeps text and offers Retry"],
  },
}, ui => {
  const initialProps = ui.props.peek();
  const isLiveBase = (value: string | Live<string> | undefined): value is Live<string> => typeof value === "object" && value !== null && typeof value.peek === "function";
  const initialBase = isLiveBase(initialProps.draftBase) ? initialProps.draftBase.peek() : (initialProps.draftBase ?? "");
  const draft = initialProps.draftKey ? new Draft(initialProps.draftKey, { text: initialBase }, ui.host.keep, ui.host.clock) : null;
  const localText = state("");
  const textSignal = draft ? draft.fields.text : localText;
  const restored = state(Boolean(draft?.restored));
  const newerWaiting = state(false);
  const overtakenHeld = state(false);
  const picks = state<readonly ComposerPick[]>([]);
  const errorWords = state<Words | null>(null);
  const pendingRemote = state<ComposerPick | null>(null);
  const statusNotice = state<string>("");
  const sending = state(false);
  const rootRef = createRef<HTMLDivElement>();
  const areaRef = createRef<HTMLTextAreaElement>();
  const mentionBtnRef = createRef<HTMLElement>();
  const widthEm = state(40);
  const focused = state(false);
  let measured = false;

  const mentionQuery = state("");
  const mentionStart = state(-1);
  const mentionIndex = state(0);
  let mentionLayer: Layer | null = null;

  if (draft) {
    ui.life.own(() => draft.flush());
    if (isLiveBase(initialProps.draftBase)) {
      const liveBase = initialProps.draftBase;
      ui.life.effect(() => { draft.follow({ text: liveBase.value }); });
    }
  }

  ui.life.effect(() => {
    if (!focused.value) return;
    const el = rootRef.current;
    if (!el || el.closest('.orbit-layer[data-kind="dialog"]')) return;
    return ui.host.keys(ui.ground.win.value, false, event => {
      if (composing(event) || mentionLayer?.open) return false;
      if (!rootRef.current?.contains(event.target as Node)) return false;
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        void dispatchSend(false);
        return true;
      }
      return false;
    });
  });

  const closeMentions = () => {
    if (mentionLayer?.open) mentionLayer.close("closed");
    mentionLayer = null;
    mentionStart.value = -1;
    mentionQuery.value = "";
    mentionIndex.value = 0;
  };

  const grow = () => {
    const el = areaRef.current;
    if (!el) return;
    el.style.blockSize = "auto";
    el.style.blockSize = `${Math.min(MAX_INPUT_PX, Math.max(44, el.scrollHeight))}px`;
  };

  const activeChoices = () => filterMentions(ui.props.peek().mentions ?? [], mentionQuery.peek(), ui.props.peek().workspace);

  const pickMention = (choice: MentionChoice) => {
    const current = textSignal.peek();
    const area = areaRef.current;
    const caret = area?.selectionStart ?? current.length;
    const from = mentionStart.peek() >= 0 ? mentionStart.peek() : caret;
    const inserted = `@${choice.name} `;
    const next = current.slice(0, from) + inserted + current.slice(caret);
    textSignal.value = next;
    if (!picks.peek().some(p => p.id === choice.id)) {
      picks.value = [...picks.peek(), { id: choice.id, kind: choice.kind, name: choice.name, behalf: choice.behalf, remote: choice.remote }];
    }
    closeMentions();
    ui.life.frame(() => {
      grow();
      if (area) {
        const pos = from + inserted.length;
        area.focus();
        area.setSelectionRange(pos, pos);
      }
    });
  };

  const openMentions = (anchor: Element | null) => {
    const choices = ui.props.peek().mentions;
    if (!choices?.length || !anchor) return;
    if (mentionLayer?.open) return;
    mentionIndex.value = 0;
    mentionLayer = openLayer(ui.ground, ui.life, {
      kind: "menu",
      anchor,
      beside: true,
      onClose: () => { mentionLayer = null; mentionStart.value = -1; },
      draw: () => {
        const list = filterMentions(ui.props.value.mentions ?? [], mentionQuery.value, ui.props.value.workspace);
        const idx = Math.min(mentionIndex.value, Math.max(0, list.length - 1));
        if (!list.length) {
          return createElement("div", ui.at("mention-empty"), ui.say("noMentions"));
        }
        return createElement("div", { ...ui.at("mention-list"), role: "listbox", "aria-labelledby": ui.id("mention-heading") },
          createElement("span", { class: "orbit", id: ui.id("mention-heading"), "data-unseen": "" }, ui.say("mentionMenu")),
          list.map((choice, index) => createElement("button", {
            ...ui.at("mention-item", { active: index === idx }),
            key: choice.id,
            type: "button",
            role: "option",
            "aria-selected": index === idx,
            onMouseDown: (event: MouseEvent) => { event.preventDefault(); },
            onClick: () => pickMention(choice),
          },
          choice.kind === "note"
            ? [createElement(Icon, { name: "file-text" }), createElement("span", { class: "orbit" }, choice.name)]
            : createElement(PersonMark, {
              name: choice.name,
              kind: choice.kind === "agent" ? "agent" : "person",
              behalf: choice.behalf,
              model: choice.model,
              seal: true,
            }))));
      },
    });
  };

  const syncMentionMenu = () => {
    const area = areaRef.current;
    if (!area || !ui.props.peek().mentions?.length) return;
    const trigger = findMentionTrigger(textSignal.peek(), area.selectionStart ?? textSignal.peek().length);
    if (!trigger) {
      closeMentions();
      return;
    }
    mentionStart.value = trigger.start;
    mentionQuery.value = trigger.query;
    mentionIndex.value = 0;
    openMentions(area);
  };

  const dispatchSend = async (confirmedRemote: boolean) => {
    const props = ui.props.peek();
    const currentText = textSignal.peek();
    const attached = props.attachments?.peek() ?? [];
    if (!currentText.trim() && attached.length === 0) return;
    if (sending.peek()) return;

    const activePicks = picks.peek().filter(p => currentText.includes(`@${p.name}`));
    const remotePick = activePicks.find(p => p.kind === "agent" && p.remote);
    if (remotePick && !confirmedRemote) {
      pendingRemote.value = remotePick;
      return;
    }
    pendingRemote.value = null;
    errorWords.value = null;
    closeMentions();

    const payload: ComposerSubmission = {
      text: currentText,
      attachments: attached,
      picks: activePicks,
      audience: props.workspace === "team" ? props.audience?.value.peek() : undefined,
      model: props.model?.peek(),
      thinking: props.thinking?.peek(),
      queued: props.streaming,
    };

    if (draft) {
      sending.value = true;
      newerWaiting.value = false;
      const outcome = await draft.save(async () => { await props.onSend(payload); });
      sending.value = false;
      if (outcome === "overtaken") {
        overtakenHeld.value = true;
        return;
      }
      overtakenHeld.value = false;
      if (outcome === "failed") {
        const failure = draft.failure.peek();
        if (failure) ui.ground.report(failure.error);
        errorWords.value = draft.unkept.peek()
          ? ["发送失败；设备存不下草稿，文字仍留在输入框里。", "Could not send; this device could not store a draft, but your text stays here."]
          : ["发送失败，已保留正文。", "Could not send; your text is kept."];
        return;
      }
      if (outcome === "stored") {
        if (props.draftBase === undefined) {
          draft.follow({ text: "" });
          draft.discard();
        }
        restored.value = false;
        picks.value = [];
        if (props.attachments) props.attachments.value = [];
        ui.life.frame(grow);
      } else if (outcome === "stored, but newer input waits") {
        if (props.draftBase === undefined) draft.follow({ text: "" });
        restored.value = false;
        newerWaiting.value = true;
      }
      return;
    }

    sending.value = true;
    try {
      await props.onSend(payload);
      textSignal.value = "";
      picks.value = [];
      if (props.attachments) props.attachments.value = [];
      ui.life.frame(grow);
    } catch (error) {
      ui.ground.report(error);
      errorWords.value = ["发送失败，已保留正文。", "Could not send; your text is kept."];
    } finally {
      sending.value = false;
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (composing(event)) return;
    if (mentionLayer?.open) {
      const list = activeChoices();
      if (event.key === "ArrowDown" && list.length) {
        event.preventDefault();
        mentionIndex.value = (mentionIndex.peek() + 1) % list.length;
        return;
      }
      if (event.key === "ArrowUp" && list.length) {
        event.preventDefault();
        mentionIndex.value = (mentionIndex.peek() - 1 + list.length) % list.length;
        return;
      }
      if (event.key === "Enter" && list.length) {
        event.preventDefault();
        const chosen = list[Math.min(mentionIndex.peek(), list.length - 1)];
        if (chosen) pickMention(chosen);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMentions();
        return;
      }
    }

    const mode = ui.props.peek().sendMode;
    if (event.key === "Enter") {
      if (event.metaKey || event.ctrlKey) {
        event.preventDefault();
        event.stopPropagation();
        void dispatchSend(false);
        return;
      }
      if (mode === "enter" && !event.shiftKey) {
        event.preventDefault();
        void dispatchSend(false);
        return;
      }
    }

    if (event.key === "Escape" && ui.props.peek().onCancel) {
      event.preventDefault();
      draft?.flush();
      ui.props.peek().onCancel?.();
    }
  };

  ui.drawn(() => {
    grow();
    const el = rootRef.current;
    if (!el) return;
    if (!measured) {
      measured = true;
      const update = (width: number) => {
        if (width <= 0) return;
        const font = parseFloat(ui.ground.win.peek().getComputedStyle(el).fontSize) || 16;
        widthEm.value = width / font;
      };
      update(el.getBoundingClientRect().width);
      ui.life.size(el, ({ width }) => update(width));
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

  return ({ label, placeholder, workspace, audience, attachments, onAttach, mentions, models, model, thinkingLevels, thinking, sendMode, sendLabel, streaming, failed, onStop, onCancel, field }) => {
    const lang = ui.host.language.value;
    const text = textSignal.value;
    const attached = attachments?.value ?? [];
    const hasContent = Boolean(text.trim()) || attached.length > 0;
    const activeError = errorWords.value ?? failed ?? null;
    const hasAudience = workspace === "team" && Boolean(audience && audience.options.length > 0);
    const audienceChoice = hasAudience ? audience!.options.find(opt => opt.id === audience!.value.value) : undefined;
    const modelChoice = models && model ? models.find(opt => opt.id === model.value) : undefined;
    const thinkingChoice = thinkingLevels && thinking ? thinkingLevels.find(opt => opt.id === thinking.value) : undefined;
    const remote = pendingRemote.value;
    const isUnkept = Boolean(draft?.unkept.value);
    const isOvertaken = Boolean(draft && draft.overtaken.value.length > 0);
    const showDraftBar = restored.value && Boolean(draft?.changed.value);

    const hasAgentLine = Boolean(modelChoice || thinkingChoice);
    const foldTools = hasAgentLine ? widthEm.value < 36 : widthEm.value < 24;
    const stackAgent = hasAgentLine && widthEm.value < 27;
    const triggerMention = () => {
      const current = textSignal.peek();
      const needsSpace = current.length > 0 && !/\s$/.test(current);
      const next = `${current}${needsSpace ? " " : ""}@`;
      textSignal.value = next;
      mentionStart.value = next.length - 1;
      mentionQuery.value = "";
      openMentions(areaRef.current ?? mentionBtnRef.current);
      ui.life.frame(() => {
        grow();
        areaRef.current?.focus();
      });
    };
    const toolActions: ToolbarAction[] = [
      ...(onAttach ? [{ id: "attach", icon: "plus", label: ["附带内容", "Attach"] as const, onPress: onAttach }] : []),
      ...(mentions && mentions.length > 0 ? [{ id: "mention", icon: "user", label: ["提及", "Mention"] as const, onPress: triggerMention }] : []),
    ];
    const agentLine = hasAgentLine ? createElement("div", ui.at("agent-line"),
      models && model && createElement(EditableWord, {
        name: ["模型", "Model"],
        value: modelChoice?.label,
        change: {
          slip: close => createElement(Segmented, {
            label: ["模型", "Model"],
            options: models,
            value: model,
            along: "column",
            onPick: close,
          }),
        },
      }),
      thinkingLevels && thinking && createElement(EditableWord, {
        name: ["思考档位", "Thinking"],
        value: thinkingChoice?.label,
        change: {
          slip: close => createElement(Segmented, {
            label: ["思考档位", "Thinking"],
            options: thinkingLevels,
            value: thinking,
            along: "column",
            onPick: close,
          }),
        },
      })) : null;

    return createElement("div", {
      ...ui.at(undefined, { streaming, failed: Boolean(activeError), busy: sending.value }),
      ref: rootRef,
      role: "form",
      "aria-labelledby": ui.id("label"),
    },
    createElement("span", { class: "orbit", id: ui.id("label"), "data-unseen": "" }, ui.say(label)),
    createElement("span", { class: "orbit", "data-unseen": "", role: "status", "aria-live": "polite" }, statusNotice.value),
    (hasAudience || attached.length > 0) && createElement("div", ui.at("context"),
      hasAudience && audience && createElement("span", ui.at("audience"),
        createElement("span", ui.at("audience-label"), ui.say("audience")),
        createElement(EditableWord, {
          name: ["发给", "To"],
          value: audienceChoice?.label,
          change: {
            slip: close => createElement(Segmented, {
              label: ["发给", "To"],
              options: audience.options,
              value: audience.value,
              along: "column",
              onPick: close,
            }),
          },
        })),
      attached.map(item => createElement(FilterChip, {
        key: item.id,
        label: item.label,
        onRemove: () => {
          if (!attachments) return;
          attachments.value = attachments.peek().filter(entry => entry.id !== item.id);
          statusNotice.value = ui.say(fill(["已移除附件：{name}", "Removed attachment: {name}"], { name: inLanguage(item.label, lang) }));
        },
      }))),
    showDraftBar && createElement("div", ui.at("draft-bar"),
      createElement("span", ui.at("draft-note"), ui.say("draftRestored")),
      createElement(UnfoldingAction, {
        icon: "trash-2",
        label: ["清除草稿", "Clear draft"],
        words: "shown",
        onPress: () => {
          draft?.discard();
          restored.value = false;
          picks.value = [];
          ui.life.frame(grow);
        },
      })),
    isOvertaken && draft && createElement("div", { ...ui.at("overtaken"), role: "alert" },
      createElement("div", ui.at("overtaken-copy"),
        overtakenHeld.value && createElement("p", ui.at("overtaken-choose"), ui.say("overtakenChoose")),
        createElement("p", ui.at("overtaken-text"), ui.say("overtaken")),
        draft.fields.text.stored.value && createElement("blockquote", ui.at("overtaken-quote"), draft.fields.text.stored.value)),
      createElement("div", ui.at("confirm-actions"),
        createElement(Button, { label: ["用我的", "Keep mine"], tone: "quiet", icon: "check", onPress: () => { overtakenHeld.value = false; draft.fields.text.insist(); } }),
        createElement(Button, { label: ["用对方的", "Take theirs"], tone: "quiet", icon: "undo-2", onPress: () => { overtakenHeld.value = false; draft.fields.text.yield(); ui.life.frame(grow); } }))),
    isUnkept && createElement("div", { ...ui.at("error"), role: "alert" },
      createElement("span", ui.at("error-text"), ui.say("draftUnkept"))),
    newerWaiting.value && Boolean(draft?.changed.value) && createElement("div", { ...ui.at("draft-bar"), role: "status" },
      createElement("span", ui.at("draft-note"), ui.say("draftNewer"))),
    createElement("div", ui.at("editor"),
      field
        ? field({
          value: textSignal,
          onInput: () => {},
          onSubmit: () => { void dispatchSend(false); },
        })
        : [
          createElement("label", { class: "orbit", htmlFor: ui.id("input"), "data-unseen": "" }, ui.say(label)),
          createElement("textarea", {
            ...ui.at("input"),
            id: ui.id("input"),
            ref: areaRef,
            rows: 2,
            value: text,
            placeholder: ui.say(placeholder),
            onInput: (event: Event) => {
              textSignal.value = (event.target as HTMLTextAreaElement).value;
              grow();
              syncMentionMenu();
            },
            onBlur: () => { draft?.flush(); },
            onKeyDown,
          }),
        ]),
    activeError && createElement("div", { ...ui.at("error"), role: "alert" },
      createElement("span", ui.at("error-text"), ui.say(activeError)),
      createElement(Button, { label: ["重试发送", "Retry"], tone: "quiet", icon: "refresh-cw", onPress: () => dispatchSend(false) })),
    remote && createElement("div", { ...ui.at("confirm"), role: "alert" },
      createElement("span", ui.at("confirm-text"), ui.say(fill(["将把这条请求发给 {target}，确认发送吗？", "This will wake {target}. Send now?"], {
        target: remote.behalf ? ui.say(fill(["{owner} 的 {agent}", "{owner}’s {agent}"], { owner: remote.behalf, agent: remote.name })) : remote.name,
      }))),
      createElement("div", ui.at("confirm-actions"),
        createElement(Button, { label: ["确认发送", "Send now"], tone: "main", onPress: () => dispatchSend(true) }),
        createElement(Button, { label: ["取消", "Cancel"], tone: "quiet", onPress: () => { pendingRemote.value = null; } }))),
    stackAgent && agentLine,
    createElement("div", ui.at("bar"),
      createElement("div", { ...ui.at("tools"), ref: mentionBtnRef },
        toolActions.length > 0 && (foldTools
          ? createElement(Toolbar, {
            label: ["撰写工具", "Composer tools"],
            actions: toolActions,
            along: "row",
            edge: "start",
          })
          : toolActions.map(action => createElement(UnfoldingAction, {
            key: action.id,
            icon: action.icon,
            label: action.label,
            words: "shown",
            onPress: action.onPress,
          }))),
        !stackAgent && agentLine),
      createElement("div", ui.at("commit"),
        draft && draft.changed.value && !restored.value && !isUnkept && createElement("span", ui.at("saved-hint"), ui.say("draftSaved")),
        onCancel && createElement(Button, { label: ["取消", "Cancel"], tone: "quiet", onPress: onCancel }),
        streaming && hasContent && createElement(Button, {
          label: ["加入下一条", "Queue follow-up"],
          tone: "quiet",
          onPress: () => dispatchSend(false),
        }),
        streaming
          ? createElement(Button, {
            label: ["停止", "Stop"],
            tone: "quiet",
            icon: "square",
            onPress: () => onStop?.(),
          })
          : createElement("span", ui.at("send-wrap"),
            createElement(Button, {
              label: sendLabel,
              tone: "main",
              icon: "send",
              blocked: hasContent ? undefined : ["先写点内容或附带一项资料", "Write a message or attach context first"],
              onPress: () => dispatchSend(false),
            }),
            createElement(KeyHint, { keys: sendMode === "enter" ? "Enter" : "Mod+Enter" })))));
  };
});

import { createElement, createRef } from "preact";
import { component, state, type Child, type Live } from "../../component.ts";
import { isDraftField, type Keep } from "../../draft.ts";
import { describedOf, Field, fieldIds, problemGate, type ForeignEdit } from "../../field/field.ts";
import { modOf } from "../../host.ts";
import { Icon } from "../../icon.ts";
import { claimKeys, composing, holdClose } from "../../layers.ts";
import { askBeforeLoss } from "../../word-loss.ts";
import { clamp } from "../../place.ts";
import { s } from "../../schema.ts";
import { asWritten, fill, type Words } from "../../words.ts";
import { Writer, type Unsaved } from "../../writer.ts";
import { keysOn } from "../key-hint/key-hint.ts";
import { toast, untoast } from "../toast/toast.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

/** Where the buttons of the field stand whose press gives up what is typed. */
const DECIDES = ".orbit-field-frame-reset, .orbit-field-frame-changed-acts, .orbit-field-frame-trouble, .orbit-plain-field-clear";
/** So much of the words that were not stored stands in the message about them; Copy gives them all. */
const QUOTED = 60;

const kinds = ["words", "literal", "url", "path", "secret", "number", "slider", "code", "multiline"] as const;
export type PlainKind = typeof kinds[number];
const multiline = (kind: PlainKind) => kind === "code" || kind === "multiline";

/** What an editor in the place of the input shows, and how it says what is typed. The field keeps the draft, the checks and the way to be stored. */
export interface Typing {
  /** The textbox takes this id, so the label, the notes and the focus find it. */
  readonly control: string;
  readonly shown: Live<{ readonly text: string; readonly locked: boolean; readonly described: string | undefined; readonly wrong: boolean }>;
  type(next: string, event: Event, composing: boolean): void;
  /** Stores it; false where the field stores nothing itself. */
  store(event: Event): boolean;
}

const decimalsOf = (step: number) => {
  const parts = String(step).split(".");
  return parts[1]?.length ?? 0;
};

const formatStep = (value: number, step: number) => {
  const d = decimalsOf(step);
  return d > 0 ? Number(value.toFixed(d)).toString() : String(Math.round(value));
};

/** Where a secret is kept while it is typed. */
const NOWHERE: Keep = { read: () => null, write: () => true };

/** What a refusal says for people. */
const saysOf = (error: unknown): Words | undefined => {
  const { says } = (error ?? {}) as { readonly says?: { readonly zh: string; readonly en: string } };
  return says && [says.zh, says.en];
};

export const PlainField = component({
  id: "plain-field",
  name: ["纯文本输入", "Plain field"],
  purpose: ["输入单行或多行纯文本、数字、路径、网址、正则表达式、密钥或代码片段。", "Plain text on one or more lines, numbers, paths, URLs, regular expressions, masked secrets or code snippets."],
  props: {
    label: s.words(),
    value: s.bound(s.text()),
    kind: s.preset(s.choice(...kinds), "literal"),
    place: s.preset(s.choice("dialog", "settings", "cell", "slip"), "dialog"),
    note: s.optional(s.words()),
    placeholder: s.optional(s.words()),
    problem: s.optional(s.words()),
    validate: s.optional(s.own<(value: string) => Words | undefined>()),
    /** Stores it. The event is the press, the key or the letters that asked for it, for an operation that only a person may start. */
    onCommit: s.optional(s.act<[value: string, event: Event | undefined]>()),
    /** A compound draft accepts or discards all of its fields together, never one field on blur. */
    onDraftKey: s.optional(s.own<(key: "Enter" | "Escape", at: Element) => boolean>()),
    /** While the slider is being dragged: what a view may show already, before it is let go and stored. */
    onSlide: s.optional(s.act<[value: string]>()),
    /** This value is stored and stands in the field, so a slip can close; nothing is said while newer words stand there. */
    onDone: s.optional(s.act<[value: string]>()),
    debounceMs: s.preset(s.number({ min: 0 }), 0),
    locked: s.optional(s.words()),
    icon: s.optional(s.icon()),
    unit: s.optional(s.words()),
    /** The unit beside the number 1, where it is another word. */
    unitOne: s.optional(s.words()),
    min: s.optional(s.number()),
    max: s.optional(s.number()),
    step: s.preset(s.number({ min: 0 }), 1),
    /** A button at each side of a number takes a step. */
    steps: s.preset(s.flag(), false),
    clearable: s.preset(s.flag(), false),
    keychain: s.optional(s.words()),
    scope: s.optional(s.choice("team", "person", "device")),
    onReset: s.optional(s.act()),
    changed: s.optional(s.own<ForeignEdit>()),
    /** Who wrote what is stored now, named when it stands against what is typed. */
    changedBy: s.optional(s.words()),
    /** Where words wait that were typed and not saved, when the field has gone. Without it they wait as long as `value` is there. */
    keep: s.optional(s.own<Keep>()),
    /** What was taken goes elsewhere, such as into a list, and the field is empty again. */
    clears: s.preset(s.flag(), false),
    first: s.preset(s.flag(), false),
    /** Draws another editor in the place of the input; for `WritingField`. */
    editor: s.optional(s.own<(typing: Typing) => Child>()),
  },
  words: {
    clear: ["清除", "Clear"],
    reveal: ["临时显示密钥", "Reveal secret"],
    hide: ["隐藏密钥", "Hide secret"],
    wrap: ["自动换行", "Wrap lines"],
    nowrap: ["不换行", "No line wrap"],
    copy: ["复制", "Copy"],
    copied: ["已复制", "Copied"],
    copyFallback: ["已选中文本，请按 {key} 复制", "Selected; press {key} to copy"],
    restored: ["这是上次未保存的输入，确认后才会生效。", "Restored, not saved. Confirm to apply."],
    forgets: ["保存前不会保留密钥。", "The key is not kept before you save."],
    noRoom: ["此设备无法保留草稿。请先保存或复制输入的内容。", "This device could not keep a draft. Save or copy your text first."],
    saveFailed: ["未能保存修改，请重试。", "Could not save; try again."],
    noAnswer: ["保存一直没有回应。输入的内容尚未存下，仍留在这里。", "The save has not answered. What you typed is not stored yet; it stays here."],
    refused: ["没能保存“{label}”，输入的“{typed}”还没有存下。", "“{label}” could not be saved; “{typed}” is not stored yet."],
    refusedFor: ["{says}“{label}”里输入的“{typed}”还没有存下。", "{says} “{typed}” for “{label}” is not stored yet."],
    silent: ["保存“{label}”一直没有回应，输入的“{typed}”可能还没有存下。", "The save of “{label}” has not answered; “{typed}” may not be stored yet."],
    overtaken: ["“{label}”刚被别人改过，输入的“{typed}”没有存下。", "Somebody else has just changed “{label}”; “{typed}” is not stored."],
    unfit: ["输入的“{typed}”不能存为“{label}”。", "“{typed}” can’t be stored as “{label}”."],
    nothing: ["空白", "nothing"],
    slider: ["{label}滑块", "{label} slider"],
    notNumber: ["请输入有效数字。", "Enter a valid number."],
    less: ["减少 {step}", "Less by {step}"],
    more: ["增加 {step}", "More by {step}"],
    tooSmall: ["不能小于 {min}。", "Must be at least {min}."],
    tooLarge: ["不能大于 {max}。", "Must be at most {max}."],
  },
  role: "textbox",
  keys: [
    { press: "Enter", does: ["保存单行输入", "Commits a single-line value"] },
    { press: "Mod+Enter", does: ["保存多行输入", "Commits a multiline value"] },
    { press: "Escape", does: ["撤销本次未提交的修改", "Reverts uncommitted edit before closing"] },
    { press: "ArrowUp", does: ["数值递增一步", "Steps number up"] },
    { press: "ArrowDown", does: ["数值递减一步", "Steps number down"] },
  ],
  states: {
    words: ["一行普通文字，如搜索词或标题", "One line of ordinary words, such as a search or a title"],
    literal: ["路径与机器值", "Path or literal value"],
    url: ["网址，带图标与清除", "URL with icon and clear"],
    secret: ["掩码密钥与钥匙串提示", "Masked secret with reveal and keychain cue"],
    number: ["带单位的数字输入", "Numeric input with unit"],
    slider: ["滑块与精确数值联动", "Synced range slider and numeric input"],
    code: ["等宽代码片段与换行复制", "Monospace code literal with wrap and copy"],
    wrong: ["输入有误，显示纠错且不移动邻居", "Invalid with proofreader wavy line"],
    locked: ["只读锁定，可复制内容", "Locked read-only, selectable for copying"],
    changed: ["编辑期间已被他人修改", "Edited by someone else while you were typing"],
    settings: ["设置行布局", "Settings row alignment"],
    cell: ["表格单元格紧凑布局", "Compact table cell alignment"],
    slip: ["浮卡里，纠错写在字段下面", "In a slip, with what is wrong below it"],
  },
}, ui => {
  type Shown = ReturnType<typeof ui.props.peek>;
  const ids = fieldIds(ui);
  const inputRef = createRef<HTMLInputElement>();
  const areaRef = createRef<HTMLTextAreaElement>();
  const wrapBox = createRef<HTMLDivElement>();
  const revealed = state(false);
  const wrapped = state(true);
  const gate = problemGate();
  /** A field of a draft is stored with its dialog, and sentences in a form are the form's own; every other value has its writer. */
  const isDrafted = () => { const { onCommit, value, editor, keep } = ui.props.peek(); return !onCommit && (isDraftField(value) || editor !== undefined && !keep); };

  const localCheck = (raw: string, { kind, min, max, validate } = ui.props.peek()): Words | undefined => {
    if (validate) return validate(raw);
    if (kind === "number" || kind === "slider") {
      if (!raw.trim()) return undefined;
      const num = Number(raw);
      if (!Number.isFinite(num)) return ui.words("notNumber");
      if (min !== undefined && num < min) return fill(ui.words("tooSmall"), { min });
      if (max !== undefined && num > max) return fill(ui.words("tooLarge"), { max });
    }
    return undefined;
  };

  const about = ({ id }: Writer) => `plain-field:${id}`;
  /** Nobody sees these words in the field any more, so they are said where the person is now. */
  const left = (why: Unsaved | null, writer: Writer, { label, keep, kind }: Shown) => {
    const secret = kind === "secret", { home } = ui.host, at = ui.ground.win.peek().closed ? home : ui.ground, key = about(writer), text = writer.words.peek(), says = why === "refused" && saysOf(writer.failure.peek()?.error);
    if (!why || why === "unfit" && !text.trim()) return untoast(ui.host, key);
    const typed = !text.trim() ? ui.words("nothing") : asWritten(secret ? "••••••" : text.length > QUOTED ? `${text.slice(0, QUOTED)}…` : text);
    toast(at, {
      key, tone: "warn", lasting: !keep, text: fill(ui.words(says ? "refusedFor" : why), { label, typed, ...says && { says } }),
      ...!secret && { action: { label: ui.words("copy"), onPress: () => at.win.peek().navigator.clipboard.writeText(text) } },
    });
    if (secret && why !== "silent") writer.giveUp();
  };
  /** What is typed belongs to the value that it was typed for, with all that was last drawn for that one: `own` stays behind when the field is drawn for another. */
  const begin = (own: { props: Shown }): Writer | null => {
    if (isDrafted()) return null;
    const { value, keep, kind, onCommit, clears } = own.props, { clock, life } = ui.host;
    const save = async (raw: string, event: Event | undefined) => {
      await own.props.onCommit!(raw, event);
      const { problem } = own.props;
      if (problem && !clears && value.peek() !== raw) throw new Error(problem[1]);
    };
    return Writer.open(value, {
      ...onCommit && { save }, clears,
      may: raw => { const { locked, changed } = own.props; return !locked && !changed && !localCheck(raw, own.props); },
      left: (why, writer) => { left(why, writer, own.props); },
      done: raw => { own.props.onDone?.(raw); },
    }, kind === "secret" ? NOWHERE : keep, { now: () => clock.now(), after: (ms, run) => life.after(ms, run) });
  };
  let own = { props: ui.props.peek() }, writer = begin(own);
  /** What the person did last in this field. */
  let did: Event | undefined;
  /** An input method composes; or the window has lost the focus meanwhile, which ends that with the bare letters in the field: they are no words before the person has come back to them. */
  let composes: "now" | "cut" | null = null;
  const whole = () => { composes = null; writer?.whole(own); };
  ui.life.effect(() => {
    const props = ui.props.value;
    if (own.props.value === props.value) { own.props = props; return; }
    writer?.close(own, did);
    composes = null;
    revealed.value = false;
    writer = begin(own = { props });
  });
  ui.life.own(() => writer?.close(own, did));

  const currentText = () => writer ? writer.words.peek() : ui.props.peek().value.peek();
  const type = (next: string, event: Event, composing = false) => {
    gate.typed();
    const { value, debounceMs } = ui.props.peek();
    did = event;
    if (composing) composes ??= "now"; else composes = null;
    if (writer) writer.type(next, debounceMs, composing ? own : undefined, event); else value.value = next;
  };
  const shownText = state<Typing["shown"]["value"]>({ text: currentText(), locked: Boolean(ui.props.peek().locked), described: undefined, wrong: false });
  let drawnText = shownText.peek();
  const typing: Typing = {
    control: ids.control, shown: shownText, type,
    store(event) {
      if (!ui.props.peek().onCommit) return false;
      did = event;
      composes = null;
      gate.press();
      writer?.ask(true, event);
      return true;
    },
  };
  const draftKey = (event: KeyboardEvent): boolean => {
    const { onDraftKey, locked } = ui.props.peek(), at = inputRef.current;
    return !writer && !locked && !!at && !event.repeat && (event.key === "Enter" || event.key === "Escape") && !!onDraftKey?.(event.key, at);
  };
  const revertToStored = (): boolean => {
    /** Sentences are too dear for one Escape: in a form they stay, and the dialog keeps them. */
    if (!writer?.words.edit.peek() || own.props.editor && !own.props.onCommit) return false;
    writer.giveUp();
    return true;
  };

  const atRisk = () => writer?.words.edit.peek() && (own.props.kind === "secret" || writer.unkept.peek());
  let decidingLoss = false;
  claimKeys(ui.ground, ui.life, event => {
    if (event.key !== "Escape" || composing(event)) return false;
    const active = ui.ground.win.peek().document.activeElement;
    if (!active || !wrapBox.current?.contains(active) || atRisk() && ground !== wrapBox.current) return false;
    return draftKey(event) || revertToStored();
  });

  /** The button at this place whose press decides about the field: one of its own, or one beside it in its slip, such as "Use default". */
  const deciding = (target: EventTarget | null): Element | null => {
    const button = (target as Element | null)?.closest("button:not([aria-disabled])");
    return button?.closest(wrapBox.current?.contains(button) ? DECIDES : "[data-decides]") ? button : null;
  };
  const beside = (target: EventTarget | null) => wrapBox.current?.contains(target as Node | null) ? null : deciding(target);
  const onFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null, control = event.target as Element;
    if (control.ownerDocument.hidden || control === control.ownerDocument.activeElement) {
      if (composes) composes = "cut";
      writer?.putAway();
      return;
    }
    if (ui.life.ended || decidingLoss || next && (wrapBox.current?.contains(next) || deciding(next))) return;
    if (revealed.peek()) revealed.value = false;
    gate.leave();
    did = event;
    whole();
    writer?.ask(false, event);
  };

  let ground: HTMLElement | null = null, shown: Writer | null = null;
  ui.drawn(() => {
    shownText.value = drawnText;
    if (writer && writer !== shown) untoast(ui.host, about(writer));
    shown = writer;
    if (ground || !wrapBox.current) return;
    ground = wrapBox.current.closest<HTMLElement>(".orbit-layer") ?? wrapBox.current;
    if (ground !== wrapBox.current) holdClose(ui.ground, ui.life, ground, go => {
      if (!writer?.words.edit.peek() || !ground) return false;
      if (decidingLoss) return true;
      const changed = writer.words.edit.peek(), current = writer;
      if (own.props.keep?.receipt?.state.peek() === "waiting") {
        void own.props.keep.receipt.wait().then(() => {
          if (!ui.life.ended && writer === current && current.words.edit.peek() === changed) go();
        });
        return true;
      }
      if (!atRisk()) return false;
      decidingLoss = true;
      const question = askBeforeLoss(ui.ground, ground, own.props.kind === "secret", () => {
        if (writer !== current || current.words.edit.peek() !== changed) return;
        current.giveUp();
        go();
      });
      if (question) question.life.own(() => { decidingLoss = false; });
      else decidingLoss = false;
      return true;
    });
    const doc = ground.ownerDocument;
    ui.life.on(doc, "visibilitychange", () => { if (doc.hidden) writer?.putAway(); });
    ui.life.on(doc.defaultView!, "pagehide", () => writer?.putAway(), { capture: true });
    let pressed: Element | null = null;
    const down = (target: EventTarget | null) => { pressed = deciding(target); if (pressed) writer?.press(own); else writer?.release(own); };
    const up = (event: Event) => { if (pressed && deciding(event.target) !== pressed) writer?.release(own); pressed = null; };
    ui.life.on(ground, "pointerdown", event => { down(event.target); }, { capture: true });
    ui.life.on(ground, "keydown", event => { if (event.key === " ") down(event.target); }, { capture: true });
    for (const type of ["pointerup", "pointercancel"] as const) ui.life.on(ground.ownerDocument, type, up, { capture: true });
    ui.life.on(ground.ownerDocument, "keyup", event => { if (event.key === " ") up(event); }, { capture: true });
    ui.life.on(ground, "click", event => { if (beside(event.target)) writer?.giveUp(); }, { capture: true });
    ui.life.on(ground, "focusout", event => { if (beside(event.target)) onFocusOut(event); });
  });

  const stepNumber = (delta: number, event: Event) => {
    const { min, max, step, locked } = ui.props.peek();
    if (locked) return;
    const base = Number(currentText());
    const current = Number.isFinite(base) ? base : (min ?? 0);
    const next = clamp(current + delta * (step || 1), min ?? -Infinity, max ?? Infinity);
    type(formatStep(next, step || 1), event);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (composing(event)) return;
    const { kind, locked, onDraftKey } = ui.props.peek();
    if (!writer && onDraftKey) {
      if (draftKey(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (event.key === "Escape") {
      if (revertToStored()) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (locked) return;
    if (event.key === "Enter" && (!multiline(kind) || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      did = event;
      composes = null;
      gate.press();
      writer?.ask(true, event);
      return;
    }
    if ((kind === "number" || kind === "slider") && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      stepNumber((event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 10 : 1), event);
    }
  };

  const copyCode = () => {
    const text = currentText();
    const win = ui.ground.win.peek();
    const done = () => toast(ui.ground, { text: ui.words("copied") });
    const fallback = () => {
      areaRef.current?.select();
      toast(ui.ground, { text: fill(ui.words("copyFallback"), { key: keysOn(modOf(ui.host) === "⌘", "Mod+C") }) });
    };
    if (win.navigator.clipboard?.writeText) {
      void win.navigator.clipboard.writeText(text).then(done, fallback);
    } else {
      fallback();
    }
  };

  return props => {
    const { label, value, kind, place, note: hint, placeholder, problem, locked, icon, unit, unitOne, min, max, step, steps, clearable, keychain, scope, onReset, onSlide, changed, first, editor } = props;
    const raw = writer ? writer.words.value : value.value, refusal = writer?.failure.value;
    const warning = kind === "secret" ? ui.words("forgets") : writer?.restored.value ? ui.words("restored") : undefined;
    const note: Words | undefined = hint && warning ? [hint[0] + " " + warning[0], hint[1] + " " + warning[1]] : warning ?? hint;
    const local = gate.shown(localCheck(raw));
    const err = writer?.unkept.value ? ui.words("noRoom") : local ?? problem ?? (refusal ? saysOf(refusal.error) ?? ui.words("saveFailed") : writer?.silent.value && writer.words.edit.value ? ui.words("noAnswer") : undefined);
    const shownNote = (place === "dialog" || place === "settings") && err ? undefined : note;
    const back = () => { wrapBox.current?.ownerDocument.getElementById(ids.control)?.focus(); };
    const shownChanged: ForeignEdit | undefined = changed
      ? { ...changed, keep: () => { writer?.insist(own); changed.keep(); }, take: () => { writer?.giveUp(); changed.take(); } }
      : writer?.words.overtaken.value
        ? { who: props.changedBy, value: kind === "secret" ? "••••••" : writer.words.stored.value, keep: () => { writer?.insist(own); back(); }, take: () => { writer?.giveUp(); back(); } }
        : undefined;
    const described = describedOf(ids, { note: shownNote, locked, problem: err });
    drawnText = { text: raw, locked: Boolean(locked), described, wrong: Boolean(err) };
    const isNum = kind === "number" || kind === "slider";
    const isMono = kind === "literal" || kind === "url" || kind === "path" || kind === "secret";
    const isSecret = kind === "secret";
    const inputType = isSecret ? (revealed.value ? "text" : "password") : kind === "url" ? "url" : "text";
    const inputMode = isNum ? (decimalsOf(step) > 0 ? "decimal" : "numeric") : kind === "url" ? "url" : undefined;
    const parsed = Number(raw);
    const unitText = unit ? ui.say(unitOne && parsed === 1 ? unitOne : unit) : "";
    const sliderMin = min ?? 0, sliderMax = max ?? 100;
    const sliderVal = Number.isFinite(parsed) ? clamp(parsed, sliderMin, sliderMax) : sliderMin;
    const sliderText = unitText ? sliderVal + " " + unitText : String(sliderVal);

    const stepper = (sign: string, delta: 1 | -1, words: "less" | "more") => createElement("button", {
      ...ui.at("step"), type: "button", tabIndex: -1, "aria-controls": ids.control,
      disabled: delta < 0 ? min !== undefined && parsed <= min : max !== undefined && parsed >= max,
      onClick: (event: Event) => { stepNumber(delta, event); },
    }, createElement(Icon, { name: sign }), createElement("span", { class: "orbit", "data-unseen": "" }, ui.say(fill(ui.words(words), { step }))));
    const warningLine = warning && place === "slip" && createElement("p", { ...ui.at("notice"), id: ids.note, role: "status" }, ui.say(warning));
    const keychainLine = isSecret && keychain && place !== "cell" && createElement("p", ui.at("keychain"),
      createElement(Icon, { name: "key-round" }),
      createElement("span", { class: "orbit" }, ui.say(keychain)));
    const wrap = kind !== "code" || wrapped.value;
    const inputEl = editor ? editor(typing) : multiline(kind)
      ? createElement("div", ui.at("code-wrap", { wrap }),
        kind === "code" && createElement("div", ui.at("code-bar"),
          createElement(UnfoldingAction, {
            icon: "wrap-text",
            label: ui.words(wrapped.value ? "nowrap" : "wrap"),
            toward: "start",
            onPress: () => { wrapped.value = !wrapped.peek(); },
          }),
          createElement(UnfoldingAction, {
            icon: "copy",
            label: ui.words("copy"),
            toward: "start",
            onPress: copyCode,
          })),
        createElement("textarea", {
          ...ui.at("area"),
          ref: areaRef,
          id: ids.control,
          rows: 4,
          wrap: wrap ? "soft" : "off",
          value: raw,
          readOnly: Boolean(locked),
          spellcheck: false,
          autocomplete: "off",
          placeholder: placeholder && ui.say(placeholder),
          "aria-labelledby": ids.label,
          "aria-describedby": described,
          "aria-invalid": err ? true : undefined,
          "aria-errormessage": err ? ids.problem : undefined,
          "aria-readonly": locked ? true : undefined,
          "data-first": first ? "" : undefined,
          onInput: (event: InputEvent) => {
            if (locked) return;
            type((event.currentTarget as HTMLTextAreaElement).value, event, event.isComposing);
          },
          onKeyDown,
        }))
      : createElement("div", ui.at("row", { kind, mono: isMono, numeric: isNum, steps: kind === "number" && steps, wrong: Boolean(err) }),
        icon && createElement("span", ui.at("lead"), createElement(Icon, { name: icon })),
        kind === "number" && steps && !locked && stepper("minus", -1, "less"),
        kind === "slider" && createElement("div", ui.at("range-wrap"),
          createElement("span", { class: "orbit", id: ui.id("slider-name"), "data-unseen": "" }, ui.say(fill(ui.words("slider"), { label }))),
          createElement("input", {
            ...ui.at("range"),
            type: "range",
            min: sliderMin,
            max: sliderMax,
            step: step || 1,
            value: sliderVal,
            disabled: Boolean(locked),
            "aria-labelledby": ui.id("slider-name"),
            "aria-valuetext": sliderText,
            onInput: (event: InputEvent) => {
              if (locked) return;
              const { value } = event.currentTarget as HTMLInputElement;
              type(value, event);
              onSlide?.(value);
            },
            onChange: (event: Event) => {
              if (locked) return;
              type((event.currentTarget as HTMLInputElement).value, event);
              writer?.ask(false, event);
            },
          })),
        createElement("input", {
          ...ui.at("input"),
          ref: inputRef,
          id: ids.control,
          type: inputType,
          inputMode,
          value: raw,
          readOnly: Boolean(locked),
          spellcheck: false,
          autocomplete: isSecret ? "new-password" : "off",
          placeholder: placeholder && ui.say(placeholder),
          "aria-labelledby": ids.label,
          "aria-describedby": described,
          "aria-invalid": err ? true : undefined,
          "aria-errormessage": err ? ids.problem : undefined,
          "aria-readonly": locked ? true : undefined,
          "data-first": first ? "" : undefined,
          onInput: (event: InputEvent) => {
            if (locked) return;
            type((event.currentTarget as HTMLInputElement).value, event, event.isComposing);
          },
          onKeyDown,
        }),
        unit && createElement("span", { ...ui.at("unit"), onClick: () => { inputRef.current?.focus(); } }, unitText),
        kind === "number" && steps && !locked && stepper("plus", 1, "more"),
        clearable && !locked && raw.length > 0 && createElement("span", ui.at("clear"), createElement(UnfoldingAction, {
          icon: "x",
          label: ui.words("clear"),
          words: "icon",
          toward: "start",
          onPress: ({ event }) => {
            type("", event);
            writer?.release(own);
            writer?.ask(false, event);
            inputRef.current?.focus();
          },
        })),
        isSecret && !locked && createElement(UnfoldingAction, {
          icon: revealed.value ? "eye-off" : "eye",
          label: ui.words(revealed.value ? "hide" : "reveal"),
          words: "icon",
          toward: "start",
          onPress: () => {
            revealed.value = !revealed.peek();
            inputRef.current?.focus();
          },
        }));

    return createElement("div", {
      ...ui.at(undefined, { kind }),
      ref: wrapBox,
      onFocusIn: () => { gate.focus(); },
      onFocusOut,
      onCompositionStart: () => { composes = "now"; writer?.compose(own); },
      onCompositionEnd: () => { if (composes === "now") whole(); },
    },
    createElement(Field, {
      label, place, note: shownNote, problem: err, locked, scope, changed: shownChanged,
      onReset: onReset && (() => {
        writer?.giveUp();
        const work = onReset();
        back();
        return work;
      }),
      framed: !multiline(kind) && kind !== "slider" && !steps,
      invalid: Boolean(err),
      controlId: ids.control,
      labelId: ids.label,
      noteId: ids.note,
      lockedId: ids.locked,
      problemId: ids.problem,
      below: warningLine || keychainLine ? [warningLine, keychainLine] : undefined,
    },
    inputEl));
  };
});

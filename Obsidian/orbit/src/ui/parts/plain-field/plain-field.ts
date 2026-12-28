import { createElement, createRef } from "preact";
import { component, state } from "../../component.ts";
import { describedOf, Field, fieldIds, type ForeignEdit } from "../../field/field.ts";
import { Icon } from "../../icon.ts";
import { claimKeys, composing } from "../../layers.ts";
import type { End } from "../../life.ts";
import { clamp } from "../../place.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
import { toast } from "../toast/toast.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export type PlainKind = "words" | "literal" | "url" | "path" | "secret" | "number" | "slider" | "code";

const decimalsOf = (step: number) => {
  const parts = String(step).split(".");
  return parts[1]?.length ?? 0;
};

const formatStep = (value: number, step: number) => {
  const d = decimalsOf(step);
  return d > 0 ? Number(value.toFixed(d)).toString() : String(Math.round(value));
};

export const PlainField = component({
  id: "plain-field",
  name: ["纯文本输入", "Plain field"],
  purpose: ["输入数字、滑块、路径、网址、正则、密钥或代码片段等机器值；人类正文用富文本输入。", "Structured input for machine literals — numbers, sliders, paths, URLs, regexes, masked secrets, or raw code — never human prose."],
  props: {
    label: s.words(),
    value: s.bound(s.text()),
    kind: s.preset(s.choice("words", "literal", "url", "path", "secret", "number", "slider", "code"), "literal"),
    place: s.preset(s.choice("dialog", "settings", "cell"), "dialog"),
    note: s.optional(s.words()),
    placeholder: s.optional(s.words()),
    problem: s.optional(s.words()),
    validate: s.optional(s.own<(value: string) => Words | undefined>()),
    onCommit: s.optional(s.act<[value: string]>()),
    debounceMs: s.preset(s.number({ min: 0 }), 0),
    locked: s.optional(s.words()),
    icon: s.optional(s.icon()),
    unit: s.optional(s.words()),
    min: s.optional(s.number()),
    max: s.optional(s.number()),
    step: s.preset(s.number({ min: 0 }), 1),
    clearable: s.preset(s.flag(), false),
    keychain: s.optional(s.words()),
    scope: s.optional(s.choice("team", "person", "device")),
    onReset: s.optional(s.act()),
    changed: s.optional(s.own<ForeignEdit>()),
    first: s.preset(s.flag(), false),
  },
  words: {
    clear: ["清除", "Clear"],
    reveal: ["临时显示密钥", "Reveal secret"],
    hide: ["隐藏密钥", "Hide secret"],
    wrap: ["自动换行", "Wrap lines"],
    nowrap: ["不换行", "No line wrap"],
    copy: ["复制", "Copy"],
    copied: ["已复制", "Copied"],
    slider: ["{label}滑块", "{label} slider"],
    notNumber: ["请输入有效数字。", "Enter a valid number."],
    tooSmall: ["不能小于 {min}。", "Must be at least {min}."],
    tooLarge: ["不能大于 {max}。", "Must be at most {max}."],
  },
  role: "textbox",
  keys: [
    { press: "Enter", does: ["确认输入并保存", "Commits the value"] },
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
    changed: ["编辑期间收到他人改动", "Foreign edit while typing"],
    settings: ["设置行布局", "Settings row alignment"],
    cell: ["表格单元格紧凑布局", "Compact table cell alignment"],
  },
}, ui => {
  const ids = fieldIds(ui);
  const inputRef = createRef<HTMLInputElement>();
  const areaRef = createRef<HTMLTextAreaElement>();
  const wrapBox = createRef<HTMLDivElement>();
  const revealed = state(false);
  const wrapped = state(true);
  let beforeFocus: string | null = null;
  let timer: End | null = null;
  const cancelTimer = () => { timer?.(); timer = null; };
  let unclaim: End | null = null;
  const releaseKeys = () => { unclaim?.(); unclaim = null; };
  ui.life.own(() => { cancelTimer(); releaseKeys(); });

  const check = (raw: string): Words | undefined => {
    const { kind, min, max, validate, problem } = ui.props.peek();
    if (problem) return problem;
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

  const commitNow = (raw: string) => {
    cancelTimer();
    const { locked, onCommit } = ui.props.peek();
    if (locked || !onCommit || check(raw)) return;
    beforeFocus = raw;
    onCommit(raw);
  };

  const scheduleCommit = (raw: string) => {
    const { debounceMs, onCommit, locked } = ui.props.peek();
    if (locked || !onCommit || debounceMs <= 0) return;
    cancelTimer();
    if (check(raw)) return;
    timer = ui.life.after(debounceMs, () => {
      timer = null;
      if (!check(ui.props.peek().value.peek())) onCommit(ui.props.peek().value.peek());
    });
  };

  const stepNumber = (delta: number) => {
    const { value, min, max, step, locked } = ui.props.peek();
    if (locked) return;
    const base = Number(value.peek());
    const current = Number.isFinite(base) ? base : (min ?? 0);
    const next = clamp(current + delta * (step || 1), min ?? -Infinity, max ?? Infinity);
    const formatted = formatStep(next, step || 1);
    value.value = formatted;
    scheduleCommit(formatted);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (composing(event)) return;
    const { kind, value, locked } = ui.props.peek();
    if (event.key === "Escape") {
      if (beforeFocus !== null && value.peek() !== beforeFocus) {
        event.preventDefault();
        event.stopPropagation();
        cancelTimer();
        value.value = beforeFocus;
      }
      return;
    }
    if (locked) return;
    if (event.key === "Enter" && kind !== "code") {
      event.preventDefault();
      commitNow(value.peek());
      return;
    }
    if ((kind === "number" || kind === "slider") && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      stepNumber((event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 10 : 1));
    }
  };

  const copyCode = () => {
    const text = ui.props.peek().value.peek();
    const win = ui.ground.win.peek();
    const done = () => toast(ui.ground, { text: ui.words("copied") });
    if (win.navigator.clipboard?.writeText) {
      void win.navigator.clipboard.writeText(text).then(done, () => {
        areaRef.current?.select();
        done();
      });
    } else {
      areaRef.current?.select();
      done();
    }
  };

  const onFocusIn = () => {
    if (beforeFocus === null) beforeFocus = ui.props.peek().value.peek();
    unclaim ??= claimKeys(ui.ground, ui.life, event => {
      if (event.key !== "Escape" || composing(event)) return false;
      const { value } = ui.props.peek();
      if (beforeFocus !== null && value.peek() !== beforeFocus) {
        cancelTimer();
        value.value = beforeFocus;
        return true;
      }
      return false;
    });
  };

  const onFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null;
    if (next && wrapBox.current?.contains(next)) return;
    releaseKeys();
    if (revealed.peek()) revealed.value = false;
    const current = ui.props.peek().value.peek();
    if (beforeFocus !== null && current !== beforeFocus) commitNow(current);
    beforeFocus = null;
  };

  return props => {
    const { label, value, kind, place, note, placeholder, locked, icon, unit, min, max, step, clearable, keychain, scope, onReset, changed, first } = props;
    const raw = value.value;
    const err = check(raw);
    const described = describedOf(ids, { note, locked, problem: err });
    const isNum = kind === "number" || kind === "slider";
    const isMono = kind === "literal" || kind === "url" || kind === "path" || kind === "secret" || kind === "code";
    const isSecret = kind === "secret";
    const inputType = isSecret ? (revealed.value ? "text" : "password") : kind === "url" ? "url" : "text";
    const inputMode = isNum ? (decimalsOf(step) > 0 ? "decimal" : "numeric") : kind === "url" ? "url" : undefined;
    const unitText = unit ? ui.say(unit) : "";
    const parsed = Number(raw);
    const sliderMin = min ?? 0, sliderMax = max ?? 100;
    const sliderVal = Number.isFinite(parsed) ? clamp(parsed, sliderMin, sliderMax) : sliderMin;
    const sliderText = unitText ? sliderVal + " " + unitText : String(sliderVal);

    const inputEl = kind === "code"
      ? createElement("div", ui.at("code-wrap", { wrap: wrapped.value }),
        createElement("div", ui.at("code-bar"),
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
          wrap: wrapped.value ? "soft" : "off",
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
            const next = (event.currentTarget as HTMLTextAreaElement).value;
            value.value = next;
            scheduleCommit(next);
          },
          onKeyDown,
        }))
      : createElement("div", ui.at("row", { kind, mono: isMono, numeric: isNum }),
        icon && createElement("span", ui.at("lead"), createElement(Icon, { name: icon })),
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
              const next = (event.currentTarget as HTMLInputElement).value;
              value.value = next;
              scheduleCommit(next);
            },
            onChange: (event: Event) => {
              if (locked) return;
              commitNow((event.currentTarget as HTMLInputElement).value);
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
            const next = (event.currentTarget as HTMLInputElement).value;
            value.value = next;
            scheduleCommit(next);
          },
          onKeyDown,
        }),
        unit && createElement("span", ui.at("unit"), unitText),
        clearable && !locked && raw.length > 0 && createElement(UnfoldingAction, {
          icon: "x",
          label: ui.words("clear"),
          words: "icon",
          toward: "start",
          onPress: () => {
            value.value = "";
            commitNow("");
            inputRef.current?.focus();
          },
        }),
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
      onFocusIn,
      onFocusOut,
    },
    createElement(Field, {
      label, place, note, problem: err, locked, scope, onReset, changed,
      framed: kind !== "code" && kind !== "slider",
      invalid: Boolean(err),
      controlId: ids.control,
      labelId: ids.label,
      noteId: ids.note,
      lockedId: ids.locked,
      problemId: ids.problem,
      below: isSecret && keychain && place !== "cell"
        ? createElement("p", ui.at("keychain"),
          createElement(Icon, { name: "key-round" }),
          createElement("span", { class: "orbit" }, ui.say(keychain)))
        : undefined,
    },
    inputEl));
  };
});

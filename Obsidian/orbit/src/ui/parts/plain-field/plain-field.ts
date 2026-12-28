import { createElement, createRef } from "preact";
import { component, state } from "../../component.ts";
import { Draft, isDraftField, type Keep } from "../../draft.ts";
import { describedOf, Field, fieldIds, type ForeignEdit } from "../../field/field.ts";
import { Icon } from "../../icon.ts";
import { claimKeys, composing } from "../../layers.ts";
import type { End } from "../../life.ts";
import { clamp } from "../../place.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
import { toast } from "../toast/toast.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

const NO_ANSWER_MS = 10_000;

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
    place: s.preset(s.choice("dialog", "settings", "cell", "slip"), "dialog"),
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
    /** Who wrote what is stored now, named when it stands against what is typed. */
    changedBy: s.optional(s.words()),
    /** Where words wait that were typed and not saved, when the field has gone. Without it they go with the field. */
    keep: s.optional(s.own<Keep>()),
    /** What was taken goes elsewhere, such as into a list, and the field is empty again. */
    clears: s.preset(s.flag(), false),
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
    copyFallback: ["已选中文本，请按 Cmd/Ctrl+C 复制", "Selected; press Cmd/Ctrl+C to copy"],
    saveFailed: ["未能保存更改，请重试。", "Could not save; try again."],
    noAnswer: ["保存一直没有回应。输入的内容尚未存下，仍留在这里。", "The save has not answered. What you typed is not stored yet; it stays here."],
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
    slip: ["浮卡里，纠错写在字段下面", "In a slip, with what is wrong below it"],
  },
}, ui => {
  const ids = fieldIds(ui);
  const inputRef = createRef<HTMLInputElement>();
  const areaRef = createRef<HTMLTextAreaElement>();
  const wrapBox = createRef<HTMLDivElement>();
  const revealed = state(false);
  const wrapped = state(true);
  const initial = ui.props.peek();
  const waiting: Keep = initial.keep ?? { read: () => null, write: () => true };
  let boundRef = initial.value;
  let draft = new Draft("plain", { value: initial.value.peek() }, waiting, ui.host.clock);
  const field = () => draft.fields.value;
  let syncing = false;
  let ended = false;
  /** He has asked to store while a save was on its way. */
  let again = false;
  /** He has given up his words while a save was on its way: what is stored counts then, whatever the answer. */
  let given = false;
  const unanswered = state(false);
  let timer: End | null = null;
  const cancelTimer = () => { timer?.(); timer = null; };


  const externalDraft = () => { const p = ui.props.peek(); return !p.onCommit && isDraftField(p.value); };
  const syncBound = (next: string) => {
    const bound = ui.props.peek().value;
    if (bound.peek() === next) return;
    syncing = true;
    try { bound.value = next; } finally { syncing = false; }
  };

  ui.life.effect(() => {
    const bound = ui.props.value.value;
    const incoming = bound.value;
    if (syncing) return;
    if (bound !== boundRef) {
      boundRef = bound;
      again = given = unanswered.value = false;
      draft = new Draft("plain", { value: incoming }, waiting, ui.host.clock);
      return;
    }
    /** Where every letter is stored at once, what the member reads back when the owner draws again are his own words and no news. */
    const own = !ui.props.peek().onCommit && incoming === field().peek();
    if (!externalDraft() && !own) draft.follow({ value: incoming });
    if (given) field().yield();
  });

  const localCheck = (raw: string): Words | undefined => {
    const { kind, min, max, validate } = ui.props.peek();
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

  const currentText = () => externalDraft() ? ui.props.peek().value.peek() : field().peek();
  const hasConflict = () => Boolean(ui.props.peek().changed) || (!externalDraft() && field().overtaken.peek());
  const hasPendingEdit = () => externalDraft() ? false : field().edit.peek() !== null;

  const writeText = (next: string) => {
    const { onCommit } = ui.props.peek();
    if (externalDraft()) {
      ui.props.peek().value.value = next;
      return;
    }
    draft.failure.value = null;
    given = false;
    field().value = next;
    if (onCommit) {
      scheduleCommit(next);
    } else if (!localCheck(next) && !hasConflict()) {
      syncBound(next);
    }
  };

  const giveUp = () => {
    cancelTimer();
    if (externalDraft()) return;
    again = false;
    given = draft.busy.peek();
    draft.failure.value = null;
    field().yield();
  };

  const revertToStored = (): boolean => {
    if (externalDraft()) return false;
    if (field().edit.peek() === null) return false;
    cancelTimer();
    draft.failure.value = null;
    field().yield();
    if (!ui.props.peek().onCommit) syncBound(field().stored.peek());
    return true;
  };

  const commitNow = (explicit = false) => {
    cancelTimer();
    const { locked, onCommit, problem } = ui.props.peek();
    if (locked || externalDraft()) return;
    const f = field();
    const raw = f.peek();
    if (localCheck(raw) || hasConflict()) return;
    if (!onCommit) {
      if (f.edit.peek() !== null) {
        syncBound(raw);
        f.leave();
        f.arrive(true);
      }
      return;
    }
    const saving = draft, busy = saving.busy.peek();
    if (given || !explicit && !busy && raw === f.stored.peek() && !problem && !draft.failure.peek()) return;
    if (busy) { again = true; return; }
    const boundBefore = ui.props.peek().value.peek();
    let isAsync = false;
    let syncOk = false;
    const run = saving.save(async () => {
      const res = onCommit(raw);
      if (res && typeof (res as PromiseLike<unknown>).then === "function") {
        isAsync = true;
        await res;
      } else {
        syncOk = true;
      }
    });
    if (syncOk && !isAsync && !ui.props.peek().clears && ui.props.peek().value.peek() === boundBefore && !ui.props.peek().problem) {
      syncBound(raw);
    }
    const waits = isAsync ? ui.life.after(NO_ANSWER_MS, () => { if (draft === saving) unanswered.value = true; }) : null;
    void run.then(outcome => {
      waits?.();
      if (draft !== saving) return;
      unanswered.value = false;
      const taken = outcome === "stored" || outcome === "stored, but newer input waits";
      if (!ended && ui.props.peek().clears) {
        if (outcome === "stored") draft.follow({ value: "" });
      } else if (!ended && taken && isAsync && ui.props.peek().value.peek() === boundBefore && !ui.props.peek().problem) syncBound(raw);
      if (given) return giveUp();
      const newer = again && f.peek() !== raw;
      again = false;
      if (newer) commitNow(false);
    });
  };

  const scheduleCommit = (raw: string) => {
    const { debounceMs, onCommit, locked } = ui.props.peek();
    if (locked || !onCommit || debounceMs <= 0) return;
    cancelTimer();
    if (localCheck(raw) || hasConflict()) return;
    timer = ui.life.after(debounceMs, () => {
      timer = null;
      commitNow(false);
    });
  };

  claimKeys(ui.ground, ui.life, event => {
    if (event.key !== "Escape" || composing(event)) return false;
    const active = ui.ground.win.peek().document.activeElement;
    if (!active || !wrapBox.current?.contains(active)) return false;
    return revertToStored();
  });

  let slip: HTMLElement | null = null;
  /** A button beside the field in its slip, whose press decides about this field, such as "Use default". */
  const decides = (target: EventTarget | null) => Boolean((target as Element | null)?.closest("button")?.closest("[data-decides]"));

  ui.life.own(() => {
    const active = slip?.ownerDocument.activeElement ?? null;
    const waits = timer !== null || slip?.contains(active) && decides(active);
    cancelTimer();
    if (!ended && waits && !externalDraft() && field().edit.peek() !== null && ui.props.peek().onCommit && !hasConflict()) {
      commitNow(false);
    }
    draft.flush();
    ended = true;
  });

  const stepNumber = (delta: number) => {
    const { min, max, step, locked } = ui.props.peek();
    if (locked) return;
    const base = Number(currentText());
    const current = Number.isFinite(base) ? base : (min ?? 0);
    const next = clamp(current + delta * (step || 1), min ?? -Infinity, max ?? Infinity);
    writeText(formatStep(next, step || 1));
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (composing(event)) return;
    const { kind, locked } = ui.props.peek();
    if (event.key === "Escape") {
      if (revertToStored()) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (locked) return;
    if (event.key === "Enter" && kind !== "code") {
      event.preventDefault();
      commitNow(true);
      return;
    }
    if ((kind === "number" || kind === "slider") && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      stepNumber((event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 10 : 1));
    }
  };

  const copyCode = () => {
    const text = currentText();
    const win = ui.ground.win.peek();
    const done = () => toast(ui.ground, { text: ui.words("copied") });
    const fallback = () => {
      areaRef.current?.select();
      toast(ui.ground, { text: ui.words("copyFallback") });
    };
    if (win.navigator.clipboard?.writeText) {
      void win.navigator.clipboard.writeText(text).then(done, fallback);
    } else {
      fallback();
    }
  };

  const onFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null;
    if (next && (wrapBox.current?.contains(next) || slip?.contains(next) && decides(next))) return;
    if (revealed.peek()) revealed.value = false;
    if (hasPendingEdit() && !hasConflict()) commitNow(false);
  };

  ui.drawn(() => {
    if (slip) return;
    slip = wrapBox.current?.closest<HTMLElement>(".orbit-layer") ?? null;
    if (!slip) return;
    ui.life.on(slip, "click", event => { if (decides(event.target) && !(event.target as Element).closest("[aria-disabled]")) giveUp(); }, { capture: true });
    ui.life.on(slip, "focusout", event => { if (decides(event.target)) onFocusOut(event); });
  });

  return props => {
    const { label, value, kind, place, note, placeholder, problem, locked, icon, unit, min, max, step, clearable, keychain, scope, onReset, changed, first } = props;
    const ext = !props.onCommit && isDraftField(value);
    const f = field();
    const raw = ext ? value.value : f.value;
    const localErr = localCheck(raw);
    const err = localErr ?? problem ?? (!ext && draft.failure.value ? ui.words("saveFailed") : !ext && unanswered.value && raw !== f.stored.value ? ui.words("noAnswer") : undefined);
    const shownChanged: ForeignEdit | undefined = changed
      ? {
        ...changed,
        keep: () => {
          if (!ext) f.insist();
          changed.keep();
        },
        take: () => {
          giveUp();
          changed.take();
        },
      }
      : (!ext && f.overtaken.value
        ? {
          who: props.changedBy,
          value: kind === "secret" ? "••••••" : f.stored.value,
          keep: () => {
            f.insist();
            if (!props.onCommit && !localCheck(f.peek())) syncBound(f.peek());
            (kind === "code" ? areaRef.current : inputRef.current)?.focus();
          },
          take: () => {
            giveUp();
            if (!props.onCommit) syncBound(f.stored.peek());
            (kind === "code" ? areaRef.current : inputRef.current)?.focus();
          },
        }
        : undefined);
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
            writeText((event.currentTarget as HTMLTextAreaElement).value);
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
              writeText((event.currentTarget as HTMLInputElement).value);
            },
            onChange: (event: Event) => {
              if (locked) return;
              writeText((event.currentTarget as HTMLInputElement).value);
              commitNow(true);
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
            writeText((event.currentTarget as HTMLInputElement).value);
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
            writeText("");
            commitNow(true);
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
      onFocusOut,
    },
    createElement(Field, {
      label, place, note, problem: err, locked, scope, changed: shownChanged,
      onReset: onReset && (() => {
        giveUp();
        const work = onReset();
        (kind === "code" ? areaRef.current : inputRef.current)?.focus();
        return work;
      }),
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

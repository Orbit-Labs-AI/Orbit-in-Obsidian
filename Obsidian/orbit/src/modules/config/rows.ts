import type {
  As,
  Json,
  Line,
  LineWord,
  Name,
  Press,
  Setting,
  SettingExplain,
  SettingsPartItem,
  SettingsStay,
} from "../../contracts/config.ts";
import {
  Checkbox,
  EditableWord,
  PlainField,
  Segmented,
  SettingIntro,
  SettingItemRow,
  SettingListEditor,
  SettingRow,
  SettingTodoRow,
  Toolbar,
  UnfoldingAction,
  component,
  h,
  mount,
  s,
  sentence,
  state,
  toast,
  type Child,
  type From,
  type Host,
  type Option,
  type Place,
  type PlainKind,
  type SlipAction,
  type Words,
} from "../../ui/index.ts";
import {
  canReset,
  equalValue,
  foreignEditWords,
  lockWords,
  optionsOf,
  pendingShortValueOf,
  settingKind,
  shortValueOf,
  splitPendingSentence,
  splitSentence,
  targetScopeOf,
  teamSuggestionWords,
  toWords,
  writeScopeOf,
  type SettingEnv,
} from "./sentence.ts";

const DEFAULT_NOTE: Words = ["默认", "Default"];
const RESTART_NOTE: Words = ["重新启动相关模块后生效。", "Counts once this module starts again."];
const RESTART_ACT: Words = ["立即重新启动", "Start again now"];
const TAKE_THEIRS: Words = ["采用对方", "Take theirs"];
const REMOVE_CHOICE: Words = ["移除我的选择", "Remove my choice"];
const SAVE_FAILED: Words = ["未能保存这项设置。", "Could not save this setting."];
const LOADING_PART: Words = ["正在加载…", "Loading…"];
const FAILED_PART: Words = ["这一部分暂时无法显示。", "This section could not be shown right now."];

const runningBaselines = new WeakMap<SettingsStay, Map<string, Json>>();

function baselinesFor(stay: SettingsStay): Map<string, Json> {
  let map = runningBaselines.get(stay);
  if (!map) {
    map = new Map();
    runningBaselines.set(stay, map);
  }
  return map;
}

export function rememberRunningValue(stay: SettingsStay, setting: Setting, value: Json): void {
  if (!setting.restarts) return;
  const map = baselinesFor(stay);
  if (!map.has(setting.id)) map.set(setting.id, value);
}

export function clearRestartPending(stay: SettingsStay, moduleId: string, setting: Setting, value: Json): void {
  const map = baselinesFor(stay);
  for (const key of [...map.keys()]) {
    if (key.startsWith(`${moduleId}.`)) map.delete(key);
  }
  if (setting.restarts) map.set(setting.id, value);
}

export function runningValueOf(stay: SettingsStay, setting: Setting): Json | undefined {
  if (!setting.restarts) return undefined;
  return runningBaselines.get(stay)?.get(setting.id);
}

export function isRestartPending(stay: SettingsStay, setting: Setting, value: Json): boolean {
  const running = runningValueOf(stay, setting);
  if (running === undefined) return false;
  return !equalValue(value, running);
}

export function readExplain(stay: SettingsStay, setting: Setting): SettingExplain {
  if (typeof stay.explain === "function") return stay.explain(setting);
  const value = stay.setting(setting) as Json;
  return {
    value,
    from: equalValue(value, setting.normal) ? "normal" : writeScopeOf(setting, stay.workspace),
    locked: false,
    wrote: null,
  };
}

function textKindOf(setting: Setting): PlainKind {
  const type = setting.type as { readonly multiline?: boolean };
  if (type.multiline) return "code";
  if (setting.id.includes("address") || setting.id.includes("url")) return "url";
  if (setting.id.includes("path") || setting.id.includes("program") || setting.id.includes("folder")) return "path";
  return "literal";
}

function errorWords(error: unknown): Words {
  const says = (error as { readonly says?: Name } | null)?.says;
  if (says?.zh && says?.en) return [says.zh, says.en];
  if (error instanceof Error && error.message) return [error.message, error.message];
  return SAVE_FAILED;
}

export const SettingRowView = component({
  id: "config-setting-row",
  name: ["设置项", "Setting row"],
  purpose: ["将一条声明的设置绘制为完整句子、键值行或勾选项。", "Renders one declared setting as a whole sentence, key-value line, or check."],
  props: {
    setting: s.own<Setting>(),
    as: s.preset(s.choice("sentences", "lines", "checks"), "sentences"),
    stay: s.own<SettingsStay>(),
    mod: s.preset(s.text(), "⌘"),
    onChanged: s.optional(s.act()),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const initialProps = ui.props.peek();
  const initialExp = readExplain(initialProps.stay, initialProps.setting);
  rememberRunningValue(initialProps.stay, initialProps.setting, initialExp.value);
  const current = state<SettingExplain>(initialExp);
  let savedDraft = String(initialExp.value ?? "");
  const draft = state(savedDraft);
  const checked = state(Boolean(initialExp.value));
  const chosen = state(
    settingKind(initialProps.setting) === "flag"
      ? (initialExp.value ? "on" : "off")
      : String(initialExp.value ?? ""),
  );
  const foreign = state<SettingExplain | null>(null);
  const restartTick = state(0);
  let committing = false;

  const syncFromExplain = (exp: SettingExplain, setting: Setting, forceDraft: boolean) => {
    current.value = exp;
    const kind = settingKind(setting);
    if (kind === "flag") {
      checked.value = Boolean(exp.value);
      chosen.value = exp.value ? "on" : "off";
    } else if (kind === "one") {
      chosen.value = String(exp.value ?? "");
    } else if (kind === "whole" || kind === "text") {
      const nextText = String(exp.value ?? "");
      const dirty = draft.peek() !== savedDraft;
      savedDraft = nextText;
      if (forceDraft || !dirty) {
        draft.value = nextText;
      }
    }
  };

  ui.life.own(initialProps.stay.settings([initialProps.setting], () => {
    if (committing) return;
    const { stay, setting } = ui.props.peek();
    const prev = current.peek();
    const latest = readExplain(stay, setting);
    const kind = settingKind(setting);
    const dirty = (kind === "whole" || kind === "text") && draft.peek() !== savedDraft;
    syncFromExplain(latest, setting, false);
    if (latest.locked) {
      foreign.value = null;
    } else if (!equalValue(latest.value, prev.value)) {
      foreign.value = latest;
    } else if (!dirty) {
      foreign.value = null;
    }
  }));

  const commit = async (next: Json, isReset = false): Promise<boolean> => {
    const { stay, setting, onChanged } = ui.props.peek();
    const prev = current.peek();
    const target = targetScopeOf(setting, stay.workspace);
    if (prev.locked || !target.writable) return false;
    rememberRunningValue(stay, setting, prev.value);
    const scope: "team" | "person" | "device" = isReset && prev.from !== "normal"
      ? prev.from
      : target.scope;
    const optimistic: SettingExplain = isReset
      ? (prev.team !== undefined && setting.for !== "team"
          ? { value: prev.team, from: "team", locked: false, wrote: null }
          : { value: setting.normal as Json, from: "normal", locked: false, wrote: null })
      : {
          ...prev,
          value: next,
          from: scope,
        };
    const submittedDraft = String(optimistic.value ?? "");
    syncFromExplain(optimistic, setting, true);
    committing = true;
    try {
      await stay.update(setting.id, isReset ? null : next, scope);
      const authoritative = readExplain(stay, setting);
      const kind = settingKind(setting);
      const typedInFlight = !authoritative.locked && (kind === "whole" || kind === "text") && draft.peek() !== submittedDraft;
      syncFromExplain(authoritative, setting, !typedInFlight);
      if (!typedInFlight) foreign.value = null;
      onChanged?.();
      return true;
    } catch (error) {
      const authoritative = readExplain(stay, setting);
      const kind = settingKind(setting);
      const isTextLike = kind === "whole" || kind === "text";
      const typedInFlight = !isReset && isTextLike && draft.peek() !== submittedDraft;
      const keepDraftOnLock = authoritative.locked && !isReset && isTextLike;
      syncFromExplain(authoritative, setting, !(typedInFlight || keepDraftOnLock));
      if (authoritative.locked) foreign.value = null;
      else if (!equalValue(authoritative.value, prev.value)) foreign.value = authoritative;
      toast(ui.ground, { text: errorWords(error), tone: "crit" });
      onChanged?.();
      return false;
    } finally {
      committing = false;
    }
  };

  return ({ setting, as, stay, mod, onChanged }) => {
    void restartTick.value;
    const exp = current.value;
    const kind = settingKind(setting);
    const target = targetScopeOf(setting, stay.workspace);
    const draftDirty = (kind === "whole" || kind === "text") && draft.value !== savedDraft;
    const baseLocked = lockWords(exp) ?? target.readOnlyReason;
    const locked: Words | undefined = baseLocked && draftDirty
      ? [`${baseLocked[0]}（未保存输入：${draft.value}）`, `${baseLocked[1]} (unsaved draft: ${draft.value})`]
      : baseLocked;
    const resettable = target.writable && canReset(setting, exp);
    const running = runningValueOf(stay, setting);
    const pendingRestart = isRestartPending(stay, setting, exp.value);
    const env: SettingEnv = { workspace: stay.workspace, form: stay.form, carrier: stay.carrier };
    const foreignExplain = locked ? null : foreign.value;
    const foreignWords = foreignExplain ? foreignEditWords(setting, foreignExplain, mod) : undefined;

    if (as === "checks" && kind === "flag") {
      return h(Checkbox, {
        label: toWords(setting.name),
        checked,
        blocked: locked,
        onChange: next => { void commit(next); },
      });
    }

    const about = toWords(setting.what);
    const counts = target.words;
    const teamNote = teamSuggestionWords(setting, exp, mod);
    const note = pendingRestart ? RESTART_NOTE : foreignWords ?? teamNote;
    const moduleId = setting.id.split(".")[0]!;
    const action: SlipAction | undefined = pendingRestart && stay.restart
      ? {
          label: RESTART_ACT,
          icon: "refresh-cw",
          onPress: async () => {
            await stay.restart!(moduleId);
            clearRestartPending(stay, moduleId, setting, current.peek().value);
            restartTick.value += 1;
            onChanged?.();
          },
        }
      : foreignWords && draftDirty
        ? {
            label: TAKE_THEIRS,
            icon: "check",
            onPress: () => {
              draft.value = savedDraft;
              foreign.value = null;
            },
          }
        : undefined;
    const onDefault = resettable ? () => commit(setting.normal as Json, true) : undefined;
    const defaultLabel = exp.team !== undefined && setting.for !== "team" ? REMOVE_CHOICE : undefined;

    const slipBody = (close: () => void): Child => {
      if (kind === "flag" || kind === "one") {
        const opts: readonly Option[] = optionsOf(setting, env).map(option => ({
          id: option.id,
          label: option.label,
          ...(option.isDefault ? { note: DEFAULT_NOTE } : {}),
        }));
        return h(Segmented, {
          label: toWords(setting.name),
          along: "column",
          value: chosen,
          options: opts,
          onPick: id => {
            const next: Json = kind === "flag" ? id === "on" : id;
            const changedValue = !equalValue(next, current.peek().value);
            if (changedValue) void commit(next);
            if (!setting.restarts || !changedValue) close();
          },
        });
      }
      if (kind === "whole") {
        const t = setting.type as {
          readonly min?: number;
          readonly max?: number;
          readonly step?: number;
          readonly unit?: Name;
          readonly json?: { readonly minimum?: number; readonly maximum?: number };
        };
        const min = t.min ?? t.json?.minimum ?? 0;
        const max = t.max ?? t.json?.maximum ?? 100;
        return h(PlainField, {
          label: toWords(setting.name),
          value: draft,
          kind: "slider",
          place: "cell",
          min,
          max,
          step: t.step ?? 1,
          ...(t.unit ? { unit: toWords(t.unit) } : {}),
          first: true,
          onCommit: raw => {
            const parsed = Number(raw);
            if (!Number.isInteger(parsed) || parsed < min || parsed > max) return;
            if (!equalValue(parsed, current.peek().value)) void commit(parsed);
          },
        });
      }
      if (kind === "text") {
        const t = setting.type as {
          readonly max?: number;
          readonly placeholder?: Name;
          readonly json?: { readonly maxLength?: number };
        };
        const maxLen = t.max ?? t.json?.maxLength ?? 2000;
        return h(PlainField, {
          label: toWords(setting.name),
          value: draft,
          kind: textKindOf(setting),
          place: "cell",
          ...(t.placeholder ? { placeholder: toWords(t.placeholder) } : {}),
          first: true,
          onCommit: raw => {
            if (raw.length > maxLen) return;
            if (!equalValue(raw, current.peek().value)) void commit(raw);
          },
        });
      }
      const t = setting.type as { readonly max?: number; readonly json?: { readonly maxItems?: number } };
      const items = Array.isArray(exp.value) ? (exp.value as readonly string[]) : [];
      return h(SettingListEditor, {
        label: toWords(setting.name),
        items,
        max: t.max ?? t.json?.maxItems ?? 100,
        onChange: next => { void commit(next as unknown as Json); },
      });
    };

    const split = pendingRestart
      ? splitPendingSentence(setting, exp.value, running, mod)
      : splitSentence(setting, exp.value, mod);
    const wordValue = as === "lines"
      ? (pendingRestart ? pendingShortValueOf(setting, exp.value, mod) : shortValueOf(setting, exp.value, mod))
      : split.word;
    const wordNode = h(EditableWord, {
      name: toWords(setting.name),
      value: wordValue,
      about,
      counts,
      ...(note ? { note } : {}),
      ...(action ? { action } : {}),
      ...(onDefault ? { onDefault } : {}),
      ...(defaultLabel ? { defaultLabel } : {}),
      ...(locked ? { locked } : {}),
      ...(foreignWords ? { changed: foreignWords } : {}),
      change: { slip: slipBody },
    });

    if (as === "lines") {
      return h(SettingRow, { label: toWords(setting.short ?? setting.name) }, wordNode);
    }
    return sentence(split.template, { word: wordNode });
  };
});

const PartChoiceWord = component({
  id: "config-part-choice",
  name: ["部件选项词", "Part choice word"],
  purpose: ["设置页部件句子里的可改选项词。", "Editable choice word inside a settings page part sentence."],
  props: {
    word: s.own<Extract<LineWord, { readonly choose: readonly unknown[] }>>(),
    stay: s.own<SettingsStay>(),
  },
  words: {},
  role: "button",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const active = state(ui.props.peek().word.now);
  return ({ word, stay }) => {
    if (active.peek() !== word.now) active.value = word.now;
    const currentOpt = word.choose.find(c => c.id === word.now) ?? word.choose[0];
    return h(EditableWord, {
      name: toWords(word.name),
      value: currentOpt ? toWords(currentOpt.words) : [" ", " "],
      change: {
        slip: close => h(Segmented, {
          label: toWords(word.name),
          along: "column",
          value: active,
          options: word.choose.map(c => ({ id: c.id, label: toWords(c.caption) })),
          onPick: id => {
            const picked = word.choose.find(c => c.id === id);
            if (picked && stay.invoke) void stay.invoke(picked.act);
            close();
          },
        }),
      },
    });
  };
});

function renderLineWord(word: LineWord, stay: SettingsStay): Place {
  if ("choose" in word) {
    return h(PartChoiceWord, { word, stay });
  }
  if (word.act) {
    const act = word.act;
    return h(UnfoldingAction, {
      icon: act.icon ?? "chevron-right",
      label: toWords(word.words),
      words: "shown",
      onPress: from => stay.invoke?.(act, from),
    });
  }
  return toWords(word.words);
}

export const PartRowView = component({
  id: "config-part-row",
  name: ["设置页部件", "Settings page part"],
  purpose: ["展示模块提供的结构化设置行，并在加载缓慢或失败时保持页面完整。", "Renders structured lines from a module part while keeping the page intact on delay or failure."],
  props: {
    part: s.own<SettingsPartItem>(),
    stay: s.own<SettingsStay>(),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const lines = state<readonly Line[] | null>(null);
  const slow = state(false);
  const failed = state(false);
  const { part, stay } = ui.props.peek();

  const attach = (fn: NonNullable<SettingsPartItem["code"]>) => {
    try {
      const stop = fn(stay, next => {
        lines.value = next;
        slow.value = false;
      });
      if (stop) ui.life.own(stop);
    } catch (error) {
      failed.value = true;
      ui.ground.report(error);
    }
  };

  if (part.code) {
    attach(part.code);
  } else {
    let alive = true;
    const timer = ui.life.after(300, () => {
      if (alive && lines.value === null && !failed.value) slow.value = true;
    });
    ui.life.own(() => {
      alive = false;
      timer();
    });
    void part.load().then(fn => {
      timer();
      if (!alive) return;
      attach(fn);
    }, error => {
      timer();
      if (!alive) return;
      failed.value = true;
      ui.ground.report(error);
    });
  }

  return ({ stay: currentStay }) => {
    if (failed.value) return h(SettingIntro, { text: FAILED_PART });
    const current = lines.value;
    if (current === null) return slow.value ? h(SettingIntro, { text: LOADING_PART }) : null;
    const acts = current.filter((line): line is Extract<Line, { kind: "act" }> => line.kind === "act");
    const rest = current.filter(line => line.kind !== "act");
    const nodes: Child[] = rest.map(line => {
      if (line.kind === "todo") {
        const act = line.act;
        return h(SettingTodoRow, {
          key: line.id,
          says: toWords(line.says),
          ...(act?.name ? { actionLabel: toWords(act.name), onAction: (from: From) => currentStay.invoke?.(act, from) } : {}),
        });
      }
      if (line.kind === "says") {
        const placeMap: Record<string, Place> = {};
        for (const [k, v] of Object.entries(line.places)) placeMap[k] = renderLineWord(v, currentStay);
        return sentence(toWords(line.says) as unknown as readonly [`${string}`, `${string}`], placeMap as never);
      }
      const actNodes: Child[] = (line.acts ?? []).map((act: Press, index) =>
        h(UnfoldingAction, {
          key: String(index),
          icon: act.icon ?? "chevron-right",
          label: act.name ? toWords(act.name) : ["打开", "Open"],
          toward: "start",
          words: currentStay.form === "phone" ? "slip" : "unfold",
          onPress: from => currentStay.invoke?.(act, from),
        }));
      return h(SettingItemRow, {
        key: line.id,
        ...(line.icon ? { icon: line.icon } : {}),
        name: toWords(line.name),
        ...(line.beside ? { beside: toWords(line.beside) } : {}),
        waits: Boolean(line.waits),
      }, ...actNodes);
    });
    if (acts.length > 0) {
      nodes.push(h(Toolbar, {
        key: "acts",
        label: ["操作", "Actions"],
        words: "shown",
        edge: "start",
        along: "column",
        actions: acts.map(a => ({
          id: a.id,
          icon: a.act.icon ?? "chevron-right",
          label: a.act.name ? toWords(a.act.name) : ["执行", "Run"],
          onPress: from => currentStay.invoke?.(a.act, from),
        })),
      }));
    }
    return nodes;
  };
});

export function drawIntroRow(host: Host, words: Words): (into: unknown) => () => void {
  return into => {
    const mounted = mount(host, into as Element, () => h(SettingIntro, { text: words }));
    return () => mounted.end();
  };
}

export function drawSettingRow(
  host: Host,
  stay: SettingsStay,
  setting: Setting,
  as: As,
  mod = "⌘",
  onChanged?: () => void,
): (into: unknown) => () => void {
  return into => {
    const mounted = mount(host, into as Element, () =>
      h(SettingRowView, { setting, as, stay, mod, ...(onChanged ? { onChanged } : {}) }));
    return () => mounted.end();
  };
}

export function drawPartRow(
  host: Host,
  stay: SettingsStay,
  part: SettingsPartItem,
): (into: unknown) => () => void {
  return into => {
    const mounted = mount(host, into as Element, () => h(PartRowView, { part, stay }));
    return () => mounted.end();
  };
}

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
import { isOpaqueId } from "../../shared/author.ts";
import { SettingField, unsavedWords } from "./field.ts";
import { picturedIn, PicturedChoice, type Offers } from "./pictures.ts";
import {
  Checkbox,
  EditableWord,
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
  menu,
  modOf,
  mount,
  s,
  sentence,
  state,
  toast,
  type Child,
  type From,
  type Ground,
  type Host,
  type Keep,
  type Option,
  type Place,
  type SlipAction,
  type State,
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
  teamPolicy,
  teamSuggestionWords,
  toWords,
  writeScopeOf,
  type SettingEnv,
} from "./sentence.ts";
import { entriesOf, problemOf } from "./value.ts";

const DEFAULT_NOTE: Words = ["默认", "Default"];
const restartNote = ({ zh, en }: Name): Words => [`${zh}${/\w$/.test(zh) ? " " : ""}重新启动后生效。`, `Counts once ${en} starts again.`];
const RESTART_ACT: Words = ["立即重新启动", "Start again now"];
const REMOVE_CHOICE: Words = ["移除我的选择", "Remove my choice"];
const SAVE_FAILED: Words = ["未能保存这项设置，可以再试一次。", "Could not save this setting. You can try again."];
const ACT_FAILED: Words = ["这一步没有完成，可以再试一次。", "That did not work. You can try again."];
const UNDO: Words = ["撤销", "Undo"];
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

/** The person, or the end of what he looked at, has stopped it: that needs no words. */
const QUIET = new Set(["cancelled", "stopped", "over"]);

/** Tells the person in his language why something failed; what was written for developers goes to the log only. */
function tellFailure(ground: Ground, error: unknown, unsaid: Words): void {
  const { says, reason } = (error ?? {}) as { readonly says?: Name; readonly reason?: string };
  if (reason !== undefined && QUIET.has(reason)) return;
  if (!says) ground.report(error);
  toast(ground, { text: says ? toWords(says) : unsaid, tone: "crit" });
}

export async function attempt(ground: Ground, run: () => unknown): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (error) {
    tellFailure(ground, error, ACT_FAILED);
    return false;
  }
}

type Typed = { readonly values: { readonly value?: string } };
/** What is stored in a setting, what was typed into it and isn't saved, and the new entry of a list. */
type Written = { readonly stored: State<string>; readonly typed: State<Typed | null>; readonly entry: State<string> };
const waiting = new WeakMap<SettingsStay, Map<string, Written>>();

/** It outlives the slip and the page, so that a page opened again finds the save that is still on its way. */
function waitingFor(stay: SettingsStay, id: string): Written {
  let all = waiting.get(stay);
  if (!all) waiting.set(stay, all = new Map());
  let one = all.get(id);
  if (!one) all.set(id, one = { stored: state(""), typed: state<Typed | null>(null), entry: state("") });
  return one;
}

export const SettingRowView = component({
  id: "config-setting-row",
  name: ["设置项", "Setting row"],
  purpose: ["将一条声明的设置绘制为完整句子、键值行或勾选项。", "Renders one declared setting as a whole sentence, key-value line, or check."],
  props: {
    setting: s.own<Setting>(),
    as: s.preset(s.choice("sentences", "lines", "checks"), "sentences"),
    stay: s.own<SettingsStay>(),
    mod: s.optional(s.text()),
    /** What starts again when a change needs it, in the words of the features. */
    feature: s.own<Name>(),
    onChanged: s.optional(s.act()),
    onEditing: s.optional(s.own<(open: boolean) => void>()),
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
  const { stored, typed, entry } = waitingFor(initialProps.stay, initialProps.setting.id);
  stored.value = String(initialExp.value ?? "");
  const typing = state(false);
  const keep: Keep = {
    read: () => typed.peek(),
    write: (_, held) => {
      const text = (held as Typed | null)?.values.value;
      typed.value = text === undefined || !text.trim() && problemOf(ui.props.peek().setting, text) ? null : held as Typed;
      return true;
    },
  };
  const checked = state(Boolean(initialExp.value));
  const chosen = state(
    settingKind(initialProps.setting) === "flag"
      ? (initialExp.value ? "on" : "off")
      : String(initialExp.value ?? ""),
  );
  const foreign = state<SettingExplain | null>(null);
  const restartTick = state(0);
  let committing = false;

  const show = (exp: SettingExplain) => {
    current.value = exp;
    checked.value = Boolean(exp.value);
    chosen.value = settingKind(ui.props.peek().setting) === "flag" ? (exp.value ? "on" : "off") : String(exp.value ?? "");
    stored.value = String(exp.value ?? "");
  };

  ui.life.own(initialProps.stay.settings([initialProps.setting], () => {
    if (committing) return;
    const { stay, setting } = ui.props.peek();
    const prev = current.peek();
    const latest = readExplain(stay, setting);
    show(latest);
    if (latest.locked) foreign.value = null;
    else if (!equalValue(latest.value, prev.value)) foreign.value = latest;
  }));

  /** What was typed is said to be refused by its field, which still has it. */
  const commit = async (next: Json, isReset = false, isTyped = false, forTeam?: boolean): Promise<boolean> => {
    const { stay, setting, onChanged } = ui.props.peek();
    const prev = current.peek();
    const target = targetScopeOf(setting, stay.workspace);
    const policy = teamPolicy(setting, stay.workspace, prev);
    if (!target.writable || (prev.locked || forTeam !== undefined) && !policy) return false;
    if (forTeam === undefined && !isReset && equalValue(next, prev.value)) return true;
    rememberRunningValue(stay, setting, prev.value);
    const lock = forTeam ?? (policy?.locked ? true : undefined);
    const scope: "team" | "person" | "device" = lock !== undefined ? "team" : isReset && prev.reset
      ? prev.reset.for
      : isReset && prev.from !== "normal"
        ? prev.from
        : target.scope;
    const kind = settingKind(setting);
    if (kind !== "whole" && kind !== "text") show(isReset
      ? (prev.reset
          ? { value: prev.reset.to, from: prev.reset.from, locked: false, wrote: null }
          : prev.team !== undefined && setting.for !== "team"
            ? { value: prev.team, from: "team", locked: false, wrote: null }
            : { value: setting.normal as Json, from: "normal", locked: false, wrote: null })
      : { ...prev, value: next, from: scope });
    committing = true;
    try {
      await stay.update(setting.id, isReset ? null : next, scope, lock);
      show(readExplain(stay, setting));
      foreign.value = null;
      onChanged?.();
      return true;
    } catch (error) {
      const authoritative = readExplain(stay, setting);
      show(authoritative);
      foreign.value = !authoritative.locked && !equalValue(authoritative.value, prev.value) ? authoritative : null;
      onChanged?.();
      if (isTyped) {
        if (!(error as { readonly says?: Name } | null)?.says) ui.ground.report(error);
        throw error;
      }
      tellFailure(ui.ground, error, SAVE_FAILED);
      return false;
    } finally {
      committing = false;
    }
  };

  const entries = () => {
    const { value } = current.peek();
    return Array.isArray(value) ? value as readonly string[] : [];
  };
  const removeEntry = async (at: number) => {
    const before = entries(), entry = before[at], fromNormal = current.peek().from === "normal";
    if (entry === undefined) return;
    const left = before.filter((_, index) => index !== at);
    if (!await commit(left)) return;
    toast(ui.ground, {
      text: [`已移除“${entry}”`, `Removed “${entry}”`],
      action: { label: UNDO, onPress: () => {
        const { stay, setting } = ui.props.peek();
        show(readExplain(stay, setting));
        const now = entries();
        if (now.includes(entry)) return undefined;
        return fromNormal && equalValue(now, left) ? commit(setting.normal as Json, true) : commit([...now.slice(0, at), entry, ...now.slice(at)]);
      } },
    });
  };

  return ({ setting, as, stay, mod: givenMod, feature, onChanged, onEditing }) => {
    const mod = givenMod ?? modOf(ui.host);
    void restartTick.value;
    const exp = current.value;
    const kind = settingKind(setting);
    const target = targetScopeOf(setting, stay.workspace);
    const isText = kind === "whole" || kind === "text";
    const unsaved = isText && typed.value && String(typed.value.values.value ?? "") || undefined;
    const policy = teamPolicy(setting, stay.workspace, exp);
    const baseLocked = policy ? undefined : lockWords(exp) ?? target.readOnlyReason;
    const locked: Words | undefined = baseLocked && unsaved
      ? [`${baseLocked[0]}（未保存输入：${unsaved}）`, `${baseLocked[1]} (unsaved draft: ${unsaved})`]
      : baseLocked;
    const resettable = target.writable && canReset(setting, exp);
    const running = runningValueOf(stay, setting);
    const pendingRestart = isRestartPending(stay, setting, exp.value);
    const env: SettingEnv = { workspace: stay.workspace, form: stay.form, carrier: stay.carrier };
    const foreignExplain = locked ? null : foreign.value;
    const foreignWords = foreignExplain ? foreignEditWords(setting, foreignExplain, mod, stay.me) : undefined;

    const alongside = (control: Child): Child => {
      if (!policy) return control;
      const acts: Child[] = [control];
      const add = (label: Words, icon: string, value: Json, lock: boolean) => acts.push(h(UnfoldingAction, {
        label, icon, toward: "end", words: "unfold",
        onPress: () => commit(value, value === null, false, lock),
      }));
      if (policy.locked) add(["为团队解锁", "Unlock for everyone"], "lock-open", exp.value, false);
      else if (policy.canLock) add(["为团队锁定", "Lock for everyone"], "lock", exp.value, true);
      if (policy.canSuggest) {
        if (!policy.hasSuggestion || exp.from !== "team" && !equalValue(exp.team, exp.value)) {
          add(["建议团队使用此值", "Suggest this value to everyone"], "users", exp.value, false);
        }
        if (policy.hasSuggestion) add(["撤回团队建议", "Remove team suggestion"], "undo-2", null, false);
      }
      return acts;
    };

    if (as === "checks" && kind === "flag") {
      return alongside(h(Checkbox, {
        label: toWords(setting.name),
        checked,
        blocked: locked,
        onChange: next => { void commit(next); },
      }));
    }

    const about = toWords(setting.what);
    const counts: Words = policy?.locked ? ["已为整个团队锁定", "Locked for everyone"] : target.words;
    const teamNote = teamSuggestionWords(setting, exp, mod);
    const note = pendingRestart ? restartNote(feature) : (isText ? undefined : foreignWords) ?? teamNote;
    const moduleId = setting.id.split(".")[0]!;
    const action: SlipAction | undefined = pendingRestart && stay.restart
      ? {
          label: RESTART_ACT,
          icon: "refresh-cw",
          onPress: async () => {
            if (!await attempt(ui.ground, () => stay.restart!(moduleId))) return false;
            clearRestartPending(stay, moduleId, setting, current.peek().value);
            restartTick.value += 1;
            onChanged?.();
            return true;
          },
        }
      : setting.normal === null && kind === "text" && setting.says?.none
        ? { label: splitSentence(setting, "", mod).word, icon: exp.value === "" ? "check" : "circle", onPress: () => commit("") }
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
      if (isText) {
        const wrote = foreignExplain?.wrote;
        const ownElsewhere = Boolean(stay.me && wrote?.by.id === stay.me);
        const who = !ownElsewhere && wrote?.by.name && !isOpaqueId(wrote.by.name, [wrote.by.id, wrote.device]) ? wrote.by.name : undefined;
        const changedBy: Words | undefined = ownElsewhere ? ["你在别处", "You elsewhere"] : who ? [who, who] : undefined;
        return h(SettingField, {
          setting,
          stored,
          keep,
          ...(changedBy ? { changedBy } : {}),
          onSave: next => commit(next, false, true),
          ...(resettable ? {} : { onDefault: () => {} }),
          onOpen: open => { typing.value = open; onEditing?.(open); },
        });
      }
      const { max, length } = entriesOf(setting);
      return h(SettingListEditor, {
        label: toWords(setting.name),
        entry,
        keep,
        items: Array.isArray(exp.value) ? exp.value as readonly string[] : [],
        max,
        length,
        onAdd: entry => commit([...entries(), entry], false, true),
        onRemove: removeEntry,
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
      ...(unsaved && !typing.value ? { wrong: unsavedWords(unsaved) } : {}),
      change: { slip: slipBody },
    });

    if (as === "lines") {
      return h(SettingRow, { label: toWords(setting.short ?? setting.name) }, alongside(wordNode));
    }
    return alongside(sentence(split.template, { word: wordNode }));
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
          onPick: (id, event) => {
            const picked = word.choose.find(c => c.id === id);
            if (picked) void attempt(ui.ground, () => stay.invoke?.(picked.act, { event }));
            close();
          },
        }),
      },
    });
  };
});

function renderLineWord(word: LineWord, stay: SettingsStay, ground: Ground): Place {
  if ("choose" in word) {
    return h(PartChoiceWord, { word, stay });
  }
  if (word.act) {
    const act = word.act;
    if ("opens" in act) return h(EditableWord, { name: toWords(act.name ?? word.words), value: toWords(word.words), change: { turn: () => attempt(ground, () => stay.invoke?.(act)) } });
    return h(UnfoldingAction, {
      icon: act.icon ?? "chevron-right",
      label: toWords(word.words),
      words: "shown",
      onPress: from => attempt(ground, () => stay.invoke?.(act, from)),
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
    /** Given on the first page: there a choice stands in pictures, and what is marked beforehand waits here for the button. */
    offers: s.optional(s.own<Offers>()),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const lines = state<readonly Line[] | null>(null);
  const slow = state(false);
  const failed = state(false);
  const { part, stay, offers } = ui.props.peek();
  /** A choice that began in pictures stays so until the page closes, also when the window wears something else. */
  const pictured = new Set<string>();

  const waited = ui.life.after(300, () => { slow.value = lines.peek() === null && !failed.peek(); });
  const attach = (fn: NonNullable<SettingsPartItem["code"]>) => {
    try {
      const stop = fn(stay, next => {
        waited();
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
    ui.life.own(() => { alive = false; });
    void part.load().then(fn => {
      if (!alive) return;
      attach(fn);
    }, error => {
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
        return h(SettingTodoRow, {
          key: line.id,
          says: toWords(line.says),
          actions: [...line.act ? [line.act] : [], ...line.or ?? []].flatMap(act => act.name ? [{ label: toWords(act.name), onPress: (from: From) => attempt(ui.ground, () => currentStay.invoke?.(act, from)) }] : []),
        });
      }
      if (line.kind === "says") {
        const shown = offers && (picturedIn(line.places) ?? (pictured.has(line.id) ? Object.values(line.places).find(word => "choose" in word) : undefined));
        if (shown) {
          pictured.add(line.id);
          return h(PicturedChoice, { key: line.id, id: line.id, word: shown, offers, choose: act => attempt(ui.ground, () => currentStay.invoke?.(act)) });
        }
        const placeMap: Record<string, Place> = {};
        for (const [k, v] of Object.entries(line.places)) placeMap[k] = renderLineWord(v, currentStay, ui.ground);
        return sentence(toWords(line.says) as unknown as readonly [`${string}`, `${string}`], placeMap as never);
      }
      const choices = (line.acts ?? []).map((act: Press, index) => ({
        id: String(index), icon: act.icon ?? "chevron-right", label: act.name ? toWords(act.name) : ["打开", "Open"] as Words,
        onPress: (from: From) => attempt(ui.ground, () => currentStay.invoke?.(act, from)),
      }));
      const phone = currentStay.form === "phone";
      const actNodes = phone && choices.length > 1
        ? [h(UnfoldingAction, { icon: "ellipsis", label: ["更多", "More"], words: "icon", onPress: menu(choices, { label: toWords(line.name) }) })]
        : choices.map(({ id, ...action }) => h(UnfoldingAction, { key: id, ...action, toward: "start", words: phone ? "slip" : "unfold" }));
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
          onPress: from => attempt(ui.ground, () => currentStay.invoke?.(a.act, from)),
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
  feature: Name,
  mod: string = modOf(host),
  onChanged?: () => void,
  onEditing?: (open: boolean) => void,
): (into: unknown) => () => void {
  return into => {
    const mounted = mount(host, into as Element, () =>
      h(SettingRowView, { setting, as, stay, mod, feature, onChanged, onEditing }));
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

import type {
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
import { SettingField } from "./field.ts";
import { picturedIn, PicturedChoice, type Offers } from "./pictures.ts";
import {
  Button,
  EditableWord,
  Segmented,
  SettingIntro,
  SettingItemRow,
  SettingListEditor,
  SettingPart,
  SettingFold,
  SettingHead,
  SettingRow,
  SettingSelect,
  SettingState,
  SettingSwitches,
  SettingTodoRow,
  Switch,
  Toolbar,
  UnfoldingAction,
  component,
  fitBeside,
  h,
  keepWords,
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
  type State,
  type Words,
} from "../../ui/index.ts";
import { Writer } from "../../ui/writer.ts";
import {
  canLockValue,
  canReset,
  equalValue,
  foreignEditWords,
  isChanged,
  lockWords,
  optionsOf,
  SCOPES,
  settingKind,
  shortValueOf,
  targetScopeOf,
  teamSetWords,
  teamSuggestionWords,
  teamValueOf,
  toWords,
  writeScopeOf,
  type SettingEnv,
} from "./sentence.ts";
import { entriesOf, problemOf, readTyped } from "./value.ts";

const restartNote = ({ zh, en }: Name): Words => [`${zh}${/\w$/.test(zh) ? " " : ""}重新启动后生效。`, `Counts once ${en} starts again.`];
const RESTART_ACT: Words = ["立即重新启动", "Start again now"];
const SAVE_FAILED: Words = ["未能保存这项设置，可以再试一次。", "Could not save this setting. You can try again."];
const ACT_FAILED: Words = ["这一步没有完成，可以再试一次。", "That did not work. You can try again."];
const UNDO: Words = ["撤销", "Undo"];
const TEAM_ACT: Words = ["为团队设定", "Set for the team"];
const LOCK_ACT: Words = ["为团队锁定", "Lock for team"];
const UNLOCK_ACT: Words = ["解锁", "Unlock"];
const SUGGEST_ACT: Words = ["建议给团队", "Suggest for team"];
const WITHDRAW_ACT: Words = ["撤回团队建议", "Withdraw team suggestion"];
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
  purpose: ["按声明画出一项设置：名称、完整说明，和适合它类型的控件。", "Draws one declared setting: its name, the full explanation, and the control that fits its type."],
  props: {
    setting: s.own<Setting>(),
    stay: s.own<SettingsStay>(),
    mod: s.optional(s.text()),
    /** What starts again when a change needs it, in the words of the features. */
    feature: s.own<Name>(),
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
  const { stored, typed, entry } = waitingFor(initialProps.stay, initialProps.setting.id);
  stored.value = String(initialExp.value ?? "");
  const local = keepWords(ui.host, ["config", initialProps.setting.id, initialProps.stay.me]);
  typed.value = local.read("draft:plain") as Typed | null;
  const keep: Keep = {
    receipt: local.receipt,
    read: () => typed.peek(),
    write(key, held) {
      typed.value = held as Typed | null;
      return local.write(key, held);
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

  const there = state<readonly { readonly id: string; readonly name: Name }[]>([]), stopThere = initialProps.stay.among?.(initialProps.setting, all => { there.value = all; });
  if (stopThere) ui.life.own(stopThere);

  /** One write at a time: what a second press asks for waits for the first, and reads what that one has left. */
  let inFlight: Promise<unknown> = Promise.resolve();
  const alone = <T>(run: () => Promise<T>): Promise<T> => {
    const next = inFlight.then(run, run);
    inFlight = next.then(() => undefined, () => undefined);
    return next;
  };

  /** What was typed is said to be refused by its field, which still has it. */
  const commit = (next: Json, isReset = false, isTyped = false): Promise<boolean> => alone(() => commitOnce(next, isReset, isTyped));
  const commitOnce = async (next: Json, isReset = false, isTyped = false): Promise<boolean> => {
    const { stay, setting, onChanged } = ui.props.peek();
    const prev = current.peek();
    const target = targetScopeOf(setting, stay.workspace);
    const isMaintainer = stay.workspace.kind === "team" && stay.workspace.role === "maintainer";
    const keepLock = prev.locked && isMaintainer && setting.for !== "device";
    if ((prev.locked && !keepLock) || !target.writable) return false;
    if (!isReset && equalValue(next, prev.value)) return true;
    rememberRunningValue(stay, setting, prev.value);
    const nextLock = keepLock ? (!isReset && canLockValue(setting, next)) : undefined;
    const scope: "team" | "person" | "device" = keepLock
      ? "team"
      : isReset && prev.reset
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
      : { ...prev, value: next, from: scope, ...(nextLock !== undefined ? { locked: nextLock } : {}) });
    committing = true;
    try {
      await stay.update(setting.id, isReset ? null : next, scope, nextLock);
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

  const writeTeam = (value: () => Json | null, lock?: boolean): Promise<boolean> => alone(() => teamOnce(value(), lock));
  /** The field stores what was typed before the team hears of it, and the press stays busy until the write is done. */
  const teamAct = (value: () => Json | null, lock?: boolean) => (from: From): Promise<boolean> => {
    Writer.submit(stored, from.event);
    return writeTeam(value, lock);
  };
  const teamOnce = async (value: Json | null, lock?: boolean): Promise<boolean> => {
    const { stay, setting, onChanged } = ui.props.peek();
    const prev = current.peek();
    if (stay.workspace.kind !== "team" || stay.workspace.role !== "maintainer" || setting.for === "device" || setting.private) return false;
    if (lock === true && !canLockValue(setting, prev.value)) return false;
    const kind = settingKind(setting);
    const raw = value !== null && (kind === "whole" || kind === "text") ? typed.peek()?.values.value : undefined;
    if (raw !== undefined && (problemOf(setting, raw) !== undefined || !equalValue(readTyped(setting, raw), prev.value))) return false;
    rememberRunningValue(stay, setting, prev.value);
    committing = true;
    try {
      await stay.update(setting.id, value, "team", lock);
      show(readExplain(stay, setting));
      foreign.value = null;
      onChanged?.();
      return true;
    } catch (error) {
      const authoritative = readExplain(stay, setting);
      show(authoritative);
      foreign.value = !authoritative.locked && !equalValue(authoritative.value, prev.value) ? authoritative : null;
      onChanged?.();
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

  return ({ setting, stay, mod: givenMod, feature, onChanged }) => {
    const mod = givenMod ?? modOf(ui.host);
    void restartTick.value;
    const exp = current.value, kind = settingKind(setting), target = targetScopeOf(setting, stay.workspace), label = toWords(setting.name);
    const isMaintainer = stay.workspace.kind === "team" && stay.workspace.role === "maintainer";
    const canUnlock = isMaintainer && exp.locked && setting.for !== "device";
    const canLock = isMaintainer && !exp.locked && canLockValue(setting, exp.value);
    const lockNote: Words | undefined = lockWords(exp, { canUnlock, value: shortValueOf(setting, exp.value, mod) }) ?? target.readOnlyReason;
    const unsaved = typed.value && String(typed.value.values.value ?? "") || undefined;
    const baseLocked = canUnlock ? target.readOnlyReason : lockNote;
    const locked: Words | undefined = baseLocked && unsaved
      ? [`${baseLocked[0]}（未保存输入：${unsaved}）`, `${baseLocked[1]} (unsaved draft: ${unsaved})`]
      : baseLocked;
    const env: SettingEnv = { workspace: stay.workspace, form: stay.form, carrier: stay.carrier };
    const foreignExplain = locked ? null : foreign.value, pendingRestart = isRestartPending(stay, setting, exp.value), moduleId = setting.id.split(".")[0]!;
    const isTyped = kind === "whole" || kind === "text", team = teamSuggestionWords(setting, exp, mod);
    const teamValue = teamValueOf(exp);
    const teamActs = isMaintainer && target.scope === "person" && !setting.private && !exp.locked;
    const canSuggest = teamActs && exp.value !== null && exp.value !== undefined && (teamValue === undefined || !equalValue(teamValue, exp.value));
    const teamNote = teamActs && teamValue !== undefined
      ? { icon: "users", text: team ?? teamSetWords(setting, exp, mod), act: { icon: "undo-2", label: WITHDRAW_ACT, onPress: teamAct(() => null) } }
      : undefined;
    const restart = pendingRestart && stay.restart ? { label: RESTART_ACT, icon: "refresh-cw", onPress: async () => {
      if (!await attempt(ui.ground, () => stay.restart!(moduleId))) return;
      clearRestartPending(stay, moduleId, setting, current.peek().value);
      restartTick.value += 1;
      onChanged?.();
    } } : undefined;
    const notes = [
      ...lockNote ? [{ icon: "lock", text: locked ?? lockNote, ...canUnlock && { act: { icon: "lock-open", label: UNLOCK_ACT, onPress: teamAct(() => current.peek().value, false) } } }] : [],
      ...pendingRestart ? [{ icon: "refresh-cw", text: restartNote(feature), tone: "warn" as const, ...restart && { act: restart } }] : [],
      ...foreignExplain && !isTyped ? [{ icon: "pencil", text: foreignEditWords(setting, foreignExplain, mod, stay.me) }] : [],
      ...teamNote ? [teamNote] : team ? [{ icon: "users", text: team }] : [],
    ];
    const before = exp.team !== undefined && setting.for !== "team" ? exp.team : setting.normal as Json, was = shortValueOf(setting, before, mod);
    const back = target.writable && canReset(setting, exp) && !equalValue(exp.value, before)
      ? { label: [`恢复为“${was[0]}”`, `Back to “${was[1]}”`] as Words, onPress: () => commit(setting.normal as Json, true) }
      : undefined;
    const lock = !canLock ? undefined : canSuggest
      ? { label: TEAM_ACT, onPress: menu([
          { id: `${setting.id}.suggest`, icon: "users", label: SUGGEST_ACT, onPress: teamAct(() => current.peek().value) },
          { id: `${setting.id}.lock`, icon: "lock", label: LOCK_ACT, onPress: teamAct(() => current.peek().value, true) },
        ], { label }) }
      : { label: LOCK_ACT, onPress: teamAct(() => current.peek().value, true) };
    const rowBase = { name: label, what: toWords(setting.what), ...back && { back }, ...lock && { lock }, notes };
    const options: readonly Option[] = kind === "one" || setting.optionWhat ? optionsOf(setting, env).map(({ id, label }) => ({ id, label, ...setting.optionWhat?.[id] && { note: toWords(setting.optionWhat[id]) } })) : [];
    const pick = (id: string) => { const next: Json = kind === "flag" ? id === "on" : id; if (!equalValue(next, current.peek().value)) void commit(next); };
    if (setting.optionWhat) {
      return h(SettingRow, { ...rowBase, wide: true },
        h(Segmented, { label, along: "column", value: chosen, options: locked ? options.map(one => one.id === chosen.value ? one : { ...one, blocked: locked }) : options, onPick: pick }));
    }
    if (setting.among && there.value.length) {
      const off = setting.among.listed === "off", now = entries(), meant = (one: { readonly id: string; readonly name: Name }) => (entry: string) => [one.id, one.name.zh, one.name.en].some(name => name.trim().toLowerCase() === entry.trim().toLowerCase());
      return h(SettingRow, { ...rowBase, wide: true }, h(SettingSwitches, {
        items: there.value.map(one => ({ id: one.id, name: toWords(one.name), on: now.some(meant(one)) !== off })), ...locked && { locked },
        onTurn: (id, on) => { const one = there.peek().find(one => one.id === id)!, rest = entries().filter(entry => !meant(one)(entry)); return commit(on !== off ? [...rest, one.name[ui.host.language.peek()]] : rest); },
      }));
    }
    const control: Child =
      kind === "flag" ? h(Switch, { label, on: checked, ...locked && { locked }, onChange: next => { void commit(next); } })
      : kind === "one" ? fitBeside(options) && !locked
        ? h(Segmented, { label, along: "well", value: chosen, options, onPick: pick })
        : h(SettingSelect, { label, value: chosen, options, ...locked && { locked }, onPick: pick })
      : isTyped ? h(SettingField, { setting, stored, keep, ...locked && { locked }, ...changedBy(foreignExplain, stay), onSave: next => commit(next, false, true) })
      : h(SettingListEditor, {
          label, entry, keep, ...entriesOf(setting), items: Array.isArray(exp.value) ? exp.value as readonly string[] : [], ...locked && { locked },
          onAdd: entry => commit([...entries(), entry], false, true), onRemove: removeEntry,
        });
    return h(SettingRow, { ...rowBase, small: kind === "flag", wide: kind === "list" || isTyped && (setting.type as { readonly multiline?: boolean }).multiline === true }, control);
  };
});

/** Who has just changed what somebody is typing. */
function changedBy(foreign: SettingExplain | null, { me }: SettingsStay): { readonly changedBy?: Words } {
  const by = foreign?.wrote?.by;
  if (!by) return {};
  if (me && by.id === me) return { changedBy: ["你在别处", "You elsewhere"] };
  return by.name && !isOpaqueId(by.name, [by.id, foreign!.wrote!.device]) ? { changedBy: [by.name, by.name] } : {};
}

/** The control of a row that a module hands over as data. */
const PartControl = component({
  id: "config-part-control",
  name: ["部件行的控件", "Control of a part's row"],
  purpose: ["模块以数据给出的一行，右边的控件：并排的两三项、下拉选择，或显示当前值、按下后打开的按钮。", "The control of a row that a module hands over as data: two or three side by side, a menu, or a button that shows the value and opens what changes it."],
  props: { word: s.own<LineWord>(), name: s.words(), stay: s.own<SettingsStay>() },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const first = ui.props.peek().word, now = state("choose" in first ? first.now : "");
  return ({ word, name, stay }) => {
    if (!("choose" in word)) return word.act ? h(Button, { label: toWords(word.words), onPress: from => attempt(ui.ground, () => stay.invoke?.(word.act!, from)) }) : sentence(toWords(word.words) as unknown as readonly [`${string}`, `${string}`], {} as never);
    if (now.peek() !== word.now) now.value = word.now;
    const options = word.choose.map(({ id, words }) => ({ id, label: toWords(words) }));
    const pick = (id: string) => { const one = word.choose.find(choice => choice.id === id); if (one && id !== word.now) void attempt(ui.ground, () => stay.invoke?.(one.act)); };
    return fitBeside(options) ? h(Segmented, { label: name, along: "well", value: now, options, onPick: pick }) : h(SettingSelect, { label: name, value: now, options, onPick: pick });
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
    onEmpty: s.optional(s.own<(empty: boolean) => void>()),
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

  ui.life.effect(() => {
    const empty = !failed.value && (lines.value === null ? !slow.value : lines.value.length === 0);
    ui.props.peek().onEmpty?.(empty);
  });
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
      if (line.kind === "state") {
        const acts = [...line.act ? [line.act] : [], ...line.or ?? []].filter(act => act.name);
        return h(SettingState, { key: line.id, tone: line.tone, name: toWords(line.name), ...line.says && { says: toWords(line.says) } },
          ...acts.map((act, at) => h(Button, { key: act.name!.en, label: toWords(act.name!), ...at === 0 && line.tone === "warn" && { tone: "main" as const }, onPress: from => attempt(ui.ground, () => currentStay.invoke?.(act, from)) })));
      }
      if (line.kind === "section") {
        const scope = line.scope && (line.scope !== "team" || currentStay.workspace.kind === "team") ? toWords(SCOPES[line.scope]) : undefined;
        return h(SettingPart, { key: line.id, title: toWords(line.name), ...line.says && { says: toWords(line.says) }, ...scope && { scope } });
      }
      if (line.kind === "row" && offers && "choose" in line.control) return h(PicturedChoice, { key: line.id, id: line.id, word: line.control, offers, choose: act => attempt(ui.ground, () => currentStay.invoke?.(act)) });
      if (line.kind === "row") return h(SettingRow, { key: line.id, name: toWords(line.name), what: toWords(line.what), ...line.note && { notes: [{ icon: "info", text: toWords(line.note) }] } }, h(PartControl, { word: line.control, name: toWords(line.name), stay: currentStay }));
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

export function drawHeadRow(host: Host, title: Words, lead: Words): (into: unknown) => () => void {
  return into => {
    const mounted = mount(host, into as Element, () => h(SettingHead, { title, lead }));
    return () => mounted.end();
  };
}

const ADVANCED: Words = ["高级设置", "Advanced settings"];

const SettingFoldView = component({
  id: "config-fold-row",
  name: ["高级设置入口", "Advanced settings fold"],
  purpose: ["展开本页的高级设置，并在挂载后统计其中已修改的项数。", "Opens the advanced settings of this page and counts changed items only once mounted."],
  props: {
    stay: s.own<SettingsStay>(),
    settings: s.own<readonly Setting[]>(),
    open: s.own<State<boolean>>(),
    says: s.words(),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const { stay, settings } = ui.props.peek();
  const countOf = () => settings.filter(one => isChanged(one, readExplain(stay, one))).length;
  const changed = state(countOf());
  if (settings.length > 0) ui.life.own(stay.settings(settings, () => { changed.value = countOf(); }));
  return ({ open, says }) => {
    const n = changed.value;
    return h(SettingFold, {
      open,
      label: ADVANCED,
      says: [says[0].replace(/。$/, ""), says[1].replace(/\.$/, "")],
      ...n > 0 && { beside: [`改过 ${n} 项`, `${n} changed`] as Words },
    });
  };
});

/** Obsidian marks a row that it was asked to show. One behind the fold opens it. */
export function drawFoldRow(host: Host, stay: SettingsStay, settings: readonly Setting[], open: State<boolean>, says: Words): (into: unknown) => () => void {
  return into => {
    const place = into as HTMLElement, mounted = mount(host, place, () => h(SettingFoldView, { stay, settings, open, says }));
    const page = place.closest(".setting-group")?.parentElement;
    if (page) mounted.life.on(page, "animationstart", event => { if ((event as AnimationEvent).animationName === "orbit-setting-found") open.value = true; });
    return () => mounted.end();
  };
}

/** Delays mounting a row behind a closed fold until the fold opens or Obsidian flashes the row from search. */
export function drawWhenOpen(open: State<boolean>, draw: (into: unknown) => () => void): (into: unknown) => () => void {
  return into => {
    const place = into as HTMLElement;
    const rowEl = typeof place?.closest === "function" ? place.closest(".orbit-settings-row") : null;
    let stopInner: (() => void) | undefined;
    const mountNow = () => {
      if (stopInner) return;
      stopInner = draw(place);
    };
    if (open.peek() || rowEl?.classList.contains("is-flashing")) mountNow();
    const stopOpen = open.subscribe(isOpen => { if (isOpen) mountNow(); });
    return () => {
      stopOpen();
      stopInner?.();
      stopInner = undefined;
    };
  };
}

export function drawSettingRow(
  host: Host,
  stay: SettingsStay,
  setting: Setting,
  feature: Name,
  mod: string = modOf(host),
  onChanged?: () => void,
  onEditing?: (open: boolean) => void,
): (into: unknown) => () => void {
  return into => {
    const mounted = mount(host, into as Element, () =>
      h(SettingRowView, { setting, stay, mod, feature, ...(onChanged ? { onChanged } : {}) }));
    if (onEditing) {
      let editing = false;
      const mark = (active: boolean) => {
        if (editing === active) return;
        editing = active;
        onEditing(active);
      };
      mounted.life.on(mounted.element, "focusin", event => {
        if ((event.target as Element).matches("input, textarea")) mark(true);
      });
      mounted.life.on(mounted.element, "focusout", () => mark(false));
      mounted.life.own(() => mark(false));
    }
    return () => mounted.end();
  };
}

export function drawPartRow(
  host: Host,
  stay: SettingsStay,
  part: SettingsPartItem,
): (into: unknown) => () => void {
  return into => {
    const el = into as HTMLElement;
    const syncEmpty = (empty: boolean) => {
      const row = el.closest?.(".setting-item") as HTMLElement | null;
      if (!row) return;
      row.toggleAttribute("data-empty", empty);
      const group = row.closest?.(".setting-group") as HTMLElement | null;
      if (!group) return;
      const items = [...group.querySelectorAll(".setting-item")];
      group.toggleAttribute("data-orbit-empty", items.length > 0 && items.every(item => item.hasAttribute("data-empty")));
    };
    const mounted = mount(host, el, () => h(PartRowView, { part, stay, onEmpty: syncEmpty }));
    return () => {
      mounted.end();
      syncEmpty(false);
    };
  };
}

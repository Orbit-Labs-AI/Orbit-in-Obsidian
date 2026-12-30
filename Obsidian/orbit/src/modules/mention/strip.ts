import type { PickedItem, StripNow, TriggerCode } from "../../contracts/editor.ts";
import { OWN_MODEL, piModelOf, piProvider, piReceives } from "../../contracts/crew.ts";
import { whyNot } from "../../contracts/agent.ts";
import { addressKey, canonical, choiceOf, noWish, recipients, type Address, type AgentRef, type Ask, type AskingBox, type Choice, type Recipient, type Runs, type TermsShown, type Wish } from "../../contracts/mention.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { levelName } from "../../shared/model/levels.ts";
import { ActionRow, Button, EditableWord, PersonMark, Segmented, UnfoldingAction, asWritten, fill, h, mount, popover, sentence, state, type Child, type Host, type Live, type Mounted, type Option, type State, type Words } from "../../ui/index.ts";
import { nameOf, type AgentRow } from "./list.ts";
import { fieldTree, nowhere, read, type Names } from "./names.ts";
import { termsKey, type Offers, type Reading } from "./offers.ts";
import { remoteWords } from "./question.ts";
import { words } from "./words.ts";

export interface ScopedTerms {
  readonly terms: TermsShown;
  readonly own: Recipient | null;
}

export interface TermsScope {
  termsFor(element: HTMLElement, activeFields: ReadonlySet<HTMLElement>): ScopedTerms;
  termsAt(event: Event, activeFields: ReadonlySet<HTMLElement>): ScopedTerms;
  termsUnder(place: HTMLElement): TermsShown;
}

export interface Model { readonly model: string; readonly name: string; readonly provider: string; readonly providerName: string; readonly levels: readonly string[]; readonly blocked: Words | null }
export interface Payer { readonly account: string; readonly provider: string; readonly label: string }
export interface Around {
  readonly host: Host;
  readonly agents: Live<readonly AgentRow[]>;
  readonly models: Live<readonly Model[]>;
  readonly payers: Live<readonly Payer[]>;
  readonly offers: Offers;
  names(): Names;
  askOnSave?(save: NonNullable<StripNow["save"]>, event: Event): Promise<void>;
  /** Asks him for what an answer still needs: an account, a model, his yes. */
  setUp(): void;
}
export interface Going {
  readonly agent: Extract<Address, { to: "agent" }>;
  readonly how: "asked" | "named" | "lost" | "pasted";
  readonly choice: Choice;
  readonly picks: readonly PickedItem[];
}

export function goingOf({ text, picks, lapsed }: StripNow, names: Names, syntax = parse, told?: Set<string>): readonly Going[] {
  if (!picks.length && !lapsed.length && !/@|obsidian:\/\/orbit\?agent=/.test(text)) return [];
  const tree = syntax(text), { to, dropped } = recipients(picks, tree, null, lapsed), asked = new Map(to.map(({ agent, wish }) => [addressKey({ to: "agent", ...agent }), wish ?? noWish]));
  const all = new Map<string, Going>();
  for (const pick of [...picks, ...lapsed]) {
    const choice = choiceOf(pick.value);
    if (choice?.target.to !== "agent") continue;
    const key = addressKey(choice.target), had = all.get(key), how = had?.how === "lost" || dropped.includes(pick) ? "lost" : asked.has(key) ? "asked" : "named";
    const wish = asked.get(key), sent = wish ? { target: choice.target, wish, ask: true } : had?.choice.ask ? had.choice : choice;
    all.set(key, { agent: choice.target, how, choice: sent, picks: [...had?.picks ?? [], pick] });
  }
  for (const { target, from, to, quoted } of read(tree, names, nowhere).names) {
    if (told && !quoted && names.team && (target.to === "group" || target.to === "everyone" || target.to === "person" && target.person !== names.here?.person)) {
      told.add(text.slice(from, to).replace(/^\[([^\]]+)\]\(.+\)$/, "$1"));
    }
    if (target.to === "agent" && !all.has(addressKey(target))) all.set(addressKey(target), { agent: target, how: "pasted", choice: { target, wish: noWish, ask: false }, picks: [] });
  }
  return [...all.values()];
}

/** The model, its account or his yes is missing: he can supply it, whereas a rule, a limit or another request only has a reason. */
export const lacks = (reading: Reading): boolean => !!reading && "cannot" in reading && reading.cannot === "unavailable" && !!reading.says;

/** The one act of a place, at the right end of the last line that lacks nothing a person could supply. */
export interface LineAct { readonly label: Words; readonly onPress: (from: { readonly event: Event }) => unknown }
type Change = (id: string, value: string) => void;
const OWN = "";
const thinking = (level: string): Words => { const { zh, en } = levelName(level); return [zh, en]; };
const choiceWords = {
  which: ["模型和思考档位", "Model and thinking level"],
  brief: ["{agent} · {model} · {level} · {account} · {to}", "{agent} · {model} · {level} · {account} · {to}"],
  briefShort: ["{agent} · {model} · {account} · {to}", "{agent} · {model} · {account} · {to}"],
  pending: ["{agent} · {model} · {account}", "{agent} · {model} · {account}"],
  cost: ["思考得越多，回答越慢，费用越高。", "More thinking makes answers slower and costs more."],
  planCost: ["思考得越多，回答越慢，占用订阅额度越多。", "More thinking makes answers slower and uses more of your plan."],
} as const;
const modelLabel = (model: string, name: string): Words => piModelOf(model) ? [`${name} · 订阅`, `${name} · plan`] : asWritten(name);

function payerOf({ account }: Runs, models: readonly Model[], payers: readonly Payer[]): Words {
  const payer = payers.find(one => one.account === account);
  if (!payer) return fill(words.account, { account });
  const { provider } = payer, name = models.find(one => one.provider === provider)?.providerName ?? (provider.startsWith("pi-") ? payer.label : provider);
  return payers.filter(one => one.provider === provider).length > 1 ? fill(words.oneAccount, { provider: name, label: payer.label }) : fill(words.onlyAccount, { provider: name });
}

export const saysOf = (runs: Runs, models: readonly Model[], payers: readonly Payer[]) => {
  const parsed = piModelOf(runs.model), receives = parsed && piReceives(piProvider(parsed.model));
  return {
    model: modelLabel(runs.model, models.find(({ model }) => model === runs.model)?.name ?? runs.model),
    account: payerOf(runs, models, payers),
    level: runs.thinking === null ? null : thinking(runs.thinking),
    to: receives ? [receives.zh, receives.en] as Words : asWritten(runs.destination),
  };
};

function wordFor(name: Words, now: string | null, value: Words, options: readonly { readonly id: string; readonly label: Words; readonly blocked?: Words | undefined }[], change: (id: string | null) => void): Child {
  const all = [{ id: OWN, label: words.itsOwn }, ...options], held = state(now ?? OWN);
  const chosen = { peek: () => held.peek(), get value() { return held.value; }, set value(id: string) { held.value = id; change(id === OWN ? null : id); } };
  return h(EditableWord, { name, value, change: { options: all, value: chosen as typeof held } });
}

const REMOTE_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
interface ShownEntry { readonly mounted: Mounted; seen: boolean; readonly terms: Map<string, Reading>; readonly release: () => void }
interface OwnEntry { readonly mounted: Mounted; readonly recipient: Recipient; readonly terms: Map<string, Reading>; readonly end: () => void }
interface UnderEntry { readonly mounted: Mounted; readonly terms: Map<string, Reading>; readonly end: () => void }

export type WishLine = (one: Going, change: (next: Wish) => void) => { readonly body: Child; readonly setup: boolean };

export function stripOf({ host, agents, models, payers, offers, names, setUp, askOnSave }: Around): Required<Pick<TriggerCode, "going" | "strip">> & {
  lines(going: readonly Going[], change: Change | null, how?: { readonly label?: Words; readonly leads?: boolean; readonly act?: LineAct | undefined }): Child;
  readonly wishLine: WishLine;
  line: AskingBox["line"];
  recipientLines: NonNullable<AskingBox["lines"]>;
  underLine(asks: readonly Ask[], place: HTMLElement): () => void;
  readonly scope: TermsScope;
  end(): void;
} {
  const syntax = fieldTree();
  const shown = new Map<HTMLElement, ShownEntry>(), ownLines = new Map<HTMLElement, OwnEntry>(), extraLines = new Map<HTMLElement, UnderEntry>(), underLines = new Map<HTMLElement, UnderEntry>();
  const holdAll = (items: readonly { readonly agent: AgentRef; readonly wish: Wish }[]): (() => void) => {
    const stops = items.map(({ agent, wish }) => offers.hold(agent, wish));
    return () => { for (const stop of stops) stop(); };
  };
  const sweep = (parent: HTMLElement | null): void => {
    for (const [place, one] of shown) {
      if (place.isConnected && place.parentElement !== parent) one.seen = true;
      else if (one.seen || place.parentElement === null) { one.mounted.end(); one.release(); shown.delete(place); }
    }
  };

  const line = (
    { agent, how, choice, picks }: Going,
    change: Change | null,
    label: Words = words.going,
    own?: { choose?: (wish: Wish) => void },
    record?: (key: string, reading: Reading) => void,
    openKeys?: State<readonly string[]>, leads = false, act?: LineAct,
    controls?: { readonly choose?: (wish: Wish) => void; readonly leaveOut?: () => void },
  ): Child => {
    const match = () => agents.value.find(one => addressKey(one.agent) === addressKey(agent) && one.place?.key === choice.wish.at?.key);
    const name = nameOf(agents.value, agent), can = match()?.can;
    const choices = () => match()?.program?.models ?? models.value;
    const describe = (runs: Runs) => {
      const program = match()?.program, says = saysOf(runs, choices(), payers.value);
      return program ? { ...says, model: runs.model === OWN_MODEL ? words.itsOwn : says.model,
        account: fill(["{name} 的账号", "{name} sign-in"], { name: program.name }) } : says;
    };
    const modelWord = (editable: unknown, wish: Wish, on: Words, pick: (next: Partial<Wish>) => void): Child =>
      !editable || !choices().length ? null : wordFor(
        words.model, wish.model, on,
        choices().filter(one => !match()?.program || one.model !== OWN_MODEL).map(({ model, name, blocked }) => ({ id: model, label: modelLabel(model, name), ...blocked ? { blocked } : {} })),
        id => pick({ model: id, thinking: null }),
      );
    const set = (next: Partial<Choice>): void => { for (const { id } of picks) change?.(id, JSON.stringify({ ...choice, ...next })); };
    const editable = change || own?.choose || controls?.choose;
    const wish = (next: Partial<Wish>): void => {
      const nextWish = { ...choice.wish, ...next };
      if (own?.choose) own.choose(nextWish);
      else if (controls?.choose) controls.choose(nextWish);
      else set({ wish: nextWish });
    };
    const who = { agent: name }, key = addressKey(agent);
    if (how === "pasted") return can && h(ActionRow, { key, label }, sentence(words.pasted, who, "side"));
    if (how === "lost") return h(ActionRow, { key, label }, sentence(words.lost, who, "side"));
    if (how === "named") return h(ActionRow, { key, label }, sentence(can ? words.named : words.idle, who, "side"), can && h(Button, { label: words.ask, onPress: () => set({ ask: true }) }));
    const leave = change
      ? h(Button, { label: words.leaveOut, onPress: () => set({ ask: false }) })
      : controls?.leaveOut
        ? h(Button, { label: words.leaveOut, onPress: () => controls.leaveOut?.() })
        : null;
    if (!can && (change || controls?.leaveOut)) return h(ActionRow, { key, label }, sentence(words.stuck, who, "side"), leave);
    const asks = (blocked?: Words): Child => act && h(Button, { label: act.label, tone: "main", blocked, onPress: act.onPress });
    const reading = offers.of(agent, choice.wish).value;
    record?.(termsKey(agent, choice.wish), reading);
    const runs = reading && "model" in reading ? reading : null, not = reading && "cannot" in reading ? whyNot(reading.cannot, reading) : null;
    if (reading && "remote" in reading) {
      const remoteChoices = choices();
      const chosenModel = remoteChoices.find(one => one.model === choice.wish.model);
      const onModel: Words = chosenModel ? asWritten(chosenModel.name) : choice.wish.model ? asWritten(choice.wish.model) : words.itsOwn;
      const remoteLevels = chosenModel?.levels.length ? chosenModel.levels : REMOTE_LEVELS;
      const onLevel: Words = choice.wish.thinking ? thinking(choice.wish.thinking) : words.itsOwn;
      const remoteModel = modelWord(editable, choice.wish, onModel, wish);
      const remoteLevel = editable ? wordFor(
        words.level, choice.wish.thinking, onLevel,
        remoteLevels.map(level => ({ id: level, label: thinking(level) })),
        id => wish({ thinking: id }),
      ) : null;
      return h(ActionRow, { key, label, end: [leave, asks()] },
        sentence(remoteWords(reading), {}, "side"),
        remoteModel,
        remoteLevel,
      );
    }
    const says = runs && describe(runs), named = choices().find(one => one.model === choice.wish.model);
    const on = says?.model ?? (named ? modelLabel(named.model, named.name) : words.itsOwn);
    if (own && !(not && lacks(reading) && !match()?.program && !payers.value.length)) {
      const drawPopover = () => {
        const nowName = nameOf(agents.value, agent);
        const nowReading = offers.of(agent, choice.wish).value;
        const nowRuns = nowReading && "model" in nowReading ? nowReading : null;
        const nowNot = nowReading && "cannot" in nowReading ? whyNot(nowReading.cannot, nowReading) : null;
        const nowSays = nowRuns && describe(nowRuns);
        const nowNamed = choices().find(one => one.model === choice.wish.model);
        const nowOn = nowSays?.model ?? (nowNamed ? modelLabel(nowNamed.model, nowNamed.name) : words.itsOwn);
        const nowModel = modelWord(editable, choice.wish, nowOn, wish) ?? nowOn;
        if (!nowRuns || !nowSays) {
          const account: Words = nowNot ? [nowNot.zh, nowNot.en] : words.looking;
          return sentence(words.runsOf, { agent: nowName, model: nowModel, account }, "side");
        }
        const levels = choices().find(one => one.model === nowRuns.model)?.levels ?? [];
        const level = nowSays.level ?? words.itsOwn;
        const more = sentence(words.thinks, {
          to: nowSays.to,
          level: editable && levels.length ? wordFor(words.level, choice.wish.thinking, level, levels.map(level => ({ id: level, label: thinking(level) })), id => wish({ thinking: id })) : level,
        }, "side");
        return [
          sentence(words.runsOf, { agent: nowName, model: nowModel, account: nowSays.account }, "side"),
          more,
          editable && levels.length > 0 && sentence(piModelOf(nowRuns.model) ? choiceWords.planCost : choiceWords.cost, {}, "side"),
        ];
      };
      const shownLabel = runs && says
        ? fill(choiceWords.brief, { agent: name, model: says.model, level: says.level ?? words.itsOwn, account: says.account, to: says.to })
        : fill(choiceWords.pending, { agent: name, model: on, account: not ? [not.zh, not.en] : words.looking });
      return h(UnfoldingAction, {
        icon: "chevron-down", words: "shown", label: shownLabel,
        short: says ? fill(choiceWords.briefShort, { agent: name, model: says.model, account: says.account, to: says.to }) : name,
        onPress: popover({ title: choiceWords.which, draw: drawPopover }),
      });
    }
    if (not) {
      const isNew = !payers.value.length && !piModelOf(choice.wish.model) && !/\bPi\b/.test(not.en);
      if (!lacks(reading)) return h(ActionRow, { key, label, end: [leave, asks([not.zh, not.en])] }, sentence(words.why, { why: [not.zh, not.en] }, "side"));
      return [
        sentence(words.why, { why: isNew ? words.noAccount : [not.zh, not.en] }, own ? "text" : "side"),
        h(ActionRow, { key, label }, h(Button, { label: isNew ? words.connect : words.setUp, tone: leads || own ? "main" : "quiet", onPress: setUp }), leave),
      ];
    }
    const mark = h(PersonMark, { name: name[host.language.value === "zh" ? 0 : 1], kind: "agent" });
    if (!runs || !says) return h(ActionRow, { key, label, end: [leave, asks(words.looking)] }, mark, sentence(words.looking, {}, "side"));
    const levels = choices().find(one => one.model === runs.model)?.levels ?? [], level = says.level ?? words.itsOwn;
    const plain = (value: Words) => sentence(["{value}", "{value}"], { value });
    const model = modelWord(editable, choice.wish, on, wish) ?? plain(says.model);
    const levelWord = editable && levels.length ? wordFor(words.level, choice.wish.thinking, level,
      levels.map(level => ({ id: level, label: thinking(level) })), id => wish({ thinking: id })) : plain(level);
    const open = openKeys?.value.includes(key);
    const more = change && openKeys && h(UnfoldingAction, {
      icon: open ? "chevron-up" : "chevron-down", words: "icon", label: fill(words.more, who), pressed: open,
      onPress: () => { openKeys.value = open ? openKeys.value.filter(id => id !== key) : [...openKeys.value, key]; },
    });
    return [
      h(ActionRow, { key, label, end: [more, (!openKeys || open) && leave, asks()] }, mark, model, levelWord),
      sentence(words.facts, { account: says.account, to: says.to }, "side"),
    ];
  };
  const lines = (going: readonly Going[], change: Change | null, label?: Words, record?: (key: string, reading: Reading) => void, openKeys?: State<readonly string[]>, leads = false, act?: LineAct): Child => {
    const last = act && going.findLast(({ agent, how, choice }) => how === "asked" && !lacks(offers.of(agent, choice.wish).value));
    return going.map(one => line(one, change, label, undefined, record, openKeys, leads, one === last ? act : undefined));
  };
  const wishWords = { both: ["{model} · {level}", "{model} · {level}"] } as const;
  const wishLine: WishLine = (one, change) => {
    const { agent, choice } = one, wish = choice.wish;
    const match = (): AgentRow | undefined => agents.value.find(row => addressKey(row.agent) === addressKey(agent) && row.place?.key === wish.at?.key);
    const pool = (): readonly Model[] => match()?.program?.models ?? models.value;
    const labelOf = (row: Model): Words => saysOf({ model: row.model, thinking: null, account: "", destination: "" }, pool(), payers.value).model;
    const describe = (runs: Runs): ReturnType<typeof saysOf> => {
      const program = match()?.program, base = saysOf(runs, pool(), payers.value);
      return program ? { ...base, model: runs.model === OWN_MODEL ? words.itsOwn : base.model, account: fill(["{name} 的账号", "{name} sign-in"], { name: program.name }) } : base;
    };
    const levelsOf = (w: Wish, reading: Reading): readonly string[] => {
      if (reading && "remote" in reading) {
        const chosen = pool().find(row => row.model === w.model);
        return chosen?.levels.length ? chosen.levels : REMOTE_LEVELS;
      }
      const id = w.model ?? (reading && "model" in reading ? reading.model : null);
      return (id ? pool().find(row => row.model === id)?.levels : undefined) ?? [];
    };
    const shownOf = (w: Wish, reading: Reading): Words => {
      if (reading && "model" in reading) {
        const says = describe(reading);
        const levels = pool().find(row => row.model === reading.model)?.levels ?? [];
        return levels.length > 1 ? fill(wishWords.both, { model: says.model, level: says.level ?? words.itsOwn }) : says.model;
      }
      if (reading && "remote" in reading) {
        const chosen = pool().find(row => row.model === w.model);
        const model = chosen ? labelOf(chosen) : w.model ? asWritten(w.model) : words.itsOwn;
        return levelsOf(w, reading).length > 1 ? fill(wishWords.both, { model, level: w.thinking ? thinking(w.thinking) : words.itsOwn }) : model;
      }
      const chosen = w.model ? pool().find(row => row.model === w.model) : undefined;
      const model = chosen ? labelOf(chosen) : w.model ? asWritten(w.model) : words.itsOwn;
      return (chosen?.levels.length ?? 0) > 1 ? fill(wishWords.both, { model, level: w.thinking ? thinking(w.thinking) : words.itsOwn }) : model;
    };
    const reading = offers.of(agent, wish).value;
    if (reading && "cannot" in reading) {
      const not = whyNot(reading.cannot, reading), isNew = !payers.value.length;
      const setup = lacks(reading);
      const body = setup
        ? h(ActionRow, { key: "wish", label: words.asked },
            sentence(words.why, { why: isNew ? words.noAccount : [not.zh, not.en] }, "side"),
            h(Button, { label: isNew ? words.connect : words.setUp, tone: "quiet", onPress: setUp }))
        : h(ActionRow, { key: "wish", label: words.asked }, sentence(words.why, { why: [not.zh, not.en] }, "side"));
      return { body, setup };
    }
    const groups = (w: Wish, r: Reading) => {
      const program = match()?.program;
      const options: Option[] = [
        { id: OWN, label: words.itsOwn },
        ...pool().filter(row => !program || row.model !== OWN_MODEL).map(row => ({ id: row.model, label: labelOf(row), ...(row.blocked ? { blocked: row.blocked } : {}) })),
      ];
      const ids = levelsOf(w, r);
      const levelOptions: Option[] = ids.length > 1 ? [{ id: OWN, label: words.itsOwn }, ...ids.map(level => ({ id: level, label: thinking(level) }))] : [];
      return { options, levelOptions };
    };
    const modelValue = state(wish.model ?? OWN), levelValue = state(wish.thinking ?? OWN);
    const chooser = h(EditableWord, {
      name: choiceWords.which,
      value: shownOf(wish, reading),
      change: { slip: (close: () => void): Child => {
        const { options, levelOptions } = groups(wish, reading);
        return [
          h(Segmented, { label: words.model, along: "column", options, value: modelValue,
            onPick: (id: string) => {
              levelValue.value = OWN;
              change({ ...wish, model: id === OWN ? null : id, thinking: null });
              if (levelsOf({ ...wish, model: id === OWN ? null : id, thinking: null }, reading).length <= 1) close();
            } }),
          levelOptions.length > 0 && h(Segmented, { label: words.level, along: "column", options: levelOptions, value: levelValue,
            onPick: (id: string) => { change({ ...wish, thinking: id === OWN ? null : id }); close(); } }),
        ];
      } },
    });
    const beside = reading && "remote" in reading ? sentence(remoteWords(reading), {}, "side")
      : reading && "model" in reading ? sentence(words.facts, { account: describe(reading).account, to: describe(reading).to }, "side")
      : sentence(words.looking, {}, "side");
    return { body: h(ActionRow, { key: "wish", label: words.asked }, chooser, beside), setup: false };
  };

  const connectedOwn = () => [...ownLines.entries()].filter(([place]) => place.isConnected);
  const connectedFields = (activeFields: ReadonlySet<HTMLElement>) => [...activeFields].filter(el => el.isConnected);
  const ownIn = (root: Element, entries: readonly (readonly [HTMLElement, OwnEntry])[]) => entries.filter(([place]) => root.contains(place));
  const findOwnForField = (element: HTMLElement, activeFields: ReadonlySet<HTMLElement>): OwnEntry | null => {
    const allOwn = connectedOwn();
    const inside = ownIn(element, allOwn);
    if (inside.length === 1) return inside[0]![1];
    if (inside.length > 1) return null;
    const allFields = connectedFields(activeFields);
    const body = element.ownerDocument?.body ?? null;
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (allFields.filter(el => parent.contains(el)).length > 1) return null;
      if (parent === body) {
        const direct = allOwn.filter(([place]) => place.parentElement === body);
        return direct.length === 1 && (direct[0]![0] === element.nextElementSibling || direct[0]![0] === element.previousElementSibling) ? direct[0]![1] : null;
      }
      const here = ownIn(parent, allOwn);
      if (here.length === 1) return here[0]![1];
      if (here.length > 1) return null;
    }
    return null;
  };

  const scope: TermsScope = {
    termsFor(element, activeFields) {
      const terms = new Map<string, Reading>();
      for (const [place, one] of shown) {
        if (place.isConnected && element.contains(place)) for (const [k, v] of one.terms) terms.set(k, v);
      }
      for (const [place, one] of extraLines) {
        if (place.isConnected && element.contains(place)) for (const [k, v] of one.terms) terms.set(k, v);
      }
      const own = findOwnForField(element, activeFields);
      if (own) for (const [k, v] of own.terms) terms.set(k, v);
      return { terms, own: own?.recipient ?? null };
    },
    termsAt(event, activeFields) {
      const allOwn = connectedOwn();
      const allFields = connectedFields(activeFields);
      const rawTarget = event.target as Node | null;
      const targetEl = rawTarget && typeof rawTarget === "object" && "nodeType" in rawTarget
        ? (rawTarget.nodeType === 1 ? rawTarget as Element : rawTarget.parentElement)
        : null;
      let own: OwnEntry | null = null;
      if (targetEl && targetEl.isConnected) {
        const body = targetEl.ownerDocument?.body ?? null;
        for (let cur: Element | null = targetEl; cur; cur = cur.parentElement) {
          if (cur === body) {
            if (allFields.length <= 1) {
              const direct = allOwn.filter(([place]) => place.parentElement === body);
              if (direct.length === 1) own = direct[0]![1];
            }
            break;
          }
          const hereOwn = ownIn(cur, allOwn);
          const hereFields = allFields.filter(el => cur.contains(el));
          if (hereOwn.length === 1 && hereFields.length <= 1) { own = hereOwn[0]![1]; break; }
          if (hereOwn.length > 1 || hereFields.length > 0) break;
        }
      } else if (allOwn.length === 1 && allFields.length <= 1) {
        own = allOwn[0]![1];
      }
      return { terms: new Map(own?.terms ?? []), own: own?.recipient ?? null };
    },
    termsUnder(place) {
      const terms = new Map<string, Reading>();
      for (const [el, one] of underLines) {
        if (el.isConnected && place.contains(el)) for (const [k, v] of one.terms) terms.set(k, v);
      }
      return terms;
    },
  };

  return {
    lines: (going, change, how) => lines(going, change, how?.label, undefined, undefined, how?.leads, how?.act),
    wishLine,
    scope,
    line(to, place, change) {
      ownLines.get(place)?.end();
      const recipient: Recipient = { agent: { person: to.agent.person, agent: to.agent.agent }, wish: to.wish ?? noWish };
      const agent = { to: "agent" as const, ...recipient.agent };
      const own = change ? { choose: change } : {};
      offers.renew();
      const release = offers.hold(recipient.agent, recipient.wish!);
      const terms = new Map<string, Reading>();
      const mounted = mount(host, place, () => {
        terms.clear();
        return line({ agent, how: "asked", choice: { target: agent, wish: recipient.wish!, ask: true }, picks: [] }, null, words.going, own, (k, r) => terms.set(k, r));
      });
      let ended = false;
      const entry: OwnEntry = {
        mounted, recipient, terms,
        end() {
          if (ended) return;
          ended = true;
          if (ownLines.get(place) === entry) ownLines.delete(place);
          mounted.end();
          release();
        },
      };
      ownLines.set(place, entry);
      return entry.end;
    },
    recipientLines(to, place, change, leaveOut) {
      extraLines.get(place)?.end();
      if (!to.length) {
        place.replaceChildren();
        return () => undefined;
      }
      const list = to.map(one => ({
        agent: { person: one.agent.person, agent: one.agent.agent },
        wish: one.wish ?? noWish,
      }));
      offers.renew();
      const release = holdAll(list);
      const terms = new Map<string, Reading>();
      const mounted = mount(host, place, () => {
        terms.clear();
        return list.map(({ agent, wish }) => {
          const target = { to: "agent" as const, ...agent };
          return line(
            { agent: target, how: "asked", choice: { target, wish, ask: true }, picks: [] },
            null,
            words.going,
            undefined,
            (k, r) => terms.set(k, r),
            undefined,
            false,
            undefined,
            {
              ...(change ? { choose: next => change(agent, next) } : {}),
              ...(leaveOut ? { leaveOut: () => leaveOut(agent) } : {}),
            },
          );
        });
      });
      let ended = false;
      const entry: UnderEntry = {
        mounted, terms,
        end() {
          if (ended) return;
          ended = true;
          if (extraLines.get(place) === entry) extraLines.delete(place);
          mounted.end();
          release();
        },
      };
      extraLines.set(place, entry);
      return entry.end;
    },
    underLine(asks, place) {
      underLines.get(place)?.end();
      offers.renew();
      const release = holdAll(asks.map(({ to, wish }) => ({ agent: to, wish })));
      const terms = new Map<string, Reading>();
      const going: readonly Going[] = asks.map(({ to, wish }) => ({ agent: to, how: "asked", choice: { target: to, wish, ask: true }, picks: [] }));
      const mounted = mount(host, place, () => {
        terms.clear();
        return lines(going, null, words.asked, (k, r) => terms.set(k, r));
      });
      let ended = false;
      const entry: UnderEntry = {
        mounted, terms,
        end() {
          if (ended) return;
          ended = true;
          if (underLines.get(place) === entry) underLines.delete(place);
          mounted.end();
          release();
        },
      };
      underLines.set(place, entry);
      return entry.end;
    },
    going: now => {
      const told = new Set<string>(), going = goingOf(now, names(), syntax, told);
      return going.length || told.size ? JSON.stringify([[...told], going.map(({ agent, how, choice, picks }) => [addressKey(agent), how, choice, picks.map(({ id }) => id)])]) : "";
    },
    strip(_picks, place, change, now) {
      sweep(place.parentElement);
      offers.renew();
      const told = new Set<string>(), going = goingOf(now, names(), syntax, told);
      for (const { how, choice: { wish }, picks } of going) if (how === "asked") for (const { id, value } of picks) {
        const had = choiceOf(value)!;
        if (canonical(had.wish) !== canonical(wish)) void Promise.resolve().then(() => place.parentElement && change(id, JSON.stringify({ ...had, wish })));
      }
      const save = now.save;
      const act = save && askOnSave ? { label: words.saveAndAsk, onPress: ({ event }: { event: Event }) => askOnSave(save, event) } : undefined;
      if (going.length || told.size) {
        const release = holdAll(going.filter(({ how }) => how === "asked").map(({ agent, choice: { wish } }) => ({ agent, wish })));
        const terms = new Map<string, Reading>();
        const openKeys = state<readonly string[]>([]);
        const mounted = mount(host, place, () => {
          terms.clear();
          return [
            told.size > 0 && sentence(words.tells, { names: asWritten([...told].join(host.language.value === "zh" ? "、" : ", ")) }, "side"),
            lines(going, change, words.going, (k, r) => terms.set(k, r), openKeys, false, act),
          ];
        });
        shown.set(place, { mounted, seen: false, terms, release });
      }
    },
    end() {
      for (const { mounted, release } of shown.values()) { mounted.end(); release(); }
      shown.clear();
      for (const one of [...ownLines.values()]) one.end();
      for (const one of [...extraLines.values()]) one.end();
      for (const one of [...underLines.values()]) one.end();
    },
  };
}

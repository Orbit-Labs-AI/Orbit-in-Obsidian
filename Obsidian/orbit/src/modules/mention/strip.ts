import type { PickedItem, StripNow, TriggerCode } from "../../contracts/editor.ts";
import { whyNot } from "../../contracts/agent.ts";
import { addressKey, canonical, choiceOf, noWish, recipients, type Address, type Choice, type Runs, type Wish } from "../../contracts/mention.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { ActionRow, Button, EditableWord, UnfoldingAction, asWritten, fill, h, mount, sentence, state, type Child, type Host, type Live, type Mounted, type Words } from "../../ui/index.ts";
import { nameOf, type AgentRow } from "./list.ts";
import { fieldTree, nowhere, read, type Names } from "./names.ts";
import type { Offers, Reading } from "./offers.ts";
import { remoteWords } from "./question.ts";
import { words } from "./words.ts";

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
function payerOf({ account }: Runs, models: readonly Model[], payers: readonly Payer[]): Words {
  const payer = payers.find(one => one.account === account);
  if (!payer) return fill(words.account, { account });
  const { provider } = payer, name = models.find(one => one.provider === provider)?.providerName ?? provider;
  return payers.filter(one => one.provider === provider).length > 1 ? fill(words.oneAccount, { provider: name, label: payer.label }) : fill(words.onlyAccount, { provider: name });
}

export const saysOf = (runs: Runs, models: readonly Model[], payers: readonly Payer[]) => ({
  model: asWritten(models.find(({ model }) => model === runs.model)?.name ?? runs.model),
  account: payerOf(runs, models, payers),
  level: runs.thinking === null ? null : asWritten(runs.thinking),
  to: asWritten(runs.destination),
});

function wordFor(name: Words, now: string | null, value: Words, options: readonly { readonly id: string; readonly label: Words; readonly blocked?: Words | undefined }[], change: (id: string | null) => void): Child {
  const all = [{ id: OWN, label: words.itsOwn }, ...options], held = state(now ?? OWN);
  const chosen = { peek: () => held.peek(), get value() { return held.value; }, set value(id: string) { held.value = id; change(id === OWN ? null : id); } };
  return h(EditableWord, { name, value, change: { options: all, value: chosen as typeof held } });
}

export function stripOf({ host, agents, models, payers, offers, names, setUp, askOnSave }: Around): Required<Pick<TriggerCode, "going" | "strip">> & { lines(going: readonly Going[], change: Change | null, how?: { readonly label?: Words; readonly leads?: true; readonly act?: LineAct | undefined }): Child; end(): void } {
  const syntax = fieldTree();
  const shown = new Map<HTMLElement, { readonly mounted: Mounted; seen: boolean }>(), isOpen = state(false);
  const sweep = (parent: HTMLElement | null): void => {
    for (const [line, one] of shown) {
      if (line.isConnected && line.parentElement !== parent) one.seen = true;
      else if (one.seen || line.parentElement === null) { one.mounted.end(); shown.delete(line); }
    }
  };
  /** `several`: each line then says whom it is about. `leads`: the way to what is missing is the one act of this place. */
  const line = ({ agent, how, choice, picks }: Going, change: Change | null, label: Words, several: boolean, leads: boolean, act: LineAct | undefined): Child => {
    const name = nameOf(agents.value, agent), can = agents.value.some(one => one.can && addressKey(one.agent) === addressKey(agent));
    const set = (next: Partial<Choice>): void => { for (const { id } of picks) change?.(id, JSON.stringify({ ...choice, ...next })); };
    const wish = (next: Partial<Wish>): void => set({ wish: { ...choice.wish, ...next } });
    const who = { agent: name }, key = addressKey(agent);
    if (how === "pasted") return can && h(ActionRow, { key, label }, sentence(words.pasted, who, "side"));
    if (how === "lost") return h(ActionRow, { key, label }, sentence(words.lost, who, "side"));
    if (how === "named") return h(ActionRow, { key, label }, sentence(can ? words.named : words.idle, who, "side"), can && h(Button, { label: words.ask, onPress: () => set({ ask: true }) }));
    const leave = change && h(UnfoldingAction, { icon: "x", words: "icon", label: words.leaveOut, onPress: () => set({ ask: false }) });
    if (!can && change) return h(ActionRow, { key, label }, sentence(words.stuck, who, "side"), leave);
    /** It keeps its place while it can't be pressed, so that nothing moves and nobody looks for it. */
    const asks = (blocked?: Words): Child => act && h(Button, { label: act.label, tone: "main", blocked, onPress: act.onPress });
    const reading = offers.of(agent, choice.wish).value, runs = reading && "model" in reading ? reading : null, not = reading && "cannot" in reading ? whyNot(reading.cannot, reading) : null;
    if (reading && "remote" in reading) return h(ActionRow, { key, label, end: [leave, asks()] }, sentence(remoteWords(reading), {}, "side"));
    const says = runs && saysOf(runs, models.value, payers.value), named = models.value.find(one => one.model === choice.wish.model)?.name;
    const on = says?.model ?? (named ? asWritten(named) : words.itsOwn);
    const model = !change || !models.value.length ? on : wordFor(words.model, choice.wish.model, on, models.value.map(({ model, name, blocked }) => ({ id: model, label: asWritten(name), ...blocked ? { blocked } : {} })), id => wish({ model: id, thinking: null }));
    if (not) {
      const isNew = !payers.value.length;
      if (!lacks(reading)) return h(ActionRow, { key, label, end: [leave, asks([not.zh, not.en])] }, sentence(words.why, { why: [not.zh, not.en] }, "side"));
      return h(ActionRow, { key, label, end: [leave, h(Button, { label: isNew ? words.connect : words.setUp, tone: leads ? "main" : "quiet", onPress: setUp })] }, sentence(words.why, { why: isNew ? words.noAccount : [not.zh, not.en] }, "side"));
    }
    const runsOn = (account: Words): Child => several ? sentence(words.runsOf, { ...who, model, account }, "side") : sentence(words.runs, { model, account }, "side");
    if (!runs || !says) return h(ActionRow, { key, label, end: [leave, asks(words.looking)] }, runsOn(words.looking));
    const levels = models.value.find(one => one.model === runs.model)?.levels ?? [], level = says.level ?? words.itsOwn;
    const more = sentence(words.thinks, { to: says.to, level: change && levels.length ? wordFor(words.level, choice.wish.thinking, level, levels.map(level => ({ id: level, label: asWritten(level) })), id => wish({ thinking: id })) : level }, "side");
    const narrow = host.home.win.peek().matchMedia("(hover: none)").matches;
    const end = [
      h(UnfoldingAction, { icon: isOpen.value ? "chevron-up" : "chevron-down", words: "icon", label: words.more, pressed: isOpen.value, onPress: () => { isOpen.value = !isOpen.value; } }),
      !narrow && leave,
      asks(),
    ];
    return [
      h(ActionRow, { key, label, end }, runsOn(says.account)),
      isOpen.value && h(ActionRow, { key: `${key} more`, label: words.more }, more, narrow && change && h(Button, { label: words.leaveOut, onPress: () => set({ ask: false }) })),
    ];
  };
  const lines = (going: readonly Going[], change: Change | null, { label = words.going, leads = false, act }: { readonly label?: Words; readonly leads?: boolean; readonly act?: LineAct | undefined } = {}): Child => {
    const last = act && going.findLast(({ agent, how, choice }) => how === "asked" && !lacks(offers.of(agent, choice.wish).value));
    return going.map(one => line(one, change, label, going.length > 1, leads, one === last ? act : undefined));
  };
  return {
    lines,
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
      if (going.length || told.size) shown.set(place, { mounted: mount(host, place, () => [
        told.size > 0 && sentence(words.tells, { names: asWritten([...told].join(host.language.value === "zh" ? "、" : ", ")) }, "side"),
        lines(going, change, { act }),
      ]), seen: false });
    },
    end() { for (const { mounted } of shown.values()) mounted.end(); shown.clear(); },
  };
}

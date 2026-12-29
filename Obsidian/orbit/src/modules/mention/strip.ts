import type { PickedItem, StripNow, TriggerCode } from "../../contracts/editor.ts";
import { whyNot } from "../../contracts/agent.ts";
import { addressKey, canonical, choiceOf, noWish, recipients, type Address, type AskingBox, type Choice, type Runs, type Wish } from "../../contracts/mention.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { levelName } from "../../shared/model/levels.ts";
import { ActionRow, Button, EditableWord, UnfoldingAction, asWritten, fill, h, mount, popover, sentence, state, type Child, type Host, type Live, type Mounted, type Words } from "../../ui/index.ts";
import { nameOf, type AgentRow } from "./list.ts";
import { read, type Look, type Names } from "./names.ts";
import type { Offers } from "./offers.ts";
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
}
export interface Going {
  readonly agent: Extract<Address, { to: "agent" }>;
  readonly how: "asked" | "named" | "lost" | "pasted";
  readonly choice: Choice;
  readonly picks: readonly PickedItem[];
}
const nowhere: Look = { place: () => null, is: () => "unknown" };

export function goingOf({ text, picks, lapsed }: StripNow, names: Names): readonly Going[] {
  if (!picks.length && !lapsed.length && !/@|obsidian:\/\/orbit\?agent=/.test(text)) return [];
  const tree = parse(text), { to, dropped } = recipients(picks, tree, null, lapsed), asked = new Map(to.map(({ agent, wish }) => [addressKey({ to: "agent", ...agent }), wish ?? noWish]));
  const all = new Map<string, Going>();
  for (const pick of [...picks, ...lapsed]) {
    const choice = choiceOf(pick.value);
    if (choice?.target.to !== "agent") continue;
    const key = addressKey(choice.target), had = all.get(key), how = asked.has(key) ? "asked" : had?.how === "lost" || dropped.includes(pick) ? "lost" : "named";
    const wish = asked.get(key), sent = wish ? { target: choice.target, wish, ask: true } : had?.choice.ask ? had.choice : choice;
    all.set(key, { agent: choice.target, how, choice: sent, picks: [...had?.picks ?? [], pick] });
  }
  for (const { target } of read(tree, names, nowhere).names) {
    if (target.to === "agent" && !all.has(addressKey(target))) all.set(addressKey(target), { agent: target, how: "pasted", choice: { target, wish: noWish, ask: false }, picks: [] });
  }
  return [...all.values()];
}

type Change = (id: string, value: string) => void;
const OWN = "";
const thinking = (level: string): Words => { const { zh, en } = levelName(level); return [zh, en]; };
const choiceWords = {
  which: ["模型和思考档位", "Model and thinking level"],
  brief: ["{model} · {level}", "{model} · {level}"],
  using: ["{model} · {account}", "{model} · {account}"],
  cost: ["思考得越多，回答越慢，费用越高。", "More thinking makes answers slower and costs more."],
} as const;
function payerOf({ account }: Runs, models: readonly Model[], payers: readonly Payer[]): Words {
  const payer = payers.find(one => one.account === account);
  if (!payer) return fill(words.account, { account });
  const { provider } = payer, name = models.find(one => one.provider === provider)?.providerName ?? provider;
  return payers.filter(one => one.provider === provider).length > 1 ? fill(words.oneAccount, { provider: name, label: payer.label }) : fill(words.onlyAccount, { provider: name });
}

export const saysOf = (runs: Runs, models: readonly Model[], payers: readonly Payer[]) => ({
  model: asWritten(models.find(({ model }) => model === runs.model)?.name ?? runs.model),
  account: payerOf(runs, models, payers),
  level: runs.thinking === null ? null : thinking(runs.thinking),
  to: asWritten(runs.destination),
});

function wordFor(name: Words, now: string | null, value: Words, options: readonly { readonly id: string; readonly label: Words; readonly blocked?: Words | undefined }[], change: (id: string | null) => void): Child {
  const all = [{ id: OWN, label: words.itsOwn }, ...options], held = state(now ?? OWN);
  const chosen = { peek: () => held.peek(), get value() { return held.value; }, set value(id: string) { held.value = id; change(id === OWN ? null : id); } };
  return h(EditableWord, { name, value, change: { options: all, value: chosen as typeof held } });
}

export function stripOf({ host, agents, models, payers, offers, names }: Around): Required<Pick<TriggerCode, "going" | "strip">> & {
  lines(going: readonly Going[], change: Change | null, label?: Words): Child;
  line: AskingBox["line"];
  end(): void;
} {
  const shown = new Map<HTMLElement, { readonly mounted: Mounted; seen: boolean }>(), isOpen = state(false);
  const sweep = (parent: HTMLElement | null): void => {
    for (const [line, one] of shown) {
      if (line.isConnected && line.parentElement !== parent) one.seen = true;
      else if (one.seen || line.parentElement === null) { one.mounted.end(); shown.delete(line); }
    }
  };
  const line = ({ agent, how, choice, picks }: Going, change: Change | null, label: Words = words.going, own?: { choose?: (wish: Wish) => void }): Child => {
    const name = nameOf(agents.value, agent), can = agents.value.some(one => one.can && addressKey(one.agent) === addressKey(agent));
    const set = (next: Partial<Choice>): void => { for (const { id } of picks) change?.(id, JSON.stringify({ ...choice, ...next })); };
    const editable = change || own?.choose;
    const wish = (next: Partial<Wish>): void => {
      const wish = { ...choice.wish, ...next };
      if (own?.choose) own.choose(wish);
      else set({ wish });
    };
    const who = { agent: name }, key = addressKey(agent);
    if (how === "pasted") return can && h(ActionRow, { key, label }, sentence(words.pasted, who, "side"));
    if (how === "lost") return h(ActionRow, { key, label }, sentence(words.lost, who, "side"));
    if (how === "named") return h(ActionRow, { key, label }, sentence(can ? words.named : words.idle, who, "side"), can && h(Button, { label: words.ask, onPress: () => set({ ask: true }) }));
    const leave = change && h(UnfoldingAction, { icon: "x", words: "icon", label: words.leaveOut, onPress: () => set({ ask: false }) });
    if (!can && change) return h(ActionRow, { key, label }, sentence(words.stuck, who, "side"), leave);
    const reading = offers.of(agent, choice.wish).value, runs = reading && "model" in reading ? reading : null, not = reading && "cannot" in reading ? whyNot(reading.cannot, reading) : null;
    const says = runs && saysOf(runs, models.value, payers.value), named = models.value.find(one => one.model === choice.wish.model)?.name;
    const on = says?.model ?? (named ? asWritten(named) : words.itsOwn);
    const model = !editable || !models.value.length ? on : wordFor(words.model, choice.wish.model, on, models.value.map(({ model, name, blocked }) => ({ id: model, label: asWritten(name), ...blocked ? { blocked } : {} })), id => wish({ model: id, thinking: null }));
    if (!runs || !says) {
      const account: Words = not ? [not.zh, not.en] : words.looking;
      if (own) return h(UnfoldingAction, { icon: "chevron-down", words: "shown", label: account,
        onPress: popover({ title: choiceWords.which, draw: () => sentence(choiceWords.using, { model, account }, "side") }) });
      return h(ActionRow, { key, label }, sentence(words.runs, { ...who, model, account }, "side"), leave);
    }
    const levels = models.value.find(one => one.model === runs.model)?.levels ?? [], level = says.level ?? words.itsOwn;
    const more = sentence(words.thinks, { to: says.to, level: editable && levels.length ? wordFor(words.level, choice.wish.thinking, level, levels.map(level => ({ id: level, label: thinking(level) })), id => wish({ thinking: id })) : level }, "side");
    if (own) return h(UnfoldingAction, {
      icon: "chevron-down", words: "shown", label: fill(choiceWords.brief, { model: says.model, level }),
      onPress: popover({ title: choiceWords.which, draw: () => [
        sentence(choiceWords.using, { model, account: says.account }, "side"), more,
        editable && levels.length > 0 && sentence(choiceWords.cost, {}, "side"),
      ] }),
    });
    const end = [
      h(UnfoldingAction, { icon: isOpen.value ? "chevron-up" : "chevron-down", words: "icon", label: words.more, pressed: isOpen.value, onPress: () => { isOpen.value = !isOpen.value; } }),
      leave,
    ];
    return [
      h(ActionRow, { key, label, end }, sentence(words.runs, { ...who, model, account: says.account }, "side")),
      isOpen.value && h(ActionRow, { key: `${key} more`, label: words.more }, more),
    ];
  };
  const lines = (going: readonly Going[], change: Change | null, label?: Words): Child => going.map(one => line(one, change, label));
  return {
    lines,
    line(to, place, change) {
      const agent = { to: "agent" as const, ...to.agent };
      const own = change ? { choose: change } : {};
      const box = mount(host, place, () => line({ agent, how: "asked", choice: { target: agent, wish: to.wish ?? noWish, ask: true }, picks: [] }, null, words.going, own));
      return () => box.end();
    },
    going: now => {
      const going = goingOf(now, names());
      return going.length ? JSON.stringify(going.map(({ agent, how, choice, picks }) => [addressKey(agent), how, choice, picks.map(({ id }) => id)])) : "";
    },
    strip(_picks, place, change, now) {
      sweep(place.parentElement);
      offers.renew();
      const going = goingOf(now, names());
      for (const { how, choice: { wish }, picks } of going) if (how === "asked") for (const { id, value } of picks) {
        const had = choiceOf(value)!;
        if (canonical(had.wish) !== canonical(wish)) void Promise.resolve().then(() => place.parentElement && change(id, JSON.stringify({ ...had, wish })));
      }
      if (going.length) shown.set(place, { mounted: mount(host, place, () => lines(going, change)), seen: false });
    },
    end() { for (const { mounted } of shown.values()) mounted.end(); shown.clear(); },
  };
}

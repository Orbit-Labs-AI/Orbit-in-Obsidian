import type { PickedItem, StripNow, TriggerCode } from "../../contracts/editor.ts";
import { addressKey, choiceOf, noWish, recipients, type Address, type Choice, type Wish } from "../../contracts/mention.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { ActionRow, Button, EditableWord, UnfoldingAction, asWritten, h, mount, sentence, state, type Child, type Host, type Live, type Mounted, type Words } from "../../ui/index.ts";
import { nameOf, type AgentRow } from "./list.ts";
import { read, type Look, type Names } from "./names.ts";
import { words } from "./words.ts";

export interface Model { readonly model: string; readonly name: string; readonly levels: readonly string[]; readonly blocked: Words | null }
export interface Around {
  readonly host: Host;
  readonly agents: Live<readonly AgentRow[]>;
  readonly models: Live<readonly Model[]>;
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
  const tree = parse(text), { to, dropped } = recipients(picks, tree, null, lapsed), asked = new Set(to.map(({ agent }) => addressKey({ to: "agent", ...agent })));
  const all = new Map<string, Going>();
  for (const pick of [...picks, ...lapsed]) {
    const choice = choiceOf(pick.value);
    if (choice?.target.to !== "agent") continue;
    const key = addressKey(choice.target), had = all.get(key), how = asked.has(key) ? "asked" : had?.how === "lost" || dropped.includes(pick) ? "lost" : "named";
    all.set(key, { agent: choice.target, how, choice: had?.choice.ask ? had.choice : choice, picks: [...had?.picks ?? [], pick] });
  }
  for (const { target } of read(tree, names, nowhere).names) {
    if (target.to === "agent" && !all.has(addressKey(target))) all.set(addressKey(target), { agent: target, how: "pasted", choice: { target, wish: noWish, ask: false }, picks: [] });
  }
  return [...all.values()];
}

const OWN = "";
function wordFor(name: Words, now: string | null, options: readonly { readonly id: string; readonly label: Words; readonly blocked?: Words | undefined }[], change: (id: string | null) => void): Child {
  const all = [{ id: OWN, label: words.itsOwn }, ...options], held = state(now ?? OWN);
  const value = { peek: () => held.peek(), get value() { return held.value; }, set value(id: string) { held.value = id; change(id === OWN ? null : id); } };
  return h(EditableWord, { name, value: all.find(({ id }) => id === (now ?? OWN))?.label ?? asWritten(now!), change: { options: all, value: value as typeof held } });
}

export function stripOf({ host, agents, models, names }: Around): Required<Pick<TriggerCode, "going" | "strip">> & { lines(going: readonly Going[], change: (id: string, value: string) => void, label?: Words): Child; end(): void } {
  const shown = new Map<HTMLElement, { readonly mounted: Mounted; seen: boolean }>();
  const sweep = (parent: HTMLElement | null): void => {
    for (const [line, one] of shown) {
      if (line.isConnected && line.parentElement !== parent) one.seen = true;
      else if (one.seen || line.parentElement === null) { one.mounted.end(); shown.delete(line); }
    }
  };
  const line = ({ agent, how, choice, picks }: Going, change: (id: string, value: string) => void, label: Words = words.going): Child => {
    const name = nameOf(agents.value, agent), can = agents.value.some(one => one.can && addressKey(one.agent) === addressKey(agent));
    const set = (next: Partial<Choice>): void => { for (const { id } of picks) change(id, JSON.stringify({ ...choice, ...next })); };
    const wish = (next: Partial<Wish>): void => set({ wish: { ...choice.wish, ...next } });
    const model = models.value.find(one => one.model === choice.wish.model);
    const who = { agent: name }, key = addressKey(agent);
    if (how === "pasted") return can && h(ActionRow, { key, label }, sentence(words.pasted, who, "side"));
    if (how === "lost") return h(ActionRow, { key, label }, sentence(words.lost, who, "side"));
    if (how === "named") return h(ActionRow, { key, label }, sentence(can ? words.named : words.idle, who, "side"), can && h(Button, { label: words.ask, onPress: () => set({ ask: true }) }));
    const said = !can ? sentence(words.stuck, who, "side") : !models.value.length ? sentence(words.asks, who, "side") : sentence(words.asksWith, {
      ...who,
      model: wordFor(words.model, choice.wish.model, models.value.map(({ model, name, blocked }) => ({ id: model, label: asWritten(name), ...blocked ? { blocked } : {} })), id => wish({ model: id, thinking: null })),
      level: wordFor(words.level, choice.wish.thinking, (model?.levels ?? []).map(level => ({ id: level, label: asWritten(level) })), id => wish({ thinking: id })),
    }, "side");
    return h(ActionRow, { key, label }, said, h(UnfoldingAction, { icon: "x", words: "icon", label: words.leaveOut, onPress: () => set({ ask: false }) }));
  };
  const lines = (going: readonly Going[], change: (id: string, value: string) => void, label?: Words): Child => going.map(one => line(one, change, label));
  return {
    lines,
    going: now => {
      const going = goingOf(now, names());
      return going.length ? JSON.stringify(going.map(({ agent, how, choice, picks }) => [addressKey(agent), how, choice, picks.map(({ id }) => id)])) : "";
    },
    strip(_picks, place, change, now) {
      sweep(place.parentElement);
      const going = goingOf(now, names());
      if (going.length) shown.set(place, { mounted: mount(host, place, () => lines(going, change)), seen: false });
    },
    end() { for (const { mounted } of shown.values()) mounted.end(); shown.clear(); },
  };
}

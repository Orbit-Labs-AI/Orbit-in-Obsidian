import { localRights } from "../../contracts/access.ts";
import { itemRules, type ItemRule, type ItemTalk } from "../../contracts/comment-items.ts";
import { itemRefusals } from "../../contracts/comment.ts";
import { Refusal, type By, type Context, type Item, type Key, type Look, type Stay } from "../../kernel/index.ts";
import type { TargetPrivacy } from "../../shared/privacy.ts";
import { PrivateGate } from "./read/scope.ts";

type Owner = Item<{ readonly kind: string }, ItemRule>;
export const isItem = (on: Key) => !on.startsWith("file:");
const itemKind = (on: Key) => on.slice(0, on.indexOf(":"));

function owner(rules: readonly Owner[], kind: string) {
  const found = rules.filter(one => one.data.kind === kind);
  return found.length === 1 ? found[0] : undefined;
}

function itemTalk(rule: ItemRule | undefined, on: Key, gate: PrivateGate): ItemTalk {
  if (!rule) return { is: "missing" };
  const talk = rule.of(on, gate.itemLook());
  return "private" in talk && talk.private && !gate.check() ? { is: "missing" } : talk;
}

export const itemScope = (talk: ItemTalk): TargetPrivacy => "private" in talk ? talk.private ? "private" : "shared" : "unknown";
export const barrierOf = (talk: ItemTalk) => talk.is === "open" ? null : talk.is === "closed" ? talk.says : itemRefusals[talk.is];

export function mayResolveAll(here: Pick<Stay, "workspace" | "me" | "role">, by: By, allowed?: boolean) {
  return !by.agent && (allowed === true || localRights(here, by).maintains);
}

export function writable(talk: ItemTalk) {
  if (talk.is !== "open") throw new Refusal(talk.is, barrierOf(talk)!);
  return talk;
}

export function discussions(context: Context) {
  let rules: readonly Owner[] = [];
  context.defer(context.items(itemRules, now => { rules = now; }));

  async function load(kind: string) {
    const item = owner(rules, kind);
    if (!item || item.code) return item?.code;
    await item.load();
    return owner(rules, kind)?.code;
  }

  return {
    async ask(on: Key, eye: Look, gate = new PrivateGate(eye, context.me)) {
      return itemTalk(await load(itemKind(on)), on, gate);
    },
    current(on: Key, eye: Look) {
      return itemTalk(owner(rules, itemKind(on))?.code, on, new PrivateGate(eye, context.me));
    },
  };
}
export type Discussions = ReturnType<typeof discussions>;

export function watchItem(stay: Stay, on: Key, show: (talk: ItemTalk) => void) {
  let active: Owner | undefined, stop: (() => void) | undefined;
  const refresh = () => show(itemTalk(active?.code, on, new PrivateGate(stay, stay.me)));
  const watch = stay.items(itemRules, rules => {
    stop?.();
    const item = active = owner(rules, itemKind(on));
    refresh();
    const track = () => {
      if (active !== item || stay.signal.aborted) return;
      stop = item?.code?.watch?.(on, stay, refresh);
      refresh();
    };
    if (item && !item.code) void item.load().then(track, () => { if (active === item) refresh(); });
    else track();
  });
  const rights = stay.rights(refresh);
  return () => { active = undefined; watch(); rights(); stop?.(); };
}

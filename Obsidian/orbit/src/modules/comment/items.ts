import { localRights } from "../../contracts/access.ts";
import { itemRefusals, itemRules, type ItemLook, type ItemRule, type ItemTalk } from "../../contracts/comment.ts";
import { Refusal, type By, type Context, type Item, type Key, type Look, type Stay } from "../../kernel/index.ts";
import type { TargetPrivacy } from "../../shared/privacy.ts";

export interface PrivateGate {
  readonly listScope: "shared" | undefined;
  readonly check: () => boolean;
}

export function createPrivateGate(eye: Look, me: string, forceSharedList = false): PrivateGate {
  let allowed: boolean | undefined;
  return {
    listScope: forceSharedList || eye.by.person !== me ? "shared" : undefined,
    check: () => allowed ??= eye.by.person === me && eye.readPrivate(),
  };
}

export function scopedItemLook(eye: Look, gate: PrivateGate): ItemLook {
  return {
    by: eye.by,
    get: (of, key) => {
      const row = eye.get(of, key);
      if (!row) return undefined;
      return !row.$.private || gate.check() ? row : undefined;
    },
    all: function* (of, requested) {
      for (const row of eye.all(of, requested ?? gate.listScope)) {
        if (!row.$.private || gate.check()) yield row;
      }
    },
    fate: (of, key) => {
      const row = eye.get(of, key);
      if (row?.$.private && !gate.check()) return "unknown";
      return eye.fate(of, key);
    },
    wrote: (of, key, field, member) => {
      const row = eye.get(of, key);
      if (row?.$.private && !gate.check()) return null;
      return eye.wrote(of, key, field, member);
    },
  };
}

type Owner = Item<{ readonly kind: string }, ItemRule>;
export const isItem = (on: Key) => !on.startsWith("file:");
export const itemKind = (on: Key) => on.slice(0, on.indexOf(":"));

function owner(rules: readonly Owner[], kind: string) {
  const found = rules.filter(one => one.data.kind === kind);
  return found.length === 1 ? found[0] : undefined;
}

export function itemTalk(rule: ItemRule | undefined, on: Key, eye: Look, gate: PrivateGate): ItemTalk {
  if (!rule) return { is: "missing" };
  const talk = rule.of(on, scopedItemLook(eye, gate));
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
    load,
    async ask(on: Key, eye: Look) {
      return itemTalk(await load(itemKind(on)), on, eye, createPrivateGate(eye, context.me));
    },
    current(on: Key, eye: Look) {
      return itemTalk(owner(rules, itemKind(on))?.code, on, eye, createPrivateGate(eye, context.me));
    },
  };
}
export type Discussions = ReturnType<typeof discussions>;

export function watchItem(stay: Stay, on: Key, show: (talk: ItemTalk) => void) {
  let active: Owner | undefined, stop: (() => void) | undefined;
  const refresh = () => show(itemTalk(active?.code, on, stay, createPrivateGate(stay, stay.me)));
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

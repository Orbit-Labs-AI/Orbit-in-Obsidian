import { reminded } from "../../contracts/calendar.ts";
import { showing } from "../../contracts/detail.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { inboxModule, inboxView, listWaiting, waiting, type Listed, type WaitingSource } from "../../contracts/inbox.ts";
import { here, limits, notifyModule, rememberTold, systemBanners, thisDevice, told, withdrawTold, type Matter } from "../../contracts/notify.ts";
import { banners } from "../../contracts/services.ts";
import { implement, Refusal, type Item, type Key, type Speaker, type Stop } from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { reminder, waitingMatter } from "./matters.ts";
import { messages, refusal, tell } from "./tell.ts";

export default implement(notifyModule, context => {
  const system = context.has(banners) ? context.use(banners) : undefined;
  const ui = context.has(screens) ? context.use(screens) : undefined;
  const open = new Set<Key>(), track = messages(context);
  let sources: readonly Item<{}, WaitingSource>[] = [], entries: readonly Listed[] = [], missing = new Set<string>();
  let identity: IdentityReads | undefined, daily: Matter | undefined;
  let ready = false, blocked: string | undefined;
  const schedule = () => context.work.once("tell", "soon", deliver, context.own);
  context.items(identityReads, items => { identity = items[0]?.code; });
  context.items(waiting, items => { sources = items; });
  context.hear(showing, ({ item, open: shown }) => { if (shown) open.add(item); else open.delete(item); });
  context.hear(reminded, value => { daily = reminder(context, value); schedule(); });
  context.live(here, {}, rows => {
    if (blocked && !rows[0]?.refused) { blocked = undefined; schedule(); }
  });
  let stop: Stop | undefined;
  context.modules(() => {
    if (!context.isOn(inboxModule)) {
      stop?.();
      stop = undefined;
      entries = [];
      ready = false;
    } else if (!stop) stop = context.answer(listWaiting, { limit: limits.remembered }, answer => {
      entries = answer.entries;
      missing = new Set(answer.missing.map(row => row.source));
      ready = true;
      schedule();
    });
  });

  async function deliver(caller: Speaker) {
    const state = context.own.get(here, thisDevice);
    const known = new Set(state?.sources);
    const fresh: Matter[] = [], quiet: Matter[] = [];
    const mode = context.setting(systemBanners);
    const front = !system || system.inFront;
    const looking = front && ui?.visible?.(inboxView);
    const byMatter = new Map<string, Listed>();
    const consider = (one: Matter, skip: boolean, entry?: Listed) => {
      if (context.own.get(told, one.matter)) return;
      if (skip || looking || front && one.item && open.has(one.item) || !front && mode === "off" || one.kind !== "always" && !context.setting(one.kind)) quiet.push(one);
      else {
        fresh.push(one);
        if (entry) byMatter.set(one.matter, entry);
      }
    };
    for (const entry of entries) {
      const one = waitingMatter(context, entry, identity);
      if (one) consider(one, entry.read || !known.has(entry.source), entry);
    }
    if (daily) consider(daily, false);
    if (ready) for (const item of sources) if (!missing.has(item.id)) known.add(item.id);
    const added = ready && (!state?.sources || known.size !== state.sources.length);
    for (let i = 0; i < quiet.length; i += limits.atOnce) await caller.call(rememberTold, {
      told: quiet.slice(i, i + limits.atOnce).map(({ matter, group }) => ({ matter, group, quiet: true })),
    });
    if (added) await caller.call(rememberTold, { told: [], sources: [...known] });
    if (!front && blocked && blocked === system?.state) return;
    if (fresh.length && state?.refused && !front) {
      blocked = undefined;
      await caller.call(rememberTold, { told: [], refused: false });
    }
    for (const one of fresh) {
      const { matter, group } = one;
      await caller.call(rememberTold, { told: [{ matter, group }] });
      if (context.signal.aborted) return;
      const entry = byMatter.get(matter);
      const source = entry && sources.find(item => item.id === entry.source);
      if (await tell(track, context, ui, front ? undefined : system, mode === "text", [one], async () => {
        if (source && entry) return (source.code ?? await source.load()).opens?.(entry);
      })) continue;
      if (context.signal.aborted) return;
      blocked = system?.state;
      await caller.call(withdrawTold, { back: [matter] }, { expect: context.own.get(told, matter)!.$.revision });
      await caller.call(rememberTold, { told: [], refused: true });
      refusal(track, ui);
      break;
    }
  }

  return {
    alarms: schedule,
    operations: {
      rememberTold(tx, input) {
        if (tx.by.agent) throw new Refusal("not-allowed", rememberTold.name);
        for (const { matter, group, quiet } of input.told) {
          if (tx.get(told, matter)) continue;
          tx.create(told, { group, ...(!quiet && { at: tx.now }) }, { key: matter });
        }
        if (input.sources || input.refused !== undefined) {
          const patch = { ...(input.sources && { sources: input.sources }), ...(input.refused !== undefined && { refused: input.refused ? tx.now : null }) };
          if (tx.get(here, thisDevice)) tx.change(here, thisDevice, patch);
          else tx.create(here, { ...(input.sources && { sources: input.sources }), ...(input.refused && { refused: tx.now }) }, { key: thisDevice });
        }
      },
      withdrawTold(tx, { back }) {
        if (tx.by.agent) throw new Refusal("not-allowed", withdrawTold.name);
        for (const key of back) tx.delete(told, key);
      },
    },
    gives: {
      "notify.mobile-banners": (_, show) => show([{ kind: "says", id: "notify.mobile", says: banners.missing, places: {} }]),
    },
  };
});

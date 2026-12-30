import { reminded } from "../../contracts/calendar.ts";
import { showing } from "../../contracts/detail.ts";
import { fileRegister, registerChanged, type FileRegister } from "../../contracts/document.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { inboxModule, inboxView, listWaiting, waiting, type Listed, type WaitingSource } from "../../contracts/inbox.ts";
import { groupMinutes, here, limits, mobileBanners, notifyModule, quietHours, rememberTold, systemBanners, thisDevice, told, withdrawTold, type Matter } from "../../contracts/notify.ts";
import { banners } from "../../contracts/services.ts";
import { preference, setSubscription, subscriptionKey, subscriptionSubject, subscriptions, topic } from "../../contracts/subscriptions.ts";
import { digest, implement, Refusal, type Item, type Key, type Speaker, type Stop } from "../../kernel/index.ts";
import { screens } from "../../ui/index.ts";
import { check } from "./check.ts";
import { reminder, waitingMatter } from "./matters.ts";
import { followNews } from "./news.ts";
import { personalReports } from "./old.ts";
import { pace, restUntil } from "./pace.ts";
import { followed, following } from "./subscriptions.ts";
import { messages, refusal, tell } from "./tell.ts";

export default implement(notifyModule, context => {
  const system = context.has(banners) ? context.use(banners) : undefined;
  const ui = context.has(screens) ? context.use(screens) : undefined;
  const open = new Set<Key>(), { track, keep } = messages(context);
  const began = context.now(), old = (one: Matter) => !one.from || Date.parse(one.from) <= began;
  let sources: readonly Item<{}, WaitingSource>[] = [], entries: readonly Listed[] = [], missing = new Set<string>();
  let identity: IdentityReads | undefined, daily: Matter | undefined;
  let ready = false, blocked: string | undefined;
  const schedule = () => context.work.once("tell", "soon", deliver, context.own);
  let files: FileRegister | undefined;
  const news = followNews(context, schedule, () => files), tests = check(context, system);
  const current = ({ subject }: Matter) => !subject || !!subscriptionSubject(context, subject, files) && preference(context, subject)?.mode !== "mute";
  system?.changed?.(schedule, context.signal);
  let resting: string | null = null;
  context.settings([groupMinutes, quietHours, systemBanners], schedule);
  context.items(identityReads, items => { identity = items[0]?.code; });
  context.hear(showing, ({ item, open: shown }) => { if (shown) open.add(item); else open.delete(item); });
  context.hear(reminded, value => { daily = reminder(context, value); schedule(); });
  context.live(here, {}, rows => {
    if (blocked && !rows[0]?.refused) { blocked = undefined; schedule(); }
  });
  let stop: Stop | undefined, asked = "", ticked = false;
  const sign = (items: readonly Item<{}, WaitingSource>[]) => items.map(one => one.id + (one.code ? "+" : "-")).join();
  const ask = () => {
    stop?.();
    asked = sign(sources);
    ticked = false;
    ready = false;
    stop = context.isOn(inboxModule) ? context.answer(listWaiting, { limit: limits.remembered }, answer => {
      entries = answer.entries;
      missing = new Set(answer.missing.map(row => row.source));
      ready = true;
      schedule();
      if ((ticked && missing.size > 0) || sign(sources) !== asked) ask();
    }) : undefined;
    if (!stop) { entries = []; missing = new Set(); }
  };
  context.items(waiting, items => {
    sources = items;
    if (!stop) return;
    if (sign(items) !== asked || missing.size > 0) { if (ready) ask(); else ticked = true; }
  });
  context.modules(() => { if (!context.isOn(inboxModule) || !stop) ask(); });
  context.items(fileRegister, items => { files = items[0]?.code; schedule(); });
  context.hear(registerChanged, schedule);
  context.rights(schedule);
  context.live(subscriptions, {}, schedule);

  async function deliver(caller: Speaker) {
    const state = context.own.get(here, thisDevice);
    const reset = !!state?.receipts && !state.refused && context.own.all(told)[Symbol.iterator]().next().done === true;
    const known = reset ? new Set<string>() : new Set(state?.sources);
    const fresh: Matter[] = [], quiet: Matter[] = [];
    const mode = context.setting(systemBanners);
    const front = !system || system.inFront;
    const looking = front && ui?.visible?.(inboxView);
    const byMatter = new Map<string, Listed>(), live = new Set<string>();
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
      if (one) {
        live.add(one.matter);
        consider(one, entry.read || !known.has(entry.source) && old(one), entry);
      }
    }
    if (daily) consider(daily, front);
    if (ready) for (const item of sources) if (!missing.has(item.id)) known.add(item.id);
    const activity = news(), now = context.now(), minutes = context.setting(groupMinutes);
    if (ready || !stop) {
      for (const one of activity.matters) live.add(one.matter);
      if (daily) live.add(daily.matter);
      keep(one => missing.has(one.source) || live.has(one.matter));
    }
    const inInbox = new Set(entries.map(row => digest(row.item))), recent = new Map<string, string>();
    if (fresh.length || activity.matters.length) {
      const since = now - minutes * 60_000;
      for (const receipt of context.own.all(told)) {
        if (!receipt.at || Date.parse(receipt.at) > now) continue;
        if (receipt.inboxItem && Date.parse(receipt.at) >= since) inInbox.add(receipt.inboxItem);
        if ((recent.get(receipt.group) ?? "") < receipt.at) recent.set(receipt.group, receipt.at);
      }
    }
    for (const one of activity.matters) consider(one, !known.has(one.source) && old(one) || !!one.item && inInbox.has(digest(one.item)));
    const rest = restUntil(context.setting(quietHours), new Date(now));
    const plan = pace(fresh, key => recent.get(key), new Date(now).toISOString(), {
      minutes, rest: rest ?? (resting && Date.parse(resting) <= now ? resting : null),
    });
    resting = rest;
    if (plan.next) context.work.after(Date.parse(plan.next) - now, "next", schedule, context.own);
    else context.work.forget("next");
    quiet.push(...plan.quiet);
    for (const source of activity.sources) known.add(source);
    const added = known.size !== (state?.sources?.length ?? 0) || ready && !state?.sources;
    for (let i = 0; i < quiet.length; i += limits.atOnce) await caller.call(rememberTold, {
      told: quiet.slice(i, i + limits.atOnce).map(({ matter, group }) => ({ matter, group, quiet: true })),
    });
    const hadReceipts = state?.receipts === true;
    const nowHasReceipts = quiet.length > 0 || (!reset && hadReceipts);
    const receiptsChange = nowHasReceipts !== hadReceipts ? nowHasReceipts : undefined;
    if (added || receiptsChange !== undefined) await caller.call(rememberTold, { told: [], ...(added && { sources: [...known] }), ...(receiptsChange !== undefined && { receipts: receiptsChange }) });
    if (!front && blocked && blocked === system?.state) return;
    if (plan.banners.length && state?.refused && !front) {
      blocked = undefined;
      await caller.call(rememberTold, { told: [], refused: false });
    }
    for (const batch of plan.banners) {
      const entry = batch.length === 1 ? byMatter.get(batch[0]!.matter) : undefined;
      const receipts = batch.map(({ matter, group }) => {
        const waiting = byMatter.get(matter);
        return { matter, group, ...(waiting && { inboxItem: digest(waiting.item) }) };
      });
      await caller.call(rememberTold, { told: receipts });
      if (context.signal.aborted) return;
      const source = entry && sources.find(item => item.id === entry.source);
      if (await tell(track, context, ui, front ? undefined : system, mode === "text", batch, current, async () => {
        if (source && entry) return (source.code ?? await source.load()).opens?.(entry);
      })) {
        if (!context.signal.aborted && !context.own.get(here, thisDevice)?.receipts) await caller.call(rememberTold, { told: [], receipts: true });
        continue;
      }
      if (context.signal.aborted) return;
      blocked = system?.state;
      const back = receipts.map(one => one.matter);
      await caller.call(withdrawTold, { back }, { expect: back.map(key => context.own.get(told, key)!.$.revision) });
      await caller.call(rememberTold, { told: [], refused: true });
      refusal(track, ui, system);
      break;
    }
  }

  return {
    alarms: schedule,
    operations: {
      ...tests.operations,
      setSubscription(tx, input) {
        const target = topic(input);
        if (!target || input.item && input.path !== undefined || !subscriptionSubject(tx.visible, input, files)) throw new Refusal("missing", setSubscription.refuses.missing);
        const key = subscriptionKey(tx.by.person, target), before = tx.get(subscriptions, key);
        if (before && (!before.$.private || topic(before) !== target)) throw new Refusal("missing", setSubscription.refuses.missing);
        const mode = before?.choice.mode === input.mode ? "normal" : input.mode;
        const choice = { mode, since: tx.now };
        if (before) tx.change(subscriptions, key, { choice });
        else tx.create(subscriptions, { choice, ...input.item ? { item: input.item } : { path: input.path! } }, { key, private: true });
      },
      confirmTest(tx, { seen }) {
        const test = seen ? "seen" : "missed";
        if (!tx.get(here, thisDevice)?.test) throw new Refusal("not-allowed", notifyModule.name);
        tx.change(here, thisDevice, { test });
      },
      rememberTold(tx, input) {
        if (tx.by.agent) throw new Refusal("not-allowed", rememberTold.name);
        for (const { matter, group, quiet, inboxItem } of input.told) {
          if (tx.get(told, matter)) continue;
          tx.create(told, { group, ...(inboxItem && { inboxItem }), ...(!quiet && { at: tx.now }) }, { key: matter });
        }
        if (input.sources || input.refused !== undefined || input.test || input.receipts !== undefined) {
          const data = { ...(input.sources && { sources: input.sources }), ...(input.test && { test: input.test }), ...(input.receipts !== undefined && { receipts: input.receipts }) };
          const patch = { ...data, ...(input.refused !== undefined && { refused: input.refused ? tx.now : null }) };
          if (tx.get(here, thisDevice)) tx.change(here, thisDevice, patch);
          else tx.create(here, { ...data, ...(input.refused && { refused: tx.now }) }, { key: thisDevice });
        }
      },
      withdrawTold(tx, { back }) {
        if (tx.by.agent) throw new Refusal("not-allowed", withdrawTold.name);
        for (const key of back) tx.delete(told, key);
      },
    },
    gives: {
      "notify.personal-reports": personalReports,
      "notify.test": tests.lines,
      "notify.following": following,
      "notify.followed": followed(context),
      "notify.mobile-banners": (_, show) => show([{ kind: "row", id: "notify.mobile", name: mobileBanners.name, what: banners.missing }]),
    },
  };
});

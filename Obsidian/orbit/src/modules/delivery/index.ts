import {
  agentModule, canDeliver, cannot, desk, isActive, receiveRequest, requests, type Permit, type RequestRow,
} from "../../contracts/agent.ts";
import { commentOf, comments, threads } from "../../contracts/comment.ts";
import {
  choices, deliveryModule, evidence, letters, publish, remember, setAside, type Aside, type Letter, type Route,
} from "../../contracts/delivery.ts";
import { dailyRemote } from "../../contracts/crew.ts";
import { identityChanged, identityReads, thisDevice, type IdentityReads, type Signed } from "../../contracts/identity.ts";
import { isWhole, type NewRequest, type RequestKey } from "../../contracts/mention.ts";
import { messages, type MessageKey } from "../../contracts/message-records.ts";
import { implement, Refusal, type Context, type Speaker } from "../../kernel/index.ts";
import { overDayLimit } from "../../shared/agent/day-limit.ts";
import { localDay } from "../../shared/day.ts";
import { showProblems, underComment, underMessage } from "./view.ts";
import { choiceOf, decided, fits, history, idOf, keep, restore, slot, source, verify } from "./proof.ts";

type Reason = NonNullable<Letter["why"]>;
const REMOTE_RUN_WHY: ReadonlySet<NonNullable<RequestRow["why"]>> = new Set([
  "unsent", "interrupted", "unavailable", "expired", "time", "unclear", "not-placed", "no-answer", "stream-cut", "changed", "rule", "limit", "cut",
]);
const remoteRunWhy = (why: RequestRow["why"]): Reason => !why ? "not-placed" : REMOTE_RUN_WHY.has(why) ? why : "unavailable";
const now = (context: Context) => new Date(context.now()).toISOString();

export default implement(deliveryModule, context => {
  const host = context.has(thisDevice) ? context.use(thisDevice) : null;
  let identity: IdentityReads | undefined;
  const me = () => {
    if (!identity || !host?.key) throw cannot("unavailable");
    return { person: context.me, device: context.device, key: host.key };
  };
  const signAs = (route: Route, state: Letter["state"], at: string, why: Letter["why"] = null): Letter => {
    const { person, device, key } = me();
    return { route, state, at, why, device, key, by: { person } };
  };
  const pending = new Map<string, Letter | { aside: Aside | null }>(), signed = new Map<string, Signed>();
  const outbox = new Map<string, Letter>(), active = new Map<string, Letter>();
  const incoming = new Set<string>(), verified = new Map<string, Signed>(), withdrawn = new Set<MessageKey>();
  const grants = new Map<RequestKey, { permit: Permit; route: Route; abort: AbortController }>();
  const has = (route: Route, state: Letter["state"]) => !!context.get(evidence, idOf({ route, state }));
  const onceOf = (route: Route, sent: Letter) => {
    const once = context.get(choices, choiceOf(route, idOf(sent))), rule = context.get(choices, choiceOf(route));
    return once && (!rule || rule.$.last.n < once.$.last.n) ? once : undefined;
  };
  const permission = ({ ask, until }: NewRequest) => {
    const granted = grants.get(ask.request);
    return granted && granted.route.digest === ask.digest && granted.route.until === until && isWhole(ask) ? granted.permit : undefined;
  };
  const record = async (caller: Speaker, id: string, message: Letter | { aside: Aside | null }) => {
    if ("aside" in message ? (context.get(setAside, id)?.aside?.why ?? null) === (message.aside?.why ?? null) : context.get(evidence, id)) return;
    pending.set(id, message);
    try { await caller.call(remember, { id }); } finally { pending.delete(id); }
  };
  const rememberHere = (caller: Speaker, message: Letter) => record(caller, idOf(message), message);
  const unfit = new Set<string>();
  const post = async (caller: Speaker, message: Letter) => {
    const id = idOf(message);
    if (!host || !identity?.isHere(message) || message.by.person !== context.me) return;
    if (message.state === "sent") {
      const ask = restore(context, message.route);
      if (!ask || ask === "changed") return;
    }
    if (!fits(message)) {
      outbox.delete(id);
      if (!unfit.has(id)) {
        unfit.add(id);
        context.work.once("delivery:too-long", "now", () => { throw cannot("too-long"); });
      }
      return;
    }
    const proof = await host.sign("delivery", JSON.stringify(message));
    if (proof.key !== message.key || !identity.isHere(message)) return;
    signed.set(id, proof);
    try {
      if (!context.get(letters, slot(proof))) await caller.call(publish, { id });
      outbox.delete(id);
    } finally { signed.delete(id); }
  };

  const addressed = ({ from, to }: Route) => {
    if (!identity?.isHere(to) || !canDeliver(to.agent, identity.owner(from.key)?.mine === true)) return false;
    if (identity.owner(from.key)?.mine) return to.person === from.person && identity.mine().includes(from.person);
    return context.workspace.kind === "team" && to.person === context.me;
  };
  const valid = (route: Route): Reason | null => {
    const { from, to } = route;
    const sender = identity?.owner(from.key);
    if (!addressed(route) || sender?.standing !== "alive" || identity?.author({ by: { person: from.person }, device: from.device }) !== sender.person || sender.device !== from.device) return "trust";
    if (!identity?.answers(to.agent)) return "off";
    if (has(route, "stop-requested")) return "stopped";
    if (route.message && context.fate(messages, route.message) === "deleted") return "stopped";
    if (!decided(context, route)) return "declined";
    const ask = restore(context, route);
    return ask && ask !== "changed" ? null : "changed";
  };

  const answered = (route: Route, row: RequestRow) => {
    const expected = commentOf(route.request + "/reply");
    if (row.state !== "answered" || row.answer !== expected) return false;
    const answer = context.get(comments, expected), made = answer?.$.made, agent = made?.by?.agent;
    if (!answer?.thread || answer.$.private || answer.$.open.length || made?.device !== route.to.device
      || made?.by?.person !== context.me || agent?.id !== route.to.agent || agent.session !== row.run) return false;
    if (route.message) {
      const thread = context.get(threads, answer.thread);
      return answer.message === route.message && answer.after === null && !!thread && !thread.$.private && !thread.$.open.length && thread.on === route.message;
    }
    return answer.after === route.comment && answer.thread === context.get(comments, route.comment!)?.thread;
  };

  const process = async (caller: Speaker, sent: Letter) => {
    const { route } = sent, { request, to, until } = route;
    if (!identity || !identity.isHere(to)) return;
    const receipt = async (state: Letter["state"], why: Letter["why"] = null, at = now(context)) => {
      if (!has(route, state)) await rememberHere(caller, signAs(route, state, at, why));
    };
    const live = grants.get(request);
    const row: RequestRow | undefined = context.get(requests, request);
    if (live) {
      if (live.permit.from.letter !== idOf(sent)) return;
      if (!row && live.permit.valid()) return;
      if (!row || !isActive(row.state) || !live.permit.valid()) {
        live.abort.abort();
        grants.delete(request);
      }
    }
    const ours = row?.from?.letter === idOf(sent);
    if (has(route, "answered")) {
      active.delete(idOf(sent));
      verified.delete(idOf(sent));
      context.work.forget(request);
      return;
    }
    if (ours) {
      await receipt("started", null, row!.$.made.at);
      if (answered(route, row!)) {
        await receipt("answered", null, row!.$.last.at);
        active.delete(idOf(sent));
        verified.delete(idOf(sent));
        context.work.forget(request);
        return;
      }
      if (isActive(row!.state) && context.isOn(agentModule)) return;
      if (!has(route, "refused")) {
        const why = valid(route);
        const local = row!.state === "stopped" ? "owner-stop" : isActive(row!.state) ? "unavailable" : remoteRunWhy(row!.why);
        await receipt("refused", why === "stopped" ? "stopped" : why ?? local);
      }
      if (!isActive(row!.state)) {
        active.delete(idOf(sent));
        verified.delete(idOf(sent));
        context.work.forget(request);
      }
      return;
    }
    if (has(route, "refused")) {
      active.delete(idOf(sent));
      verified.delete(idOf(sent));
      context.work.forget(request);
      return;
    }
    if (has(route, "started")) return;
    if (!addressed(route)) return receipt("refused", "trust");
    if (!has(route, "arrived")) await receipt("arrived");
    if (has(route, "stop-requested") || route.message && context.fate(messages, route.message) === "deleted") return receipt("refused", "stopped");
    if (row) return receipt("refused", row.state === "stopped" ? "owner-stop" : "changed");
    if (route.message) {
      const prior = [...context.all(requests)].some(one => one.on[0] === route.message && one.agent === to.agent && one.request !== request)
        || [...grants.values()].some(one => one.route.message === route.message && one.route.to.agent === to.agent && one.route.request !== request)
        || [...context.all(evidence)].some(({ letter: one }) =>
          one.state === "sent" && one.route.message === route.message && one.route.to.person === to.person && one.route.to.agent === to.agent
          && one.route.request !== request && (has(one.route, "started") || has(one.route, "answered")));
      if (prior) return receipt("refused", "changed");
    }
    if (Date.parse(until) <= context.now()) return receipt("refused", "expired");
    const proof = verified.get(idOf(sent));
    if (!proof) return;
    const verifiedAsk = await identity.mayAsk("delivery", proof, to);
    if (!verifiedAsk.ok) return receipt("refused", verifiedAsk.why === "off" ? "off" : "trust");
    const ask = restore(context, route);
    if (ask === "changed") return receipt("refused", "changed");
    const decision = decided(context, route);
    if (decision === false) return receipt("refused", "declined");
    const once = onceOf(route, sent);
    const capped = overDayLimit(context.all(requests), context.me, route.from.person, localDay(context.now()), context.setting(dailyRemote));
    if (!ask || !decision || capped && !once || grants.size || busy()) {
      context.work.at(until, request, schedule);
      return;
    }
    context.work.forget(request);
    const abort = new AbortController(), signal = AbortSignal.any([abort.signal, context.signal]);
    const permit: Permit = { from: { ...route.from, letter: idOf(sent) }, signal, ...(once && { beyondDayLimit: true }), valid: () => !signal.aborted && valid(route) === null };
    grants.set(request, { route, abort, permit });
    context.work.once("accept:" + request, "now", async turn => {
      try {
        await turn.call(receiveRequest, { ask, until }, { signal });
      } catch (error) {
        if (signal.aborted) return;
        grants.delete(request);
        abort.abort();
        if (!(error instanceof Refusal)) throw error;
        if (error.code === "busy") {
          context.work.at(until, request, schedule);
          if (!busy()) schedule();
          return;
        }
        const why = error.code === "over" ? "expired" : (["rule", "limit", "day-limit"] as const).find(code => code === error.code) ?? "unavailable";
        await rememberHere(turn, signAs(route, "refused", now(context), valid(route) ?? why));
      }
    });
  };

  let running = false, changed = false;
  let working: readonly RequestRow[] = [];
  const busy = () => working.some(({ request }) => {
    const row = context.get(requests, request);
    return row && isActive(row.state);
  });
  const schedule = () => {
    changed = true;
    if (running || !identity || !host?.key) return;
    context.work.once("delivery", "soon", async caller => {
      running = true;
      try {
        while (changed && identity && !context.signal.aborted) {
          changed = false;
          for (const id of incoming) {
            incoming.delete(id);
            const row = context.get(letters, id);
            if (!row || row.key === host.key) {
              if (context.get(setAside, id)?.aside) await record(caller, id, { aside: null });
              continue;
            }
            const { letter: message, aside } = row.id !== slot(row) || row.$.open.length
              ? { letter: null, aside: { why: "broken" } as const } : await verify(identity, row);
            await record(caller, id, { aside: aside ?? null });
            if (!message) continue;
            if (message.state === "sent" && identity.isHere(message.route.to)) verified.set(idOf(message), row);
            await rememberHere(caller, message);
          }
          for (const id of withdrawn) {
            withdrawn.delete(id);
            for (const row of context.all(evidence)) {
              const { route, state } = row.letter;
              if (state !== "sent" || route.message !== id || !identity.owner(route.from.key)?.mine) continue;
              if (has(route, "stop-requested") || has(route, "answered") || has(route, "refused")) continue;
              await rememberHere(caller, signAs(route, "stop-requested", now(context)));
            }
          }
          for (const message of outbox.values()) await post(caller, message);
          for (const message of [...active.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) await process(caller, message);
        }
      } finally { running = false; }
    });
  };
  context.items(identityReads, ([item]) => { identity = item?.code; schedule(); });
  context.hear(identityChanged, () => {
    for (const row of context.all(letters)) if (row.key !== host?.key) incoming.add(row.id);
    schedule();
  });
  context.live(letters, {}, (rows, change) => {
    for (const id of change.all ? rows.map(row => row.id) : [...change.came, ...change.changed, ...change.went]) incoming.add(id);
    schedule();
  });
  context.live(evidence, {}, (rows, change) => {
    for (const id of change.all ? rows.map(row => row.id) : [...change.came, ...change.changed]) {
      const item = context.get(evidence, id)?.letter;
      if (!item) continue;
      if (item.key === host?.key && item.device === context.device) outbox.set(id, item);
      if (item.state === "sent" && item.route.to.key === host?.key && item.route.to.device === context.device) active.set(id, item);
      if (item.state === "sent" && item.route.message && context.fate(messages, item.route.message) === "deleted") withdrawn.add(item.route.message);
    }
    schedule();
  });
  const reconsider = () => { if (active.size || outbox.size || withdrawn.size) schedule(); };
  context.settings([dailyRemote], reconsider);
  const discussionChanged = (_rows: unknown, _change: unknown, caller: Speaker) => {
    if (!caller.by.agent) reconsider();
  };
  context.live(choices, {}, reconsider);
  context.live(comments, {}, discussionChanged);
  context.live(threads, {}, discussionChanged);
  context.live(messages, {}, (_rows, change) => {
    if (!change.all) {
      for (const id of change.went) if (context.fate(messages, id) === "deleted") withdrawn.add(id);
    }
    reconsider();
  });
  context.live(requests, { where: row => isActive(row.state) || Boolean(row.from) && row.state === "answered" }, (rows, change, caller) => {
    working = rows.filter(row => isActive(row.state));
    const touched = change.all ? rows : [...change.came, ...change.changed].map(id => context.get(requests, id));
    for (const row of touched) {
      if (row?.from && row.state === "answered" && !active.has(row.from.letter)) {
        const sent = context.get(evidence, row.from.letter)?.letter;
        if (sent?.state === "sent") active.set(row.from.letter, sent);
      }
    }
    if (caller.via === "module") void Promise.resolve().then(reconsider);
    else reconsider();
  });
  let agentOn = context.isOn(agentModule);
  context.modules(() => {
    const nowOn = context.isOn(agentModule);
    if (nowOn !== agentOn) { agentOn = nowOn; reconsider(); }
  });
  context.items(desk, ([item]) => {
    if (item && !item.code && [...context.all(requests)].some(row => row.from && isActive(row.state))) context.work.once("resume", "soon", async () => { await item.load(); });
  });

  return {
    alarms: schedule,
    gives: {
      "delivery.below-comment": { draw: underComment(() => identity) },
      "delivery.on-message": {
        rows(item, stay, show) {
          const update = () => {
            const ids = new Set<string>();
            for (const row of stay.all(evidence)) if (row.letter.state === "sent" && row.letter.route.message === item) ids.add(row.letter.route.request);
            for (const row of stay.all(setAside)) if (row.aside?.message === item) ids.add(row.id);
            show([...ids].map(key => ({ key, title: "" })));
          };
          const stops = [stay.live(evidence, {}, update), stay.live(setAside, {}, update)];
          update();
          return () => { for (const end of stops) end(); };
        },
        draw: underMessage(() => identity),
      },
      "delivery.permission": permission,
      "delivery.problems": showProblems,
    },
    operations: {
      send(tx, { ask, until, to }) {
        if (!isWhole(ask) || ask.asker !== context.me) throw cannot("not-trusted");
        const place = identity?.places().find(p => p.device === to.device && p.key === to.key && p.person === ask.to.person && p.agent === ask.to.agent);
        if (!identity || !place || !place.mine && context.workspace.kind !== "team") throw cannot("no-home");
        if (!canDeliver(ask.to.agent, place.mine)) throw cannot("not-trusted");
        if (ask.wish.at && (ask.wish.at.device !== to.device || ask.wish.at.key !== to.key)) throw cannot("not-trusted");
        if (Date.parse(until) <= context.now()) throw cannot("over");
        const target = source(ask);
        const route: Route = {
          request: ask.request, digest: ask.digest, until, ...target, picked: !!ask.wish.at, from: me(),
          to: { ...to, person: place.person, agent: place.agent },
          ...(ask.wish.model !== null && { model: ask.wish.model }),
          ...(ask.wish.thinking !== null && { thinking: ask.wish.thinking }),
        };
        if ("message" in target) {
          if (restore(tx, route) === "changed") throw cannot("rule");
          for (const row of tx.all(evidence)) {
            const prior = row.letter.route;
            if (row.letter.state === "sent" && prior.message === target.message
              && prior.to.person === route.to.person && prior.to.agent === route.to.agent
              && prior.request !== route.request) {
              throw cannot("reused");
            }
          }
        }
        if (history(tx, ask.request, context.device).length) throw cannot("reused");
        const sent = signAs(route, "sent", tx.now);
        if (!fits(sent)) throw cannot("too-long");
        keep(tx, sent);
        const payer = place.mine ? identity.here().called : identity.byline({ by: { person: place.person }, device: place.device }).name || place.on;
        return { device: place.device, key: to.key, payer, on: place.on, name: place.name, mine: place.mine };
      },
      stop(tx, { request, to }) {
        const events = history(tx, request, context.device), route = events[0]?.route;
        if (!route || !identity?.owner(route.from.key)?.mine || to.device !== route.to.device || to.key !== route.to.key) throw cannot("not-trusted");
        if (events.some(item => item.state !== "sent" && item.state !== "arrived")) throw cannot("over");
        keep(tx, signAs(route, "stop-requested", tx.now));
      },
      allow(tx, { key, agent, request, allow }) {
        const from = identity?.owner(key), sent = request && history(tx, request, context.device)[0];
        if (from?.standing !== "alive" || !canDeliver(agent, from.mine)) throw cannot("not-trusted");
        if (request && (allow === null || !sent || !identity?.isHere(sent.route.to) || sent.route.from.key !== key || sent.route.to.agent !== agent)) throw cannot("over");
        const id = choiceOf({ from, to: { ...me(), agent } }, sent ? idOf(sent) : "");
        if (tx.get(choices, id)) tx.change(choices, id, { allow });
        else if (allow !== null) tx.create(choices, { allow }, { key: id });
      },
      status({ request }, eye) {
        const events = history(eye, request, context.device), state = events.at(-1)?.state;
        const aside = events.length ? null : [...eye.all(setAside)].find(item => item.aside?.request === request)?.aside?.why ?? null;
        return { aside, state: !state || state === "sent" ? "unheard" : state, events: events.map(({ state, device, at, why }) => ({ state, device, at, why })) };
      },
      remember(tx, { id }) {
        const message = pending.get(id);
        if (!message || tx.by.agent) throw cannot("not-trusted");
        if (!("aside" in message)) return keep(tx, message);
        if (tx.get(setAside, id)) tx.change(setAside, id, message);
        else if (message.aside) tx.create(setAside, message, { key: id });
      },
      publish(tx, { id }) {
        const proof = signed.get(id);
        if (!proof || tx.by.agent) throw cannot("not-trusted");
        tx.create(letters, proof, { key: slot(proof) });
      },
    },
  };
});

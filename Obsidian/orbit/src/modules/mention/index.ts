import { watchPoint } from "../../shared/points.ts";
import { accessReads, type AccessReads } from "../../contracts/access.ts";
import { agentModule, canDeliver, drivers, whyNot, requests as rows, requestsBy, requestsView, stopRequest, type RequestsShown } from "../../contracts/agent.ts";
import { comments, visibleComment } from "../../contracts/comment.ts";
import { concernOf, messages, replyWaits, waitOf, type MessageKey, type Mine } from "../../contracts/message-records.ts";
import { listPrograms, programKinds } from "../../contracts/crew.ts";
import { programChoices, type ProgramChoice } from "./program-choices.ts";
import { deliveryModule, evidence, send, type Route } from "../../contracts/delivery.ts";
import { getBlocks, noteMoments, type NoteMoments } from "../../contracts/docmodel.ts";
import { ensureFile, fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { getIdentity, identityChanged, identityReads, members, openIdentity, type IdentityReads, type Members } from "../../contracts/identity.ts";
import { aboutOf, namesOf, recipients, putAway, putAwayRequest, requestKey, showRequest, type Known, type NewRequest, type Offered, type RequestKey, type Requests } from "../../contracts/mention.ts";
import { listAccounts, listModels, modelModule, settingUp, status } from "../../contracts/model.ts";
import { files, filesChanged, Refusal, type Context, type Gesture, type Key, type Speaker, type Draw } from "../../kernel/index.ts";
import { isOpaqueId } from "../../shared/author.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { derived, mount, screens, state, toast, type Life, type Live, type Screens } from "../../ui/index.ts";
import { inlay } from "../../ui/inlay.ts";
import type { Around } from "./ask.ts";
import { createBox, turnStanding } from "./box.ts";
import { openCard } from "./buttons.ts";
import { leftOn } from "./left.ts";
import { listOf, nameOf, type AgentRow } from "./list.ts";
import { createMentionModule, type Front } from "./module.ts";
import { Names } from "./names.ts";
import { Places } from "./places/index.ts";
import { noteCalls } from "./note-calls.ts";
import { drawAskBox } from "./note-box.ts";
import { Notes } from "./notes.ts";
import { Offers } from "./offers.ts";
import { askPerson } from "./question.ts";
import { itemEntries, SourceBook } from "./sources.ts";
import { lacks, stripOf, type Model, type Payer } from "./strip.ts";
import { peopleOf, type Team } from "./team.ts";
import { Waiting } from "./waiting.ts";
import { refusals, words } from "./words.ts";

const WHOLE = 200_000;

const NOBODY: Requests = {
  offer: async () => ({ cannot: "unavailable" }),
  create: async () => "unavailable",
  known: () => "unsure",
  stop: async () => { throw new Refusal("off", { zh: "Agent 模块尚未启用", en: "The agent module is disabled" }); },
};

export function wireMention(context: Context): { readonly around: Around; readonly names: Live<Names>; readonly directory: Team | undefined; readonly places: Places | undefined; readonly sources: SourceBook; readonly front?: Front } {
  const identity = state<IdentityReads | undefined>(undefined), told = state(0), register = state<FileRegister | undefined>(undefined), driven = state<readonly string[]>([]);
  watchPoint(context, identityReads, code => { identity.value = code; });
  watchPoint(context, fileRegister, code => { register.value = code; });
  const team = context.workspace.kind === "team";
  const roster = state<Members | undefined>(undefined), rights = state<AccessReads | undefined>(undefined), pages = state<NoteMoments | undefined>(undefined);
  const directory = team ? { members: roster, register, access: rights, notes: pages, identity } : undefined;
  if (team) {
    watchPoint(context, members, code => { roster.value = code; });
    watchPoint(context, accessReads, code => { rights.value = code; });
    watchPoint(context, noteMoments, code => { pages.value = code; });
  }
  const programs = state<readonly ProgramChoice[]>([]);
  const agents = derived((): readonly AgentRow[] => {
    void told.value;
    const reads = identity.value;
    if (!reads) return [];
    const here = reads.here(), person = context.me, ids = [person, here.device, here.key];
    const owner = team ? [here.called, reads.byline({ by: { person }, device: null }).name].find(value => !isOpaqueId(value, ids))?.trim() : undefined;
    const device = isOpaqueId(here.name, ids) ? "" : here.name.trim();
    const installed = programs.value.map(program => ({ id: program.agent, name: program.name, program }));
    const local = [...here.agents.filter(({ id }) => !Object.hasOwn(programKinds, id)), ...installed].map((one): AgentRow => ({
      is: "agent", agent: { to: "agent", person, agent: one.id }, name: one.name, device, ...(owner ? { owner } : {}),
      ...("program" in one && { program: one.program }), can: driven.value.filter(id => id === one.id).length === 1,
    }));
    if (!context.isOn(deliveryModule)) return local;
    return [...local, ...reads.places().filter(place => place.mine || team).map((place): AgentRow => {
      const { agent, person, device } = place;
      const owner = place.mine ? here.called : reads.byline({ by: { person }, device }).name || place.on;
      return { is: "agent", agent: { to: "agent", person, agent }, place, owner, device: place.on, name: place.mine ? place.name : owner + "/" + place.name, can: canDeliver(agent, place.mine) };
    })];
  });
  const names = derived(() => {
    return new Names([
      ...peopleOf(agents.value, roster.value),
      ...agents.value.map(({ agent, place, name }) => ({ address: agent, names: [place?.name ?? name, agent.agent] })),
    ], team, { vault: context.workspace.name, person: context.me });
  });

  const ui: Screens | null = context.has(screens) ? context.use(screens) : null, stay = ui?.stay(context.signal) ?? null;
  const paying = new Map<string, { confirm: Gesture; local?: Gesture | undefined }>();
  let port: Requests | undefined, press: Gesture | undefined;
  const requests = (): Requests => port && context.isOn(agentModule) ? port : NOBODY;
  const models = state<readonly Model[]>([]), payers = state<readonly Payer[]>([]);
  const offer = async (request: NewRequest): Promise<Offered> => {
    const to = request.ask.wish.at;
    if (to) {
      if (!stay || !context.isOn(deliveryModule)) return { cannot: "off" };
      try {
        const { plan, out: remote } = await stay.call(send, { ...request, to }, { dry: true });
        return plan ? { seal: plan.seal, offer: { remote, device: to.device, pays: request.ask.to.person, stays: "workspace", starts: "after-his-yes", change: "reply" } } : { cannot: "unavailable" };
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        return { cannot: "unavailable", says: error.says };
      }
    }
    const offered = await requests().offer(request);
    const runs = "offer" in offered ? offered.offer : null;
    if (stay && runs && "account" in runs && context.isOn(modelModule) && !payers.peek().some(({ account }) => account === runs.account)) {
      try { payers.value = (await stay.call(listAccounts, {})).out.accounts; } catch (error) { if (!(error instanceof Refusal)) throw error; }
    }
    return offered;
  };
  const offers = new Offers({
    offer, me: () => context.me, now: () => context.now(),
    report: error => { context.work.once("terms", "now", () => { throw error; }); },
  });
  context.hear(identityChanged, () => { told.value += 1; offers.renew(); });
  context.defer(context.items(drivers, items => { driven.value = items.map(({ data }) => data.agent); offers.renew(); }));
  let sent: Map<RequestKey, Route> | undefined;
  if (stay) context.defer(context.modules(() => {
    told.value += 1;
    if (!sent && context.isOn(deliveryModule)) {
      sent = new Map();
      context.defer(stay.live(evidence, { where: ({ letter }) => letter.state === "sent" && letter.device === context.device }, rows => {
        sent = new Map(rows.map(({ letter: { route } }) => [route.request, route]));
      }));
    }
    if (!port && context.isOn(agentModule)) {
      port = requestsBy({ ...stay, get: context.get }, () => press);
      context.defer(stay.live(rows, {}, () => offers.renew()));
    }
    offers.renew();
  }));
  const madeIn = (source: Key): Known | "hidden" => {
    try {
      if (source.startsWith("turn:")) return turnStanding(context, source as Key<"turn">);
      if (source.startsWith("message:")) {
        const id = source as MessageKey;
        const row = context.get(messages, id);
        if (!row) {
          const fate = context.fate(messages, id);
          return fate === "unknown" ? "never" : fate === "on-its-way" ? "unsure" : "hidden";
        }
        if (row.$.made.by?.agent || row.automatic || row.$.made.old) return "hidden";
        const alone = context.workspace.kind === "solo";
        const reads = identity.peek();
        const mine: Mine = alone ? () => true : (person, written) => person === context.me || reads?.who(person, { device: written.device, old: written.old }) === context.me;
        const visible = concernOf(row, { person: context.me }, mine) !== null
          || (!alone && context.get(replyWaits, waitOf(row.message, context.me)) !== undefined);
        return visible ? "here" : "hidden";
      }
      if (!source.startsWith("comment:")) return "unsure";
      const id = source as Key<"comment">;
      if (visibleComment(context, id)) return "here";
      const fate = context.fate(comments, id);
      return fate === "unknown" ? "never" : fate === "on-its-way" ? "unsure" : "hidden";
    } catch (error) {
      if (error instanceof Refusal) return "unsure";
      throw error;
    }
  };
  let notes: Notes | null = null;
  const everyoneLabel = (): string => ui?.host.language.peek() === "zh" ? "所有人" : "Everyone";
  const sources = new SourceBook(context, {
    items: (eye, query, signal) => itemEntries(context, eye, query, signal),
    agents: () => agents.peek(),
    names: () => names.peek(),
    notes: () => notes,
    register: () => register.peek(),
    everyone: everyoneLabel,
  });
  const confirmRequest: Front["confirm"] = async (shown, signal) => ui
    ? askPerson(ui, shown, signal, agent => nameOf(agents.peek(), agent), key => payers.peek().find(one => one.account === key)?.label || key)
    : undefined;
  const around: Around = {
    offer,
    create(request, seal) {
      const presses = [...paying].find(([key]) => requestKey(key, request.ask.to) === request.ask.request)?.[1];
      const to = request.ask.wish.at;
      press = to ? presses?.confirm : presses?.local ?? presses?.confirm;
      if (to) {
        const by = press;
        press = undefined;
        if (!stay || !context.isOn(deliveryModule)) return Promise.resolve("off");
        return Promise.resolve(stay.call(send, { ...request, to }, { plan: seal, press: by })).then(() => null, error => {
          if (!(error instanceof Refusal)) throw error;
          return error.code === "plan-changed" ? "plan-changed" as const : { cannot: "unavailable" as const, says: error.says };
        });
      }
      try { return requests().create(request, seal); } finally { press = undefined; }
    },
    known: request => sent?.has(request) ? "here" : requests().known(request),
    async stop(request) {
      if (!stay?.signal.aborted) return await requests().stop(request);
      if (!context.isOn(agentModule)) throw new Refusal("off", { zh: "Agent 模块没有开启", en: "The agent module is off" });
      for (;;) {
        try {
          await context.work.run({ lane: "now" }, by => by.call(stopRequest, { request }));
          return;
        } catch (error) {
          if (!(error instanceof Refusal && error.code === "stale")) throw error;
        }
      }
    },
    made: madeIn,
    me: () => context.me,
    shares: ask => ask.asker === context.me && (!!ask.wish.at || ask.to.person === context.me),
    terms: () => offers.now(),
    isShown: (ask, offer, terms) => offers.isShown(ask, offer, terms),
    outside: tool => sources.outside(tool),
    stands: ({ on }) => on.to !== "file" || register.peek()?.about(on.file, stay ?? context).is !== "deleted",
    watch(_about, changed, signal) {
      const stop = register.peek()?.watch(changed), over = AbortSignal.any([signal]);
      if (stop) over.onabort = stop;
    },
    async question(shown, signal) {
      const reads = identity.peek(), earlier = sent ? [...sent.values()] : [];
      if (reads && shown.terms.every(term => !term.tools.length && "remote" in term && earlier.some(({ from, to }) =>
        reads.isHere(from) && from.person === context.me && to.person === term.person && to.agent === term.agent &&
        to.device === term.remote.device && to.key === term.remote.key))) return true;
      return !!await confirmRequest(shown, signal);
    },
  };
  const places = context.has(files) ? new Places(context.use(files), () => names.peek(), () => register.peek(), () => context.work.breathe(), ui?.notes) : undefined;
  if (places) context.hear(filesChanged, change => places.change(change));
  if (!ui || !stay) return { around, names, directory, places, sources };

  notes = context.has(files) ? new Notes(context.use(files)) : null;
  if (notes) {
    context.hear(filesChanged, change => { notes.change(change); });
    context.work.once("note-names", "idle", () => notes.fill(() => context.work.breathe()));
  }
  const hasAgent = state(false);
  let stopPrograms: (() => void) | undefined;
  let stopModels: (() => void) | undefined, stopAccounts: (() => void) | undefined, stopStatus: (() => void) | undefined;
  const stopModelReads = (): void => {
    stopModels?.();
    stopAccounts?.();
    stopStatus?.();
    stopModels = stopAccounts = stopStatus = undefined;
    models.value = [];
    payers.value = [];
  };
  context.defer(context.modules(() => {
    const active = context.isOn(agentModule);
    if (active) {
      stopPrograms ??= stay.answer(listPrograms, {}, answer => {
        programs.value = answer.canRunHere ? programChoices(answer.programs) : [];
        offers.renew();
      }, () => { programs.value = []; });
    } else {
      stopPrograms?.();
      stopPrograms = undefined;
      programs.value = [];
    }
    if (context.isOn(modelModule)) {
      if (!stopModels) {
        stopModels = stay.answer(listModels, {}, answer => {
          models.value = answer.models.map(({ blocked, ...model }) => ({ ...model, blocked: blocked && [blocked.says.zh, blocked.says.en] }));
          offers.renew();
        }, () => { models.value = []; });
        stopStatus = stay.answer(status, {}, () => offers.renew(), () => undefined);
        stopAccounts = stay.answer(listAccounts, {}, ({ accounts }) => { payers.value = accounts; offers.renew(); }, () => { payers.value = []; });
      }
    } else if (stopModels) {
      stopModelReads();
      offers.renew();
    }
    hasAgent.value = active;
  }));
  context.defer(() => { stopPrograms?.(); stopModelReads(); });
  const setUp = (): void => { context.emit(settingUp, null, stay); };
  const { going, strip, lines, wishLine, line, recipientLines, underLine, scope, end } = stripOf({
    host: ui.host, agents, models, payers, offers, names: () => names.peek(), setUp,
    async askOnSave({ item, run }, event) {
      const asker = boxAsker, press = ui.pressed(event);
      if (!asker || !press) return;
      const terms = asker.terms(), me = context.me, at = new Date(context.now()).toISOString();
      await run(async (text, { key, picks, lapsed }) => {
        if (context.signal.aborted || me !== context.me) return;
        const { to, dropped } = recipients(picks, parse(text), null, lapsed);
        if (!to.length) return;
        const names = await namesOf(picks, fileOf);
        const about = aboutOf([{ on: { to: "item", item }, seen: null, words: text, why: "here" }], names);
        const out = await asker.send({ key, asker: me, words: text, names, to, dropped, about, answer: "reply", source: null, at, signal: context.signal, press, terms, leave: async () => undefined });
        const why = "stopped" in out ? whyNot(out.stopped, out) : out.open[0] && whyNot(out.open[0].why, out.open[0]);
        if (why) toast(ui.here, { key: "mention.unasked", text: [why.zh, why.en] });
      });
    },
  });
  context.defer(end);
  const list = listOf({
    host: ui.host, notes, agents: () => agents.peek(), names: () => names.peek(),
    async register(path) {
      return (await stay.call(ensureFile, { path })).out.file;
    },
    fileOf: path => { const file: FileKey | undefined = register.peek()?.keyOf(path, stay); return file ? { to: "file", file } : { to: "file", path }; },
    extra: ({ query, note, sends, signal, inside }) => sources.menuEntries(query, note || null, sends, signal, inside.flatMap(row => row.is === "entry" ? [row.entry] : [])),
  });
  const seen = state<{ readonly draw: Draw } | undefined>(undefined), filed = state(0);
  let unfile: (() => void) | undefined;
  context.defer(register.subscribe(code => { unfile?.(); unfile = code?.watch(() => { filed.value += 1; }); }));
  context.defer(() => unfile?.());
  watchPoint(context, requestsView, code => { seen.value = code; });
  const fileOf = async (path: string): Promise<FileKey> => {
    const known = register.peek()?.keyOf(path, stay);
    if (known) return known;
    if (team && register.peek()?.privacy(path, stay) !== "shared") throw new Refusal("private", refusals.private);
    return (await stay.call(ensureFile, { path })).out.file;
  };
  context.defer(stay.live(putAway, {}, (_, change) => {
    if (change.all) return;
    for (const request of change.came) {
      const row = stay.get(putAway, request);
      if (!row) continue;
      toast(ui.here, {
        key: `mention.hidden.${request}`, text: words.hidden,
        action: { label: words.undo, onPress: () => stay.call(showRequest, { request }, { expect: row.$.revision }) },
      });
    }
  }));
  const calls = noteCalls(stay, ui, agents, () => { void filed.value; return register.value; });
  const waiting = new Waiting({
    calls,
    host: ui.host, me: context.me, signal: context.signal, lines, setUp,
    lacks: ({ agent, choice }) => lacks(offers.of(agent, choice.wish).peek()),
    now: () => context.now(),
    after: (ms, key, run) => context.work.after(ms, key, run),
    forget: key => context.work.forget(key),
    left(note, show) {
      const files = derived(() => { void filed.value; return (hasAgent.value && register.value?.keysOf(note, stay) || []).join(" "); });
      let end = (): void => undefined;
      const stop = files.subscribe(on => { end(); end = leftOn(stay, on.split(" ").filter(Boolean) as FileKey[], show); });
      return () => { stop(); end(); };
    },
    report(error) { context.work.once("note-ask", "now", () => { throw error; }); },
    press: event => ui.pressed(event),
    look(going) { for (const { agent, choice } of going) offers.of(agent, choice.wish); },
    async putAway(request) { await stay.call(putAwayRequest, { request, at: new Date(context.now()).toISOString() }); },
    draw(request, el, life, hide, beside, again) {
      let own: Life | null = null;
      const clear = (): void => { own?.end(); own = null; el.replaceChildren(); };
      life.own(clear);
      life.own(seen.subscribe(code => {
        clear();
        if (!code || life.ended) return;
        own = life.child();
        inlay(code.draw, el, own, stay, { host: ui.host, input: { on: request, done: true, ...beside && { beside }, end: { name: { zh: words.hide[0], en: words.hide[1] }, run: hide }, ...again ? { again: { name: { zh: words.askAgain[0], en: words.askAgain[1] }, ready: again.ready, run: again.run } } : {} } satisfies RequestsShown, pressed: event => ui.pressed(event) });
      }));
    },
    fileOf,
    async read(file, at) {
      const { version, blocks } = (await stay.call(getBlocks, { file, at, budget: WHOLE })).out;
      return { version, text: blocks.map(({ text }) => text).join("\n\n") };
    },
  });
  let boxAsker: import("../../contracts/mention.ts").Asker | undefined;
  const askBox = drawAskBox({
    ui, me: context.me, team, agents, calls,
    now: () => context.now(),
    asker: () => boxAsker,
    fileOf,
    wishLine,
    look: going => { for (const { agent, choice } of going) offers.of(agent, choice.wish); },
  });
  context.defer(ui.host.language.subscribe(() => waiting.again()));
  return { around, names, directory, places, sources, front: {
    everyone: everyoneLabel,
    askBox,
    card(target, event) {
      openCard(ui, names.peek(), target, event ?? new (ui.here.win.peek().Event)("open"), context.signal);
    },
    list: { ...list, going, strip, ...waiting.code },
    panels: waiting.panels,
    async openName(target) {
      if (target.person !== context.me || target.to === "person" && !team) return false;
      const { out: here } = await stay.call(getIdentity, {});
      if (target.to === "agent" && !here.agents.some(agent => agent.id === target.agent)) return false;
      await stay.call(openIdentity, {});
      return true;
    },
    by: asker => { boxAsker = asker; waiting.by(asker); },
    box: asker => createBox(stay, asker, {
      host: ui.host, pressed: event => ui.pressed(event), now: () => context.now(), fileOf, line, lines: recipientLines, scope,
      ...team && { chat: { agents, names, enabled: () => context.isOn(deliveryModule) } },
    }),
    line: underLine,
    confirm: confirmRequest,
    async paying(key, gesture, work, local) {
      if (!gesture || paying.has(key)) return await work();
      paying.set(key, { confirm: gesture, local });
      try { return await work(); } finally { paying.delete(key); }
    },
  } };
}

export default (context: Context, caller: Speaker) => {
  const { around, front, names, places, directory, sources } = wireMention(context);
  return createMentionModule(around, front, names, places, directory, sources)(context, caller);
};

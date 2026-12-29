import { agentModule, drivers, requests as rows, requestsBy } from "../../contracts/agent.ts";
import { comments } from "../../contracts/comment.ts";
import { fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { requestKey, type Known, type NewRequest, type Offered, type Requests } from "../../contracts/mention.ts";
import { listAccounts, listModels, modelModule } from "../../contracts/model.ts";
import { files, filesChanged, Refusal, type Context, type Gesture, type Key, type Point, type Speaker } from "../../kernel/index.ts";
import { derived, screens, state, type Screens } from "../../ui/index.ts";
import type { Around } from "./ask.ts";
import { listOf, nameOf, type AgentRow } from "./list.ts";
import { createMentionModule, type Front } from "./module.ts";
import { Names } from "./names.ts";
import { Notes } from "./notes.ts";
import { Offers } from "./offers.ts";
import { askPerson } from "./question.ts";
import { stripOf, type Model, type Payer } from "./strip.ts";

const NOBODY: Requests = {
  offer: async () => ({ cannot: "unavailable" }),
  create: async () => "unavailable",
  known: () => "unsure",
  stop: async () => { throw new Refusal("off", { zh: "Agent 模块没有开启", en: "The agent module is off" }); },
};

function only<T>(context: Context, point: Point<any, T>, told: (code: T | undefined) => void): void {
  let turn = 0;
  context.items(point, ([item]) => {
    const now = ++turn;
    if (!item || item.code) return told(item?.code);
    void item.load().then(code => { if (now === turn && !context.signal.aborted) told(code); });
  });
}

export function wireMention(context: Context): { readonly around: Around; readonly front?: Front } {
  const identity = state<IdentityReads | undefined>(undefined), told = state(0), register = state<FileRegister | undefined>(undefined), driven = state<readonly string[]>([]);
  only(context, identityReads, code => { identity.value = code; });
  only(context, fileRegister, code => { register.value = code; });
  context.hear(identityChanged, () => { told.value += 1; });
  context.items(drivers, items => { driven.value = items.map(({ data }) => data.agent); offers.renew(); });
  const agents = derived((): readonly AgentRow[] => {
    void told.value;
    return (identity.value?.localAgents() ?? []).map(({ id, name }) => ({ is: "agent", agent: { to: "agent", person: context.me, agent: id }, name, can: driven.value.filter(one => one === id).length === 1 }));
  });
  const names = derived(() => new Names(agents.value.map(({ agent, name }) => ({ address: agent, names: [name, agent.agent] })), context.workspace.kind === "team"));

  const ui: Screens | null = context.has(screens) ? context.use(screens) : null, stay = ui?.stay(context.signal) ?? null;
  const paying = new Map<string, Gesture>();
  let port: Requests | undefined, press: Gesture | undefined;
  const requests = (): Requests => port && context.isOn(agentModule) ? port : NOBODY;
  const models = state<readonly Model[]>([]), payers = state<readonly Payer[]>([]);
  const offer = async (request: NewRequest): Promise<Offered> => {
    const offered = await requests().offer(request);
    if (stay && "offer" in offered && context.isOn(modelModule) && !payers.peek().some(({ account }) => account === offered.offer.account)) {
      try { payers.value = (await stay.call(listAccounts, {})).out.accounts; } catch (error) { if (!(error instanceof Refusal)) throw error; }
    }
    return offered;
  };
  const offers = new Offers({
    offer, me: () => context.me, now: () => context.now(),
    report: error => { context.work.once("terms", "now", () => { throw error; }); },
  });
  if (stay) context.modules(() => {
    if (!port && context.isOn(agentModule)) {
      port = requestsBy(stay, () => press);
      stay.live(rows, {}, () => offers.renew());
    }
    offers.renew();
  });
  const madeIn = (source: Key): Known => {
    if (!source.startsWith("comment:")) return "unsure";
    try { return context.get(comments, source as Key<"comment">) || context.fate(comments, source as Key<"comment">) === "deleted" ? "here" : "never"; } catch (error) {
      if (error instanceof Refusal) return "unsure";
      throw error;
    }
  };
  const around: Around = {
    offer,
    create(request, seal) {
      press = [...paying].find(([key]) => requestKey(key, request.ask.to) === request.ask.request)?.[1];
      try { return requests().create(request, seal); } finally { press = undefined; }
    },
    known: request => requests().known(request),
    stop: request => requests().stop(request),
    made: madeIn,
    me: () => context.me,
    shares: ask => ask.asker === context.me && ask.to.person === context.me,
    terms: () => offers.now(),
    isShown: (ask, offer, terms) => offers.isShown(ask, offer, terms),
    outside: () => null,
    stands: ({ on }) => on.to !== "file" || register.peek()?.about(on.file).is !== "deleted",
    watch(_about, changed, signal) {
      const stop = register.peek()?.watch(changed), over = AbortSignal.any([signal]);
      if (stop) over.onabort = stop;
    },
    question: async (shown, signal) => ui !== null && askPerson(ui, shown, signal, agent => nameOf(agents.peek(), agent)),
  };
  if (!ui || !stay) return { around };

  const notes = context.has(files) ? new Notes(context.use(files)) : null;
  if (notes) {
    context.hear(filesChanged, change => { notes.change(change); });
    context.work.once("note-names", "idle", () => notes.fill(() => context.work.breathe()));
  }
  if (context.isOn(modelModule)) {
    stay.answer(listModels, {}, answer => {
      models.value = answer.models.map(({ blocked, ...model }) => ({ ...model, blocked: blocked && [blocked.says.zh, blocked.says.en] }));
      offers.renew();
    }, () => { models.value = []; });
    stay.answer(listAccounts, {}, ({ accounts }) => { payers.value = accounts; offers.renew(); }, () => { payers.value = []; });
  }
  const { going, strip, end } = stripOf({ host: ui.host, agents, models, payers, offers, names: () => names.peek() });
  context.defer(end);
  const list = listOf({
    host: ui.host, notes, agents: () => agents.peek(), names: () => names.peek(),
    fileOf: path => { const file: FileKey | undefined = register.peek()?.keyOf(path); return file ? { to: "file", file } : { to: "file", path }; },
  });
  return { around, front: {
    list: { ...list, going, strip },
    async paying(key, gesture, work) {
      if (!gesture || paying.has(key)) return await work();
      paying.set(key, gesture);
      try { return await work(); } finally { paying.delete(key); }
    },
  } };
}

export default (context: Context, caller: Speaker) => {
  const { around, front } = wireMention(context);
  return createMentionModule(around, front)(context, caller);
};

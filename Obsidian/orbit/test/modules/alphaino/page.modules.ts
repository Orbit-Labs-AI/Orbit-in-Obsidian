import { belowAnswer, BUILT_IN, desk, requests, requestsView, stopRequest } from "../../../src/contracts/agent.ts";
import { addAnswer, alphainoModule, answerOf, turns } from "../../../src/contracts/alphaino.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { answers, type Answering } from "../../../src/contracts/answer.ts";
import { config } from "../../../src/contracts/config.ts";
import { docmodelModule } from "../../../src/contracts/docmodel.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { editorModule, fields } from "../../../src/contracts/editor.ts";
import { aboutOf, addressKey, asking, choiceOf, namesOf, recipients, requestKey, type Asker, type AskingBox, type Handle, type Recipient, type RequestKey, type Runs } from "../../../src/contracts/mention.ts";
import { contract, flag, give, implement, key, list, one, operation, Refusal, shape, text, undo, writes, type ActId, type Key, type Module, type Orbit, type Stay } from "../../../src/kernel/index.ts";
import { drawRequests } from "../../../src/modules/agent/view.ts";
import { stripOf, type Model } from "../../../src/modules/mention/strip.ts";
import type { Offers } from "../../../src/modules/mention/offers.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { asWritten, Disclosure, h, mount, screens, sentence, state } from "../../../src/ui/index.ts";

/** What the walk does in place of the program that answers and of the one way to ask. */
export interface Desk {
  say(whole: string): void;
  finish(whole?: boolean): Promise<void>;
  fail(): Promise<void>;
  readonly asked: { readonly request: RequestKey; readonly about: readonly Handle[]; readonly wish: Recipient["wish"] }[];
  /** Why the next question is not asked; it stands in the chat all the same. */
  refuses: string | null;
}
const words = { zh: "替身", en: "Stand-in" };
const stage = operation({
  id: "agent.stage", feature: "agent.progress", does: "write", silent: true, agent: "asks", name: words, what: words,
  input: shape({ request: key("request"), on: list(text<Key>(400), 100), state: one(["working", "answered", "failed", "stopped"]) }),
  writes: [writes(requests, { create: true, fields: ["state", "why"] })],
});
const settle = operation({
  id: "agent.settle", feature: "agent.progress", does: "write", silent: true, agent: "asks", name: words, what: words,
  input: shape({ request: key("request"), text: text(1_000_000), whole: flag(), act: text(400) }), writes: [writes(answers, { create: true })],
});
const agent = contract({
  id: "agent", collections: [answers, requests], operations: { settle, stage, stopRequest }, points: [belowAnswer, desk, requestsView],
  gives: [give(desk, { id: "agent.here", feature: "agent.progress", data: {} }), give(requestsView, { id: "agent.requests-here", feature: "agent.progress", data: {} })],
});
const sources = contract({ id: "sources", gives: [give(belowAnswer, { id: "sources.read", feature: "alphaino.answer-sources", data: { order: 10 } })] });
const mention = contract({ id: "mention", points: [asking], gives: [give(asking, { id: "mention.asker", feature: "mention.ask", data: {} })] });

type Work = { readonly request: RequestKey; readonly on: readonly Key[]; text: string; readonly heard: Set<(whole: string | null) => void> };
const open = new Map<RequestKey, Work>(), undos = new Map<RequestKey, ActId>(), tick = state(0);
const page = globalThis as { desk?: Desk; app?: { plugins: { plugins: { orbit: { running: { orbit: Orbit } } } } } };
const orbitNow = (): Orbit => page.app!.plugins.plugins.orbit.running.orbit;
type Stage = { readonly request: RequestKey; readonly on: readonly Key[]; readonly state: "working" | "answered" | "failed" | "stopped" };
type Settled = { readonly request: RequestKey; readonly text: string; readonly whole: boolean; readonly act: string };
let staged: ((input: Stage) => PromiseLike<unknown>) | undefined, settled: ((input: Settled) => PromiseLike<unknown>) | undefined;
const end = async (request: RequestKey, how: "answered" | "failed" | "stopped", whole: boolean): Promise<void> => {
  const work = open.get(request);
  if (!work) return;
  open.delete(request);
  let act = "";
  if (work.text) {
    const orbit = orbitNow(), run = orbit.as({ person: orbit.me.me, agent: { id: BUILT_IN, session: work.request.replace("request:", "run:") } } as never, "agent", new AbortController().signal);
    const done = await run.call(addAnswer, { request, words: work.text, whole });
    if (done.act) { undos.set(request, done.act); act = done.act; }
  }
  await settled!({ request, text: work.text, whole, act });
  await staged!({ request, on: work.on, state: how });
  for (const tell of work.heard) tell(null);
};
const answeringHere: Pick<Answering, "follow" | "undoing"> = {
  follow(request, show) {
    const work = open.get(request);
    show(work?.text || null);
    work?.heard.add(show);
    return () => { work?.heard.delete(show); };
  },
  undoing: async (request, caller) => {
    const act = undos.get(request);
    return act ? async press => { await caller.call(undo, { act }, { press }); undos.delete(request); } : null;
  },
};
page.desk = {
  asked: [], refuses: null,
  say(whole) { const work = [...open.values()].at(-1); if (work) { work.text = whole; for (const tell of work.heard) tell(whole); } },
  async finish(whole = true) { const work = [...open.keys()].at(-1); if (work) await end(work, "answered", whole); },
  async fail() { const work = [...open.keys()].at(-1); if (work) await end(work, "failed", false); },
};
const models: readonly Model[] = [["opus", "Claude Opus 5.6"], ["haiku", "Claude Haiku 5"]].map(([id, name]) => ({ model: `anthropic/${id}`, name: name!, provider: "anthropic", providerName: "Anthropic", levels: ["low", "medium", "high"], blocked: null }));

export const modules: readonly Module[] = [
  { of: alphainoModule, load: () => import("../../../src/modules/alphaino/index.ts") },
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
  { of: config, load: () => import("../../../src/modules/config/main.ts") },
  { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: agent, load: async () => ({ default: implement(agent, context => {
    staged = input => context.use(screens).stay(context.signal).call(stage, { ...input, on: [...input.on] });
    settled = input => context.use(screens).stay(context.signal).call(settle, input);
    return {
      gives: { "agent.here": { session: "here" }, "agent.requests-here": { draw: drawRequests(answeringHere as Answering, () => ({ host: context.use(screens).host, fields: context.use(fields) })) } },
      operations: {
        stage(tx, { request, on, state: is }) {
          if (!tx.get(requests, request)) tx.create(requests, { state: is, on, digest: "", session: "here", until: "2099-01-01T00:00:00Z", run: request.replace("request:", "run:") as Key<"run"> }, { key: request });
          else tx.change(requests, request, { state: is, ...is === "failed" && { why: "model" } });
        },
        settle(tx, { request, text: said, whole, act }) {
          tx.create(answers, { text: said, whole, state: said ? "placed" : "dropped", agent: { id: BUILT_IN, model: null, session: null }, session: "here", drew: false, answer: said ? answerOf(request) : null, inverse: act ? { act, plan: "" } : null }, { key: request });
        },
        stopRequest(tx, { request }) { if (!tx.get(requests, request)) throw new Refusal("late", stopRequest.refuses.late); void Promise.resolve().then(() => end(request, "stopped", false)); },
      },
    };
  }) }) },
  { of: sources, load: async () => ({ default: implement(sources, context => ({ gives: { "sources.read": { draw(screen, stay) {
    mount(context.use(screens).host, screen, stay, () => () => h(Disclosure, { title: ["读了 4 篇笔记，其中 1 篇后来改过", "Read 4 notes, 1 has changed since"], place: "sources" }, sentence(asWritten("Harbour.md, Tide.md, Fees 2025.md, Council.md"), {}, "side")));
  } } } })) }) },
  { of: mention, load: async () => ({ default: implement(mention, context => {
    const ui = context.use(screens), stay: Stay = ui.stay(context.signal), whole = { person: context.me, agent: BUILT_IN };
    const runs = ({ wish }: Recipient): Runs => ({ model: wish?.model ?? "anthropic/opus", thinking: wish?.thinking ?? "medium", account: "account:home", destination: "api.anthropic.example" });
    const offers = { of: (_: unknown, wish: Recipient["wish"]) => state(runs({ agent: whole, wish })), renew() {} } as unknown as Offers;
    const { lines } = stripOf({ host: ui.host, agents: state([{ is: "agent", agent: { to: "agent", ...whole }, name: "AlphainO", can: true }]), models: state(models), payers: state([{ account: "account:home", provider: "anthropic", label: "Home" }]), offers, names: () => { throw new Error("no names here"); } });
    const ask = async (source: Key, sending: string, to: Recipient, about: readonly Handle[]): Promise<void> => {
      const request = requestKey(sending, to.agent);
      open.set(request, { request, on: [source], text: "", heard: new Set() });
      page.desk!.asked.push({ request, about, wish: to.wish });
      await staged!({ request, on: [source, ...about.flatMap(({ on }) => on.to === "item" ? [on.item] : [])], state: "working" });
    };
    const box: AskingBox = {
      send: (_, __, field) => async (said, { key: sending, picks, lapsed }) => {
        const source = field.source(sending), names = await namesOf(picks, async path => `file:${path}`), about = field.about();
        try {
          await field.write({ words: said, names, about: aboutOf([{ on: { to: "item", item: source }, seen: null, words: null, why: "here" }, ...about], names), source }, sending);
        } catch (error) { if (error instanceof Refusal) return { failed: stay.say(error.says) }; throw error; }
        if (page.desk!.refuses) { tick.value += 1; return { done: true, made: source }; }
        for (const one of recipients(picks, parse(said), field.otherwise(), lapsed).to) await ask(source, sending, one, about);
        return { done: true, made: source };
      },
      async again(source, to, _, along = []) {
        if (page.desk!.refuses) return { zh: page.desk!.refuses, en: page.desk!.refuses };
        await ask(source, crypto.randomUUID(), to, along);
        return null;
      },
      under(source, place) { return mount(ui.host, place, () => { void tick.value; return stay.get(turns, source as never) && ![...stay.all(requests)].some(row => row.on[0] === source) ? sentence(["还没有请求 AlphainO。", "AlphainO hasn’t been asked yet."], {}, "side") : null; }).end; },
      line({ agent: to, wish }, place, change) {
        const target = { to: "agent", ...to } as const, value = { target, wish: wish ?? { model: null, thinking: null }, ask: true };
        return mount(ui.host, place, () => lines([{ agent: target, how: "asked", choice: value, picks: [{ id: addressKey(target) } as never] }], change ? (_, next) => { const chosen = choiceOf(next); if (chosen) change(chosen.wish); } : null, ["由谁回答", "Who answers"])).end;
      },
    };
    return { gives: { "mention.asker": { box } as unknown as Asker } };
  }) }) },
];

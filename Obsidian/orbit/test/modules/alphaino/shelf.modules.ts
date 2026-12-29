import { belowAnswer, BUILT_IN, desk, requests, requestsView, stopRequest } from "../../../src/contracts/agent.ts";
import { addAnswer, alphainoModule, answerOf, turns } from "../../../src/contracts/alphaino.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { answers, type Answering } from "../../../src/contracts/answer.ts";
import { config } from "../../../src/contracts/config.ts";
import { docmodelModule } from "../../../src/contracts/docmodel.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { editorModule, fields } from "../../../src/contracts/editor.ts";
import { aboutOf, asking, namesOf, recipients, requestKey, type Asker, type AskingBox, type Handle, type Recipient, type RequestKey } from "../../../src/contracts/mention.ts";
import { listModels } from "../../../src/contracts/model.ts";
import { privateFiles, type PrivateFiles } from "../../../src/contracts/services.ts";
import { contract, flag, give, implement, key, list, one, operation, Refusal, shape, text, undo, writes, type ActId, type Context, type Key, type Module, type Orbit, type Stay } from "../../../src/kernel/index.ts";
import { drawRequests } from "../../../src/modules/agent/view.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { asWritten, Disclosure, h, mount, screens, sentence, state, UnfoldingAction } from "../../../src/ui/index.ts";

export interface ShelfDesk {
  say(whole: string): void;
  finish(whole?: boolean): Promise<void>;
  fail(): Promise<void>;
  readonly asked: { readonly request: RequestKey; readonly about: readonly Handle[]; readonly wish: Recipient["wish"] }[];
  refuses: string | null;
}

const words = { zh: "替身", en: "Stand-in" };
const stage = operation({
  id: "agent.stage", feature: "agent.progress", does: "write", silent: true, agent: "asks", name: words, what: words,
  input: shape({ request: key("request"), on: list(text<Key>(400), 100), state: one(["working", "publishing", "answered", "failed", "stopped"]) }),
  writes: [writes(requests, { create: true, fields: ["state", "why"] })],
});
const settle = operation({
  id: "agent.settle", feature: "agent.progress", does: "write", silent: true, agent: "asks", name: words, what: words,
  input: shape({ request: key("request"), text: text(1_000_000), whole: flag(), state: one(["writing", "placed", "dropped"]), act: text(400) }),
  writes: [writes(answers, { create: true, fields: ["state", "answer", "inverse"] })],
});
const agent = contract({
  id: "agent", collections: [answers, requests], operations: { settle, stage, stopRequest }, points: [belowAnswer, desk, requestsView],
  gives: [give(desk, { id: "agent.here", feature: "agent.progress", data: {} }), give(requestsView, { id: "agent.requests-here", feature: "agent.progress", data: {} })],
});
const modelStub = contract({ id: "model", operations: { listModels } });
const sources = contract({ id: "sources", gives: [give(belowAnswer, { id: "sources.read", feature: "alphaino.answer-sources", data: { order: 10 } })] });
const mention = contract({ id: "mention", points: [asking], gives: [give(asking, { id: "mention.asker", feature: "mention.ask", data: {} })] });

type Work = { readonly request: RequestKey; readonly on: readonly Key[]; text: string; readonly heard: Set<(whole: string | null) => void> };
const open = new Map<RequestKey, Work>(), undos = new Map<RequestKey, ActId>(), tick = state(0);
const page = globalThis as {
  desk?: ShelfDesk;
  app?: {
    vault: { adapter: { mkdir(p: string): Promise<void>; writeBinary(p: string, b: ArrayBuffer): Promise<void>; readBinary(p: string): Promise<ArrayBuffer>; exists(p: string): Promise<boolean> } };
    plugins: { plugins: { orbit: { running: { orbit: Orbit } } } };
  };
};
const runOf = (request: RequestKey): Key<"run"> => request.replace("request:", "run:") as Key<"run">;
const orbitNow = (): Orbit => page.app!.plugins.plugins.orbit.running.orbit;
type Stage = { readonly request: RequestKey; readonly on: readonly Key[]; readonly state: "working" | "publishing" | "answered" | "failed" | "stopped" };
type Settled = { readonly request: RequestKey; readonly text: string; readonly whole: boolean; readonly state: "writing" | "placed" | "dropped"; readonly act: string };
let staged: ((input: Stage) => PromiseLike<unknown>) | undefined, settled: ((input: Settled) => PromiseLike<unknown>) | undefined;

const end = async (request: RequestKey, how: "answered" | "failed" | "stopped", whole: boolean): Promise<void> => {
  const work = open.get(request);
  if (!work) return;
  open.delete(request);
  const kept = { request, text: work.text, whole };
  await staged!({ request, on: work.on, state: how === "answered" ? "publishing" : how });
  if (work.text) {
    await settled!({ ...kept, state: "writing", act: "" });
    const orbit = orbitNow(), run = orbit.as({ person: orbit.me.me, agent: { id: BUILT_IN, session: runOf(request) } } as never, "agent", new AbortController().signal);
    const { act = "" } = await run.call(addAnswer, { request, words: work.text, whole });
    if (act) undos.set(request, act as ActId);
    await settled!({ ...kept, state: "placed", act });
  } else await settled!({ ...kept, state: "dropped", act: "" });
  if (how === "answered") await staged!({ request, on: work.on, state: how });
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

const models: Readonly<Record<string, { readonly name: string; readonly seesPictures: boolean }>> = {
  opus: { name: "Claude Opus 5.6", seesPictures: true },
  blind: { name: "Plain Text", seesPictures: false },
};

const PF_DIR = ".obsidian/orbit-test-private-files";
const diskPrivateFiles: PrivateFiles = {
  reach: "my-devices",
  async put(bytes) {
    const adapter = page.app!.vault.adapter;
    await adapter.mkdir(PF_DIR);
    const hex = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)))).map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
    const name = `pf:${hex}`;
    await adapter.writeBinary(`${PF_DIR}/${hex}.bin`, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    return name;
  },
  async get(name) {
    const adapter = page.app!.vault.adapter;
    const path = `${PF_DIR}/${name.replace(/^pf:/, "")}.bin`;
    if (!(await adapter.exists(path))) return undefined;
    return new Uint8Array(await adapter.readBinary(path));
  },
};

function withPrivateFiles(context: Context): Context {
  if (context.has(privateFiles)) return context;
  return Object.create(context, {
    has: { value: (svc: unknown) => svc === privateFiles ? true : context.has(svc as never) },
    use: { value: (svc: unknown) => svc === privateFiles ? diskPrivateFiles : context.use(svc as never) },
  }) as Context;
}

export const modules: readonly Module[] = [
  {
    of: alphainoModule,
    load: async () => {
      const mod = await import("../../../src/modules/alphaino/index.ts");
      return {
        default: (context: Context, caller: Parameters<typeof mod.default>[1]) => mod.default(withPrivateFiles(context), caller),
      };
    },
  },
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
  { of: config, load: () => import("../../../src/modules/config/main.ts") },
  { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  {
    of: modelStub,
    load: async () => ({
      default: implement(modelStub, () => ({
        operations: {
          listModels() {
            return {
              models: Object.entries(models).map(([id, info]) => ({
                model: id, name: info.name, provider: "test", providerName: "Test",
                levels: ["medium"], seesPictures: info.seesPictures, window: 100_000, longest: 8_000,
                price: { read: 0, written: 0 }, dearest: { read: 0, written: 0 }, chosen: id === "opus", blocked: null,
              })),
              blocked: null,
            };
          },
        },
      })),
    }),
  },
  {
    of: agent,
    load: async () => ({
      default: implement(agent, context => {
        staged = input => context.use(screens).stay(context.signal).call(stage, { ...input, on: [...input.on] });
        settled = input => context.use(screens).stay(context.signal).call(settle, input);
        return {
          gives: { "agent.here": { session: "here", askedByOwner: () => false }, "agent.requests-here": { draw: drawRequests(answeringHere as Answering, () => ({ host: context.use(screens).host, fields: context.use(fields) })) } },
          operations: {
            stage(tx, { request, on, state: is }) {
              if (!tx.get(requests, request)) tx.create(requests, { state: is, on, digest: "", session: "here", until: "2099-01-01T00:00:00Z", run: runOf(request) }, { key: request });
              else tx.change(requests, request, { state: is, ...is === "failed" && { why: "model" } });
            },
            settle(tx, { request, text: said, whole, state: is, act }) {
              const now = { state: is, answer: is === "placed" ? answerOf(request) : null, inverse: act ? { act, plan: "" } : null };
              if (tx.get(answers, request)) tx.change(answers, request, now);
              else tx.create(answers, { ...now, text: said, whole, agent: { id: BUILT_IN, model: null, session: runOf(request) }, session: "here", drew: false }, { key: request });
            },
            stopRequest(tx, { request }) {
              if (!tx.get(requests, request)) throw new Refusal("late", stopRequest.refuses.late);
              void Promise.resolve().then(() => end(request, "stopped", false));
            },
          },
        };
      }),
    }),
  },
  {
    of: sources,
    load: async () => ({
      default: implement(sources, context => ({
        gives: {
          "sources.read": {
            draw(screen, stay) {
              const title = ["读了 4 篇笔记，其中 1 篇后来改过", "Read 4 notes, 1 has changed since"] as const;
              mount(context.use(screens).host, screen, stay, () => () => h(Disclosure, { label: title, place: "sources", folds: [{ id: "sources", says: title, draw: () => sentence(asWritten("Harbour.md, Tide.md, Fees 2025.md, Council.md"), {}, "side") }] }));
            },
          },
        },
      })),
    }),
  },
  {
    of: mention,
    load: async () => ({
      default: implement(mention, context => {
        const ui = context.use(screens), stay: Stay = ui.stay(context.signal);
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
          line({ wish }, place, change) {
            const model = wish?.model ?? "opus", says = `${models[model]?.name ?? model} · ${wish?.thinking ?? "medium"}`;
            return mount(ui.host, place, () => h(UnfoldingAction, { icon: "chevron-down", words: "shown", label: asWritten(says), onPress: () => change?.({ model: model === "opus" ? "blind" : "opus", thinking: null }) })).end;
          },
        };
        return { gives: { "mention.asker": { box } as unknown as Asker } };
      }),
    }),
  },
];

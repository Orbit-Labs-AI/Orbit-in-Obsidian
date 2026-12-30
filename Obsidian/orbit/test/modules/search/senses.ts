import { ok } from "node:assert/strict";
import type { TestContext } from "node:test";
import { keyEntry, type KeyEntry } from "../../../src/contracts/auth.ts";
import { settingsTab, type SettingsTab } from "../../../src/contracts/config.ts";
import { checkServer, choose, chooseAccount, createConsent, createServer, status, type Work } from "../../../src/contracts/model.ts";
import { closedFolders, find, itemSource, itemSources, searchStatus, type Answer, type FindInput } from "../../../src/contracts/search.ts";
import { localEmbeddings, secrets, type LocalEmbeddings, type Secrets } from "../../../src/contracts/services.ts";
import {
  agentEntry, collection, contract, flag, give, implement, key, maybe, offer, operation, shape, text, updateSettings, writes,
  type AnyOperation, type Context, type Provider, type Speaker,
} from "../../../src/kernel/index.ts";
import { modules as appModules } from "../../../src/modules/index.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import type { ToIndex } from "../../../src/shared/search/types.ts";
import { readQuestion } from "../../../src/shared/search/words.ts";
import { placesOf } from "../../../src/workers/index/excerpt.ts";
import { createIndex } from "../../../src/workers/index/held.ts";
import { nameFit } from "../../../src/workers/index/names.ts";
import { sheetOf } from "../../../src/workers/index/note.ts";
import { scoreOf } from "../../../src/workers/index/order.ts";
import { StandInServer } from "../../kit/model-server.ts";
import { listsModels } from "../../kit/models.ts";
import { createTestServices, type TestServicesKit } from "../../kit/services/index.ts";
import { VectorDisk } from "../../kit/vectors.ts";
import { Device, World } from "../../kit/world/world.ts";

const tool = contract({ id: "tool", name: { en: "Tool", zh: "工具" }, uses: [agentEntry] });
const secretRows = collection({
  id: "secret.rows", feature: "search.items", name: { en: "Secret rows", zh: "秘密条目" },
  key: { key: key("secret") }, fields: { title: text(200) },
});
export const addSecret = operation({
  id: "secret.add", feature: "search.items", does: "write", agent: "never",
  name: { en: "Add secret", zh: "添加秘密" }, what: { en: "Creates a shared or private test item.", zh: "创建共享或私密测试条目。" },
  input: shape({ title: text(200), private: maybe(flag()) }), output: shape({ item: key("secret") }),
  writes: [writes(secretRows, { create: true })], says: () => "add",
});
const secretMod = contract({
  id: "secret", name: { en: "Secret", zh: "秘密" },
  collections: [secretRows], operations: { addSecret },
  gives: [give(itemSources, { id: "secret.found", feature: "search.items", data: { kind: "secret", name: { en: "Secret", zh: "秘密" }, icon: "lock" } })],
});

export const EMBEDS = "embeddinggemma-2:270m", RANKS = "bge-reranker-v2-m3";
const firstKey = "own-server-sample-key-not-real";

/** The whole of Orbit on one device with its real search, model and account modules. Only the disk, the clock and the model server are stand-ins. */
export async function openSenses(t: TestContext, { notes = {} as Readonly<Record<string, string>>, form = "computer" as "computer" | "phone", server = new StandInServer(), local = undefined as Provider<LocalEmbeddings> | undefined, disk = new VectorDisk(), person = "me", ui = undefined as Screens | undefined } = {}) {
  const world = new World(5);
  /** The keychain of the computer. While it `waits`, as behind a question for a password, no key is read. */
  const raw = new Map<string, string>(), keychain = { asks: 0, waits: Promise.resolve() as Promise<unknown> };
  const kept: Secrets = {
    async get(name) { keychain.asks++; await keychain.waits; return raw.get(name); },
    async set(name, value) { if (value === null) raw.delete(name); else raw.set(name, value); },
  };
  let agents!: Context;
  class Here extends Device {
    readonly kit: TestServicesKit;
    constructor() {
      const kit = createTestServices({ clock: { now: () => world.now, wait: (ms, signal) => new Promise(resolve => { const cancel = world.later(ms, () => resolve()); signal.addEventListener("abort", () => { cancel(); resolve(); }, { once: true }); }), woke: () => {}, frame: () => world.pause(1), idle: () => world.pause(2) }, omit: ["secrets"], surroundings: { form } });
      kit.net.setHandler((request, signal) => server.answer(request, signal));
      kit.workers.register("alphaino", listsModels);
      kit.workers.register("index", worker => {
        const post = createIndex({ store: disk.store(), readQuestion, sheetOf, placesOf, nameFit, scoreOf, send: worker.post, now: () => world.now, later: (ms, run) => world.later(ms, run) });
        worker.onMessage(message => post(message as ToIndex));
      });
      super(world, [
        ...kit.modules,
        ...appModules.filter(part => part.of.id !== "tool"),
        { of: tool, load: async () => ({ default: implement(tool, context => { agents = context; return {}; }) }) },
        { of: secretMod, load: async () => ({ default: implement(secretMod, context => ({
          operations: { addSecret: (tx, { title, private: isPrivate }) => ({ item: tx.create(secretRows, { title }, { private: !!isPrivate }) }) },
          gives: { "secret.found": itemSource(context, [secretRows], async function* (eye, scope) {
            for (const row of eye.all(secretRows, scope === "shared" ? scope : undefined)) yield { item: row.key, title: row.title };
          }) },
        })) }) },
      ], person);
      this.kit = kit;
    }
    override setup() {
      const base = this.kit.setup(super.setup());
      return { ...base, workspace: { kind: "solo" as const, name: "Harbour" }, services: [...base.services!, ...ui ? [offer(screens, ui)] : [], ...local ? [offer<LocalEmbeddings>(localEmbeddings, local)] : [], offer(secrets, kept), offer(settingsTab, { device: { form } } as unknown as SettingsTab)] };
    }
  }
  const here = new Here();
  for (const [path, text] of Object.entries(notes)) here.kit.files.seed(path, text);
  t.after(async () => { const { orbit } = here; if (orbit) await soon(orbit.close()); await here.kit.dispose(); });
  /** Lets `ms` go by, with everything that is due until then. */
  const pass = async (ms: number) => { const until = world.now + ms; for (let turn = 0; turn < 6; turn++) { await world.run(until); await new Promise(setImmediate); } };
  async function soon<T>(work: PromiseLike<T>, most = 120_000): Promise<T> {
    let end: { readonly value: T } | { readonly error: unknown } | undefined;
    work.then(value => { end = { value }; }, (error: unknown) => { end = { error }; });
    for (const until = world.now + most; !end;) { if (world.now >= until) throw new Error("this takes too long"); await world.run(world.now + 25); await new Promise(setImmediate); }
    if ("error" in end) throw end.error;
    return end.value;
  }
  const begin = async () => {
    const orbit = await here.open();
    await soon(here.kit.attach(orbit));
    for (const id of ["tool", "secret", "document", "search"]) await soon(orbit.part(id).start());
  };
  const write = (path: string, content: string) => { here.kit.files.put(path, content); };
  await begin();
  const me = () => here.orbit.me;
  type Checked<I, O> = AnyOperation & { readonly input: { check(value: unknown, path?: string): I }; readonly output?: { check(value: unknown, path?: string): O } };
  const press = async <I, O>(operation: Checked<I, O>, input: NoInfer<I>) => (await soon(me().call(operation, input, { press: here.orbit.press() }))).out as O;
  const look = async (input: FindInput | string, who: Speaker = me()) => (await soon(who.call(find, typeof input === "string" ? { words: input } : input))).out;
  /** Every state of the answer, in the order in which a person sees them. */
  const steps = async (input: FindInput) => {
    const call = me().call(find, input), seen: (Answer & { readonly at: number })[] = [];
    await soon((async () => { for await (const step of call) seen.push({ ...step, at: world.now }); seen.push({ ...(await call).out, at: world.now }); })());
    return seen;
  };
  const agree = async (work: Work) => {
    const { terms } = (await soon(me().call(status, { work }))).out, input = { work, account: terms!.account, model: terms!.model, notice: terms!.notice };
    const { plan } = await soon(me().call(createConsent, input, { dry: true }));
    ok(plan);
    await soon(me().call(createConsent, input, { press: here.orbit.press(), plan: plan.seal }));
  };
  /** Connects a key as a person does, and pays with it from now on. */
  const connect = async (provider: string, key: string) => {
    let entry: KeyEntry | undefined;
    const stop = me().items(keyEntry, ([one]) => { if (one) void one.load().then(code => { entry = code; }); });
    await pass(100);
    stop();
    const { account } = await soon(entry!.connect({ provider, label: key.slice(0, 20), key }, { caller: me(), press: here.orbit.press() }));
    await press(chooseAccount, { account });
    return account;
  };
  const add = async ({ keyed = false, address = server.origin } = {}) => {
    const { server: key } = await press(createServer, { address, keyed });
    if (keyed) await connect(key, server.key = firstKey);
    await press(checkServer, { server: key });
    return key;
  };
  const ready = async () => (await soon(me().call(searchStatus, {}))).out.meaning;
  const use = async (work: "vectors" | "ranking", key: string, model = work === "vectors" ? EMBEDS : RANKS) => { await press(choose, { work, model: `${key}/${model}` }); await agree(work); };
  /** Lets time go by until every note can be found by meaning. */
  const made = async () => {
    for (let turn = 0; turn < 80; turn++) { const now = await ready(); if (now && now.all && now.ready === now.all) return now; await pass(500); }
    throw new Error(`the vectors were never complete: ${JSON.stringify(await ready())}`);
  };
  return {
    add, agree, begin, connect, disk, here, keychain, look, made, me, pass, press, ready, server, soon, steps, use, world, write,
    kit: () => here.kit,
    agent: () => agents.use(agentEntry).open({ from: me(), agent: { id: "assistant", session: "s1", model: "local" }, bounds: () => ({ yes: true }), signal: new AbortController().signal, answer: { at: "own-chat" } }),
    close: async () => { await soon(here.orbit.close()); },
    closes: (...folders: string[]) => soon(me().call(updateSettings, { for: "person", set: { [closedFolders.id]: folders } })),
    remove: (path: string) => { here.kit.files.remove(path); },
    /** Every text that has reached the server to be made into a vector, without the prompt before it. */
    sent: () => server.asks("/embeddings").flatMap(({ body }) => body.input as readonly string[]),
  };
}
export const titles = ({ found }: Answer) => found.map(({ title }) => title);
export const why = ({ left }: Answer) => left.map(({ why }) => why);

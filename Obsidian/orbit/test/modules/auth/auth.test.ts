import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  accounts, authModule, checkAccount, createAccount, deleteAccount, finishRemoval, keyEntry, keyUsers, listAccounts, listWays, updateAccount, type AccountKey, type KeyEntry, type Keys,
} from "../../../src/contracts/auth.ts";
import { supplies, type AccountFacts, type Supply } from "../../../src/contracts/model.ts";
import { net, secrets, type Secrets } from "../../../src/contracts/services.ts";
import { contract, give, implement, offer, Orbit, Refusal, type AnyOperation, type Module, type Speaker } from "../../../src/kernel/index.ts";
import { modules as own } from "../../../src/modules/index.ts";
import { sampleKeys, StandInProviders, type Mood } from "../../kit/accounts.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { Device, World } from "../../kit/world/world.ts";

const auth = own.find(({ of }) => of === authModule)!;
const other = "sk-ant-sample-0002-not-a-key", third = "sk-ant-sample-0003-not-a-key";
const everyKey = [...Object.values(sampleKeys), other, third];

function asks(id: string) {
  const got: { keys?: Keys } = {};
  const of = contract({ id, name: { zh: id, en: id }, what: { zh: id, en: id }, gives: [give(keyUsers, { id: `${id}.door`, feature: "auth.api-key", data: {} })] });
  const module: Module = { of, load: async () => ({ default: implement(of, () => ({ gives: { [`${id}.door`]: (keys: Keys) => { got.keys = keys; } } }) as never) }) };
  return { got, module };
}

class Vault implements Secrets {
  readonly raw = new Map<string, string>();
  readonly #world: World;
  says: Error | undefined;
  holdsOn = false;
  slow: Promise<void> = Promise.resolve();
  storing: Promise<void> = Promise.resolve();
  constructor(world: World) { this.#world = world; }
  async #turn() {
    await this.#world.pause(this.#world.random());
    const { says } = this;
    this.says = undefined;
    if (says) throw says;
  }
  async get(name: string) { await this.#turn(); const text = this.raw.get(name); await this.slow; return text; }
  async set(name: string, value: string | null) {
    await this.#turn();
    if (value !== null) { await this.storing; this.raw.set(name, value); }
    else if (this.holdsOn) throw new Error("locked");
    else this.raw.delete(name);
  }
}

interface Setting { readonly device?: "computer" | "phone"; readonly keychain?: boolean; readonly seed?: number }
async function open({ device = "computer", keychain = true, seed = 7 }: Setting = {}) {
  const world = new World(seed), door = asks("model"), spy = asks("spy"), modules = [auth, door.module, spy.module], here = new Device(world, modules);
  const vault = new Vault(world), providers = new StandInProviders(), end = new AbortController();
  const web = createFakeNet({ signal: end.signal, handler: (request, signal) => providers.answer(request, signal) });
  providers.accepted.add(other).add(third);
  const begin = async () => {
    here.orbit = await world.finish(Orbit.open(here.host(), modules, {
      ...here.setup(), environment: { device }, services: [offer(net, web.service), ...keychain ? [offer(secrets, vault as Secrets)] : []],
    }));
    await world.finish(here.orbit.caughtUp());
  };
  await begin();
  const me = () => here.orbit.me, press = () => here.orbit.press();
  const entry = async () => {
    let load: (() => Promise<KeyEntry>) | undefined;
    const stop = me().items(keyEntry, items => { load = items[0]?.load; });
    await world.run();
    stop();
    ok(load);
    return world.finish(load());
  };
  const supply = async () => {
    let item: { load(): Promise<Supply> } | undefined;
    const stop = me().items(supplies, items => { item = items[0]; });
    await world.run();
    stop();
    return world.finish(item!.load());
  };
  return {
    world, here, vault, providers, web, door, spy, entry, begin,
    get orbit() { return here.orbit; },
    by: () => ({ caller: me() as Speaker, press: press() }),
    call: <I, O>(operation: { readonly id: string; readonly input: { check(value: unknown, path: string): I }; readonly output: { check(value: unknown, path: string): O } }, input: NoInfer<I>, more: object = {}) =>
      world.finish(me().call(operation as unknown as AnyOperation, input, more)).then(({ out }) => out as O),
    connect: async (key: string = sampleKeys.anthropic, label = "Work key", provider = "anthropic") =>
      world.finish((await entry()).connect({ provider, label, key }, { caller: me(), press: press() })),
    replace: async (account: AccountKey, key: string) => world.finish((await entry()).replace({ account, key }, { caller: me(), press: press() })),
    remove: async (account: AccountKey) => { await world.finish(me().call(deleteAccount, { account }, { press: press() })); await world.run(); },
    list: async () => (await world.finish(me().call(listAccounts, {}))).out.accounts,
    facts: async (): Promise<readonly AccountFacts[]> => (await supply()).accounts!(me()),
    keys: async () => {
      await world.finish(me().call(listAccounts, {}));
      const stop = me().items(keyUsers, items => { for (const item of items) void item.load(); });
      await world.run();
      stop();
      ok(door.got.keys);
      return door.got.keys;
    },
    kept: () => [...vault.raw.values()].join("\n"),
    async restart(how: "closed" | "killed" = "closed") {
      if (how === "closed") await here.close(); else here.cut(how);
      await begin();
      await world.finish(me().call(listAccounts, {}));
      await world.run();
    },
  };
}
const code = (wanted: string) => (error: unknown) => error instanceof Refusal && error.code === wanted;
const holds = (text: string) => everyKey.some(key => text.includes(key));

test("a key goes into the keychain and to its own provider, and nowhere else", { tags: ["auth.api-key"] }, async () => {
  const it = await open(), told: unknown[] = [];
  told.push(await it.connect(), await it.connect(sampleKeys.openai, "Own", "openai"), await it.connect(sampleKeys.google, "Free", "google"));
  deepStrictEqual(it.providers.asked, [
    { provider: "anthropic", key: sampleKeys.anthropic }, { provider: "openai", key: sampleKeys.openai }, { provider: "google", key: sampleKeys.google },
  ]);
  for (const key of Object.values(sampleKeys)) strictEqual(it.kept().split(key).length, 2);
  told.push(await it.list(), await it.facts(), [...it.orbit.me.all(accounts)], it.orbit.problems.map(({ error }) => String((error as Error).stack)));
  for (const url of it.web.requests.map(({ url }) => url)) ok(!holds(url));
  await it.here.close();
  for (const disk of [it.here.local, it.here.disk]) for (const name of disk.names()) told.push(name, disk.peek(name));
  ok(!holds(JSON.stringify(told)));
  ok(![...it.vault.raw.keys()].some(id => JSON.stringify(told).includes(id)));
});

test("an account is ready only when its provider has said so, and says otherwise why not", { tags: ["auth.key-check"] }, async () => {
  const moods: readonly (readonly [Mood, string])[] = [["silent", "silent"], ["broken", "silent"], ["portal", "silent"], ["elsewhere", "silent"], ["busy", "busy"], ["turns-away", "turned-away"]];
  for (const [mood, why] of moods) {
    const it = await open();
    it.providers.mood = mood;
    const { account, state, blocked } = await it.connect();
    deepStrictEqual([mood, state, blocked?.why], [mood, "unchecked", why]);
    deepStrictEqual((await it.list()).map(one => [one.state, one.blocked, one.checked]), [["unchecked", blocked, null]]);
    ok(!holds(JSON.stringify([blocked, it.orbit.problems])));
    it.providers.mood = "answers";
    deepStrictEqual(await it.call(checkAccount, { account }), { state: "ready", blocked: null });
    const { checked, trouble } = it.orbit.me.get(accounts, account)!;
    match(checked!, /^2026-12-29T/);
    strictEqual(trouble, null);
  }
});

test("without a network nothing is asked, and a key that worked keeps its last answer", { tags: ["auth.key-check"] }, async () => {
  const it = await open();
  it.web.setOnline(false);
  const { account, state, blocked } = await it.connect();
  deepStrictEqual([state, blocked?.why, it.providers.asked.length], ["unchecked", "offline", 0]);
  it.web.setOnline(true);
  await it.call(checkAccount, { account });
  const before = await it.list();
  it.web.setEnabled(false);
  const again = await it.call(checkAccount, { account });
  deepStrictEqual([again.state, again.blocked?.why], ["ready", "offline"]);
  deepStrictEqual(await it.list(), before);
});

test("a key that the provider refuses is called refused at every provider, now and when it is withdrawn later", { tags: ["auth.key-check"] }, async () => {
  const it = await open();
  for (const [provider, key] of Object.entries(sampleKeys)) {
    it.providers.accepted.delete(key);
    const { account, state, blocked } = await it.connect(key, provider, provider);
    deepStrictEqual([provider, state, blocked?.why], [provider, "refused", "refused"]);
    it.providers.accepted.add(key);
    strictEqual((await it.call(checkAccount, { account })).state, "ready");
    it.providers.accepted.delete(key);
    strictEqual((await it.call(checkAccount, { account })).state, "refused");
  }
});

test("only the press of the person connects, changes or removes, and nothing is kept without it", { tags: ["auth.api-key"] }, async () => {
  const it = await open(), entry = await it.entry(), typed = { provider: "anthropic", label: "Work key", key: sampleKeys.anthropic };
  await rejects(it.world.finish(entry.connect(typed, { caller: it.orbit.me, press: undefined })), code("person-only"));
  const agent = it.orbit.as({ person: "me", agent: { id: "alphaino", name: "AlphainO" } } as never, "tool");
  await rejects(it.world.finish(entry.connect(typed, { caller: agent, press: it.orbit.press() })), code("person-only"));
  deepStrictEqual([await it.list(), it.vault.raw.size, it.providers.asked.length], [[], 0, 0]);
  const { account } = await it.connect(), before = it.kept();
  for (const caller of [agent, it.orbit.me]) {
    await rejects(it.world.finish(entry.replace({ account, key: other }, { caller, press: undefined })), code("person-only"));
    for (const [operation, input] of [[createAccount, { provider: "anthropic", label: "Mine" }], [updateAccount, { account, newKey: true }], [deleteAccount, { account }]] as const) {
      await rejects(it.world.finish(caller.call(operation as AnyOperation, input)), code("person-only"));
    }
  }
  await rejects(it.world.finish(agent.call(finishRemoval, { account }, { expect: it.orbit.me.get(accounts, account)!.$.revision })), Refusal);
  strictEqual((await it.world.finish(agent.call(checkAccount, { account }))).out.state, "ready");
  deepStrictEqual([(await it.list()).length, it.kept()], [1, before]);
});

test("a key that is not whole or plainly another provider's is refused before anything is made or sent", { tags: ["auth.api-key"] }, async () => {
  const it = await open();
  for (const bad of ["", "   ", "short", "sk-ant-two words", "sk-ant-line\nbreak-in-it", "sk-ant-密钥密钥密钥"]) await rejects(it.connect(bad), code("bad-key"));
  await rejects(it.connect(sampleKeys.anthropic, "Work key", "openai"), code("others-key"));
  await rejects(it.connect(sampleKeys.openai, "Work key", "google"), code("others-key"));
  await rejects(it.connect(sampleKeys.google, "Work key", "anthropic"), code("others-key"));
  await rejects(it.connect(sampleKeys.anthropic, "Work key", "somewhere"), code("others-key"));
  await rejects(it.connect("plain-sample-key-0001", "Work key", "somewhere"), code("provider"));
  deepStrictEqual([await it.list(), it.vault.raw.size, it.providers.asked.length], [[], 0, 0]);
  const { account, state } = await it.connect(`  ${sampleKeys.anthropic}\n`);
  strictEqual(state, "ready");
  await rejects(it.replace(account, sampleKeys.openai), code("others-key"));
  strictEqual((await it.list())[0]!.state, "ready");
});

test("names tell accounts apart and never hold a key", { tags: ["auth.api-key"] }, async () => {
  const it = await open();
  const { account } = await it.connect();
  await rejects(it.connect(other, "Work key"), code("name-taken"));
  await rejects(it.connect(other, "  "), code("no-name"));
  await rejects(it.connect(other, "sk-something"), code("name-is-key"));
  await rejects(it.connect("plain-sample-key-0001", "my plain-sample-key-0001"), code("name-is-key"));
  strictEqual((await it.connect(other, " Home key ")).state, "ready");
  await rejects(it.call(updateAccount, { account, label: "Home key" }, { press: it.orbit.press() }), code("name-taken"));
  await it.call(updateAccount, { account, label: "Office" }, { press: it.orbit.press() });
  deepStrictEqual((await it.list()).map(({ label, state }) => [label, state]).sort(), [["Home key", "ready"], ["Office", "ready"]]);
  strictEqual((await it.facts()).find(one => one.account === account)!.revision, 1);
});

test("another key ends every approval of the old one, also when it could not be stored", { tags: ["auth.api-key"] }, async () => {
  const it = await open(), { account } = await it.connect();
  strictEqual((await it.replace(account, other)).state, "ready");
  deepStrictEqual((await it.facts()).map(({ revision, state }) => [revision, state]), [[2, "ready"]]);
  ok(it.kept().includes(other) && !it.kept().includes(sampleKeys.anthropic));
  it.vault.says = new Error(`backend says ${third}`);
  const failed = await it.replace(account, third);
  deepStrictEqual([failed.account, failed.state, failed.blocked?.why], [account, "missing", "not-kept"]);
  deepStrictEqual((await it.facts()).map(({ revision, state }) => [revision, state]), [[3, "missing"]]);
  ok(!holds(JSON.stringify([failed, it.orbit.problems])));
  strictEqual((await it.call(checkAccount, { account })).state, "missing");
  strictEqual((await it.replace(account, third)).state, "ready");
  deepStrictEqual((await it.facts()).map(({ revision, state }) => [revision, state]), [[4, "ready"]]);
});

test("an answer about the old key says nothing about the new one", { tags: ["auth.key-check"] }, async () => {
  const it = await open(), { account } = await it.connect();
  let answer!: () => void;
  const waits = new Promise<void>(done => { answer = done; });
  it.web.setHandler(async (request, signal) => { await waits; return it.providers.answer(request, signal); });
  const late = it.orbit.me.call(checkAccount, { account });
  await it.world.run(it.world.now + 5);
  const changing = it.orbit.me.call(updateAccount, { account, newKey: true }, { press: it.orbit.press() });
  await it.world.run(it.world.now + 50);
  await changing;
  answer();
  strictEqual((await it.world.finish(late)).out.state, "missing");
  deepStrictEqual((await it.facts()).map(({ revision, state }) => [revision, state]), [[2, "missing"]]);
});

test("removing one of two accounts leaves the other as it was and chooses nobody", { tags: ["auth.remove-account"] }, async () => {
  const it = await open(), work = await it.connect(), home = await it.connect(other, "Home key");
  await it.remove(work.account);
  deepStrictEqual((await it.list()).map(({ account, label, state }) => [account, label, state]), [[home.account, "Home key", "ready"]]);
  deepStrictEqual((await it.facts()).map(({ account }) => account), [home.account]);
  ok(!it.kept().includes(sampleKeys.anthropic) && it.kept().includes(other));
  await rejects(it.replace(work.account, third), code("gone"));
  await rejects(it.call(checkAccount, { account: work.account }), code("gone"));
  const back = await it.connect();
  ok(back.account !== work.account);
  await it.remove(back.account);
  await it.remove(home.account);
  deepStrictEqual([await it.list(), await it.facts(), it.vault.raw.size], [[], [], 0]);
});

test("whoever watches the accounts sees each change without asking again", { tags: ["auth.api-key"] }, async () => {
  const it = await open(), seen: string[] = [];
  const stop = it.orbit.me.live(accounts, {}, rows => { seen.push(rows.map(({ label, state }) => `${label} ${state}`).join(", ")); });
  const { account } = await it.connect();
  await it.world.run();
  it.providers.accepted.delete(sampleKeys.anthropic);
  await it.call(checkAccount, { account });
  await it.world.run();
  await it.remove(account);
  stop();
  const steps = ["", "Work key ready", "Work key refused", ""];
  deepStrictEqual(seen.filter(one => steps.includes(one)).filter((one, i, all) => one !== all[i - 1]), steps);
});

test("a key that the keychain won't let go of is out of use, stays visible, and goes with the next press or start", { tags: ["auth.remove-account"] }, async () => {
  for (const next of ["press", "start"] as const) {
    const it = await open(), { account } = await it.connect();
    it.vault.holdsOn = true;
    await it.remove(account);
    deepStrictEqual((await it.list()).map(({ state, blocked }) => [state, blocked?.why]), [["leaving", "keychain"]]);
    deepStrictEqual(await it.facts(), []);
    await rejects((await it.keys()).use({ account, revision: 1, address: "https://api.anthropic.com/v1/messages" }, async () => 0, new AbortController().signal), code("gone"));
    it.vault.holdsOn = false;
    if (next === "press") await it.remove(account); else await it.restart();
    deepStrictEqual([next, await it.list(), it.vault.raw.size], [next, [], 0]);
  }
});

test("an account that is removed while its key is being stored takes the key along", { tags: ["auth.remove-account"] }, async () => {
  const it = await open(), { account } = await it.connect(), entry = await it.entry();
  let go!: () => void;
  it.vault.storing = new Promise<void>(done => { go = done; });
  const changing = rejects(entry.replace({ account, key: other }, it.by()), code("gone"));
  await it.world.run(it.world.now + 50);
  const removing = it.orbit.me.call(deleteAccount, { account }, { press: it.orbit.press() });
  await it.world.run(it.world.now + 50);
  await removing;
  strictEqual(it.orbit.me.get(accounts, account)?.state, "leaving");
  go();
  await it.world.run();
  await changing;
  deepStrictEqual([await it.list(), it.vault.raw.size], [[], 0]);
});

test("a full disk while adding, changing or removing leaves what was there", { tags: ["auth.api-key", "auth.remove-account"] }, async () => {
  const it = await open();
  await it.list();
  it.here.local.fails = 1;
  await rejects(it.connect());
  deepStrictEqual([await it.list(), it.vault.raw.size], [[], 0]);
  const { account } = await it.connect(), kept = it.kept();
  it.here.local.fails = 1;
  await rejects(it.replace(account, other));
  it.here.local.fails = 1;
  await rejects(it.remove(account));
  it.here.local.fails = 0;
  deepStrictEqual([(await it.facts()).map(({ revision, state }) => [revision, state]), it.kept()], [[[1, "ready"]], kept]);
});

test("a disk that fills up while the provider answers leaves an account that a later check finishes", { tags: ["auth.api-key"] }, async () => {
  const it = await open();
  it.web.setHandler((request, signal) => { it.here.local.fails = 1; return it.providers.answer(request, signal); });
  const { account, state, blocked } = await it.connect();
  deepStrictEqual([state, blocked?.why], ["missing", "not-noted"]);
  it.web.setHandler((request, signal) => it.providers.answer(request, signal));
  deepStrictEqual(await it.call(checkAccount, { account }), { state: "ready", blocked: null });
});

test("whenever Orbit dies, no key is left that no account knows, and no account is ready without its key", { tags: ["auth.api-key", "auth.remove-account"] }, async () => {
  const works = {
    connect: async (it: Awaited<ReturnType<typeof open>>) => { await (await it.entry()).connect({ provider: "anthropic", label: "Second", key: other }, it.by()); },
    replace: async (it: Awaited<ReturnType<typeof open>>, account: AccountKey) => { await (await it.entry()).replace({ account, key: third }, it.by()); },
    remove: async (it: Awaited<ReturnType<typeof open>>, account: AccountKey) => { await it.orbit.me.call(deleteAccount, { account }, { press: it.orbit.press() }); },
  };
  const seen = new Set<string>();
  for (const [name, work] of Object.entries(works)) for (let left = 0; left < 14; left++) {
    const it = await open({ seed: left + 1 }), { account } = await it.connect();
    await it.entry();
    it.here.fuse.left = left;
    void work(it, account).catch(() => undefined);
    await it.world.run();
    await it.restart("killed");
    const rows = await it.list();
    strictEqual(it.vault.raw.size <= rows.length, true, `${name} ${left}: a key without an account`);
    for (const { account } of await it.facts()) await it.call(checkAccount, { account });
    for (const { state, account } of await it.facts()) if (state === "ready") ok(it.vault.raw.has(`auth/${account}`), `${name} ${left}: ready without a key`);
    ok(rows.every(({ state }) => state !== "leaving"), `${name} ${left}: still leaving`);
    seen.add(`${name}: ${rows.map(({ state }) => state).sort().join(" ")}`);
  }
  ok(seen.has("connect: missing ready") || seen.has("connect: ready unchecked"));
  ok(seen.has("replace: missing") || seen.has("replace: unchecked"));
  ok(seen.has("remove: ") && seen.has("remove: ready"));
});

test("the key serves one address at its own provider, for the account and key that were agreed to", { tags: ["auth.api-key"] }, async () => {
  const it = await open(), { account } = await it.connect(), google = await it.connect(sampleKeys.google, "Free", "google"), keys = await it.keys(), { signal } = new AbortController();
  const address = "https://api.anthropic.com/v1/messages", use = (more: object) => it.world.finish(keys.use({ account, revision: 1, address, ...more }, async headers => headers, signal));
  deepStrictEqual(await use({}), { "x-api-key": sampleKeys.anthropic });
  deepStrictEqual(await use({ account: google.account, address: "https://generativelanguage.googleapis.com/v1beta/models/x:streamGenerateContent" }), { "x-goog-api-key": sampleKeys.google });
  for (const wrong of ["https://example.org/v1/messages", "http://api.anthropic.com/v1/messages", "https://api.anthropic.com.example.org/", "https://api.anthropic.com:8443/", "https://you@api.anthropic.com/", "not an address"]) {
    await rejects(use({ address: wrong }), code("elsewhere"));
  }
  await rejects(use({ revision: 2 }), code("changed"));
  await rejects(use({ account: "account:nobody" }), code("gone"));
  strictEqual(it.spy.got.keys, undefined);
});

test("what is under way ends when the account goes or gets another key, and nothing starts in between", { tags: ["auth.remove-account"] }, async () => {
  for (const change of ["remove", "replace"] as const) {
    const it = await open(), { account } = await it.connect(), keys = await it.keys(), { signal } = new AbortController(), of = { account, revision: 1, address: "https://api.anthropic.com/v1/messages" };
    const ends = keys.use(of, (_, until) => new Promise((_, reject) => until.addEventListener("abort", () => reject(until.reason), { once: true })), signal);
    const refused = rejects(ends, code("changed"));
    await it.world.run();
    if (change === "remove") await it.remove(account); else await it.replace(account, other);
    await refused;
    let sent = false;
    await rejects(it.world.finish(keys.use(of, async () => { sent = true; }, signal)), Refusal);
    strictEqual(sent, false);
  }
});

test("a removal while the keychain is still being read wins", { tags: ["auth.remove-account"] }, async () => {
  const it = await open(), { account } = await it.connect(), keys = await it.keys();
  let go!: () => void, sent = false;
  it.vault.slow = new Promise<void>(done => { go = done; });
  const using = keys.use({ account, revision: 1, address: "https://api.anthropic.com/v1/messages" }, async () => { sent = true; }, new AbortController().signal);
  const refused = rejects(using, code("gone"));
  const removing = it.orbit.me.call(deleteAccount, { account }, { press: it.orbit.press() });
  await it.world.run(it.world.now + 50);
  await removing;
  go();
  await refused;
  strictEqual(sent, false);
});

test("a key of an earlier time or of another account does not open an account", { tags: ["auth.api-key"] }, async () => {
  const it = await open(), { account } = await it.connect(), id = `auth/${account}`, earlier = it.vault.raw.get(id)!;
  await it.replace(account, other);
  it.vault.raw.set(id, earlier);
  strictEqual((await it.call(checkAccount, { account })).state, "missing");
  const work = await it.connect(sampleKeys.anthropic, "Second key"), home = await it.connect(third, "Home key");
  it.vault.raw.set(`auth/${work.account}`, it.vault.raw.get(`auth/${home.account}`)!);
  strictEqual((await it.call(checkAccount, { account: work.account })).state, "missing");
  strictEqual((await it.call(checkAccount, { account: home.account })).state, "ready");
});

test("a key that was exchanged behind Orbit's back is never used, and has to be entered here", { tags: ["auth.api-key"] }, async () => {
  const tampers: readonly ((text: string) => string)[] = [() => other, text => text.replace(sampleKeys.anthropic, other), text => text.replace(sampleKeys.anthropic, sampleKeys.anthropic.toUpperCase()), text => JSON.stringify(["", JSON.parse(text)[1]]), () => "[]", () => "null"];
  for (const tamper of tampers) {
    const it = await open(), { account } = await it.connect(), keys = await it.keys(), asked = it.providers.asked.length, [[id, text]] = [...it.vault.raw] as [[string, string]];
    it.vault.raw.set(id, tamper(text));
    let sent = false;
    await rejects(it.world.finish(keys.use({ account, revision: 1, address: "https://api.anthropic.com/v1/messages" }, async () => { sent = true; }, new AbortController().signal)), code("missing"));
    deepStrictEqual([sent, it.providers.asked.length], [false, asked]);
    deepStrictEqual((await it.facts()).map(({ revision, state }) => [revision, state]), [[2, "missing"]]);
    it.vault.raw.set(id, text);
    strictEqual((await it.call(checkAccount, { account })).state, "missing");
  }
});

test("a keychain that can't be read now blocks the account and comes back with a check", { tags: ["auth.key-check"] }, async () => {
  const it = await open(), { account } = await it.connect();
  it.vault.says = new Error("locked");
  const { state, blocked } = await it.call(checkAccount, { account });
  deepStrictEqual([state, blocked?.why, it.orbit.problems.length], ["unchecked", "keychain", 0]);
  deepStrictEqual((await it.facts()).map(({ revision, state }) => [revision, state]), [[1, "unchecked"]]);
  strictEqual((await it.call(checkAccount, { account })).state, "ready");
});

test("a device without a keychain connects nothing and says so", { tags: ["auth.ways"] }, async () => {
  const it = await open({ keychain: false });
  await rejects(it.connect(), code("off"));
  const { ways, blocked } = await it.call(listWays, {});
  strictEqual(blocked?.why, "no-keychain");
  ok(ways.every(one => one.blocked));
  deepStrictEqual([await it.list(), it.providers.asked.length], [[], 0]);
});

test("the ways say which are open, and a subscription is not one of them", { tags: ["auth.ways"] }, async () => {
  const it = await open(), { ways, blocked } = await it.call(listWays, {});
  deepStrictEqual([blocked, ways.map(({ provider, method, blocked }) => [provider, method, blocked?.why ?? null])], [null, [
    ["anthropic", "api-key", null], ["anthropic", "plan", "not-allowed"], ["openai", "api-key", null], ["openai", "plan", "not-registered"], ["google", "api-key", null], ["google", "plan", "not-registered"],
  ]]);
});

test("accounts survive a restart, and a phone is told that they work on a computer", { tags: ["auth.api-key"] }, async () => {
  const it = await open(), { account } = await it.connect(), before = await it.list();
  await it.restart();
  deepStrictEqual(await it.list(), before);
  deepStrictEqual(await it.world.finish((await it.keys()).use({ account, revision: 1, address: "https://api.anthropic.com/v1/messages" }, async headers => headers, new AbortController().signal)), { "x-api-key": sampleKeys.anthropic });
  const phone = await open({ device: "phone" });
  await rejects(phone.connect(), code("off"));
  await rejects(phone.call(listAccounts, {}), code("off"));
});

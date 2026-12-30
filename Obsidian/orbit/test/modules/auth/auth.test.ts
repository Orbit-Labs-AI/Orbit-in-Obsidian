import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  accounts, authModule, checkAccount, createAccount, deleteAccount, finishRemoval, keyEntry, keyUsers, listAccounts, listWays, updateAccount, type AccountKey, type KeyEntry, type Keys,
} from "../../../src/contracts/auth.ts";
import { supplies, type AccountFacts, type Supply } from "../../../src/contracts/model.ts";
import { net, secrets, type Secrets } from "../../../src/contracts/services.ts";
import { contract, give, implement, offer, Orbit, Refusal, type AnyOperation, type Module, type Screen, type Speaker } from "../../../src/kernel/index.ts";
import { drawKeyEntry } from "../../../src/modules/auth/dialogs.ts";
import { modules as own } from "../../../src/modules/index.ts";
import { h, Native, openDialog } from "../../../src/ui/index.ts";
import { exampleKeys, sampleKeys, StandInProviders, type Mood } from "../../kit/accounts.ts";
import { modelHost } from "../../kit/models.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";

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
  readonly service: Secrets = { get: name => this.get(name), set: (name, value) => this.set(name, value) };
}

interface Setting { readonly device?: "computer" | "phone"; readonly keychain?: boolean; readonly seed?: number }
async function open({ device = "computer", keychain = true, seed = 7 }: Setting = {}) {
  const world = new World(seed), door = asks("model"), spy = asks("spy"), modules = [auth, door.module, spy.module], here = new Device(world, modules);
  const vault = new Vault(world), providers = new StandInProviders(), end = new AbortController();
  const web = createFakeNet({ signal: end.signal, handler: (request, signal) => providers.answer(request, signal) });
  providers.accepted.add(other).add(third);
  const begin = async () => {
    here.orbit = await world.finish(Orbit.open(here.host(), modules, {
      ...here.setup(), environment: { device }, services: [offer(net, web.service), modelHost(end.signal, device), ...keychain ? [offer(secrets, vault.service)] : []],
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
  const facts = async (): Promise<readonly AccountFacts[]> => (await supply()).accounts!(me()), revisions = new Map<AccountKey, number[]>();
  const stands = async () => (await facts()).map(({ account, revision, state }) => {
    const seen = revisions.get(account) ?? [1];
    if (!seen.includes(revision)) { ok(revision > seen.at(-1)!); seen.push(revision); }
    revisions.set(account, seen);
    return [seen.indexOf(revision) + 1, state];
  });
  return {
    world, here, vault, providers, web, door, spy, entry, begin, facts, stands,
    get orbit() { return here.orbit; },
    by: () => ({ caller: me() as Speaker, press: press() }),
    call: <I, O>(operation: { readonly id: string; readonly input: { check(value: unknown, path: string): I }; readonly output: { check(value: unknown, path: string): O } }, input: NoInfer<I>, more: object = {}) =>
      world.finish(me().call(operation as unknown as AnyOperation, input, more)).then(({ out }) => out as O),
    connect: async (key: string = sampleKeys.anthropic, label = "Work key", provider = "anthropic") =>
      world.finish((await entry()).connect({ provider, label, key }, { caller: me(), press: press() })),
    replace: async (account: AccountKey, key: string) => world.finish((await entry()).replace({ account, key }, { caller: me(), press: press() })),
    remove: async (account: AccountKey) => { await world.finish(me().call(deleteAccount, { account }, { press: press() })); await world.run(); },
    list: async () => (await world.finish(me().call(listAccounts, {}))).out.accounts,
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

for (const device of ["computer", "phone"] as const) test(`on a ${device} a key goes into the keychain and to its own provider, and nowhere else`, { tags: ["auth.api-key"] }, async () => {
  const it = await open({ device }), told: unknown[] = [];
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
  await rejects(it.world.finish(agent.call(finishRemoval, { account }, { expect: it.orbit.me.get(accounts, account)!.$.revision })), code("gone"));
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

test("a different member on the same device cannot list, spend, replace or delete another member's key", { tags: ["auth.api-key"] }, async () => {
  const it = await open(), { account } = await it.connect(), setup = it.here.setup.bind(it.here);
  const host = it.here.host.bind(it.here);
  it.here.host = () => ({ ...host(), profile: { prefix: "" } });
  it.here.setup = () => ({ ...setup(), person: "another" });
  await it.restart();
  deepStrictEqual(await it.list(), []);
  deepStrictEqual(await it.facts(), []);
  const keys = await it.keys();
  await rejects(it.world.finish(keys.use({ account, revision: 1, address: "https://api.anthropic.com/v1/messages" }, async () => 0, new AbortController().signal)), code("gone"));
  await rejects(it.replace(account, other), code("gone"));
  await rejects(it.remove(account), code("gone"));
  ok((await it.connect(other)).account !== account);
  it.here.setup = setup;
  await it.restart();
  deepStrictEqual((await it.list()).map(one => one.account), [account]);
  strictEqual(it.vault.raw.size, 2);
  await it.here.close();
});

test("a Pi credential, OAuth bearer or session export is not an API key or an account name", { tags: ["auth.api-key"] }, async () => {
  const it = await open();
  for (const token of [
    "sk-ant-oat01-test-only", "gho_exampleonly", "ya29.exampleonly", "eyJabc.eyJabc.signature",
    '{"type":"oauth","access":"example"}', '{"provider":"openai-codex","token":"synthetic"}',
    "rt_synthetic_openai_refresh_token_12345", "sess-synthetic-openai-session-12345",
    "__Secure-1PSID=g.a000syntheticcookievalue", "tid=abc123;exp=1999999999;sku=plus",
  ]) {
    await rejects(it.connect(token), code("bad-key"), token);
    await rejects(it.connect(other, token), code("name-is-key"), token);
  }
  deepStrictEqual([await it.list(), it.vault.raw.size, it.providers.asked.length], [[], 0, 0]);
  await it.here.close();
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
  deepStrictEqual(await it.stands(), [[2, "ready"]]);
  ok(it.kept().includes(other) && !it.kept().includes(sampleKeys.anthropic));
  it.vault.says = new Error(`backend says ${third}`);
  const failed = await it.replace(account, third);
  deepStrictEqual([failed.account, failed.state, failed.blocked?.why], [account, "missing", "not-kept"]);
  deepStrictEqual(await it.stands(), [[3, "missing"]]);
  ok(!holds(JSON.stringify([failed, it.orbit.problems])));
  strictEqual((await it.call(checkAccount, { account })).state, "missing");
  strictEqual((await it.replace(account, third)).state, "ready");
  deepStrictEqual(await it.stands(), [[4, "ready"]]);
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
  deepStrictEqual(await it.stands(), [[2, "missing"]]);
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
  deepStrictEqual([await it.stands(), it.kept()], [[[1, "ready"]], kept]);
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
    connect: async (it: Awaited<ReturnType<typeof open>>, _: AccountKey, entry: KeyEntry) => { await entry.connect({ provider: "anthropic", label: "Second", key: other }, it.by()); },
    replace: async (it: Awaited<ReturnType<typeof open>>, account: AccountKey, entry: KeyEntry) => { await entry.replace({ account, key: third }, it.by()); },
    remove: async (it: Awaited<ReturnType<typeof open>>, account: AccountKey) => { await it.orbit.me.call(deleteAccount, { account }, { press: it.orbit.press() }); },
  };
  for (const [name, work] of Object.entries(works)) {
    const seen = new Set<string>();
    const covered = () => name === "connect" ? seen.has("missing ready") || seen.has("ready unchecked")
      : name === "replace" ? seen.has("missing") || seen.has("unchecked")
      : seen.has("") && seen.has("ready");
    for (let left = 0; left < 64; left++) {
      const it = await open({ seed: left + 1 }), { account } = await it.connect();
      const entry = await it.entry();
      it.here.fuse.left = left;
      const attempt = work(it, account, entry);
      await it.world.run();
      const completed = !it.here.fuse.dead;
      if (completed) await it.world.finish(attempt);
      await it.restart("killed");
      const rows = await it.list();
      strictEqual(it.vault.raw.size <= rows.length, true, `${name} ${left}: a key without an account`);
      for (const { account } of await it.facts()) await it.call(checkAccount, { account });
      for (const { state, account } of await it.facts()) if (state === "ready") ok(it.vault.raw.has(`auth/${account}`), `${name} ${left}: ready without a key`);
      ok(rows.every(({ state }) => state !== "leaving"), `${name} ${left}: still leaving`);
      seen.add(rows.map(({ state }) => state).sort().join(" "));
      if (completed && covered()) break;
    }
    ok(covered(), `${name} missed an intermediate state: ${JSON.stringify([...seen])}`);
  }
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
    deepStrictEqual(await it.stands(), [[2, "missing"]]);
    it.vault.raw.set(id, text);
    strictEqual((await it.call(checkAccount, { account })).state, "missing");
  }
});

test("a keychain that can't be read now blocks the account and comes back with a check", { tags: ["auth.key-check"] }, async () => {
  const it = await open(), { account } = await it.connect();
  it.vault.says = new Error("locked");
  const { state, blocked } = await it.call(checkAccount, { account });
  deepStrictEqual([state, blocked?.why, it.orbit.problems.length], ["unchecked", "keychain", 0]);
  deepStrictEqual(await it.stands(), [[1, "unchecked"]]);
  strictEqual((await it.call(checkAccount, { account })).state, "ready");
});

for (const device of ["computer", "phone"] as const) test(`a ${device} without a keychain connects nothing and says so`, { tags: ["auth.ways"] }, async () => {
  const it = await open({ device, keychain: false });
  await rejects(it.connect(), code("off"));
  const { ways, blocked } = await it.call(listWays, {});
  strictEqual(blocked?.why, "no-keychain");
  ok(ways.every(one => one.blocked));
  deepStrictEqual([await it.list(), it.kept(), it.providers.asked.length], [[], "", 0]);
});

test("API keys and permitted plan keys offer Connect, other plans say why they cannot sign in", { tags: ["auth.ways"] }, async () => {
  const it = await open(), { ways, blocked } = await it.call(listWays, {});
  strictEqual(blocked, null);
  const keys = ways.filter(way => way.method === "api-key");
  deepStrictEqual(keys.map(way => way.provider), Object.keys(exampleKeys));
  for (const { act, blocked, says } of keys) deepStrictEqual([act, blocked, !!says.en && !!says.zh], ["connect", null, true]);
  match(keys.find(one => one.provider === "minimax")!.name.en, /M Plan/);
  deepStrictEqual(ways.filter(way => way.method === "plan").map(({ provider, blocked, act }) => [provider, blocked?.why, act]), [
    ["anthropic", "not-allowed", "none"], ["openai", "not-registered", "none"], ["google", "not-registered", "none"], ["kimi-coding", "interactive-only", "none"],
  ]);
  await rejects(it.connect("sk-kimi-not-a-real-key", "Interactive", "moonshotai"), code("others-key"));
  await rejects(it.connect(exampleKeys.groq, "Elsewhere", "deepseek"), code("others-key"));
  deepStrictEqual(it.providers.asked, []);
});

for (const device of ["computer", "phone"] as const) test(`an account on a ${device} survives restart, can change keys and can be removed`, { tags: ["auth.api-key", "auth.remove-account"] }, async () => {
  const it = await open({ device }), { account } = await it.connect(), before = await it.list();
  await it.restart();
  deepStrictEqual(await it.list(), before);
  deepStrictEqual(await it.world.finish((await it.keys()).use({ account, revision: 1, address: "https://api.anthropic.com/v1/messages" }, async headers => headers, new AbortController().signal)), {
    "x-api-key": sampleKeys.anthropic, ...device === "phone" && { "anthropic-dangerous-direct-browser-access": "true" },
  });
  strictEqual((await it.replace(account, other)).state, "ready");
  await it.remove(account);
  deepStrictEqual([await it.list(), it.kept()], [[], ""]);
});

test("a check never sends the old key after the account leaves or gets another key while the keychain is read", { tags: ["auth.key-check", "auth.remove-account"] }, async () => {
  for (const change of ["remove", "replace"] as const) {
    const it = await open(), { account } = await it.connect(), entry = await it.entry(), asked = it.providers.asked.length;
    let go!: () => void;
    it.vault.slow = new Promise<void>(done => { go = done; });
    const checking = it.orbit.me.call(checkAccount, { account });
    await it.world.run(it.world.now + 10);
    if (change === "remove") {
      const removing = it.orbit.me.call(deleteAccount, { account }, { press: it.orbit.press() });
      await it.world.run(it.world.now + 50);
      await removing;
      strictEqual(it.orbit.me.get(accounts, account)?.state, "leaving");
      go();
      await rejects(it.world.finish(checking), code("gone"));
      deepStrictEqual(it.providers.asked.slice(asked), []);
    } else {
      it.vault.slow = Promise.resolve();
      const replacing = entry.replace({ account, key: other }, it.by());
      await it.world.run(it.world.now + 50);
      strictEqual((await replacing).state, "ready");
      go();
      strictEqual((await it.world.finish(checking)).out.state, "ready");
      deepStrictEqual(it.providers.asked.slice(asked), [{ provider: "anthropic", key: other }]);
    }
  }
});

test("an open provider check ends at once when the account leaves or gets another key", { tags: ["auth.key-check", "auth.remove-account"] }, async () => {
  for (const change of ["remove", "replace"] as const) {
    const it = await open(), { account } = await it.connect(), entry = await it.entry();
    let seen: AbortSignal | undefined, release!: () => void, held = false;
    const waits = new Promise<void>(done => { release = done; });
    it.web.setHandler((request, signal) => {
      if (held) return it.providers.answer(request, signal);
      held = true;
      seen = signal;
      return new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        void waits.then(() => it.providers.answer(request, signal)).then(resolve, reject);
      });
    });
    const checking = it.orbit.me.call(checkAccount, { account });
    const outcome = checking.then(done => ({ ok: true as const, state: done.out.state }), error => ({ ok: false as const, error }));
    await it.world.run(it.world.now + 10);
    ok(seen);
    strictEqual(seen.aborted, false);
    try {
      if (change === "remove") {
        it.vault.holdsOn = true;
        const removing = it.orbit.me.call(deleteAccount, { account }, { press: it.orbit.press() });
        await it.world.run(it.world.now + 50);
        await removing;
        strictEqual(it.orbit.me.get(accounts, account)?.state, "leaving");
        strictEqual(seen.aborted, true);
        const result = await it.world.finish(outcome);
        strictEqual(result.ok, false);
        ok(code("gone")(result.error));
      } else {
        const replacing = entry.replace({ account, key: other }, it.by());
        await it.world.run(it.world.now + 50);
        strictEqual((await replacing).state, "ready");
        strictEqual(seen.aborted, true);
        const result = await it.world.finish(outcome);
        strictEqual(result.ok, true);
        ok(result.state === "missing" || result.state === "ready");
        deepStrictEqual(await it.stands(), [[2, "ready"]]);
      }
    } finally { release(); }
  }
});

test("only the latest check may update an account, and removing never waits for a slow check", { tags: ["auth.key-check", "auth.remove-account"] }, async () => {
  const it = await open(), { account } = await it.connect();
  let release!: () => void, held = false;
  const waits = new Promise<void>(done => { release = done; });
  it.web.setHandler(async (request, signal) => {
    if (held) return it.providers.answer(request, signal);
    held = true;
    const answer = await it.providers.answer(request, signal);
    await waits;
    return answer;
  });
  const first = it.orbit.me.call(checkAccount, { account });
  await it.world.run(it.world.now + 10);
  it.providers.accepted.delete(sampleKeys.anthropic);
  const second = it.orbit.me.call(checkAccount, { account });
  await it.world.run(it.world.now + 50);
  strictEqual((await second).out.state, "refused");
  release();
  strictEqual((await it.world.finish(first)).out.state, "refused");
  deepStrictEqual(await it.stands(), [[1, "refused"]]);

  const slowCase = await open(), slowAccount = (await slowCase.connect()).account;
  slowCase.providers.mood = "silent";
  const slow = slowCase.orbit.me.call(checkAccount, { account: slowAccount });
  const slowGone = rejects(Promise.resolve(slow), code("gone"));
  await slowCase.world.run(slowCase.world.now + 10);
  const started = slowCase.world.now;
  await slowCase.remove(slowAccount);
  ok(slowCase.world.now - started < 5_000);
  await slowGone;
  deepStrictEqual([await slowCase.list(), slowCase.vault.raw.size], [[], 0]);
});

test("an account and its revision mean one key for ever: neither the same words, nor an old plan, nor an older store brings a pair back", { tags: ["auth.remove-account", "auth.api-key"] }, async () => {
  const it = await open(), typed = { provider: "anthropic", label: "Work key" }, given = new Set<string>();
  const note = async () => {
    for (const { account, revision, state } of await it.facts()) if (state === "ready") {
      const pair = `${account} ${revision}`;
      ok(!given.has(pair), pair);
      given.add(pair);
    }
  };
  const first = await it.connect();
  await note();
  await it.remove(first.account);
  const again = await it.connect();
  ok(again.account !== first.account);
  await note();
  await it.remove(again.account);
  let used: string | undefined;
  for (const key of [other, third]) {
    if (used) await rejects(it.call(createAccount, typed, { press: it.orbit.press(), plan: used }), code("plan-changed"));
    const { plan } = await it.world.finish(it.orbit.me.call(createAccount, typed, { dry: true }));
    const { account } = await it.call(createAccount, typed, { press: it.orbit.press(), plan: used = plan!.seal });
    strictEqual((await it.replace(account, key)).state, "ready");
    await note();
    await it.remove(account);
  }
  const { account } = await it.connect(), prefix = "kernel/device.auth.accounts/", answers = "kernel/device.answers/auth.accounts";
  const snapshot = () => [...it.here.local.names(prefix), answers].flatMap(path => { const text = it.here.local.peek(path); return text === undefined ? [] : [[path, text] as const]; });
  const older = snapshot();
  await note();
  await it.replace(account, other);
  await note();
  await it.here.close();
  for (const path of [...it.here.local.names(prefix), answers]) it.here.local.drop(path);
  for (const [path, text] of older) it.here.local.put(path, text);
  await it.begin();
  strictEqual((await it.call(checkAccount, { account })).state, "missing");
  strictEqual((await it.replace(account, third)).state, "ready");
  await note();
  strictEqual(given.size, 7);
});

test("a removal can't be taken back", { tags: ["auth.remove-account"] }, async () => {
  const it = await open(), { account } = await it.connect();
  const done = await it.world.finish(it.orbit.me.call(deleteAccount, { account }, { press: it.orbit.press() }));
  strictEqual(done.act ?? null, null);
  await it.world.run();
  deepStrictEqual(await it.facts(), []);
});

test("replacing a key on a tied or backward clock still invalidates the previous revision", { tags: ["auth.api-key", "auth.key-check"] }, async () => {
  const it = await open(), { account } = await it.connect(), entry = await it.entry();
  const revision = async () => (await it.facts())[0]!.revision;
  strictEqual((await it.replace(account, other)).state, "ready");
  for (const [back, key] of [[0, third], [3_600_000, other]] as const) {
    const before = await revision();
    it.here.skew = before - it.world.now - back;
    strictEqual((await it.world.finish(entry.replace({ account, key }, it.by()))).state, "ready");
    ok(await revision() > before, `clock behind by ${back} ms`);
  }
});

test("a missing keychain entry raises the revision once so restoring the old entry does not revive it", { tags: ["auth.key-check", "auth.api-key"] }, async () => {
  const it = await open(), { account } = await it.connect(), id = `auth/${account}`, earlier = it.vault.raw.get(id)!;
  it.vault.says = new Error("locked");
  strictEqual((await it.call(checkAccount, { account })).state, "unchecked");
  deepStrictEqual(await it.stands(), [[1, "unchecked"]]);
  strictEqual((await it.call(checkAccount, { account })).state, "ready");
  deepStrictEqual(await it.stands(), [[1, "ready"]]);
  it.vault.raw.delete(id);
  const lostAt = it.here.clock.now();
  strictEqual((await it.call(checkAccount, { account })).state, "missing");
  ok((await it.facts())[0]!.revision >= Math.floor(lostAt));
  deepStrictEqual(await it.stands(), [[2, "missing"]]);
  strictEqual((await it.call(checkAccount, { account })).state, "missing");
  deepStrictEqual(await it.stands(), [[2, "missing"]]);
  it.vault.raw.set(id, earlier);
  strictEqual((await it.call(checkAccount, { account })).state, "missing");
  deepStrictEqual(await it.stands(), [[2, "missing"]]);
});

test("two connects at once cannot make duplicate names, and a slow check does not hold up another connect", { tags: ["auth.api-key"] }, async () => {
  const it = await open(), entry = await it.entry();
  const both = await it.world.finish(Promise.allSettled([
    entry.connect({ provider: "anthropic", label: "Same", key: sampleKeys.anthropic }, it.by()),
    entry.connect({ provider: "anthropic", label: "Same", key: other }, it.by()),
  ]));
  const kept = both.filter(one => one.status === "fulfilled"), refused = both.filter(one => one.status === "rejected");
  strictEqual(kept.length, 1);
  strictEqual(refused.length, 1);
  ok(code("name-taken")(refused[0]!.reason));
  deepStrictEqual((await it.list()).map(({ label, state }) => [label, state]), [["Same", "ready"]]);

  const overlap = await open(), entry2 = await overlap.entry();
  let release!: () => void;
  const waits = new Promise<void>(done => { release = done; });
  overlap.web.setHandler(async (request, signal) => {
    if (request.headers?.["x-api-key"] === sampleKeys.anthropic) await waits;
    return overlap.providers.answer(request, signal);
  });
  const first = entry2.connect({ provider: "anthropic", label: "First", key: sampleKeys.anthropic }, overlap.by());
  await overlap.world.run(overlap.world.now + 10);
  const second = entry2.connect({ provider: "anthropic", label: "Second", key: other }, overlap.by());
  await overlap.world.run(overlap.world.now + 50);
  strictEqual((await second).state, "ready");
  release();
  strictEqual((await overlap.world.finish(first)).state, "ready");
  strictEqual((await overlap.list()).length, 2);
});

test("an account past the device limit is refused", { tags: ["auth.api-key"] }, async () => {
  const it = await open();
  for (let i = 0; i < 100; i++) await it.call(createAccount, { provider: "anthropic", label: `Key ${i}` }, { press: it.orbit.press() });
  strictEqual((await it.list()).length, 100);
  await rejects(it.call(createAccount, { provider: "anthropic", label: "Key 100" }, { press: it.orbit.press() }), code("too-many"));
});

test("a key that is not ready is never sent", { tags: ["auth.api-key", "auth.key-check"] }, async () => {
  const it = await open(), address = "https://api.anthropic.com/v1/messages";
  it.providers.accepted.delete(sampleKeys.anthropic);
  const { account, state } = await it.connect();
  strictEqual(state, "refused");
  const keys = await it.keys();
  let sent = false;
  await rejects(it.world.finish(keys.use({ account, revision: 1, address }, async () => { sent = true; }, new AbortController().signal)), code("refused"));
  strictEqual(sent, false);
});

test("an already cancelled send never receives the key", { tags: ["auth.api-key"] }, async () => {
  const it = await open(), { account } = await it.connect(), keys = await it.keys();
  const stop = new AbortController();
  stop.abort(new Error("already stopped"));
  let sent = false;
  await rejects(it.world.finish(keys.use({ account, revision: 1, address: "https://api.anthropic.com/v1/messages" }, async () => { sent = true; }, stop.signal)));
  strictEqual(sent, false);
});

test("an open send ends when the caller cancels or the module stops", { tags: ["auth.api-key"] }, async () => {
  for (const cause of ["caller", "module"] as const) {
    const it = await open(), { account } = await it.connect(), keys = await it.keys(), stop = new AbortController();
    let seen: AbortSignal | undefined, release!: () => void;
    const using = keys.use({ account, revision: 1, address: "https://api.anthropic.com/v1/messages" }, (_, until) => {
      seen = until;
      return new Promise<void>((done, reject) => {
        release = done;
        until.addEventListener("abort", () => reject(until.reason), { once: true });
      });
    }, stop.signal);
    const settled = using.then(() => "done", () => "aborted");
    await it.world.run();
    ok(seen);
    strictEqual(seen.aborted, false);
    if (cause === "caller") stop.abort(new Error("cancelled"));
    else await it.here.close();
    try { strictEqual(seen.aborted, true); } finally { release(); }
    strictEqual(await settled, "aborted");
  }
});

test("finish-removal refuses an account that is not being removed, even without a stored key", { tags: ["auth.remove-account"] }, async () => {
  const it = await open();
  const { account } = await it.call(createAccount, { provider: "anthropic", label: "Work key" }, { press: it.orbit.press() });
  const row = it.orbit.me.get(accounts, account)!;
  await rejects(it.call(finishRemoval, { account }, { expect: row.$.revision }), code("gone"));
  strictEqual((await it.list()).length, 1);
});

test("the check of a new key runs for the person who entered it", { tags: ["auth.key-check"] }, async () => {
  const it = await open(), entry = await it.entry(), asked: string[] = [], { caller, press } = it.by();
  const person: Speaker = { ...caller, signal: caller.signal, by: caller.by, via: caller.via, became: caller.became.bind(caller), may: caller.may.bind(caller),
    call: ((operation: AnyOperation, ...rest: [unknown]) => { asked.push(operation.id); return caller.call(operation, ...rest); }) as Speaker["call"] };
  const { account } = await it.world.finish(entry.connect({ provider: "anthropic", label: "Work key", key: sampleKeys.anthropic }, { caller: person, press }));
  await it.world.finish(entry.replace({ account, key: other }, { caller: person, press: it.by().press }));
  deepStrictEqual(asked, [createAccount.id, checkAccount.id, updateAccount.id, checkAccount.id]);
});

test("closing the key dialog while a check runs asks nothing once the keychain kept the key, and still asks for unsent, refused, unkept or newer keys", { tags: ["auth.api-key", "auth.key-check"] }, async t => {
  const turn = () => new Promise<void>(resolve => queueMicrotask(resolve));
  const flush = async (env: ReturnType<typeof domHost>, world: World, ms = 0) => {
    if (ms) await world.run(world.now + ms); else await world.run();
    await turn();
    await turn();
    env.flushFrames();
  };
  const openEntry = async (
    it: Awaited<ReturnType<typeof open>>,
    env: ReturnType<typeof domHost>,
    input: { readonly provider?: string; readonly account?: AccountKey },
    key: string,
  ) => {
    const entry = await it.entry(), ending = new AbortController(), draw = drawKeyEntry(entry, () => it.orbit.me, () => {});
    const stay = it.orbit.stay(it.orbit.me, ending.signal);
    const layer = openDialog(env.ground, env.life, {
      key, title: ["连接账号", "Connect an account"], start: {},
      draw: () => h(Native, {
        mount: (el: HTMLElement) => {
          const screen: Screen & { readonly host: typeof env.host } = {
            el, host: env.host, input, signal: ending.signal,
            title() {}, heading() {}, close: () => layer?.close("done"), pressed: () => it.orbit.press(),
          };
          draw(screen, stay);
        },
      }),
      onClose: () => { ending.abort(); },
    });
    ok(layer?.open);
    await flush(env, it.world, 10);
    const inputEl = () => env.dom.document.querySelector<HTMLInputElement>('.orbit-dialog input[type="password"]');
    const button = (label: string) => [...env.dom.document.querySelectorAll<HTMLButtonElement>(".orbit-dialog button")].find(one => one.textContent?.trim() === label);
    const questions = () => [...env.dom.document.querySelectorAll('[role="alertdialog"]')];
    const type = async (value: string) => {
      const field = inputEl()!;
      field.value = value;
      field.dispatchEvent(new env.win.Event("input", { bubbles: true }));
      await turn();
      env.flushFrames();
    };
    const discard = async () => {
      strictEqual(questions().length, 1);
      match(questions()[0]!.textContent ?? "", /Close without saving the key/);
      const btn = [...questions()[0]!.querySelectorAll<HTMLButtonElement>("button")].find(one => one.textContent?.includes("Discard and close"));
      ok(btn);
      btn.click();
      await turn();
      env.flushFrames();
      strictEqual(questions().length, 0);
    };
    return { layer, inputEl, button, questions, type, discard };
  };

  const env = domHost();
  t.after(() => env.dispose());
  const it = await open();
  t.after(() => it.here.close());
  const google2 = "AIza-sample-0002-not-a-key";
  it.providers.accepted.add(google2);

  {
    const ui = await openEntry(it, env, { provider: "google" }, "auth.connect:unsent");
    await ui.type(sampleKeys.google);
    env.pressKey("Escape");
    await turn();
    env.flushFrames();
    strictEqual(ui.layer.open, true);
    await ui.discard();
    strictEqual(ui.layer.open, false);
  }

  {
    const ui = await openEntry(it, env, { provider: "google" }, "auth.connect:refused");
    await ui.type(sampleKeys.anthropic);
    ui.button("Connect")!.click();
    await flush(env, it.world, 10);
    match(env.dom.document.body.textContent ?? "", /Anthropic/);
    env.pressKey("Escape");
    await turn();
    env.flushFrames();
    strictEqual(ui.layer.open, true);
    await ui.discard();
    strictEqual(ui.layer.open, false);
  }

  {
    it.vault.says = new Error("locked");
    const ui = await openEntry(it, env, { provider: "google" }, "auth.connect:not-kept");
    await ui.type(sampleKeys.google);
    ui.button("Connect")!.click();
    await flush(env, it.world, 10);
    strictEqual(ui.inputEl()!.value, sampleKeys.google);
    env.pressKey("Escape");
    await turn();
    env.flushFrames();
    strictEqual(ui.layer.open, true);
    await ui.discard();
    strictEqual(ui.layer.open, false);
    const created = (await it.list())[0]!.account;
    await it.remove(created);
  }

  {
    let release!: () => void;
    const waits = new Promise<void>(done => { release = done; });
    it.web.setHandler(async (request, signal) => {
      await waits;
      return it.providers.answer(request, signal);
    });
    const ui = await openEntry(it, env, { provider: "google" }, "auth.connect:silent");
    await ui.type(sampleKeys.google);
    ui.button("Connect")!.click();
    await flush(env, it.world, 10);
    strictEqual(it.vault.raw.size, 1);
    env.pressKey("Escape");
    await turn();
    env.flushFrames();
    strictEqual(ui.questions().length, 0);
    strictEqual(ui.layer.open, false);
    release();
    await it.world.finish(Promise.resolve());
    await flush(env, it.world, 10);
    deepStrictEqual((await it.list()).map(({ label, state }) => [label, state]), [["Google", "ready"]]);
  }

  {
    let release!: () => void;
    const waits = new Promise<void>(done => { release = done; });
    it.web.setHandler(async (request, signal) => {
      await waits;
      return it.providers.answer(request, signal);
    });
    const ui = await openEntry(it, env, { provider: "google" }, "auth.connect:newer");
    await ui.type(google2);
    ui.button("Connect")!.click();
    await flush(env, it.world, 10);
    strictEqual(ui.inputEl()!.value, "");
    await ui.type("AIza-sample-9999-not-a-key");
    env.pressKey("Escape");
    await turn();
    env.flushFrames();
    strictEqual(ui.layer.open, true);
    await ui.discard();
    strictEqual(ui.layer.open, false);
    release();
    await it.world.finish(Promise.resolve());
    await flush(env, it.world, 10);
    deepStrictEqual((await it.list()).map(({ label, state }) => [label, state]), [["Google", "ready"], ["Google 2", "ready"]]);
  }

  {
    const account = (await it.list())[0]!.account;
    let release!: () => void;
    const waits = new Promise<void>(done => { release = done; });
    it.web.setHandler(async (request, signal) => {
      await waits;
      return it.providers.answer(request, signal);
    });
    const ui = await openEntry(it, env, { account }, "auth.new-key:silent");
    await ui.type(google2);
    ui.button("Save and check")!.click();
    await flush(env, it.world, 10);
    strictEqual(ui.inputEl()!.value, "");
    env.pressKey("Escape");
    await turn();
    env.flushFrames();
    strictEqual(ui.questions().length, 0);
    strictEqual(ui.layer.open, false);
    release();
    await it.world.finish(Promise.resolve());
    await flush(env, it.world, 10);
    strictEqual((await it.list()).find(one => one.account === account)?.state, "ready");
  }

  {
    const entry = await it.entry();
    let keptCalls = 0;
    await rejects(it.world.finish(entry.connect({ provider: "google", label: "Wrong", key: sampleKeys.anthropic }, { ...it.by(), kept: () => { keptCalls += 1; } })), code("others-key"));
    strictEqual(keptCalls, 0);
    it.vault.says = new Error("locked");
    const blocked = await it.world.finish(entry.connect({ provider: "google", label: "Unkept", key: sampleKeys.google }, { ...it.by(), kept: () => { keptCalls += 1; } }));
    strictEqual(blocked.blocked?.why, "not-kept");
    strictEqual(keptCalls, 0);
    await it.remove(blocked.account);
    let release!: () => void;
    const waits = new Promise<void>(done => { release = done; });
    it.web.setHandler(async (request, signal) => {
      await waits;
      return it.providers.answer(request, signal);
    });
    const connecting = entry.connect({ provider: "google", label: "Once", key: sampleKeys.google }, { ...it.by(), kept: () => { keptCalls += 1; } });
    await it.world.run(it.world.now + 10);
    strictEqual(keptCalls, 1);
    release();
    strictEqual((await it.world.finish(connecting)).state, "ready");
    strictEqual(keptCalls, 1);
  }
});

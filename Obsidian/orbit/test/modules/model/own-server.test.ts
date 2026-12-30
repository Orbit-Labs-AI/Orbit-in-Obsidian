import { deepStrictEqual, doesNotMatch, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { accounts, deleteAccount, listAccounts, listWays, updateAccount } from "../../../src/contracts/auth.ts";
import { checkServer, choose, chooseAccount, createServer, deleteConsent, deleteServer, listModels, listUsage, recordServerCheck, reserveRequest, servers, updateServer } from "../../../src/contracts/model.ts";
import { placeOf } from "../../../src/modules/model/address.ts";
import { runsElsewhere, workOf } from "../../../src/shared/model/server.ts";
import { StandInServer } from "../../kit/model-server.ts";
import { listsModels, sampleAccounts, spend } from "../../kit/models.ts";
import { code, openOwn, ownKey } from "./own.ts";

const LLAMA = "llama3.3:8b";

test("an address is taken as people write it, and only this computer and a private network may do without encryption", { tags: ["model.own-server"] }, () => {
  const at = (typed: string) => { const place = placeOf(typed); return typeof place === "string" ? place : `${place.reach} ${place.address}`; };
  for (const [typed, wanted] of [
    ["localhost:11434", "here http://localhost:11434/v1"], [" http://127.1:1234/v1/ ", "here http://127.0.0.1:1234/v1"], ["http://[::1]:8080", "here http://[::1]:8080/v1"],
    ["nas:8000", "network http://nas:8000/v1"], ["http://models.local/api/v1/chat/completions", "network http://models.local/api/v1"], ["http://192.168.1.4:8080", "network http://192.168.1.4:8080/v1"], ["http://100.100.1.2:11434", "network http://100.100.1.2:11434/v1"],
    ["models.example.org", "internet https://models.example.org/v1"], ["https://models.example.org/v1/rerank", "internet https://models.example.org/v1"],
    ["http://models.example.org/v1", "http"], ["http://172.32.0.1", "http"], ["http://localhost.example.org", "http"],
    ["ftp://nas", "address"], ["https://me:pass@example.org", "address"], ["https://example.org/v1?key=1", "address"], ["not an address", "address"], ["", "address"],
  ] as const) strictEqual(at(typed), wanted, typed);
});

test("omitting a server name preserves it; clearing it uses the same unique address-based name as creation", { tags: ["model.own-server"] }, async t => {
  const it = await openOwn(t), address = "localhost:1234";
  const { out: { server } } = await it.press(createServer, { address: it.server.origin, name: "Workshop" });
  await it.press(updateServer, { server, address });
  const current = () => it.here.orbit.me.get(servers, server)!;
  strictEqual(current().address, "http://localhost:1234/v1");
  strictEqual(current().name, "Workshop");
  await it.press(createServer, { address });
  await it.press(updateServer, { server, name: "  " });
  strictEqual(current().name, "LM Studio 2");
  strictEqual(it.web.requests.length, 0);
});

test("what a model is for is read from its name, and one that its server passes on to a cloud is known as such", { tags: ["model.own-server"] }, () => {
  deepStrictEqual(["nomic-embed-text", "BAAI/bge-m3", "intfloat/multilingual-e5-small", "text-embedding-3-small"].map(workOf), ["vectors", "vectors", "vectors", "vectors"]);
  deepStrictEqual(["BAAI/bge-reranker-v2-m3", "qwen3-reranker-0.6b", "jev-latest", "typesafe/jev-1.16.0"].map(workOf), ["ranking", "ranking", "ranking", "ranking"]);
  deepStrictEqual(["qwen3:8b", LLAMA, "gemma3n:e4b"].map(workOf), ["answers", "answers", "answers"]);
  deepStrictEqual(["gpt-oss:120b-cloud", "kimi-k2:cloud", "cloudy:8b"].map(runsElsewhere), [true, true, false]);
});

test("changing members on a shared device hides the previous member's server, payer, choice, usage and consent", { tags: ["model.own-server", "model.account-in-use", "model.choose", "model.disclosure", "model.usage"] }, async t => {
  const it = await openOwn(t), { server } = await it.add(undefined, { keyed: true });
  const model = `${server}/${LLAMA}`, vectors = `${server}/embeddinggemma-2:270m`;
  const terms = await it.use(model);
  await it.use(vectors, "vectors");
  const talk = await it.question("Private question", terms);
  await it.until(() => it.server.chats.length === 1, "chat started");
  it.server.chats[0]!.say("Answer");
  it.server.chats[0]!.end({ read: 100, written: 10 });
  await it.until(() => !!talk.ended(), "chat settled");
  await it.settle();
  const setup = it.here.setup.bind(it.here), host = it.here.host.bind(it.here);
  await it.here.close();
  it.here.host = () => ({ ...host(), profile: { prefix: "" } });
  it.here.setup = () => ({ ...setup(), person: "another" });
  await it.begin();
  ok(!(await it.world.finish(it.here.orbit.me.call(listWays, {}))).out.ways.some(way => way.provider === server));
  await rejects(it.press(checkServer, { server }), code("gone"));
  await rejects(it.press(updateServer, { server, keyed: false }), code("gone"));
  await rejects(it.remove(server), code("gone"));
  ok(!(await it.world.finish(it.here.orbit.me.call(listModels, {}))).out.models.some(model => model.provider === server));
  strictEqual((await it.ask()).choice, null);
  strictEqual((await it.ask({ work: "vectors" })).choice, null);
  deepStrictEqual((await it.press(listModels, { work: "vectors" })).out.models, []);
  deepStrictEqual((await it.world.finish(it.here.orbit.me.call(listUsage, {}))).out.lines, []);
  await it.press(deleteConsent, { account: terms.account });
  await it.press(choose, { model: null });
  await it.press(choose, { work: "vectors", model: null });
  const bobServer = await it.add();
  const bobModel = `${bobServer.server}/${LLAMA}`;
  await it.use(bobModel);
  strictEqual((await it.ask()).choice?.model, bobModel);
  const bobVectors = `${bobServer.server}/embeddinggemma-2:270m`;
  await it.use(bobVectors, "vectors");
  strictEqual((await it.ask({ work: "vectors" })).blocked, null);
  await it.press(choose, { work: "vectors", model: null });
  await it.press(choose, { work: "vectors", model: bobVectors });
  strictEqual((await it.ask({ work: "vectors" })).blocked?.why, "consent");
  await it.here.close();
  it.here.setup = setup;
  it.here.host = host;
  await it.begin();
  strictEqual((await it.ask()).choice?.model, model);
  strictEqual((await it.ask({ work: "vectors" })).choice?.model, vectors);
  strictEqual((await it.ask({ model })).blocked, null);
  strictEqual((await it.ask({ work: "vectors", model: vectors })).blocked, null);
});

test("claiming a team identity on the same device keeps solo API keys, servers, choices and consents while excluding other members", { tags: ["model.own-server", "auth.api-key", "model.choose", "model.disclosure"] }, async t => {
  const it = await openOwn(t);
  await it.here.close();
  const setup0 = it.here.setup.bind(it.here), host0 = it.here.host.bind(it.here);
  it.here.setup = () => ({ ...setup0(), person: "me", workspace: { kind: "solo" as const, name: "" } });
  it.here.host = () => ({ ...host0() });
  await it.begin();
  const { server } = await it.add(undefined, { keyed: true }), model = `${server}/${LLAMA}`;
  await it.use(model);
  strictEqual((await it.world.finish(it.here.orbit.me.call(listAccounts, {}))).out.accounts.length, 1);
  await it.here.close();
  it.here.setup = () => ({ ...setup0(), person: "ann", workspace: { kind: "team" as const, name: "team" } });
  await it.begin();
  strictEqual((await it.world.finish(it.here.orbit.me.call(listAccounts, {}))).out.accounts.length, 1);
  strictEqual((await it.ask()).choice?.model, model);
  strictEqual((await it.ask({ model })).blocked, null);
  await it.here.close();
  it.here.host = () => ({ ...host0(), profile: { prefix: "" } });
  it.here.setup = () => ({ ...setup0(), person: "bob", workspace: { kind: "team" as const, name: "team" } });
  await it.begin();
  strictEqual((await it.world.finish(it.here.orbit.me.call(listAccounts, {}))).out.accounts.length, 0);
  strictEqual((await it.ask()).choice, null);
});

test("AlphainO answers with a model on this computer: no account, no key, no catalogue, and the words come as they are written", { tags: ["model.own-server", "model.disclosure", "model.usage"] }, async t => {
  const it = await openOwn(t), { server, found } = await it.add();
  deepStrictEqual(found, { models: 3, trouble: null });
  const model = `${server}/${LLAMA}`, before = it.fake.started.length;
  await it.press(choose, { model });
  strictEqual((await it.ask()).blocked?.why, "consent");
  await rejects(it.world.finish(it.got.door!.open({ request: "request:early", model, seal: (await it.ask()).terms!.seal, signal: new AbortController().signal, reply() {} })), code("consent"));
  const terms = await it.agree(), talk = await it.question("How do whales sleep?", terms);
  strictEqual(it.fake.started.length, before);
  await it.until(() => it.server.chats.length === 1, "the request");
  const [sent] = it.server.asks("/chat/completions");
  deepStrictEqual([sent!.headers.authorization, sent!.body.model, sent!.body.max_tokens, sent!.body.stream], [undefined, LLAMA, 16_000, true]);
  match(JSON.stringify(sent!.body.messages), /How do whales sleep\?/);
  it.server.chats[0]!.say("In ");
  await it.until(() => talk.draft() === "In ", "the first word");
  it.server.chats[0]!.say("halves.");
  it.server.chats[0]!.end({ read: 900, written: 12 });
  await it.until(() => !!talk.ended(), "the end");
  const last = talk.ended();
  ok(last?.kind === "settled" && last.status === "done" && last.text === "In halves.");
  await it.world.finish(talk.answer.close());
  const { out } = await it.world.finish(it.here.orbit.me.call(listUsage, {}));
  deepStrictEqual(out.lines.map(({ name, label, requests, read, written, cost, atMost }) => ({ name, label, requests, read, written, cost, atMost })), [{ name: LLAMA, label: "Ollama", requests: 1, read: 900, written: 12, cost: 0, atMost: 0 }]);
});

test("a yes is for this address, model and work; another address asks again, and going back does too", { tags: ["model.own-server", "model.disclosure"] }, async t => {
  const it = await openOwn(t), { server } = await it.add(), model = `${server}/${LLAMA}`;
  await it.use(model);
  strictEqual((await it.ask()).blocked, null);
  await it.press(choose, { work: "vectors", model: `${server}/embeddinggemma-2:270m` });
  strictEqual((await it.ask({ work: "vectors" })).blocked?.why, "consent");
  strictEqual((await it.ask({ work: "ranking" })).blocked?.why, "no-choice");
  await it.press(updateServer, { server, address: "http://nas:11434" });
  const moved = await it.ask();
  deepStrictEqual([moved.blocked?.why, moved.terms?.destination, moved.terms?.here], ["consent", "http://nas:11434/v1/chat/completions", false]);
  await it.press(updateServer, { server, address: "localhost:11434" });
  strictEqual((await it.ask()).blocked?.why, "consent");
});

for (const [what, wanted, end] of [
  ["the yes is taken back", "consent", (it, server) => it.press(deleteConsent, { account: `account:${server}` })],
  ["the server gets another address", "gone", (it, server) => it.press(updateServer, { server, address: "http://nas:11434" })],
  ["the server starts requiring a key", "gone", (it, server) => it.press(updateServer, { server, keyed: true })],
  ["the server is removed", "gone", (it, server) => it.remove(server)],
] as readonly (readonly [string, string, (it: Awaited<ReturnType<typeof openOwn>>, server: `server:${string}`) => Promise<unknown>])[]) test(`when ${what} in the middle of an answer, the stream ends and nothing more is sent`, { tags: ["model.own-server", "model.disclosure"] }, async t => {
  const it = await openOwn(t), { server } = await it.add(), terms = await it.use(`${server}/${LLAMA}`), talk = await it.question("How do whales sleep?", terms);
  await it.until(() => it.server.chats.length === 1, "the request");
  it.server.chats[0]!.say("In ");
  await it.until(() => talk.draft() === "In ", "the first word");
  await end(it, server);
  await it.until(() => !!talk.ended(), "the end");
  const last = talk.ended();
  ok(last?.kind === "settled" && last.status === "failed");
  strictEqual(last.reason, wanted);
  strictEqual(it.server.chats[0]!.left, true);
  const asked = it.server.asked.length;
  await rejects(it.world.finish(it.got.door!.open({ request: "request:again", model: terms.model, seal: terms.seal, signal: new AbortController().signal, reply() {} })));
  strictEqual(it.server.asked.length, asked);
});

test("a key goes to its own server only, and without it, or with another, nothing is sent", { tags: ["model.own-server", "auth.api-key", "auth.ways", "model.disclosure"] }, async t => {
  const there = new StandInServer("https://models.example.org");
  there.key = ownKey;
  const it = await openOwn(t, { server: there }), { out: { server } } = await it.press(createServer, { address: "models.example.org", keyed: true });
  const way = async () => (await it.world.finish(it.here.orbit.me.call(listWays, {}))).out.ways.find(one => one.provider === server);
  deepStrictEqual([(await way())?.act, (await way())?.method, (await way())?.says.en], ["connect", "server", "“models.example.org” has no key yet."]);
  await rejects(it.press(checkServer, { server }), code("no-key"));
  strictEqual(there.asked.length, 0);
  const { account, blocked } = await it.world.finish(it.got.entry!.connect({ provider: server, label: "Server key", key: ownKey }, { caller: it.here.orbit.me, press: it.here.orbit.press() }));
  strictEqual(blocked, null);
  const before = there.asked.length;
  await it.world.finish(it.here.orbit.me.call(checkServer, { server }, { dry: true }));
  await rejects(it.world.finish(it.agent().call(checkServer, { server })), code("person-only"));
  strictEqual(there.asked.length, before);
  await it.press(checkServer, { server });
  deepStrictEqual([(await way())?.act, (await way())?.key], ["choose", server]);
  await it.press(choose, { model: `${server}/${LLAMA}` });
  strictEqual((await it.ask()).blocked?.why, "which-account");
  await it.press(chooseAccount, { account });
  const terms = await it.agree(), talk = await it.question("How do whales sleep?", terms);
  await it.until(() => there.chats.length === 1, "the request");
  strictEqual(there.asks("/chat/completions")[0]!.headers.authorization, `Bearer ${ownKey}`);
  ok(there.asked.every(({ headers }) => headers.authorization === `Bearer ${ownKey}`));
  ok(!JSON.stringify(talk.events).includes(ownKey));
  await it.press(updateServer, { server, address: "https://elsewhere.example.org" });
  await it.settle();
  const asked = there.asked.length;
  strictEqual((await it.ask()).blocked?.why, "consent");
  ok(it.web.requests.every(({ url }) => url.startsWith("https://models.example.org/v1/")));
  await it.press(updateServer, { server, address: "models.example.org" });
  strictEqual((await it.ask()).blocked?.why, "consent");
  await rejects(it.remove(server), code("has-key"));
  await it.press(deleteAccount, { account });
  await it.settle();
  strictEqual([...it.here.orbit.me.all(accounts)].length, 0);
  strictEqual((await it.ask()).blocked?.why, "account-gone");
  await it.remove(server);
  strictEqual(there.asked.length, asked);
});

test("a check says what is wrong, keeps what the person entered, and never sends words of his", { tags: ["model.own-server"] }, async t => {
  const it = await openOwn(t), { server, models } = await it.add();
  const check = async () => (await it.press(checkServer, { server })).out, row = () => it.here.orbit.me.get(servers, server)!, way = async () => (await it.world.finish(it.here.orbit.me.call(listWays, {}))).out.ways.at(-1)!;
  deepStrictEqual([(await way()).says.en, (await way()).act], ["“Ollama” (localhost:11434/v1) has 3 models.", "choose"]);
  await models(row().models.map(one => one.id === LLAMA ? { ...one, work: "ranking" as const, window: 8_000 } : one));
  it.server.models = [{ id: LLAMA }, { id: "new-embed" }];
  deepStrictEqual(await check(), { models: 2, trouble: null });
  deepStrictEqual(row().models, [{ id: LLAMA, work: "ranking", window: 8_000 }, { id: "new-embed", work: "vectors", window: null }]);
  it.server.mood = "gone";
  deepStrictEqual(await check(), { models: 2, trouble: "unreachable" });
  deepStrictEqual([(await way()).says.en, (await way()).says.zh, (await way()).act], ["“Ollama” didn't answer on this computer when Orbit last checked.", "上次检查时，“Ollama”在这台电脑上没有回应。", "check"]);
  it.server.mood = 403;
  deepStrictEqual(await check(), { models: 2, trouble: "refused" });
  it.server.mood = "answers";
  it.server.models = [];
  deepStrictEqual(await check(), { models: 2, trouble: "no-list" });
  it.server.mood = "silent";
  deepStrictEqual(await check(), { models: 2, trouble: "unreachable" });
  ok(it.server.asked.every(({ path, body }) => path === "/models" && body === undefined));
});

async function hostGrant(t: TestContext, keyed = false, purpose: "answers" | "vectors" = "answers") {
  const it = await openOwn(t), { server } = await it.add(undefined, { keyed });
  const terms = await it.use(`${server}/${purpose === "vectors" ? "embeddinggemma-2:270m" : LLAMA}`, purpose), { account, work, model, notice } = terms;
  const signal = new AbortController().signal;
  const client = it.access.net(it.web.service).for({ module: "model", by: it.here.orbit.me.by, signal });
  const streams: AbortSignal[] = [];
  it.web.setHandler(async (_, live) => {
    streams.push(live);
    return { status: 200, headers: {}, body: new Uint8Array() };
  });
  const open = (stop = signal) => it.world.finish(client.open({
    why: reserveRequest.id, url: terms.destination, method: "POST", most: 100, body: () => "{}",
    modelServer: { id: server, revision: it.here.orbit.me.get(servers, server)!.revision, consent: { model, work, notice }, ...(keyed && { account }) },
    ...(keyed && { headers: { authorization: "Bearer synthetic" } }),
  }, stop));
  return { it, server, account, client, streams, open };
}

for (const change of ["address", "key requirement", "key"] as const) test(`the host rejects retained consent after changing the ${change}`, { tags: ["model.own-server", "model.disclosure", "host.offline-default"] }, async t => {
  const { it, server, account, streams, open } = await hostGrant(t, change === "key");
  if (change === "key") {
    it.web.setHandler((request, signal) => it.server.answer(request, signal));
    const replaced = await it.world.finish(it.got.entry!.replace({ account, key: ownKey + "-new" }, { caller: it.here.orbit.me, press: it.here.orbit.press() }));
    strictEqual(replaced.state, "ready");
  } else if (change === "address") {
    await it.press(updateServer, { server, address: "http://nas:11434" });
    await it.press(updateServer, { server, address: it.server.origin });
  } else {
    await it.press(updateServer, { server, keyed: true });
    await it.press(updateServer, { server, keyed: false });
  }
  strictEqual((await it.ask()).blocked?.why, "consent");
  const before = it.web.requests.length;
  await rejects(open(), code("off"));
  strictEqual(it.web.requests.length, before);
  strictEqual(streams.length, 0);
});

test("a keyed search server needs new consent after its original address is restored", { tags: ["model.search-models", "model.disclosure", "host.offline-default"] }, async t => {
  const { it, server, streams, open } = await hostGrant(t, true, "vectors");
  await open();
  await it.press(updateServer, { server, address: "http://nas:11434" });
  strictEqual(streams[0]?.aborted, true);
  await it.press(updateServer, { server, address: it.server.origin });
  strictEqual((await it.ask({ work: "vectors" })).blocked?.why, "consent");
  await rejects(open(), code("off"));
  strictEqual(streams.length, 1);
});

for (const change of ["withdrawal", "address change", "account rotation"] as const) test(`host streams close on ${change} even without the model worker`, { tags: ["model.own-server", "host.offline-default"] }, async t => {
  const { it, server, account, streams, open } = await hostGrant(t, change === "account rotation");
  await open();
  strictEqual(streams[0]?.aborted, false);
  if (change === "withdrawal") await it.press(deleteConsent, { account });
  else if (change === "address change") await it.press(updateServer, { server, address: "http://nas:11434" });
  else await it.press(updateAccount, { account, newKey: true });
  strictEqual(streams[0]?.aborted, true);
});

test("one host stream ending does not take another offline", { tags: ["model.own-server", "host.offline-default"] }, async t => {
  const { client, open } = await hostGrant(t), first = new AbortController(), second = new AbortController();
  await open(first.signal);
  await open(second.signal);
  second.abort();
  strictEqual(client.online, true);
  first.abort();
  strictEqual(client.online, false);
});

test("a different window user cannot consult a server key or unlock the host", { tags: ["model.own-server", "host.offline-default"] }, async t => {
  const it = await openOwn(t), { server } = await it.add(undefined, { keyed: true }), { orbit } = it.here;
  it.access.attach(orbit);
  const auth = it.access.net(it.web.service).for({ module: "auth", by: orbit.me.by, signal: new AbortController().signal });
  const bob = orbit.as({ person: "bob" }, "window"), before = it.web.requests.length;
  strictEqual(auth.online, false);
  await rejects(it.world.finish(bob.call(checkServer, { server }, { press: orbit.press() })));
  strictEqual(auth.online, false);
  strictEqual(it.web.requests.length, before);
});

test("an older server record rewritten by a different member is not an owner grant", { tags: ["model.own-server", "host.offline-default"] }, async t => {
  const it = await openOwn(t), { server } = await it.add(undefined, { keyed: true }), { orbit } = it.here;
  const change = orbit.store.table(servers).change(server, { address: "http://nas:11434/v1" });
  await it.world.finish(orbit.store.commit({ by: { person: "bob" }, via: "window", op: updateServer.id, do: [change] }));
  const row = orbit.me.get(servers, server)!;
  deepStrictEqual([row.$.made.by?.person, row.$.last.by?.person], [orbit.person, "bob"]);
  it.access.attach(orbit);
  await rejects(it.press(checkServer, { server }), code("gone"));
  strictEqual(it.access.net(it.web.service).for({ module: "auth", by: orbit.me.by, signal: new AbortController().signal }).online, false);
});

test("a different window user cannot preview the server name or change the owner's address", { tags: ["model.own-server"] }, async t => {
  const it = await openOwn(t), { server } = await it.add(), { orbit } = it.here, bob = orbit.as({ person: "bob" }, "window");
  const { plan } = await it.world.finish(bob.call(checkServer, { server }, { dry: true }));
  doesNotMatch(JSON.stringify(plan?.says), /Ollama/);
  await rejects(it.world.finish(bob.call(updateServer, { server, address: "http://nas:11434" }, { press: orbit.press() })));
  await rejects(it.world.finish(bob.call(createServer, { address: "http://nas:11434" }, { press: orbit.press() })));
  await rejects(it.world.finish(bob.call(deleteServer, { server }, { press: orbit.press(), expect: orbit.me.get(servers, server)!.$.revision })));
  strictEqual(orbit.me.get(servers, server)?.address, "http://localhost:11434/v1");
});

for (const change of ["delete account", "replace key", "dispose host"] as const) test(`cancelling a check does not mark the server unreachable: ${change}`, { tags: ["model.own-server", "host.offline-default"] }, async t => {
  const it = await openOwn(t), keyed = change !== "dispose host", { server } = await it.add(undefined, { keyed }), { orbit } = it.here;
  const previous = orbit.me.get(servers, server)!;
  it.web.setHandler(async () => {
    if (change === "dispose host") it.access.dispose();
    else {
      const account = [...orbit.me.all(accounts)][0]!.key;
      if (change === "delete account") await orbit.me.call(deleteAccount, { account }, { press: orbit.press() });
      else await orbit.me.call(updateAccount, { account, newKey: true }, { press: orbit.press() });
    }
    await it.world.pause(10);
    return { status: 200, headers: {}, body: new Uint8Array() };
  });
  await rejects(it.press(checkServer, { server }), code("stopped"));
  const current = orbit.me.get(servers, server)!;
  deepStrictEqual([current.checked, current.trouble], [previous.checked, previous.trouble]);
});

test("changing the address closes a pending server check and leaves the new address unchecked", { tags: ["model.own-server", "host.offline-default"] }, async t => {
  const it = await openOwn(t), { out: { server } } = await it.press(createServer, { address: it.server.origin });
  let stopped = false;
  it.web.setHandler(async (_request, signal) => {
    await it.here.orbit.me.call(updateServer, { server, address: "http://nas:11434" }, { press: it.here.orbit.press() });
    await it.world.pause(10);
    stopped = signal.aborted;
    return { status: 200, headers: {}, body: new Uint8Array() };
  });
  await rejects(it.press(checkServer, { server }), code("stopped"));
  strictEqual(stopped, true);
  const row = it.here.orbit.me.get(servers, server)!;
  deepStrictEqual([row.address, row.checked, row.trouble], ["http://nas:11434/v1", null, null]);
});

test("a server check leaves the device only on a personal press, never on a preview or an agent call", { tags: ["model.own-server", "host.offline-default"] }, async t => {
  const it = await openOwn(t), { out: { server } } = await it.press(createServer, { address: it.server.origin }), agent = it.agent();
  const { plan } = await it.world.finish(it.here.orbit.me.call(checkServer, { server }, { dry: true }));
  ok(plan?.reaches);
  await rejects(it.world.finish(it.here.orbit.me.call(checkServer, { server })), code("person-only"));
  await rejects(it.world.finish(agent.call(createServer, { address: "https://elsewhere.example.org" })), code("person-only"));
  await rejects(it.world.finish(agent.call(updateServer, { server, address: "https://elsewhere.example.org" })), code("person-only"));
  await rejects(it.world.finish(agent.call(deleteServer, { server })), code("person-only"));
  await rejects(it.world.finish(agent.call(checkServer, { server })), code("person-only"));
  await rejects(it.press(recordServerCheck, { server, revision: 1, models: [] }), code("not-allowed"));
  strictEqual(it.server.asked.length, 0);
  strictEqual((await it.press(checkServer, { server })).out.models, 3);
  deepStrictEqual(it.server.asked.map(({ path, body, headers }) => [path, body, headers.authorization]), [["/models", undefined, undefined]]);
  strictEqual(it.here.orbit.me.get(servers, server)?.address, "http://localhost:11434/v1");
});

test("a local consent opens only the matching model, person, work and destination on this device", { tags: ["model.own-server", "model.disclosure", "host.offline-default"] }, async t => {
  const it = await openOwn(t), { server } = await it.add(), terms = await it.use(`${server}/${LLAMA}`);
  const net = it.access.net(it.web.service), signal = new AbortController().signal, who = { module: "model", by: it.here.orbit.me.by, signal };
  const client = net.for(who), consent = { work: terms.work, model: terms.model, notice: terms.notice };
  const modelServer = { id: server, revision: 1, consent };
  const request = { url: terms.destination, method: "POST", most: 100, why: reserveRequest.id, modelServer, body: () => "{}" };
  await rejects(net.for({ ...who, by: { person: "someone-else" } }).open(request, signal), code("off"));
  await rejects(net.for({ ...who, module: "auth" }).open(request, signal), code("off"));
  await rejects(client.open({ ...request, url: terms.destination + "/other" }, signal), code("off"));
  await rejects(client.open({ ...request, headers: { authorization: "unexpected" } }, signal), code("off"));
  await rejects(client.open({ ...request, modelServer: { ...modelServer, revision: 2 } }, signal), code("off"));
  for (const change of [{ model: terms.model + "-other" }, { work: "vectors" }, { notice: "old" }]) {
    await rejects(client.open({ ...request, modelServer: { ...modelServer, consent: { ...consent, ...change } } }, signal), code("off"));
  }
  await it.press(deleteConsent, { account: terms.account });
  await rejects(client.open(request, signal), code("off"));
  strictEqual(it.server.asked.length, 1);
});

test("the internet without encryption, a phone and a wrong address are refused in words", { tags: ["model.own-server"] }, async t => {
  const it = await openOwn(t), phone = await openOwn(t, { device: "phone" });
  for (const [address, why] of [["http://models.example.org", "http"], ["ftp://nas", "address"]] as const) await rejects(it.press(createServer, { address }), code(why));
  await rejects(phone.press(createServer, { address: "localhost:11434" }), code("not-on-phone"));
  strictEqual([...it.here.orbit.me.all(servers)].length, 0);
});

test("the list shows each server's models for each work, and for search no others", { tags: ["model.own-server", "model.search-models"] }, async t => {
  const it = await openOwn(t), { server } = await it.add(), list = async (work: "answers" | "vectors" | "ranking") => (await it.world.finish(it.here.orbit.me.call(listModels, { work }))).out.models;
  const mine = async (work: "answers" | "vectors" | "ranking") => (await list(work)).filter(one => one.provider === server).map(({ name, providerName, blocked, window }) => ({ name, providerName, blocked, window }));
  deepStrictEqual(await mine("answers"), [{ name: LLAMA, providerName: "Ollama", blocked: null, window: 32_000 }]);
  deepStrictEqual(await mine("vectors"), [{ name: "embeddinggemma-2:270m", providerName: "Ollama", blocked: null, window: 8_192 }]);
  deepStrictEqual(await mine("ranking"), [{ name: "bge-reranker-v2-m3", providerName: "Ollama", blocked: null, window: 8_192 }]);
  deepStrictEqual([(await list("vectors")).length, (await list("ranking")).length], [1, 1]);
  ok((await list("answers")).length > 50);
});

test("the notice says where text goes, that a price is unknown, what isn't encrypted, and what a server passes on, in both languages", { tags: ["model.own-server", "model.disclosure"] }, async t => {
  const it = await openOwn(t), { server, models } = await it.add(), read = async () => (await it.ask()).terms!;
  await models([{ id: LLAMA, work: "answers", window: null }, { id: "gpt-oss:120b-cloud", work: "answers", window: null }]);
  await it.press(choose, { model: `${server}/${LLAMA}` });
  const here = await read();
  strictEqual(here.here, true);
  match(here.disclosure.en, /on this computer \(localhost:11434\/v1\/chat\/completions\).*nowhere else.*costs nothing/);
  match(here.disclosure.zh, /这台电脑上的“Ollama”.*不会把它们发到别处.*不花钱/);
  await it.press(choose, { model: `${server}/gpt-oss:120b-cloud` });
  const cloud = await read();
  strictEqual(cloud.here, false);
  match(cloud.disclosure.en, /own cloud.*knows no price/);
  match(cloud.disclosure.zh, /自己的云端.*不知道它的价格/);
  await it.press(updateServer, { server, address: "http://nas:11434" });
  await it.press(choose, { model: `${server}/${LLAMA}` });
  const away = await read();
  match(away.disclosure.en, /leave this computer.*nas:11434.*isn't encrypted.*knows no price/);
  match(away.disclosure.zh, /离开这台电脑.*没有加密.*不知道它的价格/);
  await it.press(updateServer, { server, address: "https://models.example.org" });
  doesNotMatch((await read()).disclosure.en, /encrypted/);
});

test("the limit of the month doesn't close a server that has no price, and a missing keychain doesn't either", { tags: ["model.own-server", "model.cost-limit"] }, async t => {
  const it = await openOwn(t, { keychain: false }), { server } = await it.add();
  await it.monthly(1);
  const terms = await it.use(`${server}/${LLAMA}`), talk = await it.question("How do whales sleep?", terms);
  await it.until(() => it.server.chats.length === 1, "the request");
  it.server.chats[0]!.say("In halves.");
  it.server.chats[0]!.end();
  await it.until(() => !!talk.ended(), "the end");
  ok(talk.ended()?.kind === "settled");
  strictEqual((await it.ask()).blocked, null);
});

test("a server of one's own still answers after this month's spending passes a limit lowered later", { tags: ["model.own-server", "model.cost-limit"] }, async t => {
  const it = await openOwn(t, { more: [sampleAccounts] }), { server } = await it.add();
  await it.press(spend, { used: 2_000_000 });
  await it.monthly(1);
  const terms = await it.use(`${server}/${LLAMA}`);
  strictEqual((await it.ask()).blocked, null);
  const talk = await it.question("How do whales sleep?", terms);
  await it.until(() => it.server.chats.length === 1 || !!talk.ended(), "the request");
  deepStrictEqual([it.server.chats.length, talk.ended()], [1, undefined]);
  it.server.chats[0]!.say("In halves.");
  it.server.chats[0]!.end();
  await it.until(() => !!talk.ended(), "the end");
  ok(talk.ended()?.kind === "settled");
});

test("a server that is gone, refuses or breaks off is told apart, and what it wrote stays", { tags: ["model.own-server", "model.why-not"] }, async t => {
  for (const [mood, reason] of [["gone", "unreachable"], [404, "gone"], [500, "service"], [429, "rate-limit"]] as const) {
    const it = await openOwn(t), { server } = await it.add(), terms = await it.use(`${server}/${LLAMA}`);
    it.server.mood = mood;
    const talk = await it.question("How do whales sleep?", terms);
    await it.until(() => !!talk.ended(), "the end");
    const last = talk.ended();
    ok(last?.kind === "settled" && last.status === "failed");
    strictEqual(last.reason, reason);
  }
  const it = await openOwn(t), { server } = await it.add(), terms = await it.use(`${server}/${LLAMA}`), talk = await it.question("How do whales sleep?", terms);
  await it.until(() => it.server.chats.length === 1, "the request");
  it.server.chats[0]!.say("In ");
  await it.until(() => talk.draft() === "In ", "the first word");
  it.server.chats[0]!.cut();
  await it.until(() => !!talk.ended(), "the end");
  const last = talk.ended();
  ok(last?.kind === "settled" && last.status === "failed" && last.reason === "stream-cut");
});

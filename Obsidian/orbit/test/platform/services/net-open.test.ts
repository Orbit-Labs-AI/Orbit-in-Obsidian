import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import https from "node:https";
import tcp from "node:net";
import tls from "node:tls";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { contract, implement, operation, Orbit, Refusal, shape, text } from "../../../src/kernel/index.ts";
import { createObsidianNet } from "../../../src/platform/services/index.ts";
import { net as netService, type NetOpening } from "../../../src/contracts/services.ts";
import { Device, World } from "../../kit/world/world.ts";
import { routeToStandIn } from "../../kit/accounts.ts";
import { createTestServices } from "../../kit/services/index.ts";

const MINUTE = 60_000;
const NOWHERE = "http://" + "x".repeat(64) + ".invalid";
const never = new AbortController().signal;
const words = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

async function serve(t: TestContext, answer: http.RequestListener) {
  const server = http.createServer(answer);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return "http://127.0.0.1:" + (server.address() as tcp.AddressInfo).port + "/";
}

async function service(desktop: boolean, maxConcurrent = 6) {
  const life = new AbortController();
  return { life, ...await controller(desktop, life.signal, maxConcurrent) };
}

async function controller(desktop: boolean, signal: AbortSignal, maxConcurrent: number) {
  const made = await createObsidianNet({ desktop, isOnline: () => true, maxConcurrent, signal });
  return { made, open: (url: string, stop = never, more: Partial<NetOpening> = {}) => made.service.open({ url, most: 1 << 20, why: "test", ...more }, stop) };
}

const refused = async (work: Promise<unknown>) => {
  const error = await work.then(() => assert.fail("it was answered"), (reason: unknown) => reason);
  assert.ok(error instanceof Refusal, String(error));
  return { code: error.code, detail: error.detail, sent: (error as { sent?: unknown }).sent, says: error.says };
};
const rest = async (from: AsyncIterable<Uint8Array>) => { let all = ""; for await (const piece of from) all += words(piece); return all; };
const until = async (true_: () => boolean, what: string) => { for (let i = 0; !true_(); i++) { assert.ok(i < 400, what); await delay(5); } };

for (const desktop of [true, false]) {
  const where = desktop ? "on desktop" : "on a phone";

  test(`every word of an answer arrives while the server is still writing ${where}`, async t => {
    let go = () => {};
    const url = await serve(t, async (req, res) => {
      assert.equal(req.method, "POST");
      for (const word of ["one", "two", "three"]) { res.write(word); await new Promise<void>(next => { go = next; }); }
      res.end();
    });
    const { made, open } = await service(desktop);
    assert.equal(made.service.streams, true);
    const answer = await open(url, never, { method: "POST", body: "{}" }), heard: string[] = [];
    assert.equal(answer.status, 200);
    for await (const piece of answer.out) { heard.push(words(piece)); go(); }
    assert.deepEqual(heard, ["one", "two", "three"]);
    assert.equal(made.stats.active, 0);
  });

  test(`an open answer keeps the switch, the size and the number of requests of fetch ${where}`, async t => {
    let arrived = 0;
    const url = await serve(t, (req, res) => { arrived++; if (req.url === "/big") res.end("x".repeat(100)); else if (req.url === "/hang") res.write("x"); else res.end("ok"); });
    const { made, open } = await service(desktop, 1);
    const big = async () => rest((await open(url + "big", never, { most: 64 })).out);
    assert.equal((await refused(big())).code, "too-large");
    const hanging = open(url + "hang").then(answer => rest(answer.out)), ending = refused(hanging);
    await until(() => arrived === 2, "the hanging request never arrived");
    const queued = refused(made.service.fetch({ url, most: 64, why: "test" }, never));
    const leaving = new AbortController(), left = refused(open(url, leaving.signal));
    leaving.abort();
    assert.partialDeepStrictEqual(await left, { code: "stopped", sent: false });
    made.setEnabled(false);
    assert.partialDeepStrictEqual(await ending, { code: "off", sent: undefined });
    assert.partialDeepStrictEqual(await queued, { code: "off", sent: false });
    assert.partialDeepStrictEqual(await refused(open(url)), { code: "off", sent: false });
    assert.equal(arrived, 2);
    made.setEnabled(true);
    assert.equal(await rest((await open(url)).out), "ok");
    assert.partialDeepStrictEqual(await refused(open("file:///etc/passwd")), { code: "invalid", sent: false });
    assert.equal(made.stats.active, 0);
  });

  test(`neither a key nor a word of the question follows a redirect ${where}`, async t => {
    let reached = 0;
    const other = await serve(t, (_, res) => { reached++; res.end(); });
    for (const status of [301, 302, 303, 307, 308]) {
      const url = await serve(t, (_, res) => { res.writeHead(status, { location: other }); res.end(); });
      const { made, open } = await service(desktop);
      for (const headers of [{ "x-api-key": "SECRET" }, { accept: "text/plain" }]) {
        const { code, sent, says, detail } = await refused(open(url, never, { method: "POST", body: "question", headers }));
        assert.deepEqual([code, sent], ["failed", undefined]);
        assert.match(says.en, /leads to another address/);
        assert.deepEqual(detail, { redirect: true });
      }
      assert.equal(made.stats.active, 0);
    }
    assert.equal(reached, 0);
  });

  test(`an answer that breaks off is never taken for a whole one and counts as sent ${where}`, { tags: ["host.unknown-outcome"] }, async t => {
    const url = await serve(t, (req, res) => { if (req.url === "/mute") return void req.socket.destroy(); res.write("half"); setTimeout(() => res.destroy(), 20); });
    const { made, open } = await service(desktop);
    assert.partialDeepStrictEqual(await refused(open(url + "mute")), { code: "failed", sent: undefined });
    assert.partialDeepStrictEqual(await refused(open(url).then(answer => rest(answer.out))), { code: "failed", sent: undefined });
    assert.equal(made.stats.active, 0);
  });

  test(`a refusal by the server comes whole and frees its place though nobody reads it ${where}`, async t => {
    const url = await serve(t, (_, res) => { res.writeHead(429, { "retry-after": "30" }); res.end("used up"); });
    const { made, open } = await service(desktop);
    const answer = await open(url);
    assert.deepEqual([answer.status, answer.headers["retry-after"], made.stats.active], [429, "30", 0]);
    assert.equal(await rest(answer.out), "used up");
  });

  test(`a server that falls silent and one that never ends are both left ${where}`, async t => {
    let arrived = 0, closed = 0, write = () => {};
    const url = await serve(t, (req, res) => {
      arrived++;
      res.on("close", () => closed++);
      if (req.url === "/silent") return;
      write = () => { res.write("."); };
      write();
    });
    const { made, open } = await service(desktop);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const settle = async (true_: () => boolean, what: string) => {
      for (const limit = performance.now() + 5000; !true_() && performance.now() < limit;) await new Promise(setImmediate);
      assert.ok(true_(), what);
    };
    const before = closed;
    const silent = refused(open(url + "silent"));
    await settle(() => made.stats.starts === 1 && arrived === 1, "the silent request never reached the server");
    t.mock.timers.tick(5 * MINUTE - 1);
    await new Promise(setImmediate);
    assert.equal(made.stats.active, 1);
    assert.equal(closed, before);
    t.mock.timers.tick(1);
    assert.equal((await silent).code, "too-long");
    assert.equal(made.stats.active, 0);
    await settle(() => closed === before + 1, "the silent connection stayed open");

    let heard = 0;
    const endless = refused((async () => { for await (const piece of (await open(url)).out) heard += piece.byteLength; })());
    for (let minute = 0; minute < 28; minute += 4) {
      await settle(() => made.stats.bytesIn > minute / 4, `piece ${minute / 4 + 1} never arrived`);
      await new Promise(setImmediate);
      t.mock.timers.tick(4 * MINUTE);
      write();
    }
    await settle(() => made.stats.bytesIn > 7, "piece 8 never arrived");
    assert.equal(made.stats.active, 1);
    t.mock.timers.tick(2 * MINUTE);
    const { code, says } = await endless;
    assert.deepEqual([code, /30 minutes/.test(says.en)], ["too-long", true]);
    assert.equal(made.stats.active, 0);
    await settle(() => closed === before + 2, "the endless connection stayed open");
    if (desktop) assert.equal(heard, 8);
  });
}

for (const desktop of [true, false]) {
  const where = desktop ? "on desktop" : "on a phone";

  test(`an answer without a body holds no place though nobody reads it ${where}`, async t => {
    const url = await serve(t, (req, res) => { res.writeHead(Number(req.url!.slice(1)), req.method === "HEAD" ? { "content-length": 1 << 30 } : req.url === "/200" ? { "content-length": 0 } : {}); res.end(); });
    const { made, open } = await service(desktop, 1);
    for (const [status, method] of [[204, "GET"], [205, "POST"], [304, "GET"], [200, "GET"], [200, "HEAD"], [500, "GET"]] as const) {
      const answer = await open(url + status, never, { method });
      assert.deepEqual([answer.status, made.stats.active], [status, 0], `${method} ${status}`);
      for await (const _ of answer.out) assert.fail("an empty answer gave a piece");
    }
  });

  test(`an answer that says at its head that it is too large is refused there ${where}`, async t => {
    let closed = 0;
    const url = await serve(t, (_, res) => { res.on("close", () => closed++); res.writeHead(200, { "content-length": 1000 }); res.flushHeaders(); });
    const { made, open } = await service(desktop);
    assert.partialDeepStrictEqual(await refused(open(url, never, { most: 64 })), { code: "too-large", sent: undefined });
    assert.equal((await refused(made.service.fetch({ url, most: 64, why: "test" }, never))).code, "too-large");
    assert.equal(made.stats.active, 0);
    await until(() => closed === 2, "the refused answer kept its connection");
  });
}

for (const desktop of [true, false]) test(`a growing answer that nobody begins to read is left after the time for silence ${desktop ? "on desktop" : "on a phone"}`, async t => {
  let closed = false;
  const url = await serve(t, (_, res) => { res.on("close", () => { closed = true; }); res.write("x"); });
  const { made, open } = await service(desktop);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { out } = await open(url);
  t.mock.timers.tick(5 * MINUTE - 1);
  assert.equal(made.stats.active, 1);
  t.mock.timers.tick(1);
  assert.equal(made.stats.active, 0);
  assert.equal((await refused(rest(out))).code, "too-long");
  t.mock.timers.reset();
  await until(() => closed, "the connection outlived its time");
});

for (const desktop of [true, false]) test(`a reader who takes his time between two pieces is not taken for silence ${desktop ? "on desktop" : "on a phone"}`, async t => {
  const url = await serve(t, (_, res) => { res.write("one"); setTimeout(() => res.end("two"), 20); });
  const { open } = await service(desktop);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const reader = (await open(url)).out[Symbol.asyncIterator]();
  assert.equal(words((await reader.next()).value!), "one");
  t.mock.timers.tick(20 * MINUTE);
  t.mock.timers.reset();
  assert.equal(words((await reader.next()).value!), "two");
  assert.equal((await reader.next()).done, true);
});

test("a call that is stopped just as a redirect arrives still ends", async t => {
  const url = await serve(t, (_, res) => { res.writeHead(307, { location: "http://127.0.0.1:1/" }); res.end(); });
  const stop = new AbortController(), { request } = http;
  t.mock.method(http, "request", (to: URL, options: http.RequestOptions, answered: (res: http.IncomingMessage) => void) =>
    request(to, options, res => { answered(res); stop.abort(); }));
  const { made, open } = await service(true);
  assert.equal((await refused(open(url, stop.signal))).code, "stopped");
  assert.equal(made.stats.active, 0);
});

test("a deferred body uses the actual socket when a provider is routed to the HTTP stand-in", { tags: ["host.unknown-outcome"] }, async t => {
  const url = await serve(t, async (req, res) => { res.end(await rest(req)); });
  const routed = { request: https.request };
  const before = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { require: (name: string) => name === "http" ? http : routed } });
  try {
    routeToStandIn(Number(new URL(url).port), ["provider.invalid"]);
  } finally {
    if (before) Object.defineProperty(globalThis, "window", before);
    else Reflect.deleteProperty(globalThis, "window");
  }
  t.mock.method(https, "request", routed.request);
  const { made, open } = await service(true);
  let checks = 0;
  const answer = await open("https://provider.invalid/", never, { method: "POST", body: () => { checks++; return "ready"; } });
  assert.equal(await rest(answer.out), "ready");
  assert.deepEqual([checks, made.stats.bytesOut, made.stats.active], [1, 5, 0]);
});

test("desktop rechecks a withdrawn question at connect before writing bytes", { tags: ["host.unknown-outcome"] }, async t => {
  const arrivals: string[] = [];
  const url = await serve(t, async (req, res) => { arrivals.push(await rest(req)); res.end("ok"); });
  const { made, open } = await service(true);
  const { request } = http;
  let current = true, checks = 0;
  t.mock.method(http, "request", (to: URL, options: http.RequestOptions, answered: (res: http.IncomingMessage) => void) => {
    const req = request(to, options, answered);
    req.once("socket", socket => socket.prependOnceListener("connect", () => { current = false; }));
    return req;
  });
  const result = await refused(open(url, never, { method: "POST", body: () => {
    checks++;
    if (!current) throw new Refusal("withdrawn", "Question deleted");
    return "withdrawn question";
  } }));
  assert.partialDeepStrictEqual(result, { code: "withdrawn", sent: false });
  assert.deepEqual([arrivals, checks, made.stats.active, made.stats.bytesOut, made.stats.starts], [[], 1, 0, 0, 0]);
  const fresh = "允许";
  assert.equal(await rest((await open(url, never, { method: "POST", body: () => fresh })).out), "ok");
  assert.deepEqual([arrivals, made.stats.bytesOut], [[fresh], Buffer.byteLength(fresh)]);
});

for (const desktop of [true, false]) test(`a body that is a function is asked once, when a place is free and nothing is left to wait for ${desktop ? "on desktop" : "on a phone"}`, async t => {
  const arrived: string[] = [], url = await serve(t, async (req, res) => { arrived.push(await rest(req)); res.end("ok"); }), { made, open } = await service(desktop, 1);
  const held = Promise.withResolvers<void>(), slow = await serve(t, async (_, res) => { res.write("first"); await held.promise; res.end(); });
  const first = open(slow).then(({ out }) => rest(out));
  await until(() => made.stats.starts === 1, "the first request");
  let words = "written while it waits", asked = 0;
  const second = open(url, never, { method: "POST", body: () => { asked++; return words; } });
  const refusedLater = refused(open(url, never, { method: "POST", body: () => { throw new Refusal("withdrawn", "Withdrawn meanwhile"); } }));
  await delay(20);
  assert.equal(asked, 0, "nobody asks before a place is free");
  words = "as it is at the end";
  held.resolve();
  assert.equal(await first, "first");
  assert.equal(await rest((await second).out), "ok");
  assert.partialDeepStrictEqual(await refusedLater, { code: "withdrawn", sent: false });
  assert.deepEqual([asked, arrived, made.stats.active], [1, ["as it is at the end"], 0], "what was refused has left nothing behind, not even its place");
  assert.equal(await rest((await open(url, never, { method: "POST", body: () => { asked++; return words = "asked again"; } })).out), "ok");
  assert.deepEqual([asked, arrived.at(-1)], [2, "asked again"], "the same request made again asks again");
});

for (const desktop of [true, false]) test(`a GET rechecks the account when a slot opens and never sends a body (${desktop ? "desktop" : "phone"})`, async t => {
  const arrivals: string[] = [], held = Promise.withResolvers<void>(), entered = Promise.withResolvers<void>();
  const url = await serve(t, async (req, res) => {
    arrivals.push(req.method + ":" + await rest(req));
    entered.resolve();
    await held.promise;
    res.end("ok");
  });
  const { open, made } = await service(desktop, 1);
  const first = open(url).then(({ out }) => rest(out));
  await entered.promise;
  let same = true, checks = 0;
  const body = () => {
    checks++;
    if (!same) throw new Refusal("account", "The account changed");
    return undefined;
  };
  const second = refused(open(url, never, { method: "GET", body }));
  assert.equal(checks, 0);
  same = false;
  held.resolve();
  await first;
  assert.partialDeepStrictEqual(await second, { code: "account", sent: false });
  assert.deepEqual([made.stats.starts, checks, arrivals], [1, 1, ["GET:"]]);
  same = true;
  assert.equal(await rest((await open(url, never, { method: "GET", body })).out), "ok");
  assert.deepEqual([made.stats.active, checks, arrivals], [0, 2, ["GET:", "GET:"]]);
});

test("a function is asked neither for an address that is refused nor after a stop", async () => {
  const { open } = await service(true), stop = new AbortController(), body = (): string => assert.fail("it was asked");
  assert.partialDeepStrictEqual(await refused(open("file:///etc/hosts", never, { method: "POST", body })), { code: "invalid", sent: false });
  stop.abort();
  assert.partialDeepStrictEqual(await refused(open(NOWHERE, stop.signal, { method: "POST", body })), { code: "stopped", sent: false });
});

test("only a request that found no connection says that nothing was sent", { tags: ["host.unknown-outcome"] }, async t => {
  const { made, open } = await service(true);
  const closed = tcp.createServer().listen(0, "127.0.0.1");
  await once(closed, "listening");
  const { port } = closed.address() as tcp.AddressInfo;
  closed.close();
  await once(closed, "close");
  const keyless = tls.createServer({}).on("tlsClientError", () => {}).listen(0, "127.0.0.1");
  await once(keyless, "listening");
  t.after(() => keyless.close());
  const plain = await serve(t, (_, res) => res.end());
  for (const url of [
    "http://127.0.0.1:" + port, "https://127.0.0.1:" + port, NOWHERE,
    "https://127.0.0.1:" + (keyless.address() as tcp.AddressInfo).port, plain.replace("http:", "https:"),
  ]) assert.partialDeepStrictEqual(await refused(open(url, never, { method: "POST", body: "question" })), { code: "failed", sent: false }, url);
  let checks = 0;
  const secure = "https://127.0.0.1:" + (keyless.address() as tcp.AddressInfo).port;
  assert.partialDeepStrictEqual(await refused(open(secure, never, { method: "POST", body: () => { checks++; return "private"; } })), { code: "failed", sent: false });
  assert.equal(checks, 0, "a TLS handshake failure never requests the body");
  assert.equal(made.stats.active, 0);
});

test("a second request on a connection that is already open counts as sent when it breaks", { tags: ["host.unknown-outcome"] }, async t => {
  let asked = 0;
  const url = await serve(t, (req, res) => { if (++asked === 1) res.end("first"); else req.socket.destroy(); });
  const { open } = await service(true);
  assert.equal(await rest((await open(url)).out), "first");
  assert.partialDeepStrictEqual(await refused(open(url)), { code: "failed", sent: undefined });
  assert.equal(asked, 2);
});

test("on a phone, where nobody learns whether a connection came about, a failure counts as sent", { tags: ["host.unknown-outcome"] }, async () => {
  const { open } = await service(false);
  assert.partialDeepStrictEqual(await refused(open(NOWHERE)), { code: "failed", sent: undefined });
});

test("a server waits for the reader, and nothing is lost", async t => {
  const size = 16 << 20, block = Buffer.alloc(64 << 10, 7);
  let wrote = 0;
  const url = await serve(t, async (_, res) => {
    while (wrote < size) { wrote += block.byteLength; if (!res.write(block)) await once(res, "drain"); }
    res.end();
  });
  const { made, open } = await service(true);
  const reader = (await open(url, never, { most: size })).out[Symbol.asyncIterator]();
  let total = (await reader.next()).value!.byteLength, seen = -1;
  while (seen !== wrote) { seen = wrote; await delay(100); }
  assert.ok(wrote < size / 2, `${wrote} bytes were taken while nobody read`);
  assert.equal(made.stats.bytesIn, total);
  for (let next = await reader.next(); !next.done; next = await reader.next()) total += next.value.byteLength;
  assert.equal(total, size);
});

test("stopping, unloading, the switch and a reader who leaves close the connection at once, read or unread", async t => {
  let closed = 0;
  const url = await serve(t, (_, res) => { res.on("close", () => closed++); res.write("x".repeat(1000)); });
  const ways: readonly (readonly [string, string, (made: Awaited<ReturnType<typeof service>>, stop: AbortController) => void])[] = [
    ["signal", "stopped", (_, stop) => stop.abort()],
    ["unload", "off", ({ life }) => life.abort()],
    ["switch", "off", ({ made }) => made.setEnabled(false)],
  ];
  for (const [name, code, end] of ways) for (const read of [false, true]) {
    const one = await service(true), stop = new AbortController(), before = closed;
    const reader = (await one.open(url, stop.signal)).out[Symbol.asyncIterator]();
    if (read) await reader.next();
    assert.equal(one.made.stats.active, 1);
    end(one, stop);
    assert.equal(one.made.stats.active, 0, name);
    await until(() => closed === before + 1, name + " left the connection open");
    assert.equal((await refused(reader.next())).code, code);
  }
  const { made, open } = await service(true), before = closed;
  for await (const _ of (await open(url)).out) break;
  assert.equal(made.stats.active, 0);
  await until(() => closed === before + 1, "leaving the loop left the connection open");
});

const ask = operation({
  id: "asker.ask", feature: "asker.ask", does: "reach", agent: "may", uses: [netService],
  name: { en: "Ask", zh: "提问" }, what: { en: "Asks a server.", zh: "向服务器提问。" }, says: ({ url }) => url,
  input: shape({ url: text(200) }), output: shape({ first: text(200) }),
});

test("an operation that is over holds no connection, though it forgot the rest of its answer", async t => {
  let closed = false;
  const url = await serve(t, (_, res) => { res.on("close", () => { closed = true; }); res.write("first"); });
  const { made } = await service(true);
  const asker = contract({ id: "asker", name: ask.name, what: ask.what, operations: { ask } });
  const world = new World(7), device = new Device(world, []), kit = createTestServices({ clock: device.clock });
  const orbit = await world.finish(Orbit.open(device.host(), [...kit.modules, {
    of: asker,
    load: async () => ({ default: implement(asker, context => ({ operations: { ask: { async run(input, turn) {
      const reader = (await context.use(netService).open({ url: input.url, most: 1024, why: "test" }, turn.signal)).out[Symbol.asyncIterator]();
      return { first: words((await reader.next()).value!) };
    } } } })) }),
  }], { person: "me", workspace: { kind: "solo", name: "" }, services: [[netService, made.service]] }));
  const asked = Promise.resolve(orbit.me.call(ask, { url }));
  let over = false;
  asked.finally(() => { over = true; }).catch(() => {});
  for (let i = 0; !over && i < 200; i++) { await world.run(world.now + 20); await delay(5); }
  assert.ok(over, "the operation never ended");
  assert.equal((await asked).out.first, "first");
  await until(() => closed, "the connection outlived its caller");
  assert.equal(made.stats.active, 0);
});

import { deepStrictEqual, doesNotMatch, match, ok, strictEqual } from "node:assert/strict";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { Agent, request as httpRequest } from "node:http";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { caps } from "../../../server/telemetry/server.ts";
import { answers, route } from "../../../src/shared/usage.ts";
import { bad, good } from "../../shared/usage/examples.ts";
import { ask, full, raw, send, signIn, text, world } from "./http.ts";
import { linesOf, newId } from "./kit.ts";
import { inTime } from "../../kit/timing.ts";

test("every example gets its answer over HTTP, readable for a phone, and only the good ones lie on the disk", { tags: ["telemetry.send"] }, async t => {
  const { port, place } = await world(t), sent = Object.values(good).map(one => JSON.stringify({ ...one, id: newId() }));
  for (const body of [...sent, ...sent]) {
    const { status, headers, body: said } = await send(port, body);
    deepStrictEqual([status, said, headers["access-control-allow-origin"]], [204, "", "*"]);
  }
  for (const [name, { why, at, body }] of Object.entries(bad)) {
    const { status, headers, body: said } = await send(port, typeof body === "string" ? body : JSON.stringify(body));
    deepStrictEqual([status, JSON.parse(said), headers["access-control-allow-origin"]], [answers[why], { why, at }, "*"], name);
  }
  deepStrictEqual((await linesOf(place.folder)).sort(), sent.sort());
});

test("a body without a length is cut at the limit, and its sender still hears why", { tags: ["telemetry.send"] }, async t => {
  const { port, place } = await world(t);
  for (let i = 0; i < 20; i++) {
    const { status, body } = await send(port, i % 2 ? Array(9).fill(" ".repeat(8_192)) : " ".repeat(1_000_000));
    deepStrictEqual([status, body], [413, '{"why":"size","at":""}']);
  }
  const endless = await raw(port, "POST " + route + " HTTP/1.1\r\nhost: x\r\ntransfer-encoding: chunked\r\n\r\n", { ms: 2, text: "2000\r\n" + " ".repeat(8_192) + "\r\n" });
  inTime(endless.ms, 4_000, "Reading a body without an end");
  strictEqual((await send(port, [text().slice(0, 50), " ".repeat(10)])).status, 400);
  deepStrictEqual(await readdir(place.folder + "/raw"), []);
});

test("nothing is read after the limit, however much is on its way", { tags: ["telemetry.send"] }, async t => {
  const { port } = await world(t), part = "x".repeat(65_536);
  for (const kind of ["content-length: 9999999999\r\n\r\n", "transfer-encoding: chunked\r\n\r\n3b9ac9ff\r\n"]) {
    const bytes = await new Promise<number>(resolve => {
      const socket = connect(port, "127.0.0.1"), more = (): void => { while (socket.writable && socket.write(part)) sent += part.length; };
      let sent = 0;
      socket.on("error", () => undefined).on("drain", () => { sent += part.length; more(); }).on("close", () => resolve(sent)).resume();
      socket.write("POST " + route + " HTTP/1.1\r\nhost: x\r\n" + kind);
      more();
    });
    ok(bytes < 20_000_000, Math.round(bytes / 1e6) + " MB were taken from the sender");
  }
});

test("a request that never ends is cut after its seconds, also while bytes still trickle in", { tags: ["telemetry.send"] }, async t => {
  const seconds = 1, { port } = await world(t, { seconds }), head = "POST " + route + " HTTP/1.1\r\nhost: x\r\n";
  const cut = await Promise.all([
    raw(port, head + "content-length: 500\r\n\r\n{", { ms: 100, text: " " }), raw(port, head + "transfer-encoding: chunked\r\n\r\n", { ms: 100, text: "1\r\n \r\n" }), raw(port, head + "x-slow: ", { ms: 100, text: "a" }),
  ]);
  for (const { text, ms } of cut) {
    match(text, /^(HTTP\/1\.1 408 |$)/);
    ok(ms > seconds * 900, String(ms));
    inTime(ms, seconds * 1000 + 4_000, "Cutting a request that trickles in");
  }
  strictEqual((await send(port, text())).status, 204);
});

test("what is no request of ours is turned away", { tags: ["telemetry.send"] }, async t => {
  const { port } = await world(t);
  for (const [method, path] of [["GET", route], ["PUT", route], ["OPTIONS", route], ["POST", "/"], ["GET", "/../builds"], ["GET", "/raw/2027-01-01.jsonl"], ["GET", "//"], ["GET", "http://[/"], ["POST", "/health"]] as const)
    strictEqual((await ask(port, method, path)).status, 404, method + " " + path);
  match((await raw(port, "GET / HTTP/1.1\r\nhost: x\r\nx-large: " + "a".repeat(caps.headers) + "\r\n\r\n")).text, /^HTTP\/1\.1 431 /);
  match((await raw(port, "\u0016\u0003\u0001 garbage\r\n\r\n")).text, /^HTTP\/1\.1 400 /);
  strictEqual((await ask(port, "GET", "/health")).status, 204);
});

test("after a hundred at once ten a second are heard, and neither page nor health wait for them", { tags: ["telemetry.send"] }, async t => {
  const { port, set } = await world(t), statuses = async (n: number): Promise<number[]> => {
    const all: number[] = [];
    while (all.length < n) all.push(...(await Promise.all(Array.from({ length: 10 }, () => send(port, "{")))).map(({ status }) => status));
    return all;
  };
  const count = (all: readonly number[], status: number): number => all.filter(one => one === status).length;
  const first = await statuses(130);
  deepStrictEqual([count(first, 400), count(first, 429)], [100, 30]);
  deepStrictEqual([(await ask(port, "GET", "/health")).status, (await signIn(port)).status], [204, 303]);
  set.time += 1_000;
  strictEqual(count(await statuses(20), 400), 10);
});

test("without the disk the answer is later, the page says so, and it goes on by itself", { tags: ["telemetry.send"] }, async t => {
  const { port, place, log } = await world(t), away = place.folder + "-away", { cookie } = await signIn(port);
  strictEqual((await send(port, text())).status, 204);
  await rename(place.folder, away);
  await mkdir(place.folder);
  for (let i = 0; i < 3; i++) strictEqual((await send(port, text())).status, 503);
  strictEqual((await ask(port, "GET", "/health")).status, 503);
  const { status, body } = await ask(port, "GET", "/?lang=en", { headers: { cookie } });
  strictEqual(status, 503);
  match(body, /disk with the usage data isn&#39;t there/);
  deepStrictEqual(await readdir(place.folder), []);
  await rm(place.folder, { recursive: true });
  await rename(away, place.folder);
  strictEqual((await send(port, text())).status, 204);
  deepStrictEqual(log, ["disk ready", "disk missing", "disk ready"]);
});

test("neither address nor browser header is found in a file, a log or on the page", { tags: ["telemetry.send"] }, async t => {
  const { port, place, log, store } = await world(t), mark = "Marked-7781", address = "203.0.113.77";
  const headers = { "user-agent": mark, referer: "https://" + mark + ".example/", cookie: "a=" + mark, "accept-language": mark, origin: "https://" + mark + ".example", "x-forwarded-for": address, "cf-connecting-ip": address, "cf-ray": mark, from: mark };
  const bodies = [text(), "{\"" + mark, JSON.stringify({ ...full, version: mark }), JSON.stringify({ ...full, vault: mark }), JSON.stringify({ ...full, uses: [{ ...full.uses[0], op: mark }] })];
  for (const body of bodies) await send(port, body, headers);
  await ask(port, "GET", "/" + mark, { headers });
  const { cookie } = await signIn(port), page = await ask(port, "GET", "/?month=2027-01&lang=" + mark, { headers: { ...headers, cookie } });
  strictEqual(page.status, 200);
  await rm(place.folder + "/raw", { recursive: true });
  strictEqual((await send(port, text(), headers)).status, 503);
  await mkdir(place.folder + "/raw");
  await store.refresh();
  const damaged = place.folder + "/sums/2026-12-30.json";
  await writeFile(damaged, mark);
  strictEqual((await ask(port, "GET", "/", { headers: { ...headers, cookie } })).status, 503);
  ok(log.some(line => line.startsWith("failed damaged sums of 2026-12-30")), log.join("\n"));
  await rm(damaged);
  const files = (await readdir(place.folder, { recursive: true, withFileTypes: true })).filter(one => one.isFile());
  ok(files.length >= 4);
  for (const { parentPath, name } of files) doesNotMatch(name + await readFile(join(parentPath, name), "utf8"), /7781|203\.0\.113/);
  doesNotMatch(page.body + log.join("\n") + JSON.stringify(page.headers), /7781|203\.0\.113/);
  ok(log.length > 0);
});

test("rate-limited messages on a kept connection never pin places or listeners, and crowded answers close the connection", { tags: ["telemetry.send"] }, async t => {
  const { port, set } = await world(t), warnings: string[] = [];
  const heard = (warning: Error): void => { if (warning.name === "MaxListenersExceededWarning") warnings.push(warning.message); };
  process.on("warning", heard);
  t.after(() => process.off("warning", heard));
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  const kept = (method: string, path: string, body = ""): Promise<{ status: number; headers: Record<string, string | string[] | undefined> }> => new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, method, path, agent, headers: body ? { "content-length": String(Buffer.byteLength(body)), "content-type": "text/plain;charset=UTF-8" } : method === "POST" ? { "content-length": "0" } : {} }, res => {
      res.resume().on("end", () => resolve({ status: res.statusCode!, headers: res.headers }));
    });
    req.on("error", reject).end(body);
  });

  const bodies = ["", "{}", text()];
  for (let i = 0; i < caps.burst + caps.receiving; i++) {
    const { status } = await kept("POST", route, bodies[i % bodies.length]!);
    ok(i < caps.burst ? status !== 429 : status === 429, "request " + i + " got " + status);
  }
  set.time += 60_000;
  strictEqual((await kept("GET", "/health")).status, 204);
  strictEqual((await send(port, text())).status, 204);
  deepStrictEqual(warnings, []);

  const silent: Socket[] = [];
  t.after(() => { for (const socket of silent) socket.destroy(); });
  for (let i = 0; i < caps.receiving; i++) {
    const socket = connect(port, "127.0.0.1");
    silent.push(socket);
    socket.on("error", () => undefined).resume();
    socket.write("POST " + route + " HTTP/1.1\r\nhost: x\r\ncontent-length: 500\r\n\r\n");
  }
  await new Promise(resolve => { setTimeout(resolve, 150); });
  const crowded = await kept("POST", route, text());
  deepStrictEqual([crowded.status, crowded.headers.connection], [429, "close"]);
});

test("requests ending in every way in a random order always leave the counters at zero", { tags: ["telemetry.send"], timeout: 25_000 }, async t => {
  const { port, store, place, set, active } = await world(t, { seconds: 1 }), warnings: string[] = [];
  const heard = (warning: Error): void => { if (warning.name === "MaxListenersExceededWarning") warnings.push(warning.message); };
  process.on("warning", heard);
  t.after(() => process.off("warning", heard));
  const agent = new Agent({ keepAlive: true, maxSockets: 2 });
  t.after(() => agent.destroy());
  const kept = (method: string, path: string, body?: string): Promise<number> => new Promise((resolve, reject) => {
    const headers = body !== undefined ? { "content-length": String(Buffer.byteLength(body)), "content-type": "text/plain;charset=UTF-8" } : {};
    const req = httpRequest({ host: "127.0.0.1", port, method, path, agent, headers }, res => {
      res.resume().on("end", () => resolve(res.statusCode!));
    });
    req.on("error", reject).end(body);
  });
  const rawDrop = (wire: string, rstMs?: number): Promise<void> => new Promise(resolve => {
    const socket = connect(port, "127.0.0.1");
    socket.on("error", () => undefined).once("close", resolve).resume();
    socket.write(wire);
    if (rstMs !== undefined) setTimeout(() => socket.resetAndDestroy(), rstMs).unref();
  });

  let seed = 0x5eed1234;
  const next = (): number => (seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32;
  const drain = async (): Promise<void> => { for (let i = 0; i < caps.burst + 5; i++) await kept("POST", route, ""); };
  const realTake = store.take.bind(store);
  const cases: readonly (() => Promise<void>)[] = [
    async () => { ok([204, 429].includes(await kept("POST", route, text()))); },
    async () => { ok([400, 429].includes(await kept("POST", route, "{"))); },
    async () => { await drain(); strictEqual(await kept("POST", route, ""), 429); strictEqual(await kept("POST", route, text()), 429); },
    async () => { await drain(); await rawDrop("POST " + route + " HTTP/1.1\r\nhost: x\r\ncontent-length: 500\r\n\r\n"); },
    async () => { await drain(); await rawDrop("POST " + route + " HTTP/1.1\r\nhost: x\r\ntransfer-encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n"); },
    async () => { await rawDrop("POST " + route + " HTTP/1.1\r\nhost: x\r\ncontent-length: 9999999\r\n\r\n" + "x".repeat(1_000)); },
    async () => { ok([413, 429].includes((await send(port, Array(9).fill(" ".repeat(8_192)))).status)); },
    async () => { await rawDrop("POST " + route + " HTTP/1.1\r\nhost: x\r\ncontent-length: 500\r\n\r\n{", 20); },
    async () => {
      set.time += 10_000;
      store.take = body => new Promise(resolve => { setTimeout(() => resolve(realTake(body)), 40); });
      try {
        const body = text();
        await rawDrop("POST " + route + " HTTP/1.1\r\nhost: x\r\ncontent-length: " + Buffer.byteLength(body) + "\r\n\r\n" + body, 15);
        await new Promise(resolve => { setTimeout(resolve, 60); });
      } finally { store.take = realTake; }
    },
    async () => { await rawDrop("POST " + route + " HTTP/1.1\r\nhost: x\r\ncontent-length: 500\r\n\r\n{"); },
    async () => {
      await new Promise<void>(resolve => {
        const socket = connect(port, "127.0.0.1");
        let got = "";
        socket.setEncoding("utf8").on("error", () => undefined).once("close", resolve).on("data", part => {
          got += part;
          if ((got.match(/HTTP\/1\.1 /g) ?? []).length >= 16) socket.end();
        });
        let burst = "";
        for (let i = 0; i < 15; i++) burst += "POST " + route + " HTTP/1.1\r\nhost: x\r\ncontent-length: 2\r\n\r\n{}";
        socket.write(burst + "GET /health HTTP/1.1\r\nhost: x\r\n\r\n");
      });
    },
    async () => {
      set.time += 10_000;
      const away = place.folder + "-away";
      await rename(place.folder, away);
      try { strictEqual(await kept("POST", route, text()), 503); } finally { await rename(away, place.folder); }
    },
    async () => {
      strictEqual(await kept("GET", "/health"), 204);
      strictEqual(await kept("GET", "/nope"), 404);
      strictEqual(await kept("POST", "/sign-in", "phrase=" + "x".repeat(2_000)), 413);
      strictEqual(await kept("POST", "/sign-out", ""), 303);
    },
    async () => {
      await Promise.all(Array.from({ length: caps.unfinished + 3 }, () => rawDrop("POST /nothing HTTP/1.1\r\nhost: x\r\ncontent-length: 500\r\n\r\n")));
    },
    async () => {
      set.time += 60_000;
      const held: Socket[] = [];
      try {
        for (let i = 0; i < caps.receiving; i++) {
          const socket = connect(port, "127.0.0.1");
          held.push(socket);
          socket.on("error", () => undefined).resume();
          socket.write("POST " + route + " HTTP/1.1\r\nhost: x\r\ncontent-length: 500\r\n\r\n");
        }
        for (let i = 0; i < 40 && active().receiving < caps.receiving; i++) await new Promise(resolve => { setTimeout(resolve, 10); });
        strictEqual(active().receiving, caps.receiving);
        strictEqual(await kept("POST", route, text()), 429);
      } finally { for (const socket of held) socket.destroy(); }
    },
  ];

  const shuffle = <T>(list: readonly T[]): T[] => {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [copy[i], copy[j]] = [copy[j]!, copy[i]!]; }
    return copy;
  };
  const concurrent = cases.filter((_, i) => ![8, 11, 14].includes(i));
  for (let round = 0; round < 2; round++) {
    const wave = shuffle(concurrent);
    for (let i = 0; i < wave.length; i += 4) { set.time += 10_000; await Promise.all(wave.slice(i, i + 4).map(step => step())); }
  }
  for (const step of shuffle([cases[8]!, cases[11]!, cases[14]!, cases[0]!, cases[2]!, cases[13]!])) { set.time += 10_000; await step(); }
  for (let i = 0; i < 50 && (active().receiving || active().unfinished); i++) await new Promise(resolve => { setTimeout(resolve, 50); });
  deepStrictEqual(active(), { receiving: 0, unfinished: 0 });
  deepStrictEqual(warnings, []);
  set.time += 60_000;
  deepStrictEqual([await kept("POST", route, text()), await kept("GET", "/health")], [204, 204]);
  for (let i = 0; i < 20 && (active().receiving || active().unfinished); i++) await new Promise(resolve => { setTimeout(resolve, 20); });
  deepStrictEqual(active(), { receiving: 0, unfinished: 0 });
});

import { deepStrictEqual, doesNotMatch, match, ok, strictEqual } from "node:assert/strict";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { caps } from "../../../server/telemetry/server.ts";
import { answers, route } from "../../../src/shared/usage.ts";
import { bad, good } from "../../shared/usage/examples.ts";
import { ask, full, raw, send, signIn, text, world } from "./http.ts";
import { linesOf, newId } from "./kit.ts";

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
  ok(endless.ms < 4_000, "It was read for " + Math.round(endless.ms) + " ms");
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
    ok(ms > seconds * 900 && ms < seconds * 1000 + 4_000, String(ms));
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

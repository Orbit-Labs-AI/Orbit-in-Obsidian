import { ok, strictEqual } from "node:assert/strict";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { test } from "node:test";
import { serve } from "../../../server/telemetry/server.ts";
import { check, type Message } from "../../../src/shared/usage.ts";
import { largest, today } from "../../shared/usage/examples.ts";
import { ask, portOf, quiet, send, text } from "./http.ts";
import { all, at, map, newId, newStore } from "./kit.ts";

/** A quarter of the worst day, and all numbers of sixteen full days. */
const big = 5_000, small = 20_000, days = 16;

test("days as full as the limits allow are read and added up while other messages are still taken", { tags: ["telemetry.send"], timeout: 100_000 }, async t => {
  const { store, place } = await newStore(t, { now: () => at(today) }), { body, build } = largest(), example = JSON.parse(body) as Message;
  ok(check(body, () => build, today).ok);
  await store.addBuild(JSON.stringify(build), map);
  const write = async (day: string, count: number, one: (n: number) => string): Promise<void> => {
    const file = createWriteStream(place.folder + "/raw/" + day + ".jsonl");
    for (let n = 0; n < count; n++) if (!file.write(one(n) + "\n")) await once(file, "drain");
    file.end();
    await once(file, "finish");
  };
  const heavy = { ...example, day: "2027-01-01" }, frames = (n: number): Message["errors"] => example.errors.map((error, i) => ({ ...error, at: [1 + n + ":" + (1 + i), ...error.at.slice(1)] })).sort((a, b) => a.at.join(" ") < b.at.join(" ") ? -1 : 1);
  await write(heavy.day, big, n => JSON.stringify({ ...heavy, id: newId(), errors: frames(n) }));
  for (let i = 2; i <= days; i++) {
    const day = new Date(at("2027-01-01") - i * 86_400_000 + 86_400_000).toISOString().slice(0, 10);
    await write(day, small, () => JSON.stringify({ ...quiet, id: newId(), day }));
  }

  const server = serve({ store, phrase: async () => undefined, log: () => undefined, now: () => at(today) }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  globalThis.gc?.();
  const port = portOf(server), idle = process.memoryUsage.rss();
  let most = 0, waited = 0, going = true;
  const watch = setInterval(() => { most = Math.max(most, process.memoryUsage.rss()); }, 50);
  t.after(() => clearInterval(watch));
  let began = performance.now();
  strictEqual((await send(port, text())).status, 204);
  const loaded = performance.now() - began;
  began = performance.now();
  const others = (async () => { while (going) { const asked = performance.now(); strictEqual((await ask(port, "GET", "/health")).status, 204); waited = Math.max(waited, performance.now() - asked); } })();
  await store.refresh();
  const summed = performance.now() - began;
  going = false;
  await others;
  clearInterval(watch);
  const sums = await all(store.sums());
  strictEqual(sums.length, days);
  strictEqual(sums.at(-1)!.versions[build.version]!.messages, big);
  ok(waited < 1_000, "Another request waited " + Math.round(waited) + " ms");
  console.log(JSON.stringify({ megabytes: Math.round((big * JSON.stringify(heavy).length + (days - 1) * small * JSON.stringify(quiet).length) / 1e6), loadedMs: Math.round(loaded), summedMs: Math.round(summed), longestWaitMs: Math.round(waited), memoryMB: { idle: Math.round(idle / 2 ** 20), most: Math.round(most / 2 ** 20) } }));
});

import { ok, strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { route } from "../../../src/shared/usage.ts";
import { ask, freePort, kill, send, start, text } from "./http.ts";
import { linesOf, newStore, scratch } from "./kit.ts";

const program = fileURLToPath(new URL("./child.ts", import.meta.url)), day = new Date().toISOString().slice(0, 10);

test("a flood of 5,000 requests and of bodies that never end costs little, and the next true message is taken", { tags: ["telemetry.send"], timeout: 100_000 }, async t => {
  const { place } = await newStore(t), port = await freePort(), settings = join(await scratch(t), "settings.json"), said: string[] = [];
  await writeFile(settings, JSON.stringify({ ...place, port }));
  const child = await start(program, settings, part => said.push(part));
  t.after(() => kill(child));
  const usage = (): { memory: number; seconds: number } => {
    const [rss, time] = execFileSync("ps", ["-o", "rss=,time=", "-p", String(child.pid)], { encoding: "utf8" }).trim().split(/\s+/) as [string, string];
    return { memory: Number(rss) / 1024, seconds: time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0) };
  };
  const idle = usage().memory;
  let most = 0;
  const watch = setInterval(() => { most = Math.max(most, usage().memory); }, 100);
  t.after(() => clearInterval(watch));
  const count = (answers: readonly string[]): Record<string, number> => answers.reduce<Record<string, number>>((sum, one) => ({ ...sum, [one]: (sum[one] ?? 0) + 1 }), {});
  const tried = (body: string): Promise<string> => send(port, body).then(({ status }) => String(status), () => "cut");

  /** Says one letter and then nothing more. Returns how long the server put up with it. */
  const silent = Array.from({ length: 60 }, () => new Promise<number>(resolve => {
    const socket = connect(port, "127.0.0.1"), started = performance.now();
    socket.on("error", () => undefined).on("close", () => resolve(performance.now() - started)).resume();
    socket.write("POST " + route + " HTTP/1.1\r\nhost: x\r\ncontent-length: 60000\r\n\r\n[");
  }));
  await new Promise(resolve => { setTimeout(resolve, 200); });

  let began = performance.now();
  const answers = count(await Promise.all(Array.from({ length: 5_000 }, () => tried(text({ day })))));
  const first = Math.round(performance.now() - began);
  strictEqual(Object.keys(answers).every(one => ["204", "429", "cut"].includes(one)), true, JSON.stringify(answers));
  strictEqual((await linesOf(place.folder)).length, answers["204"]);

  /** Sends as fast as the server reads, and never ends. */
  const endless = (head: string, part: string): Promise<number> => new Promise(resolve => {
    const socket = connect(port, "127.0.0.1"), started = performance.now(), more = (): void => { while (socket.writable && socket.write(part)); };
    socket.on("error", () => undefined).on("drain", more).on("close", () => resolve(performance.now() - started)).resume();
    socket.write("POST " + route + " HTTP/1.1\r\nhost: x\r\n" + head + "\r\n\r\n");
    more();
  });
  const chunk = "2000\r\n" + "[".repeat(8_192) + "\r\n", before = usage().seconds;
  began = performance.now();
  const cut = await Promise.all([
    ...Array.from({ length: 150 }, () => endless("transfer-encoding: chunked", chunk)), ...Array.from({ length: 150 }, () => endless("content-length: 9999999999", "x".repeat(8_192))),
  ]);
  const held = Math.round(performance.now() - began), spent = usage().seconds - before;
  ok(Math.max(...cut) < 3_000, "The longest was read for " + Math.round(Math.max(...cut)) + " ms");
  const patience = await Promise.all(silent);
  ok(Math.min(...patience) > 9_000 && Math.max(...patience) < 14_000, "The silent were held between " + Math.round(Math.min(...patience)) + " and " + Math.round(Math.max(...patience)) + " ms");

  await new Promise(resolve => { setTimeout(resolve, 2_000); });
  const deep = "[".repeat(65_000);
  count(await Promise.all(Array.from({ length: 100 }, () => tried(deep))));
  strictEqual((await ask(port, "GET", "/health")).status, 204);
  let status = 0;
  for (let i = 0; i < 20 && status !== 204; i++) { ({ status } = await send(port, text({ day }))); if (status !== 204) await new Promise(resolve => { setTimeout(resolve, 200); }); }
  strictEqual(status, 204);
  clearInterval(watch);
  ok(most < 200, "It took " + Math.round(most) + " MB");
  strictEqual(said.join("").split("\n").filter(Boolean).length, 2, said.join(""));
  console.log(JSON.stringify({ answers, ms: first, endlessMs: held, silentMs: Math.round(Math.max(...patience)), processorSeconds: { endless: spent, all: usage().seconds }, memoryMB: { idle: Math.round(idle), most: Math.round(most) } }));
});

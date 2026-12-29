import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { readFile, stat, writeFile } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { run } from "../../../server/telemetry/pulse.ts";
import { opens, phraseFrom } from "../../../server/telemetry/settings.ts";
import { Refusal } from "../../../server/telemetry/store.ts";
import { today } from "../../shared/usage/examples.ts";
import { freePort, full, kill, send, start, text } from "./http.ts";
import { at, map, newStore, pin, scratch } from "./kit.ts";

const program = fileURLToPath(new URL("./child.ts", import.meta.url));

test("whatever was answered with 204 is there after kill -9, once, also when it is sent again", { tags: ["telemetry.send"], timeout: 60_000 }, async t => {
  const { place } = await newStore(t), port = await freePort(), settings = join(await scratch(t), "settings.json"), day = new Date().toISOString().slice(0, 10);
  await writeFile(settings, JSON.stringify({ ...place, port }));
  const all = Array.from({ length: 60 }, () => text({ day })), taken = new Set<string>(), after: number[] = [];
  let child: ChildProcess | undefined;
  t.after(() => child && kill(child));
  for (const patience of [25, 60, 110, undefined]) {
    child = await start(program, settings, () => undefined);
    const running = child, open = all.map(async body => {
      try { if ((await send(port, body)).status === 204) taken.add(body); } catch (error) { if (patience === undefined) throw error; }
    });
    if (patience !== undefined) { await new Promise(resolve => { setTimeout(resolve, patience); }); await kill(running); }
    await Promise.all(open);
    after.push(taken.size);
    const lines = (await readFile(place.folder + "/raw/" + day + ".jsonl", "utf8").catch(() => "")).split("\n");
    for (const body of taken) strictEqual(lines.filter(line => line === body).length, 1);
  }
  strictEqual(taken.size, all.length);
  ok(after.some(count => count > 0 && count < all.length), "No kill came between two answers: " + after);
});

test("pulse makes the pass phrase itself, shows it once on a terminal and keeps only its hash and mark", { tags: ["telemetry.send"] }, async t => {
  const file = join(await scratch(t), "settings.json"), settings = { folder: "/nowhere/orbit-pulse", store: "4f2d", spare: 0, port: 1 }, phrases: string[] = [];
  await writeFile(file, JSON.stringify(settings));
  const child = spawn(process.execPath, [program, "password", "--settings", file], { stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (part: string) => { said += part; });
  deepStrictEqual((await once(child, "close"))[0], 1);
  ok(said.includes("terminal"), said);
  deepStrictEqual(JSON.parse(await readFile(file, "utf8")), settings, "Without a terminal the phrase would land in a file");

  for (let i = 0; i < 2; i++) {
    const lines: string[] = [];
    await run(["password", "--settings", file], line => lines.push(line), { terminal: true });
    const shown = lines.join("\n").match(/\b[a-z]{5}(?: [a-z]{5}){5}\b/g), text = await readFile(file, "utf8"), kept = JSON.parse(text);
    strictEqual(shown?.length, 1, lines.join("\n"));
    phrases.push(shown[0]!);
    for (const word of shown[0]!.split(" ")) ok(!text.includes(word));
    deepStrictEqual([Object.keys(kept.phrase), (await stat(file)).mode & 0o777], [["salt", "hash", "mark"], 0o600]);
    deepStrictEqual({ ...kept, phrase: undefined }, { ...settings, phrase: undefined });
    deepStrictEqual(await Promise.all(phrases.map(phrase => opens(phrase, kept.phrase))), phrases.map((_, n) => n === i));
  }
});

test("each word of a pass phrase carries sixteen random bits", { tags: ["telemetry.send"] }, () => {
  deepStrictEqual(phraseFrom(Buffer.from("7f000001ffff0000abcd1234", "hex")), "lusab babad zuzuz babab pozat damuh");
  const seen = new Set<string>();
  for (let n = 0; n < 65_536; n++) seen.add(phraseFrom(Buffer.from([n >> 8, n & 255])));
  strictEqual(seen.size, 65_536);
});

test("the command line makes, feeds, ends, exports and deletes, and never beside a running server", { tags: ["telemetry.send"] }, async t => {
  const folder = await scratch(t), settings = join(folder, "own", "settings.json"), port = String(await freePort()), json = join(folder, "0.1.0-dev.24.json"), said: string[] = [];
  const pulse = async (...args: string[]): ReturnType<typeof run> => { said.length = 0; return await run([...args, "--settings", settings], line => said.push(line), { pin, now: () => at(today) }); };
  await rejects(pulse("serve"), Refusal);
  await pulse("init", folder + "/orbit-pulse", "--port", port, "--spare", "0");
  await rejects(pulse("init", folder + "/another", "--port", port), Refusal);
  await writeFile(json, JSON.stringify({ version: full.version, operations: ["search.find", "task.create"], modules: ["task"], reasons: ["failed", "too-long"] }));
  await rejects(pulse("build", json), Refusal);
  await writeFile(json.replace(/json$/, "map"), map);
  await pulse("build", json, json.replace(/json$/, "map"));

  const server = (await pulse("serve"))!;
  t.after(() => { server.closeAllConnections(); server.close(); });
  strictEqual((await send(Number(port), JSON.stringify(full))).status, 204);
  await rejects(pulse("serve"), Refusal);
  await rejects(pulse("delete", "--all"), Refusal);
  await pulse("export", "--raw");
  deepStrictEqual(said, [JSON.stringify(full)]);
  await pulse("export", "--from", full.day);
  strictEqual(JSON.parse(said[0]!).versions[full.version].messages, 1);
  await pulse("end", full.version);
  strictEqual((await send(Number(port), text())).status, 410);

  server.closeAllConnections();
  await new Promise(resolve => { server.close(resolve); });
  for (const wrong of [["delete"], ["delete", "--all", "--day", full.day], ["delete", "--day", "2027-02-30"], ["else"], []]) await rejects(pulse(...wrong), Refusal);
  await pulse("delete", "--day", full.day);
  deepStrictEqual(said, ["Deleted from " + full.day]);
  await pulse("export");
  deepStrictEqual(said, []);
});

test("deleting never hangs when a client connects to the held port", { tags: ["telemetry.send"], timeout: 10_000 }, async t => {
  const { store, place } = await newStore(t, { now: () => at("2027-01-20") }), port = await freePort(), settings = join(await scratch(t), "settings.json");
  await writeFile(settings, JSON.stringify({ ...place, port }));
  for (let d = 10; d <= 20; d++) await store.take(text({ day: "2027-01-" + d }));
  await store.refresh();

  const child = spawn(process.execPath, [program, "delete", "--all", "--settings", settings], { stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => kill(child));
  const open: Socket[] = [];
  t.after(() => { for (const socket of open) socket.destroy(); });
  let connected = false, probing = true;
  const probe = (async (): Promise<void> => {
    while (probing) {
      await new Promise<void>(resolve => {
        const socket = connect(port, "127.0.0.1");
        socket.once("connect", () => {
          connected = true;
          probing = false;
          open.push(socket);
          socket.write("GET /health HTTP/1.1\r\nhost: x\r\n\r\n");
          resolve();
        });
        socket.on("error", () => { socket.destroy(); resolve(); });
      });
      if (probing) await new Promise(resolve => { setTimeout(resolve, 2); });
    }
  })();

  const exit = await Promise.race([
    once(child, "exit").then(([code]) => ({ hung: false, code })),
    new Promise<{ hung: true; code: null }>(resolve => { setTimeout(() => resolve({ hung: true, code: null }), 2_000).unref(); }),
  ]);
  probing = false;
  await probe;
  strictEqual(connected, true, "No client reached the port held by delete");
  deepStrictEqual(exit, { hung: false, code: 0 });
});

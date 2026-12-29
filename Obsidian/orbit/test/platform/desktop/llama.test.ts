import { deepEqual, equal, match, ok, rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ProcessHandle } from "../../../src/contracts/services.ts";
import type { Refusal } from "../../../src/kernel/index.ts";
import { desktopEmbeddings } from "../../../src/platform/desktop/local-embeddings.ts";
import { EmbeddingPrograms, entry } from "../../../src/platform/desktop/program.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { createFakeProcesses } from "../../kit/services/processes.ts";

const desktop = { tags: ["model.search-models"], skip: process.platform === "win32" };
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const weights = "synthetic local weights", sha = digest(weights);
const vector = (seed: number) => Array.from({ length: 768 }, (_, at) => (seed + 1) * (at + 1) / 1000);

interface Started {
  port: number;
  key: string;
  file: string;
  args: readonly string[];
  readonly batches: { readonly input: readonly string[]; readonly format: string }[];
  ended: boolean;
}

/** A computer with llama-server beside the vault and the model in its cache. The program that starts is a real server on the port and with the key it was given. */
async function computer(t: TestContext, { dies = false, open = false, fails = false, silent = false } = {}) {
  const home = await realpath(await mkdtemp(join(tmpdir(), "orbit-llama-"))), old = process.env.HOME;
  process.env.HOME = home;
  const vault = join(home, "vault"), dir = join(home, ".cache", "orbit", "embeddinggemma-2", digest(vault));
  await mkdir(vault);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, sha + ".gguf"), weights);
  await writeFile(join(home, "llama-server"), Buffer.from([127, 69, 76, 70]), { mode: 0o700 });
  const life = new AbortController(), net = createFakeNet({ signal: life.signal }), started: Started[] = [];
  const programs = new EmbeddingPrograms(life.signal, [home]);
  const processes = createFakeProcesses({
    signal: life.signal,
    open: (command, signal): ProcessHandle => {
      const ended = Promise.withResolvers<number>(), record: Started = { port: 0, key: "", file: "", args: [], batches: [], ended: false };
      started.push(record);
      let server: http.Server | undefined;
      const over = () => { record.ended = true; server?.closeAllConnections(); server?.close(); ended.resolve(0); };
      signal.addEventListener("abort", over, { once: true });
      void (async () => {
        const start = await entry(command, vault, "open", undefined, programs);
        const at = (name: string) => start.args[start.args.indexOf(name) + 1]!;
        Object.assign(record, { port: Number(at("--port")), key: at("--api-key"), file: at("-m"), args: start.args });
        if (dies) { record.ended = true; ended.resolve(1); return; }
        server = http.createServer((request, response) => {
          const keyed = request.headers.authorization === `Bearer ${record.key}`;
          if (request.url === "/props") { response.writeHead(keyed || open ? 200 : 401, { "content-type": "application/json" }).end("{}"); return; }
          if (!keyed) { response.writeHead(401).end(); return; }
          if (request.url === "/health") { if (!silent) response.writeHead(200, { "content-type": "application/json" }).end('{"status":"ok"}'); return; }
          if (fails) { response.writeHead(500).end("{}"); return; }
          let body = "";
          request.on("data", chunk => { body += chunk; });
          request.on("end", () => {
            const { input, encoding_format: format } = JSON.parse(body), first = record.batches.length * 4;
            record.batches.push({ input, format });
            response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: input.map((_: string, index: number) => ({ index, embedding: vector(first + index) })) }));
          });
        });
        await new Promise<void>(resolve => server!.listen(record.port, "127.0.0.1", resolve));
        if (signal.aborted) over();
      })().catch(error => ended.reject(error));
      return { async write() {}, ended: ended.promise, out: (async function* () {})() };
    },
  });
  t.after(async () => {
    life.abort();
    net.dispose();
    await processes.dispose();
    if (old === undefined) delete process.env.HOME; else process.env.HOME = old;
    await rm(home, { recursive: true, force: true });
  });
  const use = (pressed = false) => desktopEmbeddings(vault, processes.service, net, programs).for({
    module: "model", by: { person: "me" }, signal: life.signal, pressed, operation: "model.manage-local", takePress: () => true,
  });
  return { dir, home, life, processes, programs, started, use, vault };
}

/** On the test's clock: lets what waits for a moment go by until the work is done. */
async function settle<T>(t: TestContext, work: Promise<T>) {
  let done = false;
  void work.then(() => { done = true; }, () => { done = true; });
  for (let turn = 0; turn < 200 && !done; turn++) { t.mock.timers.tick(200); await new Promise(setImmediate); }
  return work;
}

test("one llama-server on a free port with a key of its own serves every batch, and ends when idle, when the model is removed and when Orbit unloads", desktop, async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const armed = new Set<unknown>(), cleared = new Set<unknown>(), set = globalThis.setTimeout, clear = globalThis.clearTimeout;
  Object.defineProperties(globalThis, {
    setTimeout: { value: (...args: Parameters<typeof setTimeout>) => { const timer = set(...args); armed.add(timer); return timer; }, configurable: true, writable: true },
    clearTimeout: { value: (...args: Parameters<typeof clearTimeout>) => { cleared.add(args[0]); return clear(...args); }, configurable: true, writable: true },
  });
  t.after(() => { globalThis.setTimeout = set; globalThis.clearTimeout = clear; });
  const { dir, processes, started, use } = await computer(t), asking = { signal: new AbortController().signal, leaves: () => true };
  const here = use();
  equal((await here.inspect()).supported, true);
  const first = await settle(t, here.embed(sha, ["one", "two", "three", "four", "five"], asking));
  equal(first.length, 5);
  deepEqual([...first[0]!.slice(0, 3)], [0.001, 0.002, 0.003]);
  deepEqual([...first[4]!.slice(0, 3)], [0.005, 0.01, 0.015]);
  await settle(t, here.embed(sha, ["six", "seven"], asking));
  equal(started.length, 1);
  deepEqual(started[0]!.batches.map(({ input }) => input), [["one", "two", "three", "four"], ["five"], ["six", "seven"]]);
  ok(started[0]!.batches.every(({ format }) => format === "float"));
  equal(started[0]!.file, join(dir, sha + ".gguf"));
  match(started[0]!.key, /^[0-9a-f]{64}$/);
  deepEqual(started[0]!.args, ["--offline", "-m", started[0]!.file, "--host", "127.0.0.1", "--port", String(started[0]!.port), "--api-key", started[0]!.key, "--embeddings", "-c", "8192", "-b", "8192", "-ub", "8192"]);

  t.mock.timers.tick(3 * 60_000 - 1);
  await new Promise(setImmediate);
  equal(started[0]!.ended, false);
  t.mock.timers.tick(1);
  await new Promise(setImmediate);
  equal(started[0]!.ended, true);
  await settle(t, here.embed(sha, ["eight"], asking));
  equal(started.length, 2);

  const other = use(true);
  await settle(t, other.embed(sha, ["nine"], asking));
  equal(started.length, 3);
  ok(started[2]!.port !== started[1]!.port && started[2]!.key !== started[1]!.key);
  deepEqual([started[1]!.ended, started[2]!.ended], [false, false]);
  await other.remove(sha);
  deepEqual([started[1]!.ended, started[2]!.ended], [false, true]);
  deepEqual((await readdir(dir)).filter(name => name.endsWith(".gguf")), []);

  await processes.dispose();
  equal(started[1]!.ended, true);
  ok(armed.size > 0 && [...armed].every(timer => cleared.has(timer)), "no timer of an ended server is left");
  const error = await here.embed(sha, ["ten"], asking).then(() => undefined, (error: Refusal) => error);
  equal(error?.code, "local-unavailable");
  match(error!.says.en, /Search by words still works/);
});

test("a server that dies leaves search by words with one line that says so, and the next ask starts a new one", desktop, async t => {
  const { started, use } = await computer(t, { dies: true }), asking = { signal: new AbortController().signal, leaves: () => true };
  const here = use();
  const error = await here.embed(sha, ["one"], asking).then(() => undefined, (error: Refusal) => error);
  equal(error?.code, "local-unavailable");
  match(error!.says.en, /Search by words still works/);
  match(error!.says.zh, /仍然可以按文字查找/);
  equal(started.length, 1);
  await rejects(here.embed(sha, ["two"], asking), { code: "local-unavailable" });
  equal(started.length, 2);
});

test("a server that takes no key is refused before anything is sent, and one that fails an answer is ended", desktop, async t => {
  const asking = { signal: new AbortController().signal, leaves: () => true };
  const open = await computer(t, { open: true }), here = open.use();
  const error = await here.embed(sha, ["one"], asking).then(() => undefined, (error: Refusal) => error);
  equal(error?.code, "local-unavailable");
  deepEqual([open.started[0]!.batches, open.started[0]!.ended], [[], true]);
  const fails = await computer(t, { fails: true }), other = fails.use();
  await rejects(other.embed(sha, ["one"], asking), { code: "local-unavailable" });
  equal(fails.started[0]!.ended, true);
  await rejects(other.embed(sha, ["two"], asking), { code: "local-unavailable" });
  equal(fails.started.length, 2);
});

test("a search stopped while the server is starting does not hold up the removal of the model", desktop, async t => {
  const { dir, started, use } = await computer(t, { silent: true }), stop = new AbortController(), here = use(true);
  const pending = here.embed(sha, ["one"], { signal: stop.signal, leaves: () => true });
  let early: unknown;
  void pending.catch(error => { early = error; });
  for (let turn = 0; turn < 2_000 && !started[0]?.port && early === undefined; turn++) await new Promise(setImmediate);
  equal(early, undefined);
  ok(started[0]!.port > 0);
  stop.abort();
  await rejects(pending);
  await here.remove(sha);
  equal(started[0]!.ended, true);
  deepEqual((await readdir(dir)).filter(name => name.endsWith(".gguf")), []);
});

test("the loaded server is only llama-server with exactly the arguments of its own, bound to the loopback", desktop, async t => {
  const { home, programs, vault } = await computer(t);
  const command = programs.serve("weights.gguf", 51234, "k".repeat(64));
  deepEqual(command, { program: "llama-server", files: {}, args: [] });
  const start = await entry(command, vault, "open", undefined, programs);
  equal(start.path, join(home, "llama-server"));
  deepEqual(start.args, ["--offline", "-m", "weights.gguf", "--host", "127.0.0.1", "--port", "51234", "--api-key", "k".repeat(64), "--embeddings", "-c", "8192", "-b", "8192", "-ub", "8192"]);
  await rejects(entry({ ...command, files: { ...command.files } }, vault, "open", undefined, programs), { code: "forbidden" });
  await rejects(entry({ ...command, args: ["--host", "0.0.0.0"] }, vault, "open", undefined, programs), { code: "forbidden" });
  await rejects(entry({ ...command, program: "llama-embedding" }, vault, "open", undefined, programs), { code: "forbidden" });
});

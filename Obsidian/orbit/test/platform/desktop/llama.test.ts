import { deepEqual, equal, match, ok, rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { gzipSync } from "node:zlib";
import type { ProcessHandle } from "../../../src/contracts/services.ts";
import type { Refusal } from "../../../src/kernel/index.ts";
import { desktopEmbeddings, fetchedBuilds } from "../../../src/platform/desktop/local-embeddings.ts";
import type { LlamaBuild } from "../../../src/platform/desktop/llama-builds.ts";
import { EmbeddingPrograms, entry } from "../../../src/platform/desktop/program.ts";
import { bytes, tar } from "../../kit/archive.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { createFakeProcesses } from "../../kit/services/processes.ts";

const desktop = { tags: ["model.search-models"], skip: process.platform === "win32" };
const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const weights = "synthetic local weights", sha = digest(weights);
const vector = (seed: number) => Array.from({ length: 768 }, (_, at) => (seed + 1) * (at + 1) / 1000);
const archive = gzipSync(tar([
  { name: "llama-b13805/llama-server", data: new Uint8Array([127, 69, 76, 70]), mode: 0o755 },
  { name: "llama-b13805/libllama.so.1", data: bytes("library") }, { name: "llama-b13805/libllama.so", link: "libllama.so.1" },
  { name: "llama-b13805/LICENSE", data: bytes("MIT") }, { name: "llama-b13805/llama-cli", data: bytes("another program") },
]));
const build: LlamaBuild = { url: "https://github.com/ggml-org/llama.cpp/releases/download/b13805/llama-b13805-bin-linux-x64.tar.gz", bytes: archive.length, sha256: digest(archive), kept: 40 };

interface Started {
  path: string;
  port: number;
  key: string;
  file: string;
  args: readonly string[];
  readonly batches: { readonly input: readonly string[]; readonly format: string }[];
  requests: number;
  ended: boolean;
}

/** A computer with llama-server beside the vault and the model in its cache. The program that starts is a real server on the port and with the key it was given. */
async function computer(t: TestContext, { dies = false, open = false, fails = false, silent = false, installed = true, build = undefined as LlamaBuild | undefined, elsewhere = false, listenGate = undefined as Promise<void> | undefined, neverListen = false, listeningLine = (port: number) => `0.00.035.064 I srv  server_on_li: listening on http://localhost:${port}\n` } = {}) {
  const home = await realpath(await mkdtemp(join(tmpdir(), "orbit-llama-"))), old = process.env.HOME;
  process.env.HOME = home;
  const vault = join(home, "vault"), dir = join(home, ".cache", "orbit", "embeddinggemma-2", digest(vault));
  await mkdir(vault);
  await mkdir(dir, { recursive: true });
  if (installed) {
    await writeFile(join(dir, sha + ".gguf"), weights);
    await writeFile(join(home, "llama-server"), Buffer.from([127, 69, 76, 70]), { mode: 0o700 });
  }
  const life = new AbortController(), started: Started[] = [], healthKeys: (string | undefined)[] = [];
  const net = createFakeNet({
    signal: life.signal,
    handler: async ({ url }) => {
      if (url.includes("/api/models/")) return { status: 200, headers: {}, body: bytes(JSON.stringify({ sha: "1".repeat(40), cardData: { license: "apache-2.0" }, siblings: [{ rfilename: "embeddinggemma-2-Q8_0.gguf", lfs: { sha256: sha, size: weights.length } }] })) };
      if (url.startsWith("https://huggingface.co/")) return { status: 200, headers: { "content-range": `bytes 0-${weights.length - 1}/${weights.length}` }, body: bytes(weights) };
      if (url.startsWith("https://github.com/")) return { status: 302, headers: { location: elsewhere ? "https://evil.example/asset" : "https://release-assets.githubusercontent.com/asset" }, body: new Uint8Array() };
      if (url === "https://release-assets.githubusercontent.com/asset") return { status: 200, headers: {}, body: archive };
      return { status: 404, headers: {}, body: bytes("not here") };
    },
  });
  const programs = new EmbeddingPrograms(life.signal, [home], () => fetchedBuilds(vault, build));
  const processes = createFakeProcesses({
    signal: life.signal,
    open: (command, signal): ProcessHandle => {
      const ended = Promise.withResolvers<number>(), record: Started = { path: "", port: 0, key: "", file: "", args: [], batches: [], requests: 0, ended: false };
      started.push(record);
      let server: http.Server | undefined, line: string | undefined, closed = false, wake: (() => void) | undefined;
      const note = () => { const run = wake; wake = undefined; run?.(); };
      const stopStream = () => { closed = true; note(); };
      const errStream: AsyncIterable<Uint8Array> = {
        async *[Symbol.asyncIterator]() {
          for (;;) {
            if (line !== undefined) { yield new TextEncoder().encode(line); return; }
            if (closed) return;
            await new Promise<void>(resolve => { wake = resolve; });
          }
        },
      };
      const over = () => { record.ended = true; stopStream(); server?.closeAllConnections(); server?.close(); ended.resolve(0); };
      signal.addEventListener("abort", over, { once: true });
      void (async () => {
        const start = await entry(command, vault, "open", undefined, programs);
        const at = (name: string) => start.args[start.args.indexOf(name) + 1]!;
        Object.assign(record, { path: start.path, key: start.env.LLAMA_API_KEY ?? "", file: at("-m"), args: start.args });
        if (dies) { record.ended = true; stopStream(); ended.resolve(1); return; }
        server = http.createServer((request, response) => {
          record.requests++;
          const keyed = request.headers.authorization === `Bearer ${record.key}`;
          if (request.url === "/health") { healthKeys.push(request.headers.authorization as string | undefined); if (silent) response.writeHead(503).end("{}"); else response.writeHead(200, { "content-type": "application/json" }).end('{"status":"ok"}'); return; }
          if (request.url === "/props") { response.writeHead(keyed || open ? 200 : 401, { "content-type": "application/json" }).end("{}"); return; }
          if (!keyed) { response.writeHead(401).end(); return; }
          if (fails) { response.writeHead(500).end("{}"); return; }
          let body = "";
          request.on("data", chunk => { body += chunk; });
          request.on("end", () => {
            const { input, encoding_format: format } = JSON.parse(body), first = record.batches.length * 4;
            record.batches.push({ input, format });
            response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: input.map((_: string, index: number) => ({ index, embedding: vector(first + index) })) }));
          });
        });
        await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
        const port = (server!.address() as AddressInfo).port;
        record.port = port;
        if (listenGate) await listenGate;
        if (signal.aborted) return over();
        if (!neverListen) {
          line = listeningLine(port);
          note();
        }
      })().catch(error => { stopStream(); ended.reject(error); });
      return { async write() {}, ended: ended.promise, out: (async function* () {})(), errStream };
    },
  });
  t.after(async () => {
    life.abort();
    net.dispose();
    await processes.dispose();
    if (old === undefined) delete process.env.HOME; else process.env.HOME = old;
    await rm(home, { recursive: true, force: true });
  });
  const use = (pressed = false) => desktopEmbeddings(vault, processes.service, net, programs, build, { revision: "1".repeat(40), file: "embeddinggemma-2-Q8_0.gguf", bytes: weights.length, sha256: sha, licence: "apache-2.0" }).for({
    module: "model", by: { person: "me" }, signal: life.signal, pressed, operation: "model.manage-local", takePress: () => true,
  });
  return { dir, healthKeys, home, life, net, processes, programs, started, use, vault };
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
  deepEqual(started[0]!.args, ["--offline", "-m", started[0]!.file, "--host", "127.0.0.1", "--port", "0", "--embeddings", "-c", "8192", "-b", "8192", "-ub", "8192"]);
  ok(!started[0]!.args.some(word => word.includes(started[0]!.key)));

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

test("with no llama.cpp on the computer the official build is fetched with the model after the same press, checked, kept outside the vault and used", desktop, async t => {
  const { dir, started, use } = await computer(t, { installed: false, build }), here = use(true), asking = { signal: new AbortController().signal, leaves: () => true };
  equal((await here.inspect()).supported, true);
  const offer = await here.review();
  deepEqual(offer.program, { name: "llama.cpp b13805", licence: "MIT", url: build.url, bytes: build.bytes });
  ok(offer.reserve > 512 * 1024 * 1024 + build.bytes);
  const seen: number[] = [];
  for await (const received of here.install(offer.ticket)) seen.push(received);
  deepEqual(seen.at(-1), offer.bytes + build.bytes);
  deepEqual((await readdir(join(dir, "llama.cpp"))).sort(), [build.sha256]);
  deepEqual((await readdir(join(dir, "llama.cpp", build.sha256))).sort(), [".orbit-checked", "LICENSE", "libllama.so", "libllama.so.1", "llama-server"]);
  equal((await here.inspect()).sha, sha);
  await here.embed(sha, ["one"], asking);
  equal(started.length, 2);
  equal(started[1]!.path, join(dir, "llama.cpp", build.sha256, "llama-server"));
  deepEqual(started[1]!.batches.map(({ input }) => input), [["one"]]);
  await here.remove(sha);
  deepEqual([started[1]!.ended, await readdir(dir), await readdir(join(dir, "llama.cpp")).catch(() => [])], [true, [], []]);
});

test("only the pinned build folder in the cache is a llama.cpp that Orbit will start", desktop, async t => {
  const { dir, vault } = await computer(t), builds = join(dir, "llama.cpp"), other = "a".repeat(64);
  await mkdir(join(builds, build.sha256), { recursive: true });
  await writeFile(join(builds, build.sha256, ".orbit-checked"), build.sha256);
  await mkdir(join(builds, other), { recursive: true });
  await writeFile(join(builds, other, "llama-server"), Buffer.from([127, 69, 76, 70]), { mode: 0o700 });
  deepEqual(await fetchedBuilds(vault, build), [join(builds, build.sha256)]);
});

test("a program fetched with the model is removed again when the trial run fails", desktop, async t => {
  const { dir, use } = await computer(t, { installed: false, build, dies: true }), here = use(true);
  const work = here.install((await here.review()).ticket);
  equal((await work.next()).value, weights.length);
  equal((await work.next()).value, weights.length + build.bytes);
  await rejects(work.next(), { code: "broken" });
  deepEqual([await readdir(dir), (await here.inspect()).sha], [[], ""]);
});

test("a system without an official build reports the local model unsupported and downloads nothing", desktop, async t => {
  const { net, started, use } = await computer(t, { installed: false, build: undefined });
  const here = use(true);
  deepEqual([(await here.inspect()).supported, await here.review().then(() => "ok", (error: Refusal) => error.code)], [false, "changed"]);
  deepEqual([net.requests.length, started.length], [0, 0]);
});

test("a wrong SHA-256 of the program refuses it and leaves nothing behind", desktop, async t => {
  const { dir, use } = await computer(t, { installed: false, build: { ...build, sha256: "0".repeat(64) } }), here = use(true);
  const work = here.install((await here.review()).ticket);
  equal((await work.next()).value, weights.length);
  await rejects(work.next(), { code: "checksum" });
  deepEqual([await readdir(dir), (await here.inspect()).sha], [[], ""]);
});

test("a redirect of the program to another address is refused and leaves nothing behind", desktop, async t => {
  const { dir, use } = await computer(t, { installed: false, build, elsewhere: true }), here = use(true);
  const work = here.install((await here.review()).ticket);
  await work.next();
  await rejects(work.next(), { code: "local-unavailable" });
  deepEqual([await readdir(dir), (await here.inspect()).sha], [[], ""]);
});

test("the key is sent to nobody before the child names its port in its own output, and no port is guessed before", desktop, async t => {
  const gate = Promise.withResolvers<void>(), { started, use } = await computer(t, { listenGate: gate.promise }), here = use();
  const asking = { signal: new AbortController().signal, leaves: () => true };
  const work = here.embed(sha, ["one"], asking);
  let done = false;
  void work.then(() => { done = true; }, () => { done = true; });
  await new Promise<void>(resolve => {
    const check = () => started[0]?.port ? resolve() : setTimeout(check, 2);
    check();
  });
  await new Promise(setImmediate);
  ok(started[0]!.port > 0);
  deepEqual([started[0]!.requests, done], [0, false]);
  gate.resolve();
  equal((await work).length, 1);
  ok(started[0]!.requests > 0);
});

test("/health is asked without the key and a child that never prints the b13805 localhost line is stopped at the startup timeout", desktop, async t => {
  const first = await computer(t), here = first.use(), asking = { signal: new AbortController().signal, leaves: () => true };
  await here.embed(sha, ["one"], asking);
  ok(first.healthKeys.length > 0);
  ok(first.healthKeys.every(key => key === undefined), "no Authorization header on /health");

  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { started, use } = await computer(t, { neverListen: true }), stuck = use();
  const work = stuck.embed(sha, ["one"], asking);
  void work.catch(() => undefined);
  let failed = false;
  void work.catch(() => { failed = true; });
  for (let turn = 0; turn < 400 && !failed; turn++) { t.mock.timers.tick(1000); await new Promise(setImmediate); }
  ok(failed, "startup gave up instead of hanging forever");
  for (let turn = 0; turn < 20 && !started[0]?.ended; turn++) { t.mock.timers.tick(1000); await new Promise(setImmediate); }
  equal(started[0]!.ended, true);
});

test("an unverified pre-existing build folder is never listed as fetched nor kept over the verified download", desktop, async t => {
  const { dir, vault, use } = await computer(t, { installed: false, build }), here = use(true), builds = join(dir, "llama.cpp", build.sha256);
  await mkdir(builds, { recursive: true });
  await writeFile(join(builds, "llama-server"), "PREEXISTING_UNVERIFIED_PROGRAM", { mode: 0o755 });
  deepEqual(await fetchedBuilds(vault, build), []);
  const work = here.install((await here.review()).ticket);
  for (let step = await work.next(); !step.done; step = await work.next()) void step.value;
  equal(Buffer.compare(await readFile(join(builds, "llama-server")), Buffer.from([127, 69, 76, 70])), 0);
  equal((await readdir(builds)).includes("PREEXISTING"), false);
});

for (const [label, listeningLine] of [
  ["the older main line with words around it", (port: number) => `main: server is listening on http://127.0.0.1:${port} - starting the main loop\n`],
  ["words after the b13805 port", (port: number) => `srv  server_on_li: listening on http://localhost:${port} (ready)\n`],
] as const) test(`a server line with ${label} gives its port`, desktop, async t => {
  const { use } = await computer(t, { listeningLine }), here = use(), asking = { signal: new AbortController().signal, leaves: () => true };
  equal((await here.embed(sha, ["one"], asking)).length, 1);
});

test("the loaded server is only llama-server with exactly the arguments of its own, bound to the loopback, its key only in the environment", desktop, async t => {
  const { home, programs, vault } = await computer(t);
  const command = programs.serve("weights.gguf", 0, "k".repeat(64));
  deepEqual(command, { program: "llama-server", files: {}, args: [] });
  const start = await entry(command, vault, "open", undefined, programs);
  equal(start.path, join(home, "llama-server"));
  equal(start.env.LLAMA_API_KEY, "k".repeat(64));
  ok(!start.args.some(word => word.includes("k".repeat(64))));
  deepEqual(start.args, ["--offline", "-m", "weights.gguf", "--host", "127.0.0.1", "--port", "0", "--embeddings", "-c", "8192", "-b", "8192", "-ub", "8192"]);
  await rejects(entry({ ...command, files: { ...command.files } }, vault, "open", undefined, programs), { code: "forbidden" });
  await rejects(entry({ ...command, args: ["--host", "0.0.0.0"] }, vault, "open", undefined, programs), { code: "forbidden" });
  await rejects(entry({ ...command, program: "llama-embedding" }, vault, "open", undefined, programs), { code: "forbidden" });
});

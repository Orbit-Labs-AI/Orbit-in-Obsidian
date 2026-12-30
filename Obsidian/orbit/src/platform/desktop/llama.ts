import { randomBytes } from "node:crypto";
import http from "node:http";
import type { ProcessHandle, Processes } from "../../contracts/services.ts";
import { Refusal } from "../../kernel/index.ts";
import type { GemmaRuntime } from "./gemma.ts";
import type { LlamaBuild } from "./llama-builds.ts";
import { embeddingProgram, serverProgram, type EmbeddingPrograms } from "./program.ts";

/** How long the model stays loaded without being asked, how often its readiness is asked for, and for how long. */
const IDLE = 3 * 60_000, EVERY = 200, ATTEMPTS = 300, WIDTH = 768, MOST = 512_000, STARTUP = 60_000;

const unavailable = () => new Refusal("unavailable", { en: "llama.cpp could not run the model on this computer.", zh: "llama.cpp 无法在这台电脑上运行这个模型。" });
const changed = () => new Refusal("changed", { en: "The source or model changed.", zh: "来源或模型已变。" });

/** What llama.cpp answers for a batch of texts: one vector for each of them, in their order. */
export function embeddings(raw: string, count: number) {
  const fail = () => new Refusal("broken", { en: "llama.cpp did not return usable vectors.", zh: "llama.cpp 没有返回可用的向量。" });
  let data;
  try { data = JSON.parse(raw)?.data; } catch { throw fail(); }
  if (!Array.isArray(data) || data.length !== count) throw fail();
  return data.map((item, at): number[] => {
    const values = item?.embedding;
    if (item?.index !== at || !Array.isArray(values) || values.length !== WIDTH || !values.every(Number.isFinite) || !values.some(Boolean)) throw fail();
    return values;
  });
}

const LISTENING = /^(?:\S+ I )?srv {2}server_on_li: listening on http:\/\/(?:127\.0\.0\.1|localhost):(\d+)$/;

/** The port the child itself names on its standard error after binding, and nothing before that line. */
function listening(child: ProcessHandle, signal: AbortSignal): Promise<number> {
  const stream = child.errStream;
  if (!stream) return Promise.reject(unavailable());
  const decoder = new TextDecoder();
  let rest = "", settled = false;
  return new Promise<number>((resolve, reject) => {
    const finish = (error: unknown, port?: number) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      if (error) reject(error); else resolve(port!);
    };
    const onAbort = () => finish(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    (async () => {
      try {
        for await (const chunk of stream) {
          rest += decoder.decode(chunk, { stream: true });
          for (;;) {
            const end = rest.indexOf("\n");
            if (end < 0) break;
            const line = rest.slice(0, end).replace(/\r$/, "");
            rest = rest.slice(end + 1);
            const found = LISTENING.exec(line);
            if (found) {
              const port = Number(found[1]);
              if (!Number.isSafeInteger(port) || port <= 0 || port > 65535) return finish(unavailable());
              return finish(undefined, port);
            }
          }
          if (rest.length > 1_000_000) throw unavailable();
        }
        finish(unavailable());
      } catch (error) {
        finish(signal.aborted ? signal.reason : error instanceof Refusal ? error : unavailable());
      }
    })();
  });
}

interface Answer { readonly status: number; readonly text: string }
function call(port: number, path: string, key: string | undefined, body: string | undefined, signal: AbortSignal): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: "127.0.0.1", port, path, method: body === undefined ? "GET" : "POST", agent: false,
      headers: { ...(key === undefined ? {} : { authorization: `Bearer ${key}` }), ...(body === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(body) }) },
    }, response => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => { size += chunk.length; if (size > MOST) request.destroy(unavailable()); else chunks.push(chunk); });
      response.on("end", () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
      response.on("error", reject);
    });
    const stop = () => request.destroy(signal.reason);
    request.on("error", reject);
    signal.addEventListener("abort", stop, { once: true });
    request.once("close", () => signal.removeEventListener("abort", stop));
    request.end(body);
  });
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/** What `work` gives, unless `signal` stops first. */
async function until<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw signal.reason;
  const stop = new AbortController(), onAbort = () => stop.abort(signal.reason);
  const stopped = new Promise<never>((_, reject) => { stop.signal.addEventListener("abort", () => reject(stop.signal.reason), { once: true }); });
  signal.addEventListener("abort", onAbort, { once: true });
  try { return await Promise.race([work, stopped]); }
  finally { signal.removeEventListener("abort", onAbort); }
}

/**
 * Until the server says that the model is loaded, and proves that it is the one that was started: it takes the key of this run
 * and refuses a request without it. `/health` is open without a key, so it does not tell which program answers.
 */
async function up(port: number, key: string, signal: AbortSignal): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    let status = 0;
    try { status = (await call(port, "/health", undefined, undefined, signal)).status; }
    catch (error) { if (signal.aborted || error instanceof Refusal) throw error; }
    if (status === 200) {
      const mine = await call(port, "/props", key, undefined, signal), bare = await call(port, "/props", undefined, undefined, signal);
      if (mine.status !== 200 || (bare.status !== 401 && bare.status !== 403)) throw unavailable();
      return;
    }
    if ((status && status !== 503) || attempt === ATTEMPTS - 1) throw unavailable();
    await pause(EVERY, signal);
  }
}

interface Loaded {
  readonly file: string;
  readonly key: string;
  readonly child: ProcessHandle;
  readonly ready: Promise<number>;
  readonly stop: AbortController;
  idle?: ReturnType<typeof setTimeout>;
}

/**
 * One llama-server for all batches, on a port of its own on the loopback with a key of this run. It ends when nothing has been asked
 * for a few minutes, when the model is removed and when the process service ends; one that dies or fails an answer is ended at once,
 * and the next ask starts a new one.
 */
export function loadedServer(processes: Processes, serve: EmbeddingPrograms["serve"]) {
  let loaded: Loaded | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  const alone = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  };
  const end = async (now: Loaded) => {
    if (loaded === now) loaded = undefined;
    clearTimeout(now.idle);
    now.stop.abort();
    await now.child.ended.catch(() => undefined);
  };
  const keep = (now: Loaded) => {
    if (loaded !== now) return;
    clearTimeout(now.idle);
    const timer = setTimeout(() => { void alone(async () => { if (now.idle === timer) await end(now); }); }, IDLE);
    timer.unref?.();
    now.idle = timer;
  };
  const start = async (file: string): Promise<Loaded> => {
    const key = randomBytes(32).toString("hex"), stop = new AbortController();
    const child = processes.open(serve(file, 0, key), stop.signal);
    const gone = child.ended.then(() => { throw unavailable(); }, () => { throw unavailable(); });
    const timer = setTimeout(() => stop.abort(unavailable()), STARTUP);
    timer.unref?.();
    const ready = Promise.race([listening(child, stop.signal).then(port => up(port, key, stop.signal).then(() => port)), gone]).finally(() => clearTimeout(timer));
    void ready.catch(() => { stop.abort(unavailable()); });
    void (async () => { for await (const chunk of child.out) void chunk; })().catch(() => undefined);
    const now: Loaded = { file, key, child, ready, stop };
    const over = () => { clearTimeout(now.idle); now.stop.abort(); if (loaded === now) loaded = undefined; };
    void child.ended.then(over, over);
    return now;
  };
  return {
    async ask(file: string, texts: readonly string[], asking: { readonly signal: AbortSignal; readonly leaves: () => boolean }) {
      asking.signal.throwIfAborted();
      const now = await alone(async () => {
        if (loaded && loaded.file !== file) await end(loaded);
        return loaded ??= await start(file);
      });
      try {
        const port = await until(now.ready, asking.signal);
        if (asking.signal.aborted || !asking.leaves()) throw changed();
        const { status, text } = await call(port, "/v1/embeddings", now.key, JSON.stringify({ input: texts, encoding_format: "float" }), asking.signal);
        if (status !== 200) throw unavailable();
        return embeddings(text, texts.length);
      } catch (error) {
        if (!asking.signal.aborted && !(error instanceof Refusal && error.code === "changed")) await end(now);
        throw error;
      } finally { keep(now); }
    },
    release: () => {
      loaded?.stop.abort();
      return alone(async () => { if (loaded) await end(loaded); });
    },
  };
}

/** What runs the model here: the loaded server where there is one, otherwise a process of llama-embedding for each batch. */
export function llamaRuntime(vault: string, processes: Processes, programs: EmbeddingPrograms, build?: LlamaBuild): GemmaRuntime {
  const server = loadedServer(processes, programs.serve);
  /** llama-server before llama-embedding, where a program already on the computer comes before a fetched build. */
  const present = async () => !!(await serverProgram(vault, await programs.folders()) ?? await embeddingProgram(vault, await programs.folders()));
  const serverHere = async () => !!(await serverProgram(vault, await programs.folders()));
  return {
    available: async () => (await present()) || !!build,
    installed: present,
    async run(file, texts, asking) {
      if (await serverHere()) return server.ask(file, texts, asking);
      if (asking.signal.aborted || !asking.leaves()) throw changed();
      const child = processes.open(programs.command(file, texts, asking.leaves), asking.signal);
      const read = async () => {
        const decoder = new TextDecoder();
        let out = "";
        for await (const chunk of child.out) {
          out += decoder.decode(chunk, { stream: true });
          if (out.length > MOST) throw unavailable();
        }
        return out + decoder.decode();
      };
      const [code, output] = await Promise.all([child.ended, read()]);
      if (code !== 0) throw unavailable();
      return embeddings(output, texts.length);
    },
    release: () => server.release(),
  };
}

import { randomBytes } from "node:crypto";
import http from "node:http";
import { createServer, type AddressInfo } from "node:net";
import type { ProcessHandle, Processes } from "../../contracts/services.ts";
import { Refusal } from "../../kernel/index.ts";
import type { GemmaRuntime } from "./gemma.ts";
import { embeddingProgram, serverProgram, type EmbeddingPrograms } from "./program.ts";

/** How long the model stays loaded without being asked, how often its readiness is asked for, and for how long. */
const IDLE = 3 * 60_000, EVERY = 200, ATTEMPTS = 300, WIDTH = 768, MOST = 512_000;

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

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => { const { port } = probe.address() as AddressInfo; probe.close(() => resolve(port)); });
  });
}

interface Answer { readonly status: number; readonly text: string }
function call(port: number, path: string, key: string, body: string | undefined, signal: AbortSignal): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: "127.0.0.1", port, path, method: body === undefined ? "GET" : "POST", agent: false,
      headers: { authorization: `Bearer ${key}`, ...(body === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(body) }) },
    }, response => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => { size += chunk.length; if (size > MOST) request.destroy(unavailable()); else chunks.push(chunk); });
      response.on("end", () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
      response.on("error", reject);
    });
    request.on("error", reject);
    signal.addEventListener("abort", () => request.destroy(signal.reason), { once: true });
    request.end(body);
  });
}

/** Until the server says that the model is loaded: it refuses connections or answers 503 while it loads. */
async function up(port: number, key: string, signal: AbortSignal): Promise<void> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    signal.throwIfAborted();
    try {
      const { status } = await call(port, "/health", key, undefined, signal);
      if (status === 200) return;
      if (status !== 503) throw unavailable();
    } catch (error) {
      if (signal.aborted || error instanceof Refusal) throw error;
    }
    await new Promise<void>(resolve => setTimeout(resolve, EVERY));
  }
  throw unavailable();
}

interface Loaded {
  readonly file: string;
  readonly port: number;
  readonly key: string;
  readonly child: ProcessHandle;
  readonly ready: Promise<void>;
  readonly stop: AbortController;
  idle?: ReturnType<typeof setTimeout>;
}

/**
 * One llama-server for all batches, on a port of its own on the loopback with a key of this run. It ends when nothing has been asked
 * for a few minutes, when the model is removed and when the process service ends; a server that dies is started again by the next ask.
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
    now.idle = timer;
  };
  const start = async (file: string): Promise<Loaded> => {
    const port = await freePort(), key = randomBytes(32).toString("hex"), stop = new AbortController();
    const child = processes.open(serve(file, port, key), stop.signal);
    const gone = child.ended.then(() => { throw unavailable(); }, () => { throw unavailable(); });
    const ready = Promise.race([up(port, key, stop.signal), gone]);
    void ready.catch(() => undefined);
    void (async () => { for await (const chunk of child.out) void chunk; })().catch(() => undefined);
    const now: Loaded = { file, port, key, child, ready, stop };
    void child.ended.then(() => { if (loaded === now) loaded = undefined; }, () => { if (loaded === now) loaded = undefined; });
    return now;
  };
  return {
    ask: (file: string, texts: readonly string[], asking: { readonly signal: AbortSignal; readonly leaves: () => boolean }) => alone(async () => {
      asking.signal.throwIfAborted();
      if (loaded && loaded.file !== file) await end(loaded);
      if (!loaded) loaded = await start(file);
      const now = loaded;
      try {
        await now.ready.catch(async error => { await end(now); throw error; });
        if (asking.signal.aborted || !asking.leaves()) throw changed();
        const { status, text } = await call(now.port, "/v1/embeddings", now.key, JSON.stringify({ input: texts, encoding_format: "float" }), asking.signal);
        if (status !== 200) throw unavailable();
        return embeddings(text, texts.length);
      } finally { keep(now); }
    }),
    release: () => alone(async () => { if (loaded) await end(loaded); }),
  };
}

/** What runs the model here: the loaded server where there is one, otherwise a process of llama-embedding for each batch. */
export function llamaRuntime(vault: string, processes: Processes, programs: EmbeddingPrograms): GemmaRuntime {
  const server = loadedServer(processes, programs.serve);
  return {
    available: async () => !!(await serverProgram(vault, programs.directories) ?? await embeddingProgram(vault, programs.directories)),
    async run(file, texts, asking) {
      if (await serverProgram(vault, programs.directories)) return server.ask(file, texts, asking);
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

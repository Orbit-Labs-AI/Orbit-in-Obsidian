import { createHash, randomUUID } from "node:crypto";
import { localEmbeddings, type LocalEmbeddings, type LocalInventory, type LocalOffer, type NetAnswer } from "../../contracts/services.ts";
import { Refusal, type ServiceCall } from "../../kernel/index.ts";
import type { NetController } from "../services/net.ts";
import { llamaBuild, type LlamaBuild } from "./llama-builds.ts";

const repo = "ggml-org/embeddinggemma-2-GGUF";
const host = "https://huggingface.co/";
export interface GemmaWeights { readonly revision: string; readonly file: string; readonly bytes: number; readonly sha256: string; readonly licence: string }
export const gemmaWeights: GemmaWeights = {
  revision: "6ea3e3a309d12a4779cfda98b8c19800d2d5da71", file: "embeddinggemma-2-Q8_0.gguf",
  bytes: 309855456, sha256: "2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135", licence: "apache-2.0",
};
const reserve = 512 * 1024 * 1024;
const changed = () => new Refusal("changed", { en: "The model or permission changed. Check the details again.", zh: "模型或许可已变，请重新查看详情。" });
const broken = () => new Refusal("broken", { en: "Could not verify the model file or run it on this computer. Search by words still works.", zh: "无法验证模型文件或在这台电脑上运行。仍然可以按文字查找。" });
const missingFile = () => new Refusal("local-unavailable", {
  en: "The local model file is missing or damaged. Check model storage in settings. Search by words still works.",
  zh: "本地模型文件缺失或已损坏。请在设置中检查模型存储。仍然可以按文字查找。",
});
const failedRuntime = () => new Refusal("local-unavailable", {
  en: "The local model could not run. Check llama.cpp on this computer. Search by words still works.",
  zh: "本地模型无法运行。请检查这台电脑上的 llama.cpp。仍然可以按文字查找。",
});
const space = () => new Refusal("disk", { en: "There isn't enough free space for the model and its safety margin.", zh: "可用空间不足以容纳模型并留出安全余量。" });
const checksum = () => new Refusal("checksum", { en: "The SHA-256 check failed. Orbit cannot use this file.", zh: "SHA-256 校验失败，无法使用这个文件。" });
const fetchFailed = () => new Refusal("local-unavailable", { en: "The program that runs the model could not be fetched. Search by words still works.", zh: "无法获取运行模型的程序。仍然可以按文字查找。" });
const programFailed = () => new Refusal("local-unavailable", { en: "The program that runs the model could not be unpacked. Search by words still works.", zh: "无法解压运行模型的程序。仍然可以按文字查找。" });

export interface GemmaFiles {
  free(): Promise<number>;
  current(): Promise<{ path: string; sha: string; bytes: number; stamp: string } | undefined>;
  stage(): Promise<{
    path: string;
    append(bytes: Uint8Array): Promise<void>;
    finish(): Promise<void>;
    publish(sha: string): Promise<void>;
    discard(): Promise<void>;
  }>;
  read(path: string): AsyncIterable<Uint8Array>;
  remove(sha: string): Promise<void>;
}

export interface GemmaRuntime {
  /** Whether the model can run here at all: a llama.cpp is on the computer, or one can be fetched. */
  available(): Promise<boolean>;
  /** Whether a llama.cpp is already on this computer, so that nothing has to be fetched for it. */
  installed(): Promise<boolean>;
  run(path: string, texts: readonly string[], asking: { readonly signal: AbortSignal; readonly leaves: () => boolean }): Promise<readonly (readonly number[])[]>;
  /** Ends what holds the model in memory, so that its file can go. */
  release(): Promise<void>;
}

/** What runs the model when the computer has none: the build to fetch, how its bytes come in, and where its files are kept. */
export interface GemmaProgram {
  readonly build: LlamaBuild | undefined;
  fetch(url: string, most: number, signal: AbortSignal): Promise<Uint8Array>;
  install(archive: Uint8Array, sha: string): Promise<void>;
  remove(): Promise<void>;
}

interface Offer extends LocalOffer { readonly sha: string; readonly url: string; readonly build?: LlamaBuild }

async function manifest(response: NetAnswer, weights: GemmaWeights) {
  const decoder = new TextDecoder();
  let json = "";
  for await (const part of response.out) json += decoder.decode(part, { stream: true });
  if (response.status !== 200) throw broken();
  let data: {
    sha?: string; cardData?: { license?: string };
    siblings?: { rfilename: string; lfs?: { sha256: string; size: number } }[];
  };
  try { data = JSON.parse(json + decoder.decode()); } catch { throw broken(); }
  if (!Array.isArray(data?.siblings)) throw broken();
  const file = data.siblings.find(one => one?.rfilename === weights.file);
  if (data.cardData?.license !== weights.licence || data.sha !== weights.revision || !file?.lfs
    || file.lfs.sha256 !== weights.sha256 || file.lfs.size !== weights.bytes) throw broken();
  return { sha: weights.sha256, bytes: weights.bytes, url: `${host}${repo}/resolve/${weights.revision}/${weights.file}` };
}

async function verify(files: GemmaFiles, path: string, sha: string, signal: AbortSignal) {
  const hash = createHash("sha256");
  for await (const chunk of files.read(path)) {
    signal.throwIfAborted();
    hash.update(chunk);
  }
  if (hash.digest("hex") !== sha) throw checksum();
}

/** Brings the program that runs the model: its bytes, their SHA-256, then the files of the build. */
async function bring(program: GemmaProgram | undefined, build: LlamaBuild, signal: AbortSignal): Promise<number> {
  if (!program) throw programFailed();
  let bytes: Uint8Array;
  try { bytes = await program.fetch(build.url, build.bytes, signal); }
  catch (error) { signal.throwIfAborted(); if (error instanceof Refusal) throw error; throw fetchFailed(); }
  signal.throwIfAborted();
  if (bytes.length !== build.bytes || createHash("sha256").update(bytes).digest("hex") !== build.sha256) throw checksum();
  try { await program.install(bytes, build.sha256); }
  catch (error) { signal.throwIfAborted(); if (error instanceof Refusal) throw error; throw programFailed(); }
  return bytes.length;
}

export function gemma(files: GemmaFiles, runtime: GemmaRuntime, download: NetController["downloadModel"], program?: GemmaProgram, weights: GemmaWeights = gemmaWeights) {
  let offer: Offer | undefined, verified: string | undefined;
  let working: { signal: AbortSignal; done: Promise<void> } | undefined;
  let installed = new AbortController();
  const begin = (signal: AbortSignal) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    working = { signal, done: promise };
    return () => { working = undefined; resolve(); };
  };
  const inspect = async (): Promise<LocalInventory> => {
    if (working?.signal.aborted) await working.done;
    try {
      const [file, free] = await Promise.all([files.current(), files.free()]);
      const supported = await runtime.available();
      return { supported, free, sha: file?.sha ?? "", bytes: file?.bytes ?? 0 };
    } catch (error) {
      if (!(error instanceof Refusal && error.code === "unavailable") && !(error as NodeJS.ErrnoException)?.syscall) throw error;
      return { supported: false, storageBlocked: true, free: 0, sha: "", bytes: 0 };
    }
  };
  return { for(who: ServiceCall): LocalEmbeddings {
    if (who.module !== "model") throw changed();
    const { signal } = who;
    const consent = () => {
      if (working || signal.aborted || who.by.agent || !who.pressed || who.operation !== "model.manage-local" || !who.takePress()) throw changed();
    };
    return {
      inspect,
      async review() {
        if (working?.signal.aborted) await working.done;
        consent();
        offer = undefined;
        const { supported, free, sha } = await inspect();
        if (!supported || sha) throw changed();
        const meta = await manifest(await download(`${host}api/models/${repo}?blobs=true`, 0, 512_000, signal), weights);
        signal.throwIfAborted();
        const build = await runtime.installed() ? undefined : program?.build;
        const seen = {
          ticket: randomUUID(), reserve: reserve + (build ? build.bytes + build.kept : 0), free, bytes: meta.bytes,
          ...(build && { program: { ...llamaBuild, url: build.url, bytes: build.bytes } }),
        };
        offer = { ...seen, ...meta, ...(build && { build }) };
        return seen;
      },
      async *install(ticket, stop) {
        if (working?.signal.aborted) await working.done;
        consent();
        const signal = stop ? AbortSignal.any([who.signal, stop]) : who.signal;
        signal.throwIfAborted();
        const item = offer;
        if (!item || item.ticket !== ticket) throw changed();
        const end = begin(signal);
        offer = undefined;
        let brought = false;
        try {
          const { free, supported, sha } = await inspect();
          if (sha || !supported) throw changed();
          if (free < item.bytes + item.reserve) throw space();
          signal.throwIfAborted();
          const stage = await files.stage();
          try {
            let got = 0, reported = 0;
            for (let attempt = 0; attempt < 2 && got < item.bytes; attempt++) {
              signal.throwIfAborted();
              const start = got, answer = await download(item.url, start, item.bytes - start, signal);
              const valid = start === 0 ? answer.status === 200 : answer.status === 206 && answer.headers["content-range"] === `bytes ${start}-${item.bytes - 1}/${item.bytes}`;
              const stream = answer.out[Symbol.asyncIterator]();
              try {
                for (;;) {
                  let next;
                  try { next = await stream.next(); }
                  catch (error) {
                    if (attempt || !got || signal.aborted || !(error instanceof Refusal && error.code === "failed")) throw error;
                    break;
                  }
                  signal.throwIfAborted();
                  if (!valid) throw broken();
                  if (next.done) break;
                  got += next.value.length;
                  if (got > item.bytes) throw broken();
                  await stage.append(next.value);
                  if (got === item.bytes || got - reported >= 1_048_576) {
                    if (await files.free() < item.bytes - got + item.reserve) throw space();
                    yield reported = got;
                  }
                }
              } finally { await stream.return?.(); }
            }
            if (got !== item.bytes) throw broken();
            await stage.finish();
            await verify(files, stage.path, item.sha, signal);
            signal.throwIfAborted();
            if (item.build) { const bytes = await bring(program, item.build, signal); brought = true; yield item.bytes + bytes; }
            let vectors: readonly (readonly number[])[] | undefined;
            try { vectors = await runtime.run(stage.path, ["title: none | text: sea", "title: none | text: forest"], { signal, leaves: () => !signal.aborted }); }
            catch (error) { signal.throwIfAborted(); if (error instanceof Refusal && error.code === "changed") throw error; throw broken(); }
            const [a, b] = vectors;
            if (!a || !b || !a.some((n, i) => n !== b[i])) throw broken();
            signal.throwIfAborted();
            await runtime.release();
            signal.throwIfAborted();
            if (await files.current()) throw changed();
            signal.throwIfAborted();
            await stage.publish(item.sha);
            brought = false;
          } finally {
            try { await runtime.release(); }
            finally {
              try { await stage.discard(); }
              finally { if (brought && program) await program.remove(); }
            }
          }
        } finally { end(); }
      },
      async remove(sha) {
        if (working?.signal.aborted) await working.done;
        consent();
        const end = begin(signal);
        try {
          if (!sha || (await files.current())?.sha !== sha) throw changed();
          signal.throwIfAborted();
          installed.abort();
          installed = new AbortController();
          verified = undefined;
          offer = undefined;
          await runtime.release();
          await files.remove(sha);
          await program?.remove();
        } finally { end(); }
      },
      stop() {
        installed.abort();
        installed = new AbortController();
        void runtime.release();
      },
      async embed(sha, texts, asking) {
        const stop = AbortSignal.any([signal, installed.signal, asking.signal]);
        const current = () => !working && !stop.aborted && asking.leaves();
        if (!current()) throw changed();
        let path: string;
        try {
          const file = await files.current();
          if (!file || file.sha !== sha) throw missingFile();
          if (verified !== file.stamp) {
            await verify(files, file.path, sha, stop);
            verified = file.stamp;
          }
          path = file.path;
        } catch {
          if (!current()) throw changed();
          throw missingFile();
        }
        const rows: (readonly number[])[] = [];
        for (let at = 0; at < texts.length; at += 4) {
          if (!current()) throw changed();
          try { rows.push(...await runtime.run(path, texts.slice(at, at + 4), { signal: stop, leaves: current })); }
          catch (error) {
            if (!current() || error instanceof Refusal && error.code === "changed") throw changed();
            throw failedRuntime();
          }
        }
        if (!current()) throw changed();
        return rows;
      },
    };
  } };
}

export const unsupported = () => new Refusal("unavailable", localEmbeddings.missing);

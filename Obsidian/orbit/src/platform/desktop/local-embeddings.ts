import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, statfs, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import type { Processes } from "../../contracts/services.ts";
import { Refusal } from "../../kernel/index.ts";
import type { NetController } from "../services/net.ts";
import { gemma, unsupported, type GemmaFiles } from "./gemma.ts";
import { embeddingProgram, type EmbeddingPrograms } from "./program.ts";

const partial = /^(?:([1-9]\d{0,9})-)?[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.part$/;

function abandoned(name: string) {
  const match = partial.exec(name);
  if (!match) return false;
  if (!match[1]) return true;
  const owner = Number(match[1]);
  if (owner === process.pid || owner > 0x7fffffff) return false;
  try { process.kill(owner, 0); return false; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return true;
    if ((error as NodeJS.ErrnoException).code === "EPERM") return false;
    throw error;
  }
}

function cache(vault: string): GemmaFiles {
  let swept = false;
  const id = createHash("sha256").update(vault).digest("hex");
  const directory = join(homedir(), ".cache", "orbit", "embeddinggemma-2", id);
  async function check(path: string) {
    const rel = relative(await realpath(vault), await realpath(path));
    if (!(isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep))) throw unsupported();
  }
  async function root(create = false) {
    let path = homedir();
    for (const part of relative(path, directory).split(sep)) {
      await check(path);
      const next = join(path, part);
      if (create) await mkdir(next, { recursive: true, mode: 0o700 });
      const stat = await lstat(next).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return undefined;
      });
      if (!stat) return path;
      if (!stat.isDirectory()) throw unsupported();
      path = next;
    }
    await check(path);
    return path;
  }
  const name = (sha: string) => join(directory, sha + ".gguf");
  return {
    async free() {
      const info = await statfs(await root());
      return info.bavail * info.bsize;
    },
    async current() {
      if (await root() !== directory) return;
      const entries = await readdir(directory, { withFileTypes: true });
      if (!swept) {
        for (const item of entries) if (item.isFile() && abandoned(item.name)) {
          try { await unlink(join(directory, item.name)); }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
        }
        swept = true;
      }
      const file = entries.find(item => /^[0-9a-f]{64}\.gguf$/.test(item.name))?.name;
      if (!file) return;
      const path = join(directory, file), stat = await lstat(path);
      if (!stat.isFile()) throw unsupported();
      return { path, sha: file.slice(0, 64), bytes: stat.size, stamp: [file, stat.ino, stat.ctimeMs, stat.size].join(":") };
    },
    async stage() {
      await root(true);
      const path = join(directory, process.pid + "-" + randomUUID() + ".part"), handle = await open(path, "wx", 0o600);
      let published = false;
      return {
        path,
        append: bytes => handle.writeFile(bytes),
        async finish() { await handle.sync(); await handle.close(); },
        async publish(sha) { await rename(path, name(sha)); published = true; },
        async discard() {
          try { await handle.close(); }
          finally { if (!published) await unlink(path); }
        },
      };
    },
    async *read(path) { for await (const chunk of createReadStream(path)) yield chunk as Uint8Array; },
    remove: sha => unlink(name(sha)),
  };
}

function embeddings(raw: string, count: number) {
  const fail = () => new Refusal("broken", { en: "llama-embedding did not return usable vectors.", zh: "llama-embedding 没有返回可用的向量。" });
  let data;
  try { data = JSON.parse(raw)?.data; } catch { throw fail(); }
  if (!Array.isArray(data) || data.length !== count) throw fail();
  return data.map((item, at): number[] => {
    const values = item?.embedding;
    if (item?.index !== at || !Array.isArray(values) || values.length !== 768 || !values.every(Number.isFinite) || !values.some(Boolean)) throw fail();
    return values;
  });
}

export function desktopEmbeddings(vault: string, processes: Processes, net: NetController, embeddingCommand: EmbeddingPrograms["command"]) {
  return gemma(cache(vault), {
    available: async () => !!await embeddingProgram(vault),
    async run(file, texts, signal, leaves) {
      const child = processes.open(embeddingCommand(file, texts, leaves), signal);
      const read = async () => {
        const decoder = new TextDecoder();
        let out = "";
        for await (const chunk of child.out) {
          out += decoder.decode(chunk, { stream: true });
          if (out.length > 512_000) throw unsupported();
        }
        return out + decoder.decode();
      };
      const [code, output] = await Promise.all([child.ended, read()]);
      if (code !== 0) throw unsupported();
      return embeddings(output, texts.length);
    },
  }, net.downloadModel);
}

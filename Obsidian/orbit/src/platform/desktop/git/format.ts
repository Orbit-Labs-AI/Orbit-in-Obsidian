import { isUtf8 } from "node:buffer";
import { GitError } from "./process.ts";

export function oid(value: string, format?: string) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value) || (format && value.length !== (format === "sha1" ? 40 : 64))) {
    throw new GitError("invalid-input");
  }
  return value;
}

export function pathOf(path: string, local = false) {
  if (path.includes("\0") || path.split("/").some(part => !part || part === "." || part === ".." || /^\.git$/i.test(part))
    || Buffer.from(path).toString() !== path || (local && process.platform === "win32" && /[\\:]/.test(path))) throw new GitError("invalid-input");
  return path;
}

export function decode(bytes: Buffer) {
  if (!isUtf8(bytes)) throw new GitError("unsupported");
  return bytes.toString();
}

export class Frames {
  #chunk: Buffer = Buffer.alloc(0);
  #position = 0;
  #source: AsyncGenerator<Buffer>;

  constructor(source: AsyncGenerator<Buffer>) { this.#source = source; }

  async close() { await this.#source.return(undefined); }

  async #more() {
    if (this.#position < this.#chunk.length) return true;
    const next = await this.#source.next();
    if (next.done) return false;
    this.#chunk = next.value;
    this.#position = 0;
    return true;
  }

  async field(allowTail = false, delimiter = 0) {
    const chunks: Buffer[] = [];
    while (await this.#more()) {
      const zero = this.#chunk.indexOf(delimiter, this.#position);
      const end = zero === -1 ? this.#chunk.length : zero;
      const part = this.#chunk.subarray(this.#position, end);
      this.#position = end + 1;
      if (zero !== -1) return chunks.length ? Buffer.concat([...chunks, part]) : part;
      chunks.push(part);
    }
    if (!chunks.length) return null;
    if (allowTail) return Buffer.concat(chunks);
    throw new GitError("damaged");
  }

  async body(size: number, cap: number) {
    const bytes = Buffer.allocUnsafe(Math.min(size, cap));
    let used = 0;
    while (used < size) {
      if (!await this.#more()) throw new GitError("damaged");
      const count = Math.min(size - used, this.#chunk.length - this.#position);
      if (used < bytes.length) this.#chunk.copy(bytes, used, this.#position, this.#position + count);
      this.#position += count;
      used += count;
    }
    if (!await this.#more() || this.#chunk[this.#position++] !== 0) throw new GitError("damaged");
    return bytes;
  }

  async name() {
    const field = await this.field();
    if (!field) throw new GitError("damaged");
    return pathOf(decode(field));
  }
}

export interface Change {
  path: string;
  oldPath: string;
  status: "A" | "C" | "D" | "M" | "R" | "T";
  oldMode: string;
  mode: string;
  before: string | null;
  after: string | null;
  similarity?: number;
}

export const diffOptions = [
  "--no-abbrev", "-z", "--raw", "--submodule=short", "-B", "-C50%", "-l4000", "--no-ext-diff", "--no-textconv", "--no-color",
];

export async function raw(header: string, frames: Frames): Promise<Change> {
  const match = /^:(\d{6}) (\d{6}) (\w+) (\w+) ([ACDMRT])(\d*)$/.exec(header);
  if (!match) throw new GitError("damaged");
  const [, oldMode, mode, before, after, status] = match;
  const oldPath = await frames.name();
  const path = status === "C" || status === "R" ? await frames.name() : oldPath;
  return {
    oldMode: oldMode!, mode: mode!, status: status as Change["status"], oldPath, path,
    ...(match[6] ? { similarity: Number(match[6]) } : {}),
    before: /^0+$/.test(before!) ? null : oid(before!), after: /^0+$/.test(after!) ? null : oid(after!),
  };
}

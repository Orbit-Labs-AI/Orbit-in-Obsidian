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
  return isUtf8(bytes) ? bytes.toString() : bytes.toString("latin1").replace(/[\x80-\xff]/g, byte => String.fromCharCode(0xdc00 + byte.charCodeAt(0)));
}

export class Frames {
  readonly #bytes: Buffer;
  #pos = 0;

  constructor(bytes: Buffer) { this.#bytes = bytes; }

  field(allowTail = false, delimiter = 0) {
    if (this.#pos >= this.#bytes.length) return null;
    const end = this.#bytes.indexOf(delimiter, this.#pos);
    if (end < 0 && !allowTail) throw new GitError("damaged");
    const value = this.#bytes.subarray(this.#pos, end < 0 ? undefined : end);
    this.#pos += value.length + 1;
    return value;
  }

  body(size: number, cap: number) {
    const start = this.#pos;
    this.#pos += size;
    if (this.#bytes[this.#pos++] !== 0) throw new GitError("damaged");
    return Buffer.from(this.#bytes.subarray(start, start + cap));
  }

  name() {
    const field = this.field();
    if (!field) throw new GitError("damaged");
    return decode(field);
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

export function raw(header: string, frames: Frames): Change {
  const match = /^:(\d{6}) (\d{6}) (\w+) (\w+) ([ACDMRT])(\d*)$/.exec(header);
  if (!match) throw new GitError("damaged");
  const [, oldMode, mode, before, after, status] = match;
  const oldPath = frames.name();
  const path = status === "C" || status === "R" ? frames.name() : oldPath;
  return {
    oldMode: oldMode!, mode: mode!, status: status as Change["status"], oldPath, path,
    ...(match[6] ? { similarity: Number(match[6]) } : {}),
    before: /^0+$/.test(before!) ? null : oid(before!), after: /^0+$/.test(after!) ? null : oid(after!),
  };
}

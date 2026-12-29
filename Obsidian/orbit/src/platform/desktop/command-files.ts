import { createHash, randomBytes } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, rmdir, unlink } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { commandLine, outsideRequest, type CommandReply, type CommandRequest } from "../../contracts/platform.ts";

const decode = new TextDecoder("utf-8", { fatal: true });
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const maxHeader = 64 * 1024, maxReply = 16 * 1024 * 1024;
const prefix = "orbit-call-";
const names = ["request", "claimed", "reply.part", "reply"];

function requireThat(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid private request");
}

function privateEntry(info: Stats, directory: boolean) {
  requireThat(directory ? info.isDirectory() : info.isFile() && info.nlink === 1);
  if (process.platform !== "win32") requireThat(info.uid === process.getuid!() && !(info.mode & 0o077));
}

async function readLimited(path: string, limit: number, staged = true) {
  const before = await lstat(path);
  requireThat(before.isFile() && before.size <= limit);
  if (staged) privateEntry(before, false);
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const current = await file.stat();
    requireThat(current.dev === before.dev && current.ino === before.ino && current.size === before.size);
    if (staged) privateEntry(current, false);
    const data = Buffer.alloc(before.size + 1);
    let n = 0;
    while (n < data.length) {
      const { bytesRead } = await file.read(data, n, data.length - n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    requireThat(n === before.size);
    return data.subarray(0, n);
  } finally { await file.close(); }
}

async function writeNew(path: string, bytes: Uint8Array) {
  const file = await open(path, "wx", 0o600);
  try {
    await file.writeFile(bytes);
    await file.sync();
  } finally { await file.close(); }
}

function parse(bytes: Uint8Array) {
  const request = outsideRequest(JSON.parse(decode.decode(bytes), (_, value: unknown) => {
    requireThat(typeof value !== "number" || Number.isFinite(value));
    return value;
  }));
  requireThat(request);
  return request;
}

async function directory(temp: string, vault: string, ticket: string) {
  requireThat(/^[a-f0-9]{32}\.[a-f0-9]{64}$/.test(ticket));
  const path = join(await realpath(temp), prefix + ticket.slice(0, 32));
  const rel = relative(vault, path);
  requireThat(rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel));
  return path;
}

export async function stage(temp: string, vault: string, input: string, now: () => number) {
  const bytes = await readLimited(input, commandLine.maxBytes, false);
  parse(bytes);
  const id = randomBytes(16).toString("hex");
  const deadline = now() + commandLine.waitMs;
  const header = Buffer.from(JSON.stringify({ id, digest: hash(bytes), deadline, vault }) + "\n");
  requireThat(header.length <= maxHeader);
  const packed = Buffer.concat([header, bytes]);
  const ticket = id + "." + hash(packed), dir = await directory(temp, vault, ticket);
  await mkdir(dir, { mode: 0o700 });
  try {
    await writeNew(join(dir, "request"), packed);
    return ticket;
  } catch (error) {
    await removeFiles(dir);
    throw error;
  }
}

async function removeFiles(dir: string) {
  const entries = await readdir(dir);
  requireThat(entries.every(name => names.includes(name)));
  for (const name of entries) {
    const path = join(dir, name);
    privateEntry(await lstat(path), false);
    await unlink(path);
  }
  await rmdir(dir);
}

export async function openStage(temp: string, vault: string, ticket: string) {
  const dir = await directory(temp, vault, ticket), initial = await lstat(dir);
  privateEntry(initial, true);
  const check = async () => {
    const info = await lstat(dir);
    privateEntry(info, true);
    requireThat(initial.dev === info.dev && initial.ino === info.ino && await realpath(dir) === dir);
  };
  await check();
  const packed = await readLimited(join(dir, "request"), commandLine.maxBytes + maxHeader);
  const newline = packed.indexOf(10);
  requireThat(hash(packed) === ticket.slice(33) && newline > 0 && newline < maxHeader);
  const header = JSON.parse(decode.decode(packed.subarray(0, newline)));
  const bytes = packed.subarray(newline + 1);
  requireThat(header.id === ticket.slice(0, 32) && header.vault === vault && Number.isSafeInteger(header.deadline)
    && bytes.length <= commandLine.maxBytes && hash(bytes) === header.digest);
  const command: CommandRequest = { vault, digest: header.digest, deadline: header.deadline, request: parse(bytes) };
  return {
    command,
    async claim() {
      await check();
      try { await writeNew(join(dir, "claimed"), Buffer.alloc(0)); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return false; throw error; }
      requireThat((await readdir(dir)).every(name => name === "request" || name === "claimed"));
      await check();
      return true;
    },
    async publish(reply: CommandReply) {
      const data = Buffer.from(JSON.stringify({ ticket, reply }));
      requireThat(data.length <= maxReply);
      await check();
      const part = join(dir, "reply.part");
      await writeNew(part, data);
      await check();
      privateEntry(await lstat(part), false);
      await rename(part, join(dir, "reply"));
    },
    async reply(): Promise<CommandReply | null> {
      await check();
      let text: Uint8Array;
      try { text = await readLimited(join(dir, "reply"), maxReply); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
      const receipt = JSON.parse(decode.decode(text));
      requireThat(receipt.ticket === ticket && typeof receipt.reply?.ok === "boolean");
      return receipt.reply;
    },
    async remove() {
      await check();
      await removeFiles(dir);
    },
  };
}

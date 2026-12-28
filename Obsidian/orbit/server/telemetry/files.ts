import { createReadStream } from "node:fs";
import { open, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { isDay } from "../../src/shared/day.ts";
import { limits, type Message } from "../../src/shared/usage.ts";

async function syncFolder(folder: string): Promise<void> {
  const handle = await open(folder, "r");
  try { await handle.sync(); } finally { await handle.close(); }
}

/** The whole file or none of it, also when the disk is full or the process ends in between. */
export async function replace(file: string, parts: Iterable<string> | AsyncIterable<string>, mode = 0o600): Promise<void> {
  const next = file + ".tmp";
  try {
    const handle = await open(next, "w", mode);
    try {
      for await (const part of parts) await handle.appendFile(part);
      await handle.sync();
    } finally { await handle.close(); }
    await rename(next, file);
  } catch (error) {
    await rm(next, { force: true });
    throw error;
  }
  await syncFolder(dirname(file));
}

/** Adds a line and returns when it is on the disk. If a crash left half a line at the end, the new one still begins on a line of its own. */
export async function append(file: string, line: string): Promise<void> {
  const handle = await open(file, "a+");
  let size;
  try {
    ({ size } = await handle.stat());
    const torn = size > 0 && (await handle.read(Buffer.alloc(1), 0, 1, size - 1)).buffer[0] !== 10;
    await handle.appendFile((torn ? "\n" : "") + line + "\n");
    await handle.sync();
  } finally { await handle.close(); }
  if (size === 0) await syncFolder(dirname(file));
}

/** What was written before a crash may only be in memory. */
export async function flush(file: string): Promise<void> {
  const handle = await open(file, "r+");
  try { await handle.sync(); } finally { await handle.close(); }
}

export async function daysIn(folder: string, end: string): Promise<string[]> {
  return (await readdir(folder)).filter(name => name.endsWith(end)).map(name => basename(name, end)).filter(isDay).sort();
}

async function* linesIn(file: string, size: number): AsyncGenerator<string> {
  if (size === 0) return;
  let rest = "";
  for await (const chunk of createReadStream(file, { encoding: "utf8", end: size - 1, highWaterMark: 1 << 20 })) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop()!.slice(0, 2 * limits.bytes);
    yield* lines;
  }
  yield rest;
}

/** Each message once, from the first `size` bytes. A line that a crash cut off is no message; `broken` hears of it. */
export async function* messagesIn(file: string, size: number, broken: () => void): AsyncGenerator<Message> {
  const seen = new Set<string>();
  for await (const line of linesIn(file, size)) {
    if (line === "") continue;
    let message: Message;
    try { message = JSON.parse(line) as Message; } catch { broken(); continue; }
    if (typeof message?.id !== "string") { broken(); continue; }
    if (seen.has(message.id)) continue;
    seen.add(message.id);
    yield message;
  }
}

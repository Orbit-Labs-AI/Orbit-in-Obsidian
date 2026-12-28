import { createHmac, randomBytes, scrypt, timingSafeEqual, type BinaryLike } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { replace } from "./files.ts";
import { Refusal, type Place } from "./store.ts";

/** On the inner disk, beside nothing that a message brought. */
export interface Settings extends Place {
  readonly port: number;
  /** Only the hash is kept, and a mark of 12 bits that one wrong phrase in 4,096 has too. */
  readonly phrase?: { readonly salt: string; readonly hash: string; readonly mark: string };
}
export const usual = join(homedir(), ".config", "orbit-pulse", "settings.json");

export async function readSettings(file: string): Promise<Settings> {
  let text;
  try { text = await readFile(file, "utf8"); } catch (error) { throw new Refusal("There are no settings at " + file + ". \"pulse init\" makes them.", { cause: error }); }
  const value = JSON.parse(text) as Partial<Settings>;
  if (typeof value.folder !== "string" || typeof value.store !== "string" || !Number.isInteger(value.port) || typeof value.spare !== "number")
    throw new Refusal(file + " needs folder, store, port and spare.");
  return value as Settings;
}
export async function writeSettings(file: string, settings: Settings): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await replace(file, [JSON.stringify(settings, null, 2) + "\n"], 0o600);
}

const hashOf = (phrase: BinaryLike, salt: string): Promise<Buffer> =>
  new Promise((resolve, reject) => { scrypt(phrase, salt, 32, { N: 32_768, r: 8, p: 1, maxmem: 64 << 20 }, (error, hash) => { if (error) reject(error); else resolve(hash); }); });
const plain = (phrase: string): string => phrase.normalize("NFKC").trim().split(/\s+/).join(" ");

/** A word that can be spoken for every two bytes: consonant, vowel, consonant, vowel, consonant hold 4, 2, 4, 2 and 4 bits. */
export function phraseFrom(bytes: Buffer): string {
  const consonants = "bdfghjklmnprstvz", vowels = "aiou";
  return Array.from({ length: bytes.length / 2 }, (_, i) => {
    const n = bytes.readUInt16BE(2 * i);
    return consonants[n >> 12]! + vowels[n >> 10 & 3]! + consonants[n >> 6 & 15]! + vowels[n >> 4 & 3]! + consonants[n & 15]!;
  }).join(" ");
}
/** Six words, 96 random bits. Nothing slows guesses down, so nobody may choose a phrase himself. */
export const newPhrase = (): string => phraseFrom(randomBytes(12));

export async function lock(phrase: string): Promise<NonNullable<Settings["phrase"]>> {
  const salt = randomBytes(16).toString("hex");
  return { salt, hash: (await hashOf(plain(phrase), salt)).toString("hex"), mark: markOf(traceOf(phrase, salt)) };
}
export async function opens(phrase: string, { salt, hash }: NonNullable<Settings["phrase"]>): Promise<boolean> {
  return timingSafeEqual(await hashOf(plain(phrase), salt), Buffer.from(hash, "hex"));
}

/** Made in microseconds, while the hash is slow on purpose. */
export const traceOf = (phrase: string, salt: string): string => createHmac("sha256", salt).update(plain(phrase)).digest("hex");
export const markOf = (trace: string): string => trace.slice(0, 3);

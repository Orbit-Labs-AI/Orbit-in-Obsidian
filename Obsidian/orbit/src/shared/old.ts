import { isDay } from "./day.ts";

export interface Remark {
  readonly is: "damaged" | "value" | "version" | "words" | "link" | "decided" | "guess" | "later";
  readonly says: { readonly zh: string; readonly en: string };
  readonly words?: string;
  readonly path?: string;
  readonly line?: number;
  readonly endLine?: number;
  readonly id?: string;
  readonly field?: string;
}

export function uninterrupted<A extends unknown[], T>(steps: (...args: A) => Generator<void, T>) {
  return (...args: A): T => {
    const work = steps(...args);
    let step = work.next();
    while (!step.done) step = work.next();
    return step.value;
  };
}

export async function inTurns<T>(work: Generator<void, T>, pause: () => Promise<void>): Promise<T> {
  let step = work.next(), done = 0;
  while (!step.done) {
    if (++done % 32 === 0) await pause();
    step = work.next();
  }
  return step.value;
}

export const deviceSilence = 180 * 86_400_000;
export const oldTeamLayouts = [
  ["Collaboration", "team/", "state/"],
  ["Agent/collaboration", "", ""],
  ["Collaboration", "", ""],
] as const;

export const oldTeamConfig = /^Tools\/obsidian\/(?:(?:projects|sync|protection|collaboration-plugins|team-plugins|access)\.json|allowed_signers)$/i;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const fold = (name: string) => name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
export const oneLine = (text: string) => text.replace(/\s+/gu, " ").trim();
export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export const shorten = (text: string, most: number) => text.length <= most ? text : text.slice(0, most).replace(/[\ud800-\udbff]$/, "").trimEnd();
export const canonical = (value: unknown): string => Array.isArray(value) ? "[" + value.map(canonical).join() + "]" : plain(value)
  ? "{" + Object.keys(value).filter(name => value[name] !== undefined).sort().map(name => JSON.stringify(name) + ":" + canonical(value[name])).join() + "}" : JSON.stringify(value) ?? "null";

const TIME = /^(\d{4}-\d\d-\d\d)(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?)(?:\s*(Z|GMT|UTC|[+-](?:[01]\d|2[0-3]):?[0-5]\d))?)?$/i;
const isLoose = (moment: string) => { const match = TIME.exec(moment.trim()); return !!match?.[2] && !match[3]; };
export function timeOf(moment: string): number {
  const [, day, clock = "00:00", zone = "Z"] = TIME.exec(moment.trim()) ?? [];
  return isDay(day) ? Date.parse(day + "T" + clock + (/^[+-]/.test(zone) ? zone : "Z")) : NaN;
}
export const isZoneDeciding = (a: string, b: string) => (isLoose(a) || isLoose(b)) && Math.abs(timeOf(a) - timeOf(b)) <= 26 * 3_600_000;

interface FieldType {
  readonly json: object; readonly merges?: string; readonly maybe?: true; readonly empty?: unknown; readonly member?: FieldType; readonly keyOf?: (member: any) => string;
  check(value: unknown): { readonly ok: true; readonly value: unknown } | { readonly ok: false };
}
export type Fitted = (field: string, how: "shortened" | "left", words: string) => void;
export function fit<V extends object>(fields: Readonly<Record<string, unknown>>, values: V, tell: Fitted): V {
  const words = (value: unknown) => typeof value === "string" ? value : canonical(value);
  return Object.fromEntries(Object.entries(values).map(([field, value]) => {
    const type = fields[field] as FieldType, { maxLength = 0, maxItems = 0 } = type.json as { maxLength?: number; maxItems?: number }, read = type.check(value);
    if (read.ok || (value === null && type.maybe)) return [field, read.ok ? read.value : null];
    if (type.merges === "each" && Array.isArray(value)) {
      const kept = new Map<string, unknown>(), left: unknown[] = [];
      for (const one of value) {
        const sound = type.member!.check(one), key = sound.ok ? type.keyOf!(sound.value) : "";
        if (sound.ok && kept.has(key) ? canonical(kept.get(key)) !== canonical(one) : !sound.ok || kept.size >= maxItems) left.push(one);
        else if (sound.ok) kept.set(key, sound.value);
      }
      if (left.length) tell(field, "left", left.map(words).join("\n"));
      return [field, [...kept.values()]];
    }
    const short = typeof value === "string" && value.length > maxLength ? type.check(shorten(value, maxLength)) : read;
    tell(field, short.ok ? "shortened" : "left", words(value));
    return [field, short.ok ? short.value : type.maybe ? null : type.empty];
  })) as V;
}

const round = Uint32Array.from({ length: 64 }), start = Uint32Array.from({ length: 8 });
for (let n = 2, found = 0; found < 64; n++) {
  let prime = true;
  for (let by = 2; by * by <= n && prime; by++) prime = n % by !== 0;
  if (!prime) continue;
  if (found < 8) start[found] = (Math.sqrt(n) % 1) * 2 ** 32;
  round[found++] = (Math.cbrt(n) % 1) * 2 ** 32;
}
function bytesOf(text: string): number[] {
  const bytes: number[] = [];
  for (const sign of text) {
    let code = sign.codePointAt(0)!;
    if (code >= 0xd800 && code < 0xe000) code = 0xfffd;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | code >> 6, 0x80 | code & 63);
    else if (code < 0x10000) bytes.push(0xe0 | code >> 12, 0x80 | code >> 6 & 63, 0x80 | code & 63);
    else bytes.push(0xf0 | code >> 18, 0x80 | code >> 12 & 63, 0x80 | code >> 6 & 63, 0x80 | code & 63);
  }
  return bytes;
}
export function sha256(text: string): string {
  const bytes = bytesOf(text), bits = bytes.length * 8, state = start.slice(), w = new Uint32Array(64);
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push(Math.floor(bits / 2 ** (i * 8)) & 255);
  const turn = (x: number, by: number) => x >>> by | x << 32 - by;
  for (let at = 0; at < bytes.length; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = bytes[at + i * 4]! << 24 | bytes[at + i * 4 + 1]! << 16 | bytes[at + i * 4 + 2]! << 8 | bytes[at + i * 4 + 3]!;
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]!, y = w[i - 2]!;
      w[i] = w[i - 16]! + (turn(x, 7) ^ turn(x, 18) ^ x >>> 3) + w[i - 7]! + (turn(y, 17) ^ turn(y, 19) ^ y >>> 10);
    }
    let [a, b, c, d, e, f, g, h] = state as unknown as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const up = h + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + (e & f ^ ~e & g) + round[i]! + w[i]! | 0;
      const down = (turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + (a & b ^ a & c ^ b & c) | 0;
      h = g; g = f; f = e; e = d + up | 0; d = c; c = b; b = a; a = up + down | 0;
    }
    [a, b, c, d, e, f, g, h].forEach((value, i) => { state[i] = state[i]! + value; });
  }
  return [...state].map(value => value.toString(16).padStart(8, "0")).join("");
}
export function uuidOf(text: string): string {
  const h = sha256(text);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

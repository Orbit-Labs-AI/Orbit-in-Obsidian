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

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const fold = (name: string) => name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
export const oneLine = (text: string) => text.replace(/\s+/gu, " ").trim();
export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export const shorten = (text: string, most: number) => text.length <= most ? text : text.slice(0, most).replace(/[\ud800-\udbff]$/, "").trimEnd();
export const canonical = (value: unknown): string => Array.isArray(value) ? "[" + value.map(canonical).join() + "]" : plain(value)
  ? "{" + Object.keys(value).filter(name => value[name] !== undefined).sort().map(name => JSON.stringify(name) + ":" + canonical(value[name])).join() + "}" : JSON.stringify(value) ?? "null";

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

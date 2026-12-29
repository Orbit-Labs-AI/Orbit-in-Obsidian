const primes: number[] = [];
for (let n = 2; primes.length < 64; n++) if (primes.every(prime => n % prime)) primes.push(n);
const fraction = (root: number): number => (root - Math.floor(root)) * 0x100000000 | 0;
const ROUNDS = primes.map(prime => fraction(Math.cbrt(prime))), START = primes.slice(0, 8).map(prime => fraction(Math.sqrt(prime)));
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const turn = (x: number, by: number): number => x >>> by | x << 32 - by;

function utf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const sign of text) {
    let code = sign.codePointAt(0)!;
    if (code >= 0xd800 && code < 0xe000) code = 0xfffd;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | code >> 6, 0x80 | code & 63);
    else if (code < 0x10000) bytes.push(0xe0 | code >> 12, 0x80 | code >> 6 & 63, 0x80 | code & 63);
    else bytes.push(0xf0 | code >> 18, 0x80 | code >> 12 & 63, 0x80 | code >> 6 & 63, 0x80 | code & 63);
  }
  return Uint8Array.from(bytes);
}

/** SHA-256 at once. The platform's own has to be waited for, and a decision can't wait. */
function hash(text: string): Uint8Array {
  const said = utf8(text), size = (said.length + 72) >> 6 << 6, bytes = new Uint8Array(size), view = new DataView(bytes.buffer);
  bytes.set(said);
  bytes[said.length] = 0x80;
  view.setUint32(size - 8, Math.floor(said.length / 0x20000000));
  view.setUint32(size - 4, said.length << 3);
  const state = Int32Array.from(START), w = new Int32Array(64);
  for (let at = 0; at < size; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(at + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!, b = w[i - 2]!;
      w[i] = w[i - 16]! + w[i - 7]! + (turn(a, 7) ^ turn(a, 18) ^ a >>> 3) + (turn(b, 17) ^ turn(b, 19) ^ b >>> 10);
    }
    let [a, b, c, d, e, f, g, h] = state as unknown as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const one = h + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + (e & f ^ ~e & g) + ROUNDS[i]! + w[i]! | 0;
      const two = (turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + (a & b ^ a & c ^ b & c) | 0;
      h = g; g = f; f = e; e = d + one | 0; d = c; c = b; b = a; a = one + two | 0;
    }
    [a, b, c, d, e, f, g, h].forEach((one, i) => { state[i] = state[i]! + one; });
  }
  const out = new DataView(new ArrayBuffer(32));
  state.forEach((one, i) => out.setInt32(i * 4, one));
  return new Uint8Array(out.buffer);
}

export const sha256 = (text: string): string => Array.from(hash(text), byte => byte.toString(16).padStart(2, "0")).join("");
export function uuidOf(text: string): string {
  const h = sha256(text);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
/** The same in 43 letters that may stand in an address. */
export function sha256Url(text: string): string {
  const bytes = hash(text), at = (i: number): number => bytes[i] ?? 0;
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) for (const bits = at(i) << 16 | at(i + 1) << 8 | at(i + 2), left = [18, 12, 6, 0]; left.length; ) out += LETTERS[bits >> left.shift()! & 63];
  return out.slice(0, 43);
}

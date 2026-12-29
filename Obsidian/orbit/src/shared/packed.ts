import { gunzipSync, strFromU8 } from "fflate";

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const TABLE = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE64.length; i++) TABLE[BASE64.charCodeAt(i)] = i;

function decodeBase64(input: string): Uint8Array {
  const clean = input.replace(/=+$/, "");
  const out = new Uint8Array((clean.length * 3) >> 2);
  let pos = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = TABLE[clean.charCodeAt(i)] ?? 0;
    const b = TABLE[clean.charCodeAt(i + 1)] ?? 0;
    const c = i + 2 < clean.length ? (TABLE[clean.charCodeAt(i + 2)] ?? 0) : 0;
    const d = i + 3 < clean.length ? (TABLE[clean.charCodeAt(i + 3)] ?? 0) : 0;
    out[pos++] = (a << 2) | (b >> 4);
    if (i + 2 < clean.length) out[pos++] = ((b & 15) << 4) | (c >> 2);
    if (i + 3 < clean.length) out[pos++] = ((c & 3) << 6) | d;
  }
  return out;
}

export function unpackBytes(base64: string): Uint8Array {
  return gunzipSync(decodeBase64(base64));
}

export function unpackJson<T>(base64: string): T {
  return JSON.parse(strFromU8(unpackBytes(base64))) as T;
}

export function compressedBytes(packed: string, decodeBase64: (data: string) => string) {
  if (packed[0] !== "~") {
    const raw = decodeBase64(packed), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  }
  const digits = new Uint8Array(128);
  for (let i = 0; i < 91; i++) digits[packed.charCodeAt(i + 2)] = i;
  const padding = packed.charCodeAt(1) - 48;
  const bytes = new Uint8Array(Math.floor((packed.length - 93) * 13 / 16) - padding);
  let value = 0, bits = 0, offset = 0;
  for (let i = 93; i < packed.length; i += 2) {
    const pair = digits[packed.charCodeAt(i)]! + 91 * digits[packed.charCodeAt(i + 1)]!;
    value |= pair << bits;
    bits += 13;
    while (bits >= 8) {
      bytes[offset++] = value;
      value >>>= 8;
      bits -= 8;
    }
  }
  return bytes;
}

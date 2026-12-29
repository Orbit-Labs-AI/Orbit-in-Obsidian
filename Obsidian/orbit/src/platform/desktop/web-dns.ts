import { read, untilStopped, type DesktopWeb } from "../net/channel.ts";
import { blocked, range } from "../net/policy.ts";

const resolvers = [["cloudflare-dns.com", "1.1.1.1"], ["dns.alidns.com", "223.5.5.5"]] as const;

function question(host: string, family: number) {
  const labels = host.split(".").map(label => Buffer.from(String.fromCharCode(label.length) + label, "ascii"));
  return Buffer.concat([Buffer.from([0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...labels, Buffer.from([0, 0, family, 0, 1])]);
}

function answers(query: Buffer, data: Buffer): string[] {
  if (data.length < query.length || data.readUInt16BE(0) !== 0 || (data.readUInt16BE(2) & 0xfa0f) !== 0x8000
    || data.readUInt16BE(4) !== 1 || !data.subarray(12, query.length).equals(query.subarray(12))) throw blocked();
  const found: string[] = [];
  let at = query.length;
  for (let i = 0; i < data.readUInt16BE(6); i++) {
    for (;;) {
      const size = data.readUInt8(at++);
      if (!size) break;
      if (size >= 192) { at++; break; }
      if (size > 63) throw blocked();
      at += size;
    }
    const type = data.readUInt16BE(at), length = data.readUInt16BE(at + 8);
    if (data.readUInt16BE(at + 2) !== 1) throw blocked();
    at += 10;
    if (at + length > data.length) throw blocked();
    if (type === 1 && length === 4) found.push(data.subarray(at, at + length).join("."));
    else if (type === 28 && length === 16) {
      found.push(Array.from({ length: 8 }, (_, j) => data.readUInt16BE(at + 2 * j).toString(16)).join(":"));
    } else if (type !== 5) throw blocked();
    at += length;
  }
  return found;
}

export async function verifyAddress(
  host: string, signal: AbortSignal, send: DesktopWeb["send"], timeout = (ms: number) => AbortSignal.timeout(ms),
) {
  for (const [name, address] of resolvers) {
    signal.throwIfAborted();
    const limit = timeout(2500);
    const verified: string[] = [];
    for (const family of [1, 28]) {
      signal.throwIfAborted();
      const query = question(host, family);
      const url = new URL("https://" + name + "/dns-query?dns=" + query.toString("base64url"));
      const end = new AbortController();
      const scope = AbortSignal.any([signal, limit, end.signal]);
      let list: string[];
      try {
        scope.throwIfAborted();
        const response = await untilStopped(send({
          url, address, proxy: undefined, signal: scope, headers: { Accept: "application/dns-message" },
        }), scope);
        if (response.status !== 200) break;
        list = answers(query, Buffer.from(await untilStopped(read(response, 65535), scope)));
      } catch {
        signal.throwIfAborted();
        break;
      } finally { end.abort(); }
      if (list.some(ip => range(ip) !== "public")) throw blocked();
      verified.push(...list);
      if (family === 28 && verified.length) return verified;
    }
  }
  throw blocked();
}

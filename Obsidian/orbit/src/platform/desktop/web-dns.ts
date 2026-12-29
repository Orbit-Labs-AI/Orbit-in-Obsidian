import { read, untilStopped, type DesktopWeb, type Hop, type Proof } from "../net/channel.ts";
import { blocked, range } from "../net/policy.ts";

const resolvers = [
  { name: "cloudflare-dns.com", number: "1.1.1.1" },
  { name: "dns.alidns.com", number: "223.5.5.5" },
] as const;

class Unavailable extends Error {}

function question(host: string, family: number) {
  const labels = host.split(".").map(label => Buffer.from(String.fromCharCode(label.length) + label, "ascii"));
  return Buffer.concat([Buffer.from([0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...labels, Buffer.from([0, 0, family, 0, 1])]);
}

function answers(query: Buffer, data: Buffer): string[] {
  if (data.length < query.length) throw blocked();
  const flags = data.readUInt16BE(2);
  if ((flags & 0xf80f) !== 0x8000) {
    if ((flags & 0xf80f) === 0x8002) throw new Unavailable();
    throw blocked();
  }
  if (data.readUInt16BE(0) !== 0 || data.readUInt16BE(4) !== 1 || !data.subarray(12, query.length).equals(query.subarray(12))) throw blocked();
  const found: string[] = [];
  let at = query.length;
  for (let i = 0; i < data.readUInt16BE(6); i++) {
    for (;;) {
      if (at >= data.length) throw blocked();
      const size = data.readUInt8(at++);
      if (!size) break;
      if (size >= 192) { if (at >= data.length) throw blocked(); at++; break; }
      if (size > 63 || at + size > data.length) throw blocked();
      at += size;
    }
    if (at + 10 > data.length) throw blocked();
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
  host: string, signal: AbortSignal, send: DesktopWeb["send"], via?: Hop["proxy"],
  timeout = (ms: number) => AbortSignal.timeout(ms),
): Promise<Proof> {
  for (const resolver of resolvers) {
    signal.throwIfAborted();
    const destinations: Array<string | undefined> = via ? [undefined, resolver.number] : [resolver.number];
    for (const destination of destinations) {
      const limit = timeout(via ? 1250 : 2500);
      const verified: string[] = [];
      let complete = true;
      for (const family of [1, 28]) {
        signal.throwIfAborted();
        if (limit.aborted) { complete = false; break; }
        const query = question(host, family);
        const url = new URL("https://" + resolver.name + "/dns-query?dns=" + query.toString("base64url"));
        const end = new AbortController();
        const scope = AbortSignal.any([signal, limit, end.signal]);
        let data: Buffer | undefined;
        try {
          scope.throwIfAborted();
          const response = await untilStopped(send({
            url,
            ...(destination === undefined ? { name: resolver.name } : { address: destination }),
            proxy: via, signal: scope, headers: { Accept: "application/dns-message" },
          }), scope);
          if (response.status === 200) data = Buffer.from(await untilStopped(read(response, 65535), scope));
        } catch {
          if (signal.aborted) throw signal.reason;
        } finally { end.abort(); }
        if (data === undefined) { complete = false; break; }
        let list: string[];
        try {
          list = answers(query, data);
        } catch (error) {
          if (error instanceof Unavailable) { complete = false; break; }
          throw error;
        }
        if (list.some(ip => range(ip) !== "public")) throw blocked();
        verified.push(...list);
      }
      if (verified.length) return { kind: "public", addresses: verified };
      if (complete) throw blocked();
    }
  }
  return { kind: "unreachable" };
}

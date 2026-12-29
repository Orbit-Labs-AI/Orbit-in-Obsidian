import { lookup } from "node:dns/promises";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import tls from "node:tls";
import { compose } from "node:stream";
import { createGunzip, createInflate, createBrotliDecompress } from "node:zlib";
import type { DesktopWeb, Hop } from "../net/channel.ts";
import { blocked, proxyError, proxyOf, range, target } from "../net/policy.ts";
import { verifyAddress } from "./web-dns.ts";

export async function chooseProxy(origin: string, resolve: (url: string) => Promise<string>): Promise<string> {
  const decision = await resolve(origin);
  proxyOf(decision);
  return decision;
}

function numberBytes(ip: string) {
  if (net.isIPv4(ip)) return Buffer.from([1, ...ip.split(".").map(Number)]);
  const [left, right] = ip.split("::");
  const words = (s?: string) => s ? s.split(":").map(v => parseInt(v, 16)) : [];
  const prefix = words(left), suffix = words(right);
  const bytes = Buffer.alloc(17);
  bytes[0] = 4;
  prefix.forEach((n, i) => bytes.writeUInt16BE(n, 1 + i * 2));
  suffix.forEach((n, i) => bytes.writeUInt16BE(n, 17 - (suffix.length - i) * 2));
  return bytes;
}

async function handshake(socket: net.Socket, data: Buffer | string, ready: (chunk: Buffer) => boolean) {
  socket.write(data);
  let bytes = Buffer.alloc(0);
  for await (const part of socket.iterator({ destroyOnReturn: false })) {
    if (bytes.length + part.length > 8192) throw proxyError();
    bytes = Buffer.concat([bytes, part]);
    if (ready(bytes)) return bytes;
  }
  throw proxyError();
}

async function tunnel(socket: net.Socket, { address, proxy, name }: Hop) {
  if (proxy?.kind === "http") {
    const host = name ?? address!;
    const dest = (net.isIPv6(host) ? "[" + host + "]" : host) + ":443";
    const head = await handshake(socket, "CONNECT " + dest + " HTTP/1.1\r\nHost: " + dest + "\r\n\r\n", b => b.includes("\r\n\r\n"));
    if (!/^HTTP\/1\.[01] 200[ \r]/.test(head.toString("latin1"))) throw proxyError();
  } else if (proxy) {
    const method = await handshake(socket, Buffer.from([5, 1, 0]), b => b.length >= 2);
    if (!method.equals(Buffer.from([5, 0]))) throw proxyError();
    const host = Buffer.from(name ?? "", "ascii");
    if (name !== undefined && (!host.length || host.length > 255)) throw proxyError();
    const dest = name !== undefined
      ? Buffer.concat([Buffer.from([5, 1, 0, 3, host.length]), host, Buffer.from([1, 187])])
      : Buffer.concat([Buffer.from([5, 1, 0]), numberBytes(address!), Buffer.from([1, 187])]);
    await handshake(socket, dest, b => {
      if (b.length < 5) return false;
      if (b[0] !== 5 || b[1] !== 0 || b[2] !== 0 || ![1, 3, 4].includes(b[3]!)) throw proxyError();
      return b.length >= (b[3] === 1 ? 10 : b[3] === 4 ? 22 : 7 + b[4]!);
    });
  }
}

export function decodeBody(response: http.IncomingMessage) {
  const encoding = (response.headers["content-encoding"] ?? "").trim().toLowerCase();
  if (!encoding || /^(?:identity|none|utf-?8)$/.test(encoding)) return response;
  const decoder = encoding === "br" ? createBrotliDecompress()
    : encoding === "deflate" ? createInflate()
    : encoding === "gzip" || encoding === "x-gzip" ? createGunzip() : null;
  if (!decoder) throw new Error("Unsupported content encoding");
  const body = compose(response, decoder);
  const fail = (error: Error) => {
    if (!body.destroyed) body.destroy(error);
    if (!response.destroyed) response.destroy();
  };
  decoder.on("error", fail);
  response.on("error", fail);
  body.on("error", () => response.destroy());
  body.on("close", () => {
    decoder.destroy();
    response.destroy();
  });
  return body;
}

function secure(socket: net.Socket, host: string) {
  return tls.connect({ socket, host, ...(net.isIP(host) ? {} : { servername: host }), rejectUnauthorized: true });
}

function onDeviceSubnet(address: string) {
  const local = new net.BlockList();
  for (const group of Object.values(os.networkInterfaces())) {
    for (const item of group ?? []) {
      const family = item.family === "IPv6" ? "ipv6" : "ipv4";
      const prefix = item.cidr?.split("/")[1];
      if (prefix === undefined) local.addAddress(item.address, family);
      else local.addSubnet(item.address, Number(prefix), family);
    }
  }
  return local.check(address, net.isIPv6(address) ? "ipv6" : "ipv4");
}

export function socketTransport(sockets: {
  dial?: (address: string, port: number) => net.Socket;
  secure?: (socket: net.Socket, host: string) => net.Socket;
} = {}): DesktopWeb["send"] {
  const dial = sockets.dial ?? ((host, port) => net.connect({ host, port }));
  return async hop => {
    const { signal, proxy, address, url, headers, name, checkAddresses } = hop;
    signal.throwIfAborted();
    if (url.protocol !== "https:" || url.port) throw blocked();
    if (hop.allowSynthetic && proxy) throw blocked();
    if (name !== undefined) {
      if (!proxy || address !== undefined) throw blocked();
      let named: ReturnType<typeof target>;
      try { named = target("https://" + name + "/"); } catch { throw blocked(); }
      if (named.literal || named.host !== name) throw blocked();
    }
    if (address === undefined) {
      if (!proxy || name === undefined) throw blocked();
    } else {
      const kind = range(address);
      if (kind === "reserved" || (kind === "synthetic" && hop.allowSynthetic !== true) || (kind === "public" && onDeviceSubnet(address))) throw blocked();
    }
    for (const checked of checkAddresses ?? []) {
      if (range(checked) !== "public" || onDeviceSubnet(checked)) throw blocked();
    }
    let socket = dial(proxy?.host ?? address!, proxy?.port ?? 443);
    const stop = () => socket.destroy();
    signal.addEventListener("abort", stop, { once: true });
    try {
      await once(socket, "connect", { signal });
      await tunnel(socket, hop);
      signal.throwIfAborted();
      const host = url.hostname.replace(/^\[|\]$/g, "");
      socket = (sockets.secure ?? secure)(socket, host);
      if (socket instanceof tls.TLSSocket) await once(socket, "secureConnect", { signal });
      signal.throwIfAborted();
      const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
        const req = http.request({
          host, path: url.pathname + url.search, createConnection: () => socket, signal,
          headers: { ...headers, Host: url.host, Connection: "close" }, maxHeaderSize: 32768,
        }, response => resolve(response.on("error", stop)));
        req.on("error", reject);
        req.on("upgrade", () => reject(new Error("Unexpected protocol upgrade")));
        req.end();
      });
      const fields: Record<string, string> = {};
      for (const [k, v] of Object.entries(response.headers)) if (typeof v === "string") fields[k] = v;
      const out = (async function* () { yield* decodeBody(response); })();
      return { status: response.statusCode ?? 0, headers: fields, out };
    } catch (error) {
      stop();
      throw error;
    }
  };
}

export function desktopWeb(proxy: DesktopWeb["proxy"] = chromiumProxy): DesktopWeb {
  const send = socketTransport();
  return {
    proxy, send,
    lookup: async host => (await lookup(host, { all: true, verbatim: true })).map(item => item.address),
    verify: (host, signal, via) => verifyAddress(host, signal, send, via),
  };
}

async function chromiumProxy(origin: string) {
  const { remote } = await import("electron");
  const session = remote?.session?.defaultSession;
  return session ? chooseProxy(origin, url => session.resolveProxy(url)) : "DIRECT";
}

import type { NetAnswer, Web, WebRequest, WebResponse, WebRoute } from "../../contracts/services.ts";
import { Refusal } from "../../kernel/index.ts";
import { bomEncoding, headScanner } from "../../shared/web-head.ts";
import { REDIRECT_CODES } from "../services/net.ts";
import { blocked, proxyOf, range, redirected, target } from "./policy.ts";

export type Reply = NetAnswer;
export type Proof = { readonly kind: "public"; readonly addresses: readonly string[] } | { readonly kind: "unreachable" };
export interface Hop {
  readonly url: URL;
  readonly address?: string;
  readonly name?: string;
  readonly allowSynthetic?: boolean;
  readonly checkAddresses?: readonly string[];
  readonly proxy: ReturnType<typeof proxyOf>;
  readonly headers: Record<string, string>;
  readonly signal: AbortSignal;
}

export interface DesktopWeb {
  lookup(host: string, signal: AbortSignal): Promise<string[]>;
  verify(host: string, signal: AbortSignal, proxy: Hop["proxy"]): Promise<Proof>;
  proxy(origin: string, signal: AbortSignal): Promise<string>;
  send(hop: Hop): Promise<Reply>;
}

type PhoneWeb = {
  requestUrl(input: { url: string; headers: Record<string, string>; throw: false }): Promise<{
    status: number; headers: Record<string, string>; arrayBuffer: ArrayBuffer;
  }>;
};
export type WebPorts = DesktopWeb | PhoneWeb;
type Later = (ms: number, run: () => void) => () => void;

const unchecked = {
  en: "On a phone, Orbit cannot check resolved addresses or hidden redirects, stop the transfer or limit bytes until it finishes.",
  zh: "在手机上，Orbit 无法核实解析地址和隐藏的跳转，也无法在下载完成前停止传输或限制大小。",
};
export const offline = () => new Refusal("off", { en: "Web access is off or the device is offline.", zh: "网络访问已关闭或设备已离线。" });
const timeout = () => new Refusal("too-long", { en: "The website took too long to respond.", zh: "网站响应超时。" });
const large = () => new Refusal("too-large", { en: "The download is too large.", zh: "下载内容过大。" });
const maximum = { head: 512 * 1024, page: 2 * 1024 ** 2, picture: 8 * 1024 ** 2 };

export async function read(reply: Reply, most: number, head = false) {
  if (!head && Number(reply.headers["content-length"]) > most) throw large();
  const scan = head ? headScanner() : undefined;
  let bytes = new Uint8Array(Math.min(16384, most)), count = 0, decoder: TextDecoder | undefined;
  for await (const part of reply.out) {
    if (!head && part.length > most - count) throw large();
    const chunk = part.subarray(0, most - count);
    if (chunk.length > bytes.length - count) {
      const bigger = new Uint8Array(Math.min(most, Math.max(bytes.length * 2, count + chunk.length)));
      bigger.set(bytes);
      bytes = bigger;
    }
    bytes.set(chunk, count);
    count += chunk.length;
    if (scan && count >= 3) {
      const input = decoder ? chunk : bytes.subarray(0, count);
      decoder ??= new TextDecoder(bomEncoding(input) ?? "utf-8");
      if (scan(decoder.decode(input, { stream: true }))) break;
    }
    if (head && count === most) break;
  }
  return bytes.slice(0, count);
}

function pick(addresses: readonly string[]): string | undefined {
  return addresses.find(ip => !ip.includes(":")) ?? addresses[0];
}

async function lookupAddresses(ports: DesktopWeb, host: string, signal: AbortSignal, later: Later, window?: number): Promise<string[]> {
  const end = new AbortController();
  const stop = window === undefined ? () => {} : later(window, () => end.abort());
  const scope = window === undefined ? signal : AbortSignal.any([signal, end.signal]);
  try {
    return await untilStopped(Promise.resolve().then(() => ports.lookup(host, scope)), scope);
  } catch {
    if (signal.aborted) throw signal.reason;
    return [];
  } finally { stop(); }
}

async function desktopHop(ports: DesktopWeb, to: ReturnType<typeof target>, route: WebRoute[], signal: AbortSignal, online: () => boolean, later: Later): Promise<Reply> {
  const { host, literal, url } = to;
  const check = () => {
    signal.throwIfAborted();
    if (!online()) throw offline();
  };
  const proxy = proxyOf(await ports.proxy(url.origin, signal));
  check();
  let system: string[] = [];
  if (!literal) {
    system = await lookupAddresses(ports, host, signal, later, proxy ? 500 : undefined);
    check();
    if (system.some(ip => range(ip) === "reserved")) throw blocked();
  }
  const proof: Proof = literal ? { kind: "public", addresses: [host] } : await ports.verify(host, signal, proxy);
  check();
  if (proof.kind === "public" && (!proof.addresses.length || !proof.addresses.every(ip => range(ip) === "public"))) throw blocked();
  const verified = proof.kind === "public" ? proof.addresses : [];
  const publicSystem = system.filter(ip => range(ip) === "public");
  const synthetic = system.filter(ip => range(ip) === "synthetic");
  const checkAddresses = [...new Set([...publicSystem, ...verified])];
  const headers = { "User-Agent": "Orbit/1.0", "Accept-Encoding": "gzip, deflate, br" };
  if (literal) {
    route.push(proxy ? proxy.kind : "direct");
    return ports.send({ url, address: host, proxy, headers, signal });
  }
  if (proxy) {
    route.push(verified.length ? `${proxy.kind}-verified` : proxy.kind);
    return ports.send({ url, name: host, proxy, checkAddresses, headers, signal });
  }
  if (synthetic.length) {
    route.push(verified.length ? "verified" : "direct");
    return ports.send({ url, address: pick(synthetic)!, allowSynthetic: true, checkAddresses, proxy: undefined, headers, signal });
  }
  const address = pick(verified) ?? pick(publicSystem);
  if (!address) throw blocked();
  route.push(verified.length ? "verified" : "direct");
  return ports.send({ url, address, checkAddresses, proxy: undefined, headers, signal });
}

async function phoneHop(ports: PhoneWeb, url: URL, route: WebRoute[], most: number, head: boolean): Promise<Reply> {
  route.push("phone");
  const response = await ports.requestUrl({ url: url.href, headers: {
    "User-Agent": "Orbit/1.0", ...(head ? { Range: "bytes=0-" + (most - 1) } : {}),
  }, throw: false });
  const headers = Object.fromEntries(Object.entries(response.headers).map(([k, v]) => [k.toLowerCase(), v]));
  const status = head && response.status === 206 && /^bytes 0-/.test(headers["content-range"] ?? "") ? 200 : response.status;
  return { status, headers, out: (async function* () { yield new Uint8Array(response.arrayBuffer); })() };
}

export function untilStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

function slots(max: number) {
  let active = 0;
  const counts = new Map<string, number>(), queue = new Set<() => void>();
  return (host: string, signal: AbortSignal) => new Promise<() => void>((resolve, reject) => {
    const cancel = () => { queue.delete(enter); reject(signal.reason); };
    const enter = () => {
      const n = counts.get(host) ?? 0;
      if (active >= max || n >= 2) return;
      signal.removeEventListener("abort", cancel);
      queue.delete(enter);
      active++;
      counts.set(host, n + 1);
      resolve(() => {
        active--;
        const left = counts.get(host)! - 1;
        if (left) counts.set(host, left);
        else counts.delete(host);
        for (const next of queue) next();
      });
    };
    signal.addEventListener("abort", cancel, { once: true });
    queue.add(enter);
    enter();
  });
}

export function createWeb(options: {
  ports: WebPorts; signal: AbortSignal; online: () => boolean; later: Later; maxConcurrent?: number;
  switchedOff?: () => AbortSignal;
}): Web {
  const { ports, later } = options;
  const acquire = slots(options.maxConcurrent ?? 6);
  const phone = "requestUrl" in ports;
  const online = () => !options.signal.aborted && options.online();
  return {
    needsPress: phone,
    get online() { return online(); },
    async fetch({ kind, url, most }: WebRequest, stop): Promise<WebResponse> {
      if (!Number.isSafeInteger(most) || most < 1 || !Object.hasOwn(maximum, kind)) throw large();
      most = Math.min(most, maximum[kind]);
      const deadline = new AbortController(), route: WebRoute[] = [];
      const off = options.switchedOff?.() ?? options.signal;
      const signal = AbortSignal.any([options.signal, off, stop, deadline.signal]);
      const expire = () => deadline.abort(timeout());
      const cancel = later(15000, expire);
      try {
        let to = target(url);
        for (;;) {
          if (!online()) throw offline();
          signal.throwIfAborted();
          const release = await acquire(to.host, signal);
          const hop = new AbortController(), scope = AbortSignal.any([signal, hop.signal]);
          const connected = later(8000, expire);
          let pending: Promise<Reply> | undefined;
          try {
            scope.throwIfAborted();
            if (!online()) throw offline();
            pending = phone ? phoneHop(ports, to.url, route, most, kind === "head") : desktopHop(ports, to, route, scope, online, later);
            const reply = await untilStopped(pending, scope);
            connected();
            scope.throwIfAborted();
            const { status, headers } = reply;
            if (REDIRECT_CODES.has(status) && headers.location) {
              if (route.length > 5) throw redirected();
              to = target(headers.location, to.url);
              continue;
            }
            const body = await untilStopped(read(reply, most, kind === "head"), scope);
            scope.throwIfAborted();
            if (!online()) throw offline();
            const safe = Object.fromEntries(Object.entries(headers).filter(([k]) =>
              ["content-type", "etag", "last-modified", "retry-after", "x-ratelimit-remaining", "x-ratelimit-reset"].includes(k)));
            return { status, headers: safe, body, route, ...(phone ? { unchecked } : {}) };
          } finally {
            connected();
            hop.abort();
            if (phone && pending) void pending.then(release, release);
            else release();
          }
        }
      } catch (error) {
        const problem = off.aborted || !online() ? offline()
          : stop.aborted ? new Refusal("stopped", { en: "The request was stopped.", zh: "请求已停止。" })
          : deadline.signal.aborted ? timeout()
          : error instanceof Refusal ? error
          : new Refusal("failed", { en: "The website could not be reached.", zh: "无法访问这个网站。" });
        throw new Refusal(problem.code, problem.says, { route, ...(phone ? { unchecked } : {}) });
      } finally { cancel(); }
    },
  };
}

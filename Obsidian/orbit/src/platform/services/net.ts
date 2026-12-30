import { Refusal } from "../../kernel/index.ts";
import type { Net, NetAnswer, NetOpening, NetRequest } from "../../contracts/services.ts";

const DEFAULT_MAX_CONCURRENT = 6;
const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
const SILENCE_MS = 5 * 60_000;
const WHOLE_MS = 30 * 60_000;
const BARE_CODES: ReadonlySet<number> = new Set([204, 205, 304]);
const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);
const OPEN_HEADERS = new Set(["accept", "accept-language", "content-type"]);
export const REDIRECT_CODES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

type NetTransportRequest = NetOpening & Pick<NetRequest, "redirect">;

export type NetTransport = (request: NetTransportRequest, signal: AbortSignal, follow: boolean, model?: true) => Promise<NetAnswer>;

export function requestNow({ body, ...request }: NetOpening): NetRequest {
  const value = typeof body === "function" ? body() : body;
  return value === undefined ? request : { ...request, body: value };
}

export interface NetStats {
  starts: number;
  active: number;
  peak: number;
  bytesIn: number;
  bytesOut: number;
}

export interface NetController {
  readonly service: Net;
  downloadModel(url: string, offset: number, most: number, signal: AbortSignal): Promise<NetAnswer>;
  openRelease(url: string, most: number, signal: AbortSignal): Promise<NetAnswer>;
  readonly stats: Readonly<NetStats>;
  readonly enabled: boolean;
  readonly switchedOff: AbortSignal;
  setEnabled(on: boolean): void;
  dispose(): void;
}

function parseAllowedUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Refusal("invalid", { en: "Invalid web address.", zh: "无效的网址。" });
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new Refusal("invalid", { en: "Only http and https addresses are allowed.", zh: "仅允许访问 HTTP 和 HTTPS 地址。" });
  }
  return url;
}

export function openHeaders(headers: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => OPEN_HEADERS.has(name.toLowerCase())));
}

function offRefusal(): Refusal {
  return new Refusal("off", {
    en: "Network access is switched off.",
    zh: "网络访问已关闭。",
  });
}

function stoppedRefusal(): Refusal {
  return new Refusal("stopped", {
    en: "The network request was stopped.",
    zh: "网络请求已中止。",
  });
}

const failedRefusal = () => new Refusal("failed", { en: "The network request failed.", zh: "网络请求失败。" });
const silentRefusal = () => new Refusal("too-long", {
  en: "The server sent nothing for 5 minutes, so Orbit ended the request.",
  zh: "服务器 5 分钟没有发来任何内容，Orbit 已结束这个请求。",
});
const endlessRefusal = () => new Refusal("too-long", {
  en: "The answer took longer than 30 minutes, so Orbit ended the request.",
  zh: "响应超过 30 分钟仍未结束，Orbit 已结束这个请求。",
});
export const elsewhereRefusal = () => new Refusal("failed", {
  en: "This address leads to another address. Orbit sends this request only to the address that was named.",
  zh: "这个网址会跳转到另一个网址。Orbit 只把这个请求发给指定的网址。",
}, { redirect: true });

export const unsent = <E extends Error>(error: E): E & { readonly sent: false } => Object.assign(error, { sent: false as const });

function tooLargeRefusal(most: number): Refusal {
  return new Refusal("too-large", {
    en: `The response exceeded the size limit (${most} bytes).`,
    zh: `响应内容超出大小限制（${most} 字节）。`,
  });
}

async function collect(out: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const pieces: Uint8Array[] = [];
  let total = 0;
  for await (const piece of out) {
    pieces.push(piece);
    total += piece.byteLength;
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const piece of pieces) {
    body.set(piece, offset);
    offset += piece.byteLength;
  }
  return body;
}

async function* inOnePiece(body: Uint8Array): AsyncGenerator<Uint8Array> {
  if (body.byteLength) yield body;
}

export function createNetController(options: {
  readonly transport: NetTransport;
  readonly streams?: boolean;
  readonly isOnline?: () => boolean;
  readonly maxConcurrent?: number;
  readonly maxBytes?: number;
  readonly signal: AbortSignal;
}): NetController {
  const maxConcurrent = Math.max(1, options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT);
  const maxBytes = Math.max(1, options.maxBytes ?? DEFAULT_MAX_BYTES);
  const streams = options.streams ?? true;
  const isOnline = options.isOnline ?? (() => (typeof navigator !== "undefined" ? navigator.onLine !== false : true));
  const stats: NetStats = { starts: 0, active: 0, peak: 0, bytesIn: 0, bytesOut: 0 };
  const queue = new Set<() => void>();
  let switchStop = new AbortController();

  const acquire = async (scope: AbortSignal): Promise<void> => {
    if (stats.active < maxConcurrent) {
      stats.active++;
      stats.peak = Math.max(stats.peak, stats.active);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const enter = () => {
        scope.removeEventListener("abort", cancel);
        queue.delete(enter);
        stats.active++;
        stats.peak = Math.max(stats.peak, stats.active);
        resolve();
      };
      const cancel = () => {
        queue.delete(enter);
        reject(scope.reason);
      };
      queue.add(enter);
      scope.addEventListener("abort", cancel, { once: true });
    });
  };

  const release = () => {
    stats.active = Math.max(0, stats.active - 1);
    const next = queue.values().next().value;
    if (next) next();
  };

  const start = async ({ body: given, ...request }: NetTransportRequest, stop: AbortSignal, follow: boolean, model?: true): Promise<NetAnswer & { readonly bare: boolean }> => {
    const off = AbortSignal.any([options.signal, switchStop.signal]);
    const limit = new AbortController();
    const scope = AbortSignal.any([off, stop, limit.signal]);
    const explain = (error: unknown): Refusal => off.aborted ? offRefusal()
      : stop.aborted ? stoppedRefusal()
      : limit.signal.aborted ? limit.signal.reason
      : error instanceof Refusal ? error : failedRefusal();
    let silence: ReturnType<typeof setTimeout> | undefined;
    let whole: ReturnType<typeof setTimeout> | undefined;
    let entered = false;
    let begun = false;
    const listen = () => {
      clearTimeout(silence);
      silence = setTimeout(() => limit.abort(silentRefusal()), SILENCE_MS);
    };
    const end = () => {
      clearTimeout(silence);
      clearTimeout(whole);
      scope.removeEventListener("abort", end);
      if (entered) release();
      entered = false;
    };
    try {
      scope.throwIfAborted();
      parseAllowedUrl(request.url);
      if (!Number.isFinite(request.most) || request.most <= 0) {
        throw new Refusal("invalid", { en: "Response size limit must be positive.", zh: "响应大小上限必须为正数。" });
      }
      if (!isOnline()) throw new Refusal("failed", { en: "This device is offline.", zh: "当前设备处于离线状态。" });
      const most = Math.min(Math.floor(request.most), model ? 400_000_000 : maxBytes);
      await acquire(scope);
      entered = true;
      scope.throwIfAborted();
      const begin = <T extends NetRequest["body"]>(value: T): T => {
        scope.throwIfAborted();
        begun = true;
        stats.starts++;
        if (typeof value === "string") stats.bytesOut += new TextEncoder().encode(value).byteLength;
        else if (value instanceof Uint8Array) stats.bytesOut += value.byteLength;
        return value;
      };
      const body = typeof given === "function" ? () => {
        scope.throwIfAborted();
        return begin(given());
      } : begin(given);
      scope.addEventListener("abort", end, { once: true });
      whole = setTimeout(() => limit.abort(endlessRefusal()), WHOLE_MS);
      listen();
      const { status, headers, out } = await options.transport({ ...request, ...(body !== undefined && { body }), most }, scope, follow, model);
      scope.throwIfAborted();
      const declared = Number(headers["content-length"] || NaN);
      const bare = BARE_CODES.has(status) || request.method?.toUpperCase() === "HEAD" || declared === 0;
      if (!bare && declared > most) {
        limit.abort(tooLargeRefusal(most));
        scope.throwIfAborted();
      }
      const read = async function* (): AsyncGenerator<Uint8Array> {
        let total = 0;
        try {
          scope.throwIfAborted();
          listen();
          for await (const piece of out) {
            clearTimeout(silence);
            scope.throwIfAborted();
            total += piece.byteLength;
            if (total > most) throw tooLargeRefusal(most);
            stats.bytesIn += piece.byteLength;
            yield piece;
            scope.throwIfAborted();
            listen();
          }
          scope.throwIfAborted();
        } catch (error) {
          throw explain(error);
        } finally {
          end();
        }
      };
      return { status, headers, out: read(), bare };
    } catch (error) {
      end();
      const refusal = explain(error);
      throw begun && (error as { sent?: unknown }).sent !== false ? refusal : unsent(refusal);
    }
  };

  const service: Net = {
    streams,
    get online() {
      return !switchStop.signal.aborted && isOnline();
    },
    async fetch(request, signal) {
      const { status, headers, out } = await start(request, signal, request.redirect !== "manual");
      return { status, headers, body: await collect(out) };
    },
    async open(request, signal) {
      const { bare, ...answer } = await start(request, signal, false);
      return streams && !bare && answer.status < 400 ? answer : { ...answer, out: inOnePiece(await collect(answer.out)) };
    },
  };

  const setEnabled = (on: boolean) => {
    if (!on) switchStop.abort();
    else if (switchStop.signal.aborted) switchStop = new AbortController();
  };

  const dispose = () => {
    setEnabled(false);
  };
  options.signal.addEventListener("abort", dispose, { once: true });

  return {
    service,
    downloadModel(url, offset, most, signal) {
      const headers = offset ? { range: `bytes=${offset}-` } : undefined;
      return start({ url, why: "model.manage-local", most, ...(headers && { headers }) }, signal, true, true);
    },
    openRelease(url, most, signal) {
      return start({ url, why: "model.manage-local", most, redirect: "manual" }, signal, false, true);
    },
    stats,
    get enabled() { return !switchStop.signal.aborted; },
    get switchedOff() { return switchStop.signal; },
    setEnabled,
    dispose,
  };
}

const phoneTransport: NetTransport = async (opening, signal, follow) => {
  if (typeof fetch !== "function" || typeof Request !== "function" || !("signal" in Request.prototype)
    || typeof Response !== "function" || !("body" in Response.prototype) || typeof ReadableStream !== "function") {
    throw unsent(new Refusal("off", {
      en: "This phone cannot stop a download or check its size while receiving it.",
      zh: "这台手机不支持在下载过程中停止传输或检查响应大小。",
    }));
  }
  const request = requestNow(opening);
  const sent = { ...request.headers };
  const guarded = !follow || Object.keys(openHeaders(sent)).length < Object.keys(sent).length;
  const response = await fetch(request.url, {
    method: request.method ?? "GET",
    headers: sent,
    redirect: guarded ? "manual" : "follow",
    ...(request.body === undefined ? {} : { body: typeof request.body === "string" ? request.body : new Uint8Array(request.body) }),
    credentials: "omit",
    signal,
  });
  if (guarded && (response.type === "opaqueredirect" || request.redirect !== "manual" && REDIRECT_CODES.has(response.status))) {
    await response.body?.cancel();
    if (request.redirect === "manual") throw new Refusal("invalid", { en: "The redirect destination is hidden.", zh: "无法查看跳转目标。" });
    if (!follow) throw elsewhereRefusal();
    throw new Refusal("failed", {
      en: "This address leads to another address. On a phone, Orbit does not follow it with a key or other private headers.",
      zh: "这个网址会跳转到另一个网址。在手机上，如果请求带有密钥或其他私密标头，Orbit 不会跟随跳转。",
    });
  }
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => { headers[key] = value; });
  const read = async function* (): AsyncGenerator<Uint8Array> {
    const reader = response.body?.getReader();
    if (!reader) return;
    try {
      for (let piece = await reader.read(); !piece.done; piece = await reader.read()) yield piece.value;
    } finally {
      await reader.cancel();
    }
  };
  return { status: response.status, headers, out: read() };
};

export async function createObsidianNet(options: {
  readonly desktop: boolean;
  readonly isOnline?: () => boolean;
  readonly maxConcurrent?: number;
  readonly maxBytes?: number;
  readonly signal: AbortSignal;
}): Promise<NetController> {
  let transport: NetTransport = phoneTransport;
  if (options.desktop) {
    const desktopNet = await import("../desktop/net.ts");
    transport = desktopNet.desktopNetTransport;
  }
  return createNetController({
    transport,
    signal: options.signal,
    ...(options.isOnline ? { isOnline: options.isOnline } : {}),
    ...(options.maxConcurrent !== undefined ? { maxConcurrent: options.maxConcurrent } : {}),
    ...(options.maxBytes !== undefined ? { maxBytes: options.maxBytes } : {}),
  });
}

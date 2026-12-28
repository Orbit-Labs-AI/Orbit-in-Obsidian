import type { RequestUrlParam, RequestUrlResponse } from "obsidian";
import { Refusal } from "../../kernel/index.ts";
import type { Net, NetRequest, NetResponse } from "./contract.ts";

const DEFAULT_MAX_CONCURRENT = 6;
const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);

export type NetTransport = (request: NetRequest, signal: AbortSignal) => Promise<NetResponse>;

export interface NetStats {
  starts: number;
  active: number;
  peak: number;
  bytesIn: number;
  bytesOut: number;
}

export interface NetController {
  readonly service: Net;
  readonly stats: Readonly<NetStats>;
  readonly enabled: boolean;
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
    throw new Refusal("invalid", { en: "Only http and https addresses are allowed.", zh: "仅允许访问 http 和 https 地址。" });
  }
  return url;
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

function tooLargeRefusal(most: number): Refusal {
  return new Refusal("too-large", {
    en: `The response exceeded the size limit (${most} bytes).`,
    zh: `响应内容超出大小限制（${most} 字节）。`,
  });
}

export function createNetController(options: {
  readonly transport: NetTransport;
  readonly isOnline?: () => boolean;
  readonly maxConcurrent?: number;
  readonly maxBytes?: number;
  readonly signal: AbortSignal;
}): NetController {
  const maxConcurrent = Math.max(1, options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT);
  const maxBytes = Math.max(1, options.maxBytes ?? DEFAULT_MAX_BYTES);
  const isOnline = options.isOnline ?? (() => (typeof navigator !== "undefined" ? navigator.onLine !== false : true));
  const stats: NetStats = { starts: 0, active: 0, peak: 0, bytesIn: 0, bytesOut: 0 };
  const queue = new Set<() => void>();
  let enabled = true;
  let switchStop = new AbortController();

  const acquire = async (scope: AbortSignal): Promise<void> => {
    if (!enabled) throw offRefusal();
    if (scope.aborted) throw stoppedRefusal();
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
        reject(enabled ? stoppedRefusal() : offRefusal());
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

  const service: Net = {
    get online() {
      return enabled && isOnline();
    },
    async fetch(request, callSignal) {
      if (!enabled || options.signal.aborted) throw offRefusal();
      if (callSignal.aborted) throw stoppedRefusal();
      parseAllowedUrl(request.url);
      if (!Number.isFinite(request.most) || request.most <= 0) {
        throw new Refusal("invalid", { en: "Response size limit must be positive.", zh: "响应大小上限必须为正数。" });
      }
      const most = Math.min(Math.floor(request.most), maxBytes);
      if (!isOnline()) {
        throw new Refusal("failed", { en: "This device is offline.", zh: "当前设备处于离线状态。" });
      }
      const scope = AbortSignal.any([options.signal, switchStop.signal, callSignal]);
      await acquire(scope);
      try {
        if (!enabled || options.signal.aborted) throw offRefusal();
        if (scope.aborted) throw stoppedRefusal();
        stats.starts++;
        if (typeof request.body === "string") stats.bytesOut += new TextEncoder().encode(request.body).byteLength;
        else if (request.body instanceof Uint8Array) stats.bytesOut += request.body.byteLength;
        const response = await options.transport({ ...request, most }, scope);
        if (response.body.byteLength > most) throw tooLargeRefusal(most);
        stats.bytesIn += response.body.byteLength;
        return response;
      } catch (error) {
        if (error instanceof Refusal) throw error;
        if (!enabled || options.signal.aborted) throw offRefusal();
        if (scope.aborted) throw stoppedRefusal();
        throw new Refusal("failed", {
          en: "The network request failed.",
          zh: "网络请求失败。",
        });
      } finally {
        release();
      }
    },
  };

  const setEnabled = (on: boolean) => {
    if (enabled === on) return;
    enabled = on;
    if (!on) {
      switchStop.abort();
      switchStop = new AbortController();
    }
  };

  const dispose = () => {
    setEnabled(false);
  };
  options.signal.addEventListener("abort", dispose, { once: true });

  return {
    service,
    stats,
    get enabled() { return enabled; },
    setEnabled,
    dispose,
  };
}

export function createRequestUrlTransport(
  requestUrl: (request: RequestUrlParam) => Promise<RequestUrlResponse>,
): NetTransport {
  return async (request, signal) => {
    if (signal.aborted) throw stoppedRefusal();
    const headers: Record<string, string> = {};
    if (request.headers) {
      for (const [k, v] of Object.entries(request.headers)) headers[k] = v;
    }
    let body: string | ArrayBuffer | undefined;
    if (typeof request.body === "string") {
      body = request.body;
    } else if (request.body instanceof Uint8Array) {
      body = request.body.buffer.slice(request.body.byteOffset, request.body.byteOffset + request.body.byteLength) as ArrayBuffer;
    }
    const abortPromise = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(stoppedRefusal()), { once: true });
    });
    const response = await Promise.race([
      requestUrl({
        url: request.url,
        method: request.method ?? "GET",
        headers,
        ...(body !== undefined ? { body } : {}),
        throw: false,
      }),
      abortPromise,
    ]);
    const contentLength = Number(response.headers["content-length"] ?? response.headers["Content-Length"]);
    if (Number.isFinite(contentLength) && contentLength > request.most) throw tooLargeRefusal(request.most);
    const bytes = new Uint8Array(response.arrayBuffer);
    if (bytes.byteLength > request.most) throw tooLargeRefusal(request.most);
    const outHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(response.headers)) outHeaders[k.toLowerCase()] = v;
    return { status: response.status, headers: outHeaders, body: bytes };
  };
}

export async function createObsidianNet(options: {
  readonly desktop: boolean;
  readonly requestUrl: (request: RequestUrlParam) => Promise<RequestUrlResponse>;
  readonly isOnline?: () => boolean;
  readonly maxConcurrent?: number;
  readonly maxBytes?: number;
  readonly signal: AbortSignal;
}): Promise<NetController> {
  let transport: NetTransport = createRequestUrlTransport(options.requestUrl);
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

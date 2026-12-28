import { Refusal } from "../../kernel/index.ts";
import type { Net, NetRequest, NetResponse } from "./contract.ts";

const DEFAULT_MAX_CONCURRENT = 6;
const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);
const OPEN_HEADERS = new Set(["accept", "accept-language", "content-type"]);
export const REDIRECT_CODES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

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
        if (scope.aborted) throw enabled ? stoppedRefusal() : offRefusal();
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

const phoneTransport: NetTransport = async (request, signal) => {
  if (typeof fetch !== "function" || typeof Request !== "function" || !("signal" in Request.prototype)
    || typeof Response !== "function" || !("body" in Response.prototype) || typeof ReadableStream !== "function") {
    throw new Refusal("off", {
      en: "This phone cannot stop a download or check its size while receiving it.",
      zh: "此手机不支持在下载过程中停止传输或检查响应大小。",
    });
  }
  const sent = { ...request.headers };
  const guarded = Object.keys(openHeaders(sent)).length < Object.keys(sent).length;
  const response = await fetch(request.url, {
    method: request.method ?? "GET",
    headers: sent,
    redirect: guarded ? "manual" : "follow",
    ...(request.body === undefined ? {} : { body: typeof request.body === "string" ? request.body : new Uint8Array(request.body) }),
    credentials: "omit",
    signal,
  });
  if (guarded && (response.type === "opaqueredirect" || REDIRECT_CODES.has(response.status))) {
    await response.body?.cancel();
    throw new Refusal("failed", {
      en: "This address leads to another address. On a phone, Orbit does not follow it with a key or other private headers.",
      zh: "此网址会跳转到另一个网址。在手机上，如果请求带有密钥或其他私密标头，Orbit 不会跟随跳转。",
    });
  }
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => { headers[key] = value; });
  const reader = response.body?.getReader();
  if (!reader) return { status: response.status, headers, body: new Uint8Array() };
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    if (Number(headers["content-length"]) > request.most) {
      await reader.cancel();
      throw tooLargeRefusal(request.most);
    }
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > request.most) {
        await reader.cancel();
        throw tooLargeRefusal(request.most);
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { status: response.status, headers, body };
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

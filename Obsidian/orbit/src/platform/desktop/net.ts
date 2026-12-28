import http from "node:http";
import https from "node:https";
import { Refusal } from "../../kernel/index.ts";
import type { NetRequest, NetResponse } from "../services/contract.ts";
import type { NetTransport } from "../services/net.ts";

const MAX_REDIRECTS = 5;
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

function stopped(): Refusal {
  return new Refusal("stopped", { en: "The network request was stopped.", zh: "网络请求已中止。" });
}

function tooLarge(most: number): Refusal {
  return new Refusal("too-large", {
    en: `The response exceeded the size limit (${most} bytes).`,
    zh: `响应内容超出大小限制（${most} 字节）。`,
  });
}

function normalizeHeaders(raw: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    out[key.toLowerCase()] = Array.isArray(value) ? value.join(", ") : value;
  }
  return out;
}

function stripSensitive(headers: Record<string, string>): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (lower === "authorization" || lower === "cookie" || lower === "proxy-authorization") continue;
    next[key] = value;
  }
  return next;
}

function sendOnce(
  url: URL,
  method: string,
  headers: Record<string, string>,
  body: string | Uint8Array | undefined,
  most: number,
  signal: AbortSignal,
): Promise<{ status: number; headers: Record<string, string>; body: Uint8Array }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(stopped());
    const client = url.protocol === "https:" ? https : http;
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      fn();
    };
    const req = client.request(url, { method, headers }, res => {
      const status = res.statusCode ?? 0;
      const resHeaders = normalizeHeaders(res.headers);
      if (REDIRECT_CODES.has(status) && resHeaders["location"]) {
        res.once("close", () => finish(() => resolve({ status, headers: resHeaders, body: new Uint8Array(0) })));
        res.destroy();
        return;
      }
      const declared = Number(resHeaders["content-length"]);
      if (Number.isFinite(declared) && declared > most) {
        req.destroy();
        res.destroy();
        return finish(() => reject(tooLarge(most)));
      }
      const chunks: Buffer[] = [];
      let total = 0;
      res.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > most) {
          req.destroy();
          res.destroy();
          finish(() => reject(tooLarge(most)));
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", () => {
        const joined = Buffer.concat(chunks, total);
        finish(() => resolve({
          status,
          headers: resHeaders,
          body: new Uint8Array(joined.buffer, joined.byteOffset, joined.byteLength),
        }));
      });
      res.on("error", () => {
        finish(() => reject(signal.aborted ? stopped() : new Refusal("failed", { en: "The network request failed.", zh: "网络请求失败。" })));
      });
    });
    const onAbort = () => {
      req.destroy();
      finish(() => reject(stopped()));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    req.on("error", () => {
      finish(() => reject(signal.aborted ? stopped() : new Refusal("failed", { en: "The network request failed.", zh: "网络请求失败。" })));
    });
    if (body !== undefined) req.end(body);
    else req.end();
  });
}

export const desktopNetTransport: NetTransport = async (request: NetRequest, signal: AbortSignal): Promise<NetResponse> => {
  let url = new URL(request.url);
  let method = (request.method ?? "GET").toUpperCase();
  let headers: Record<string, string> = request.headers ? { ...request.headers } : {};
  let body = request.body;

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const response = await sendOnce(url, method, headers, body, request.most, signal);
    const location = response.headers["location"];
    if (!REDIRECT_CODES.has(response.status) || !location) return response;
    if (redirects === MAX_REDIRECTS) {
      throw new Refusal("failed", { en: "Too many redirects.", zh: "重定向次数过多。" });
    }
    const nextUrl = new URL(location, url);
    if (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:") {
      throw new Refusal("invalid", { en: "Redirect target is not http or https.", zh: "重定向目标不是 http 或 https 地址。" });
    }
    if (nextUrl.origin !== url.origin) headers = stripSensitive(headers);
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")) {
      method = "GET";
      body = undefined;
    }
    url = nextUrl;
  }
  throw new Refusal("failed", { en: "Too many redirects.", zh: "重定向次数过多。" });
};

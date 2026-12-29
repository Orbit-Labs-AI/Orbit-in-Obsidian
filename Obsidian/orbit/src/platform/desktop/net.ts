import http from "node:http";
import https from "node:https";
import type { NetOpening } from "../../contracts/services.ts";
import { Refusal } from "../../kernel/index.ts";
import { elsewhereRefusal, openHeaders, REDIRECT_CODES, unsent, type NetTransport } from "../services/net.ts";

const MAX_REDIRECTS = 5;

function normalizeHeaders(raw: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    out[key.toLowerCase()] = Array.isArray(value) ? value.join(", ") : value;
  }
  return out;
}

function ask(
  url: URL,
  method: string,
  headers: Record<string, string>,
  body: NetOpening["body"],
  signal: AbortSignal,
  sentBefore: boolean,
): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const secure = url.protocol === "https:";
    let sent = sentBefore;
    const req = (secure ? https : http).request(url, { method, headers }, resolve);
    const stop = () => req.destroy(new Error("stopped"));
    const connected = () => {
      if (signal.aborted || req.destroyed) return;
      if (typeof body !== "function") { sent = true; return; }
      try {
        const data = body();
        if (signal.aborted || req.destroyed) return;
        sent = true;
        req.end(data);
      } catch (error) {
        reject(error);
        req.destroy();
      }
    };
    req.on("error", error => reject(sent ? error : unsent(error)));
    req.once("socket", socket => {
      const tls = "encrypted" in socket && socket.encrypted === true;
      if (!socket.connecting && (!tls || "authorized" in socket && socket.authorized)) return connected();
      const ready = tls ? "secureConnect" : "connect";
      socket.once(ready, connected);
      req.once("close", () => socket.off(ready, connected));
    });
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    req.once("close", () => signal.removeEventListener("abort", stop));
    if (typeof body !== "function") req.end(body);
  });
}

function close(response: http.IncomingMessage): Promise<void> {
  return new Promise(resolve => {
    if (response.closed) return resolve();
    response.once("close", resolve);
    response.destroy();
  });
}

export const desktopNetTransport: NetTransport = async (request, signal, follow, model) => {
  let url = new URL(request.url);
  let method = (request.method ?? "GET").toUpperCase();
  let headers: Record<string, string> = request.headers ? { ...request.headers } : {};
  let body = request.body;

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const response = await ask(url, method, headers, body, signal, redirects > 0);
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if (request.redirect === "manual" || !REDIRECT_CODES.has(status) || !location) return { status, headers: normalizeHeaders(response.headers), out: response };
    await close(response);
    if (!follow) throw elsewhereRefusal();
    if (redirects === MAX_REDIRECTS) {
      throw new Refusal("failed", { en: "Too many redirects.", zh: "重定向次数过多。" });
    }
    const nextUrl = new URL(location, url);
    if (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:") {
      throw new Refusal("invalid", { en: "Redirect target is not http or https.", zh: "重定向目标不是 HTTP 或 HTTPS 地址。" });
    }
    if (model && (nextUrl.protocol !== "https:" || nextUrl.port || nextUrl.username || nextUrl.password || !/(^|\.)(huggingface|hf)\.co$/.test(nextUrl.hostname))) throw elsewhereRefusal();
    if (nextUrl.origin !== url.origin) headers = { ...openHeaders(headers), ...model && headers.range && { range: headers.range } };
    if (status === 303 || ((status === 301 || status === 302) && method === "POST")) {
      method = "GET";
      body = undefined;
    }
    url = nextUrl;
  }
  throw new Refusal("failed", { en: "Too many redirects.", zh: "重定向次数过多。" });
};

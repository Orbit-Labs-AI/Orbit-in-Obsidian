import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { LocalDoor } from "../../contracts/tool.ts";

const MAX_BODY_BYTES = 1_048_576;
const HOST_LOOPBACK = "127.0.0.1";

function normalizedHeaders(raw: IncomingMessage["headers"]): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") out[key.toLowerCase()] = value;
    else if (Array.isArray(value)) out[key.toLowerCase()] = value.join(", ");
  }
  return out;
}

function validHost(host: string | undefined, port: number): boolean {
  if (!host) return false;
  const trimmed = host.trim().toLowerCase();
  return trimmed === `127.0.0.1:${port}` || trimmed === `localhost:${port}` || trimmed === `[::1]:${port}`;
}

function respond(res: ServerResponse, status: number, body: string, headers: Readonly<Record<string, string>> = {}): void {
  if (res.writableEnded) return;
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...headers });
  res.end(body);
}

export function createLocalDoor(): LocalDoor {
  return {
    listen(port, take, signal) {
      return new Promise((resolve, reject) => {
        if (signal.aborted) {
          reject(new Error("aborted"));
          return;
        }
        let boundPort = port ?? 0;
        const server = createServer((req, res) => {
          const headers = normalizedHeaders(req.headers);
          if ("origin" in headers) {
            respond(res, 403, JSON.stringify({ error: "Browser origins are forbidden" }));
            return;
          }
          if (!validHost(headers["host"], boundPort)) {
            respond(res, 403, JSON.stringify({ error: "Invalid Host header" }));
            return;
          }
          const url = req.url?.split("?")[0] ?? "";
          if (url !== "/mcp") {
            respond(res, 404, JSON.stringify({ error: "Not found" }));
            return;
          }
          if (req.method !== "POST") {
            respond(res, 405, JSON.stringify({ error: "Method not allowed" }), { allow: "POST" });
            return;
          }

          const contentLength = headers["content-length"] ? Number(headers["content-length"]) : NaN;
          if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
            respond(res, 413, JSON.stringify({ error: "Payload too large" }));
            req.destroy();
            return;
          }

          const chunks: Buffer[] = [];
          let total = 0;
          let overflow = false;
          const requestController = new AbortController();
          const onClose = () => requestController.abort();
          const onOuterAbort = () => requestController.abort();
          res.once("close", onClose);
          signal.addEventListener("abort", onOuterAbort, { once: true });

          const cleanup = () => {
            res.off("close", onClose);
            signal.removeEventListener("abort", onOuterAbort);
          };

          req.on("data", (chunk: Buffer) => {
            if (overflow) return;
            total += chunk.byteLength;
            if (total > MAX_BODY_BYTES) {
              overflow = true;
              cleanup();
              respond(res, 413, JSON.stringify({ error: "Payload too large" }));
              req.destroy();
              return;
            }
            chunks.push(chunk);
          });

          req.on("end", () => {
            if (overflow) return;
            const body = Buffer.concat(chunks, total).toString("utf8");
            void Promise.resolve(take({ headers, body }, requestController.signal))
              .then(reply => {
                cleanup();
                respond(res, reply.status, reply.body, reply.headers);
              })
              .catch(() => {
                cleanup();
                respond(res, 500, JSON.stringify({ error: "Internal error" }));
              });
          });

          req.on("error", () => {
            requestController.abort();
            cleanup();
            if (!res.writableEnded) res.destroy();
          });
        });

        const closeServer = () => {
          server.close();
          if (typeof server.closeAllConnections === "function") server.closeAllConnections();
        };

        server.once("error", error => {
          signal.removeEventListener("abort", closeServer);
          reject(error);
        });

        server.listen(port ?? 0, HOST_LOOPBACK, () => {
          const address = server.address();
          if (!address || typeof address === "string") {
            closeServer();
            reject(new Error("Could not determine listening port"));
            return;
          }
          boundPort = address.port;
          if (signal.aborted) {
            closeServer();
            reject(new Error("aborted"));
            return;
          }
          signal.addEventListener("abort", closeServer, { once: true });
          resolve({ port: boundPort });
        });
      });
    },
  };
}

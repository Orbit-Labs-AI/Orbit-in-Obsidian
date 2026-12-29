import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import { test, type TestContext } from "node:test";
import { gzipSync, deflateSync, brotliCompressSync } from "node:zlib";
import { createWeb, type DesktopWeb, type Hop } from "../../../src/platform/net/channel.ts";
import { chooseProxy, socketTransport } from "../../../src/platform/desktop/web.ts";
import { verifyAddress } from "../../../src/platform/desktop/web-dns.ts";

const url = "https://public.example/path?key=1";
const ip = "93.184.216.34";
const request = { url, kind: "page" as const, most: 8192 };
const later = (ms: number, run: () => void) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};
const life = new AbortController();
function web(send: DesktopWeb["send"], proxy = "DIRECT", address = ip) {
  return createWeb({ signal: life.signal, later, online: () => true, ports: {
    send, proxy: async () => proxy, lookup: async () => [address], verify: async () => { throw new Error("unexpected"); },
  } });
}

async function listen(t: TestContext, server: net.Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}

test("Chromium cannot select a different local service for a page", { tags: ["host.safe-fetch"] }, async () => {
  const result = await chooseProxy("https://public.example", async () => "PROXY 127.0.0.1:7890; DIRECT");
  assert.equal(result, "PROXY 127.0.0.1:7890; DIRECT");
  await assert.rejects(chooseProxy("https://public.example", async origin =>
    origin.includes("public.example") ? "PROXY 127.0.0.1:8888" : "DIRECT"), { code: "proxy" });
});

test("HTTP and SOCKS tunnels carry the verified number, not a second hostname lookup", { tags: ["host.safe-fetch"] }, async t => {
  for (const route of ["PROXY", "SOCKS5"]) {
    const server = net.createServer(socket => {
      socket.once("data", chunk => {
        if (route === "PROXY") {
          assert.equal(chunk.toString(), "CONNECT " + ip + ":443 HTTP/1.1\r\nHost: " + ip + ":443\r\n\r\n");
          socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
        } else {
          assert.deepEqual([...chunk], [5, 1, 0]);
          socket.write(Buffer.from([5, 0]));
          socket.once("data", bytes => {
            assert.deepEqual([...bytes], [5, 1, 0, 1, 93, 184, 216, 34, 1, 187]);
            socket.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          });
        }
      });
    });
    const port = await listen(t, server);
    let bound = "";
    const send = socketTransport({ secure(raw, host) { bound = host; raw.destroy(); throw new Error("end of fixture"); } });
    await assert.rejects(web(send, route + " 127.0.0.1:" + port).fetch(request, life.signal), { code: "failed" });
    assert.equal(bound, "public.example");
  }
});

test("a proxy asking for credentials never gets a retry or direct fallback", { tags: ["host.safe-fetch"] }, async t => {
  let connects = 0;
  const port = await listen(t, net.createServer(socket => {
    connects++;
    socket.once("data", () => socket.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n"));
  }));
  await assert.rejects(web(socketTransport(), "PROXY 127.0.0.1:" + port + "; DIRECT").fetch(request, life.signal), { code: "proxy" });
  assert.equal(connects, 1);
});

test("isolated socket preserves Host but not cookies, decodes gzip, deflate and br, rejects truncated or oversized data", { tags: ["host.safe-fetch"] }, async t => {
  const body = Buffer.from("hello".repeat(800));
  const replies = [
    ["gzip", gzipSync(body)], ["deflate", deflateSync(body)], ["br", brotliCompressSync(body)],
    ["gzip", gzipSync(body).subarray(0, -6)], ["gzip", gzipSync(Buffer.alloc(8193))], ["zstd", body],
  ] as const;
  let n = 0;
  const port = await listen(t, http.createServer((req, res) => {
    assert.equal(req.url, "/path?key=1");
    assert.equal(req.headers.host, "public.example");
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.headers.referer, undefined);
    const [encoding, bytes] = replies[n++]!;
    res.writeHead(200, { "Content-Encoding": encoding, "Set-Cookie": "auth=secret", "Content-Length": bytes.length });
    res.end(bytes);
  }));
  const send = socketTransport({
    dial(address, number) {
      assert.equal(address, ip);
      assert.equal(number, 443);
      return net.connect(port, "127.0.0.1");
    },
    secure: socket => socket,
  });
  const source = web(send);
  for (let i = 0; i < 3; i++) {
    const reply = await source.fetch(request, life.signal);
    assert.equal(reply.headers["set-cookie"], undefined);
    assert.equal(Buffer.from(reply.body).equals(body), true);
  }
  for (const code of ["failed", "too-large", "failed"]) await assert.rejects(source.fetch(request, life.signal), { code });
});

test("pinned DNS-over-HTTPS checks both address families and rejects incomplete answers", { tags: ["host.safe-fetch"] }, async () => {
  const families: number[] = [];
  const resolver = async (hop: Hop) => {
    assert.equal(hop.address, "223.5.5.5");
    const query = Buffer.from(hop.url.searchParams.get("dns")!, "base64url");
    const family = query.readUInt16BE(query.length - 4);
    families.push(family);
    query.writeUInt16BE(0x8180, 2);
    query.writeUInt16BE(1, 6);
    const data = family === 1 ? Buffer.from([93, 184, 216, 34]) : Buffer.alloc(16);
    const packet = Buffer.concat([query, Buffer.from([192, 12, 0, family, 0, 1, 0, 0, 0, 1, 0, data.length]), data]);
    return { status: 200, headers: {}, out: (async function* () { yield packet; })() };
  };
  await assert.rejects(verifyAddress("public.example", life.signal, resolver), { code: "blocked-address" });
  assert.deepEqual(families, [1, 28]);
  await assert.rejects(verifyAddress("public.example", life.signal, async () =>
    ({ status: 200, headers: {}, out: (async function* () { yield new Uint8Array(1); })() })), { code: "blocked-address" });
});

test("a redirect closes a compressed body before parsing it, and the final head closes early", { tags: ["host.safe-fetch"] }, async t => {
  const closed = Promise.withResolvers<void>();
  const server = http.createServer((req, res) => {
    if (req.url !== "/other") {
      res.writeHead(301, { Location: "/other", "Content-Encoding": "gzip" });
      res.end("not a gzip stream");
      return;
    }
    res.writeHead(200, { "Content-Encoding": "gzip" });
    res.write(gzipSync("<head><title>Done</title></head>"));
    res.once("close", () => closed.resolve());
  });
  const port = await listen(t, server);
  const send = socketTransport({ dial: () => net.connect(port, "127.0.0.1"), secure: socket => socket });
  const reply = await web(send).fetch({ ...request, kind: "head" }, life.signal);
  assert.deepEqual(reply.route, ["direct", "direct"]);
  assert.equal(new TextDecoder().decode(reply.body), "<head><title>Done</title></head>");
  await closed.promise;
});

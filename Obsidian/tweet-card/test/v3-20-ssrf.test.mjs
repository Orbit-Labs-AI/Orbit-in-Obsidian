import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import test from "node:test";
import { loadPlugin, network } from "./load-plugin.mjs";

const { fetchable, request } = loadPlugin(["fetchable", "request"]);

test("V3-20: fetchable blocks IPv6-mapped IPv4, NAT64, 6to4, Teredo, benchmark, carrier-grade, and documentation IPs", () => {
  const blocked = [
    "http://127.0.0.1/",
    "http://10.0.0.1/",
    "http://172.16.0.1/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://100.64.0.1/",
    "http://192.0.0.1/",
    "http://192.0.2.1/",
    "http://198.18.0.1/",
    "http://198.19.255.254/",
    "http://198.51.100.1/",
    "http://203.0.113.1/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[::ffff:7f00:1]/",
    "http://[::ffff:169.254.169.254]/",
    "http://[64:ff9b::10.0.0.1]/",
    "http://[64:ff9b:1::192.168.1.1]/",
    "http://[2002:7f00:0001::]/",
    "http://[2002:0a00:0001::]/",
    "http://[2001::1]/",
    "http://[2001:db8::1]/",
    "http://[fc00::1]/",
    "http://[fd12:3456:789a::1]/",
    "http://[fe80::1]/",
    "http://user:pass@example.com/",
    "ftp://1.1.1.1/",
  ];
  for (const url of blocked) {
    assert.equal(fetchable(url), false, `expected blocked: ${url}`);
  }

  const allowed = [
    "https://1.1.1.1/",
    "https://[2606:4700:4700::1111]/",
    "https://example.com/path",
  ];
  for (const url of allowed) {
    assert.equal(fetchable(url), true, `expected allowed: ${url}`);
  }
});

test("V3-20: nodeRequest validates pinned DNS IPs, blocks redirects to private IPs, enforces max hops, destroys on timeout, and truncates oversized bodies", async () => {
  // 1) DNS lookup resolving an innocent hostname to a private or mapped IPv6-IPv4 must be rejected before connecting.
  let connectCount = 0;
  const { request: dnsBlockedReq } = loadPlugin(["request"], {
    overrides: {
      "node:dns": {
        lookup: (_host, _opts, cb) => cb(null, [{ address: "::ffff:169.254.169.254", family: 6 }]),
      },
      "node:http": {
        request: () => {
          connectCount += 1;
          return new EventEmitter();
        },
      },
      "node:https": {
        request: () => {
          connectCount += 1;
          return new EventEmitter();
        },
      },
    },
  });

  const prevUseNode = network.useNode;
  network.useNode = true;
  try {
    await assert.rejects(
      () => dnsBlockedReq("https://public-alias.example/secret", { validateUrl: fetchable }),
      /blocked-address/i,
    );
    assert.equal(connectCount, 0, "must never open socket to SSRF target returned by DNS");

    // 2) Manual redirect validation against a real local server:
    const srv = http.createServer((req, res) => {
      if (req.url === "/redir-private") {
        res.writeHead(302, { Location: "http://127.0.0.1/admin" });
        res.end();
        return;
      }
      if (req.url === "/loop") {
        res.writeHead(302, { Location: "/loop" });
        res.end();
        return;
      }
      if (req.url === "/huge") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("A".repeat(32 * 1024));
        return;
      }
      if (req.url === "/slow") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.write("partial");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("ok");
    });

    await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const { port } = srv.address();

    // Load fetch with mocked public DNS resolution (to exercise real DNS SSRF check!) and local HTTP transport pointed at `srv`.
    const { request: realTransportReq } = loadPlugin(["request"], {
      overrides: {
        "node:dns": {
          lookup: (_host, _opts, cb) => cb(null, [{ address: "93.184.216.34", family: 4 }]),
        },
        "node:http": {
          request: (opts, cb) => http.request({
            method: opts.method,
            headers: opts.headers,
            hostname: "127.0.0.1",
            port,
            path: opts.path,
            signal: opts.signal,
          }, cb),
        },
      },
    });

    // Validate HTTP test-server URLs with fetchable()'s exact IP/hostname rules by mapping http->https (keeping loopback redirect blocked!).
    const validateTestHttpUrl = (u) => {
      try {
        const parsed = new URL(u);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
        return fetchable(`https://${parsed.hostname}${parsed.pathname}${parsed.search}`);
      } catch {
        return false;
      }
    };

    try {
      // Streaming cap truncates oversized responses without buffering full 32 KB.
      const hugeRes = await realTransportReq("http://public.example/huge", {
        maxBytes: 1024,
        truncate: true,
        validateUrl: validateTestHttpUrl,
      });
      assert.equal(hugeRes.status, 200);
      assert.ok(Buffer.byteLength(hugeRes.text, "utf8") <= 1024, `expected <= 1024 bytes, got ${hugeRes.text.length}`);

      // Redirect to private loopback target must be rejected before second hop connects!
      await assert.rejects(
        () => realTransportReq("http://public.example/redir-private", { validateUrl: validateTestHttpUrl }),
        /blocked-redirect|blocked-address|redirect/i,
      );

      // Too many redirects fails at hop limit.
      await assert.rejects(
        () => realTransportReq("http://public.example/loop", { maxRedirects: 3, validateUrl: validateTestHttpUrl }),
        /too-many-redirects|redirect/i,
      );

      // Timeout aborts and destroys the request socket.
      await assert.rejects(
        () => realTransportReq("http://public.example/slow", { timeout: 80, validateUrl: validateTestHttpUrl }),
      );
    } finally {
      srv.closeAllConnections?.();
      await new Promise((resolve) => srv.close(resolve));
    }
  } finally {
    network.useNode = prevUseNode;
  }
});

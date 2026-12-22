import assert from "node:assert/strict";
import test from "node:test";
import { createSandbox } from "../../orbit-testkit/loader.cjs";
import { cards } from "./cards.mjs";
import { allowTestHttp, loopback, PUBLIC_IP } from "./http.mjs";

test("fetchable blocks IPv6-mapped IPv4, NAT64, 6to4, Teredo, benchmark, carrier-grade, and documentation IPs", () => {
  const { fetchable } = createSandbox({}).source("tweet-card/src/links.js");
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

test("a request checks the pinned address, rejects private redirects and loops, limits bytes and closes on timeout", async (t) => {
  const { network, source, clock } = cards(t, {
    addresses: { "public-alias.example": "::ffff:169.254.169.254", "public.example": PUBLIC_IP },
  });
  const { request } = source("fetch");
  const { fetchable } = source("links");
  const transport = network.builtins.http;
  const fake = transport.request;
  const https = t.mock.method(network.builtins.https, "request");
  const opening = t.mock.method(transport, "request");
  await assert.rejects(request("https://public-alias.example/secret", { validateUrl: fetchable }), /blocked-address/i);
  assert.equal(https.mock.callCount() + opening.mock.callCount(), 0, "no connection to a blocked address");
  opening.mock.restore();

  const url = "http://public.example";
  const validateUrl = allowTestHttp(fetchable);
  const huge = "A".repeat(32 * 1024);
  const privateTarget = "http://127.0.0.1/admin";
  const partial = Promise.withResolvers();
  const local = await loopback(t, (req, res) => {
    if (req.url === "/redir-private" || req.url === "/loop") {
      res.writeHead(302, { Location: req.url === "/loop" ? "/loop" : privateTarget });
      res.end();
    } else if (req.url === "/slow") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.write("partial", () => partial.resolve());
    } else {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(req.url === "/huge" ? huge : "ok");
    }
  });
  network.route("GET", url + "/huge", { text: huge });
  network.redirect("GET", url + "/redir-private", privateTarget);
  network.redirect("GET", url + "/loop", "/loop");
  network.route("GET", url + "/slow", { text: "partial", latency: 1000 });

  for (const send of [local, fake]) {
    const opening = t.mock.method(transport, "request", send);
    const response = await request(url + "/huge", { maxBytes: 1024, truncate: true, validateUrl });
    assert.equal(response.status, 200);
    assert.equal(response.text, huge.slice(0, 1024));
    await assert.rejects(request(url + "/redir-private", { validateUrl }), /blocked-redirect|blocked-address|redirect/i);
    await assert.rejects(request(url + "/loop", { maxRedirects: 3, validateUrl }), /too-many-redirects|redirect/i);
    const timeout = assert.rejects(request(url + "/slow", { timeout: 80, validateUrl }), /timeout/);
    if (send === local) await partial.promise;
    else await clock.advance(0);
    const slow = opening.mock.calls.at(-1).result;
    await clock.advance(80);
    await timeout;
    assert.ok(slow.destroyed);
    assert.equal(network.pending(), 0);
    opening.mock.restore();
  }
});

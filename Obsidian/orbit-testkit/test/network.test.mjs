import assert from "node:assert/strict";
import { test } from "node:test";
import { createClock } from "../clock.mjs";
import { createSandbox } from "../loader.cjs";
import { createNetwork } from "../network.mjs";

const url = "https://example.test/start";

test("all transports stay offline, share routes and consume the same one-shot failure", async () => {
  const net = createNetwork();
  net.route("GET", url, { json: { text: "你好" } });
  net.failNext("GET", url, "ECONNRESET");
  await assert.rejects(net.fetch(url), { code: "ECONNRESET" });
  assert.equal((await net.requestUrl(url)).json.text, "你好");
  assert.equal((await (await net.fetch(url)).json()).text, "你好");
  await assert.rejects(net.fetch("https://missing.test/"), /No offline route/);
  assert.equal(net.calls.length, 4);
  assert.equal(net.pending(), 0);
});

test("redirects apply the right method, handle manual mode and stop loops", async () => {
  const net = createNetwork();
  net.redirect("POST", url, "/end", 303);
  net.route("GET", "https://example.test/end", request => ({ text: request.method }));
  assert.equal(await (await net.fetch(url, { method: "POST", body: "send" })).text(), "GET");
  const manual = await net.fetch(url, { method: "POST", redirect: "manual" });
  assert.equal(manual.status, 303);
  net.redirect("GET", url, "/start");
  await assert.rejects(net.fetch(url), /redirects/);
});

test("rate limits expire on the virtual clock and abort releases the latency timer", async () => {
  const clock = createClock();
  const net = createNetwork({ clock, latency: 30 });
  net.route("GET", url, { text: "done" });
  net.limit("GET", url, 2000);
  const first = await clock.until(net.requestUrl({ url, throw: false }));
  assert.equal(first.status, 429);
  assert.equal(first.headers["retry-after"], "2");
  await assert.rejects(clock.until(net.requestUrl(url)), { status: 429 });
  await clock.advance(2000);
  const controller = new AbortController();
  const pending = net.fetch(url, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(clock.pending().length, 0);
  assert.equal((await clock.until(net.requestUrl(url))).text, "done");
});

test("the real Projects transport receives a byte stream, HTTP redirects and its own timeout", async () => {
  const net = createNetwork();
  const { createTransport } = createSandbox({}, { builtins: net.builtins }).source("orbit-projects/src/github.js");
  const send = createTransport({ timeoutMs: 20 });
  const target = "https://api.github.com/user";
  net.route("GET", target, { text: "body" });
  assert.equal((await send({ url: target })).text, "body");
  net.redirect("GET", target, "/there");
  assert.equal((await send({ url: target })).redirected, true);
  net.route("GET", target, { text: "late", latency: 30 });
  await assert.rejects(net.clock.until(send({ url: target })), /timed out/);
  send.destroy();
  assert.equal(net.pending(), 0);
  assert.equal(net.clock.pending().length, 0);
});

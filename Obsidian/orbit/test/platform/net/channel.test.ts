import assert from "node:assert/strict";
import test from "node:test";
import { Refusal } from "../../../src/kernel/index.ts";
import { createNetController } from "../../../src/platform/services/net.ts";
import { createWeb } from "../../../src/platform/net/channel.ts";
import type { DesktopWeb, Hop, Reply, WebPorts } from "../../../src/platform/net/channel.ts";
import { World } from "../../kit/world/world.ts";

const signal = new AbortController().signal;
const url = "https://public.example/";
const request = { url, most: 9e6, kind: "head" as const };
const ip = "93.184.216.34";
const fake0 = "198.18.0.2";
const text = (s: string) => new TextEncoder().encode(s);
const answer = (body = text("ok"), location?: string): Reply => ({
  status: location ? 302 : 200, headers: location ? { location } : {},
  out: (async function* () { yield body; })(),
});
const desktop: DesktopWeb = {
  lookup: async () => [ip], proxy: async () => "DIRECT",
  verify: async () => ({ kind: "public", addresses: [ip] }), send: async () => answer(),
};
function fixture(web: WebPorts, maxConcurrent = 6) {
  const world = new World();
  let online = true;
  const service = createWeb({ signal, ports: web, maxConcurrent, online: () => online, later: world.later.bind(world) });
  return { world, service, setOnline: (value: boolean) => { online = value; },
    get: (address = url, stop = signal) => service.fetch({ ...request, url: address }, stop) };
}

const refused = (code: string) => (e: unknown) =>
  e instanceof Refusal && e.code === code && !!e.says.en && !!e.says.zh;

test("URL and all resolver results must be public before a connection", { tags: ["host.safe-fetch"] }, async () => {
  const sent: string[] = [];
  let addresses = [ip];
  const { get } = fixture({ ...desktop, lookup: async () => addresses, send: async h => { sent.push(h.address ?? ""); return answer(); } });
  for (const invalid of ["http://a.org", "file:///x", "https://a.org:80", "https://user:pass@example.org", "https://localhost",
    "https://foo.local.", "https://site.lan", "https://metadata.goog", "https://x.home.arpa", "https://foo.internal"]) {
    await assert.rejects(get(invalid), refused("blocked-url"), invalid);
  }
  for (const host of ["0.0.0.1", "10.0.0.1", "127.0.0.1", "192.168.1.1", "172.16.0.1", "169.254.169.254",
    "100.64.0.1", "192.0.0.1", "192.0.2.1", "192.88.99.1", "198.51.100.1", "203.0.113.1", "239.0.0.1",
    "::", "::1", "::ffff:169.254.169.254", "::ffff:7f00:1", "64:ff9b::10.0.0.1", "64:ff9b:1::192.168.1.1",
    "2002:7f00:1::", "2001::1", "2001:db8::1", "3fff::1", "fc00::1", "fd12:3456:789a::1", "fe80::1", "ff02::1"]) {
    await assert.rejects(get("https://" + (host.includes(":") ? "[" + host + "]" : host)), refused("blocked-address"), host);
    addresses = [ip, host];
    await assert.rejects(get(), refused("blocked-address"), host);
  }
  for (const host of ["0x7f000001", "0177.1", "127.1", "2130706433", "198.18.0.1", "198.19.255.254", "[2001:2::1]"]) {
    await assert.rejects(get("https://" + host), refused("blocked-address"));
  }
  assert.deepEqual(sent, []);
  await get("https://1.1.1.1");
  await get("https://[2606:4700:4700::1111]");
  assert.deepEqual(sent, ["1.1.1.1", "2606:4700:4700::1111"]);
});

test("each hop pins a checked IP and rechecks even the same host", { tags: ["host.safe-fetch"] }, async () => {
  let lookups = 0;
  const sent: Hop[] = [];
  const { get } = fixture({ ...desktop, lookup: async () => [lookups++ ? "10.0.0.1" : ip],
    send: async h => { sent.push(h); return answer(undefined, "/next"); } });
  await assert.rejects(get(), refused("blocked-address"));
  assert.deepEqual(sent.map(s => s.address), [ip]);
  assert.equal(lookups, 2);
  for (const target of ["https://[::1]", "http://other.example", "https://user@other.example", "/loop"]) {
    let count = 0;
    const { get } = fixture({ ...desktop, send: async () => { count++; return answer(undefined, target); } });
    await assert.rejects(get(), refused("blocked-redirect"));
    assert.equal(count, target === "/loop" ? 6 : 1);
  }
});

test("a trusted resolver proves every address public, while the system's fake address is the path", { tags: ["host.safe-fetch"] }, async () => {
  for (const fake of ["198.18.0.2", "198.19.255.254", "2001:2::1"]) {
    const sent: Hop[] = [];
    const { get } = fixture({ ...desktop, lookup: async () => [fake],
      verify: async () => ({ kind: "public", addresses: [ip] }), send: async h => { sent.push(h); return answer(); } });
    const reply = await get();
    assert.equal(reply.route?.[0], "verified");
    assert.equal(sent[0]?.address, fake);
    assert.equal(sent[0]?.allowSynthetic, true);
    assert.equal(sent[0]?.proxy, undefined);
    assert.deepEqual(sent[0]?.checkAddresses, [ip]);
  }
  for (const verified of [[], [fake0], ["127.0.0.1"], [ip, "::1"], ["not-an-ip"]]) {
    let sends = 0;
    const { get } = fixture({ ...desktop, lookup: async () => [fake0],
      verify: async () => ({ kind: "public", addresses: verified }),
      send: async () => { sends++; return answer(); } });
    await assert.rejects(get(), refused("blocked-address"));
    assert.equal(sends, 0);
  }
});

test("one private or reserved system answer refuses on every path, including a mixed fake and private answer", { tags: ["host.safe-fetch"] }, async () => {
  for (const route of ["DIRECT", "PROXY 127.0.0.1:7890"]) {
    for (const lookup of [["10.0.0.1"], ["198.18.0.5", "192.168.1.50"], ["198.18.0.5", "fd00::1"]]) {
      let sends = 0, proofs = 0;
      const { get } = fixture({ ...desktop, proxy: async () => route, lookup: async () => lookup,
        verify: async () => { proofs++; return { kind: "public", addresses: [ip] }; },
        send: async () => { sends++; return answer(); } });
      await assert.rejects(get(), refused("blocked-address"));
      assert.equal(sends, 0);
      assert.equal(proofs, 0);
    }
  }
});

test("behind a proxy the site goes by name, and an unreachable resolver blocks nothing", { tags: ["host.safe-fetch"] }, async () => {
  for (const [route, label, host] of [["PROXY proxy.example:8080", "http", "proxy.example"], ["SOCKS5 [::1]:7891", "socks5", "::1"]] as const) {
    for (const proof of [{ kind: "public" as const, addresses: [ip] }, { kind: "unreachable" as const }]) {
      const sent: Hop[] = [];
      const { get } = fixture({ ...desktop, proxy: async () => route,
        verify: async (_name, _signal, proxy) => { assert.equal(proxy?.host, host); return proof; },
        send: async h => { sent.push(h); return answer(); } });
      const reply = await get();
      assert.equal(reply.route?.[0], proof.kind === "public" ? label + "-verified" : label);
      assert.equal(sent[0]?.name, "public.example");
      assert.equal(sent[0]?.address, undefined);
      assert.deepEqual(sent[0]?.checkAddresses, [ip]);
      assert.equal(sent[0]?.proxy?.host, host);
      assert.equal(sent[0]?.allowSynthetic, undefined);
    }
  }
});

test("no exception from a note, agent or injected list can open a LAN address", { tags: ["host.safe-fetch"] }, async () => {
  const sent: string[] = [];
  const ports = { ...desktop, allowed: () => ["printer.lan", "hidden.example"],
    lookup: async (host: string) => host === "public.example" ? [ip] : ["192.168.0.7"],
    send: async (h: Hop) => { sent.push(h.address ?? ""); return answer(undefined, "https://printer.lan"); } };
  const { get, service } = fixture(ports);
  await assert.rejects(get("https://printer.lan"), refused("blocked-url"));
  await assert.rejects(get(), refused("blocked-redirect"));
  await assert.rejects(service.fetch({ ...request, url: "https://hidden.example", ...{ allowed: ["hidden.example"] } }, signal),
    refused("blocked-address"));
  assert.deepEqual(sent, [ip]);
});

test("the proxy receives the host's name; local DNS failure does not block it", { tags: ["host.safe-fetch"] }, async () => {
  let local = 0;
  const sent: Hop[] = [];
  const { get, service } = fixture({ ...desktop, proxy: async () => "PROXY proxy.example:8080",
    lookup: async () => { local++; throw new Error("offline"); },
    verify: async (_name, _signal, proxy) => { assert.equal(proxy?.host, "proxy.example"); return { kind: "unreachable" }; },
    send: async hop => { sent.push(hop); return answer(); },
  });
  assert.equal(service.needsPress, false);
  assert.deepEqual((await get()).route, ["http"]);
  assert.equal(sent[0]?.name, "public.example");
  assert.equal(sent[0]?.address, undefined);
  assert.deepEqual(sent[0]?.checkAddresses, []);
  assert.equal(local, 1);
  const tun = fixture({ ...desktop, lookup: async () => ["198.18.10.10", "2001:2::5"] });
  assert.deepEqual((await tun.get()).route, ["verified"]);
});

test("no caller headers, credentials or fragments, no page-selected proxy", { tags: ["host.safe-fetch"] }, async () => {
  let proxy = "DIRECT";
  const sent: Hop[] = [];
  const { service, get } = fixture({ ...desktop, proxy: async () => proxy, send: async h => { sent.push(h); return answer(); } });
  const headers = { Authorization: "secret", Cookie: "private", Referer: "notes", Host: "vault", "User-Agent": "note" };
  const forged = { ...request, url: url + "#vault", headers };
  await service.fetch(forged, signal);
  assert.equal(sent[0]?.url.href, url);
  assert.deepEqual(sent[0]?.headers, { "User-Agent": "Orbit/1.0", "Accept-Encoding": "gzip, deflate, br" });
  for (proxy of ["PROXY proxy.example/path:80", "PROXY evil@host:443", "PROXY 127.0.0.1:1@evil", "SOCKS invalid; DIRECT"]) {
    await assert.rejects(get(), refused("proxy"));
  }
  assert.equal(sent.length, 1);
});

test("eight seconds includes DNS; fifteen includes the queue and response; offline sends nothing", { tags: ["host.safe-fetch"] }, async () => {
  const never = new Promise<never>(() => {});
  let calls = 0;
  const { world, get, setOnline } = fixture({ ...desktop, lookup: async () => { calls++; return never; } });
  setOnline(false);
  await assert.rejects(get(), refused("off"));
  assert.equal(calls, 0);
  setOnline(true);
  const start = world.now;
  await world.finish(assert.rejects(get(), refused("too-long")));
  assert.equal(world.now - start, 8000);
  assert.equal(world.waiting, 0);
  const slow = fixture({ ...desktop, send: async () => ({ ...answer(), out: (async function* () { await never; })() }) }, 1);
  const began = slow.world.now;
  await slow.world.finish(Promise.all([slow.get(), slow.get()].map(p => assert.rejects(p, refused("too-long")))));
  assert.equal(slow.world.now - began, 15000);
  assert.equal(slow.world.waiting, 0);
});

test("two streams per host, bounded globally; cancelling releases waiting and active calls", { tags: ["host.safe-fetch"] }, async () => {
  const started: AbortSignal[] = [];
  const { world, get } = fixture({ ...desktop, send: async h => { started.push(h.signal); return new Promise(() => {}); } }, 4);
  const stop = new AbortController();
  const calls = Array.from({ length: 6 }, (_, i) => assert.rejects(get(i > 2 ? "https://" + i + ".example" : url, stop.signal), refused("stopped")));
  await world.run(world.now);
  assert.equal(started.length, 4);
  stop.abort();
  await Promise.all(calls);
  assert.ok(started.every(s => s.aborted));
  assert.equal(world.waiting, 0);
});

test("page heads truncate; full pages and images refuse over the limit", { tags: ["host.safe-fetch"] }, async () => {
  for (const [kind, k] of [["head", 512], ["page", 2048], ["picture", 8192]] as const) {
    const n = k * 1024;
    const { service, world } = fixture({ ...desktop, send: async () => ({ ...answer(new Uint8Array(n + 1)), headers: { "content-length": String(n + 1) } }) });
    const result = service.fetch({ ...request, kind }, signal);
    if (kind === "head") assert.equal((await result).body.length, n);
    else await assert.rejects(result, refused("too-large"));
    assert.equal(world.waiting, 0);
  }
});

test("phone requestUrl reports what it cannot check and never imports desktop sockets", { tags: ["host.safe-fetch"] }, async () => {
  let calls = 0;
  const { get, service } = fixture({ requestUrl: async input => {
    calls++;
    assert.equal(input.url, url);
    return { status: 200, headers: {}, arrayBuffer: new ArrayBuffer(2) };
  } });
  await assert.rejects(get("https://127.0.0.1"), refused("blocked-address"));
  assert.equal(service.needsPress, true);
  const reply = await service.fetch(request, signal);
  assert.equal(calls, 1);
  assert.deepEqual(reply.route, ["phone"]);
  assert.match(reply.unchecked!.en, /redirect/i);
  assert.match(reply.unchecked!.zh, /跳转/);
});

test("the real head end stops split UTF-16, not lookalikes in raw text, attributes or comments", { tags: ["host.safe-fetch"] }, async () => {
  const html = '\uFEFF<head><!-- <body> --><title>Why <body> matters</title><base data-tip = "> </head>">'
    + "<style>p::after {content: '<body>'}</style><script>let s = '</head>'</script></head>";
  const bytes = Buffer.from(html, "utf16le");
  let closed = false;
  const { get } = fixture({ ...desktop, send: async () => ({
    ...answer(), out: (async function* () {
      try {
        for (const b of bytes) yield Uint8Array.of(b);
        throw new Error("read past the head");
      } finally { closed = true; }
    })(),
  }) });
  assert.deepEqual((await get()).body, new Uint8Array(bytes));
  assert.ok(closed);
});

test("phone cancellation suppresses late results without lending a live request's slot", { tags: ["host.safe-fetch"] }, async () => {
  let calls = 0;
  const pending = Promise.withResolvers<{ status: number; headers: Record<string, string>; arrayBuffer: ArrayBuffer }>();
  const { service, world } = fixture({ requestUrl: async () => { calls++; return pending.promise; } }, 1);
  const stop = new AbortController();
  const first = assert.rejects(service.fetch(request, stop.signal), refused("stopped"));
  await world.run(world.now);
  stop.abort();
  await first;
  const next = service.fetch(request, signal);
  await world.run(world.now);
  assert.equal(calls, 1);
  pending.resolve({ status: 200, headers: {}, arrayBuffer: new ArrayBuffer(2) });
  assert.equal((await next).body.length, 2);
  assert.equal(calls, 2);
});

test("a stalled local lookup behind a proxy yields to the proxy after 500 ms", { tags: ["host.safe-fetch"] }, async () => {
  let verifies = 0, sends = 0;
  const { world, get } = fixture({ ...desktop, proxy: async () => "PROXY corp-proxy.example:8080",
    lookup: async () => new Promise<never>(() => {}),
    verify: async () => { verifies++; return { kind: "unreachable" }; },
    send: async () => { sends++; return answer(); },
  });
  const started = world.now;
  const reply = await world.finish(get());
  assert.deepEqual(reply.route, ["http"]);
  assert.equal(world.now - started, 500);
  assert.equal(verifies, 1);
  assert.equal(sends, 1);
  assert.equal(world.waiting, 0);
});

test("turning off access while DNS is pending stops the connection", { tags: ["host.safe-fetch"] }, async () => {
  let opened = false;
  const { get, setOnline } = fixture({ ...desktop,
    lookup: async () => { setOnline(false); return [ip]; },
    send: async () => { opened = true; return answer(); },
  });
  await assert.rejects(get(), refused("off"));
  assert.equal(opened, false);
});

test("the network switch ends an open response at once even if re-enabled", { tags: ["host.safe-fetch"] }, async () => {
  const world = new World();
  const net = createNetController({ signal, transport: async () => answer() });
  const started = Promise.withResolvers<AbortSignal>();
  const service = createWeb({
    signal, online: () => net.service.online, switchedOff: () => net.switchedOff, later: world.later.bind(world),
    ports: { ...desktop, send: async hop => {
      started.resolve(hop.signal);
      return { ...answer(), out: (async function* () { await new Promise(() => {}); })() };
    } },
  });
  const result = assert.rejects(service.fetch(request, signal), refused("off"));
  await world.run(world.now);
  const active = await started.promise;
  net.setEnabled(false);
  net.setEnabled(true);
  assert.ok(active.aborted);
  await result;
  assert.equal(world.waiting, 0);
});

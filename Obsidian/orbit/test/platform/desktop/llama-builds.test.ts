import { ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { buildFor, llamaBuilds } from "../../../src/platform/desktop/llama-builds.ts";
import { release } from "../../../src/platform/desktop/release.ts";
import { createFakeNet } from "../../kit/services/net.ts";

test("every fetched build is an official release asset with its size and SHA-256, and a system without one gets none", () => {
  for (const [system, build] of Object.entries(llamaBuilds)) {
    const url = new URL(build.url);
    strictEqual(url.protocol, "https:");
    strictEqual(url.host, "github.com");
    ok(/^\/ggml-org\/llama\.cpp\/releases\/download\/b\d+\/llama-b\d+-bin-[\w.-]+\.(tar\.gz|zip)$/.test(url.pathname), system);
    ok(/^[0-9a-f]{64}$/.test(build.sha256) && Number.isSafeInteger(build.bytes) && build.bytes > 0 && build.kept > build.bytes, system);
  }
  strictEqual(new Set(Object.values(llamaBuilds).map(one => one.sha256)).size, Object.keys(llamaBuilds).length);
  strictEqual(buildFor("darwin", "arm64"), llamaBuilds["darwin-arm64"]);
  strictEqual(buildFor("darwin", "x64"), undefined);
  strictEqual(buildFor("linux", "arm64"), undefined);
  strictEqual(buildFor("win32", "ia32"), undefined);
});

test("every system's real build size comes through the streaming download, beyond the 20 MiB fetch limit, and one byte more is refused", async () => {
  for (const [system, build] of Object.entries(llamaBuilds)) {
    const life = new AbortController();
    const net = createFakeNet({ signal: life.signal, handler: async () => ({ status: 200, headers: {}, body: new Uint8Array(build.bytes) }) });
    try {
      strictEqual((await release(net, build.url, build.bytes, life.signal)).length, build.bytes, system);
    } finally { net.dispose(); }
  }
  const life = new AbortController();
  const net = createFakeNet({ signal: life.signal, handler: async () => ({ status: 200, headers: {}, body: new Uint8Array(5) }) });
  try { await rejects(release(net, Object.values(llamaBuilds)[0]!.url, 4, life.signal), { code: "too-large" }); }
  finally { net.dispose(); }
});

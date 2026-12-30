import { ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { buildFor, llamaBuilds } from "../../../src/platform/desktop/llama-builds.ts";

test("every fetched build is an official release asset with its size and SHA-256, and a system without one gets none", () => {
  for (const [system, build] of Object.entries(llamaBuilds)) {
    const url = new URL(build.url);
    strictEqual(url.protocol, "https:");
    strictEqual(url.host, "github.com");
    ok(/^\/ggml-org\/llama\.cpp\/releases\/download\/b\d+\/llama-b\d+-bin-[\w.-]+\.(tar\.gz|zip)$/.test(url.pathname), system);
    ok(/^[0-9a-f]{64}$/.test(build.sha256) && Number.isSafeInteger(build.bytes) && build.bytes > 0 && build.kept > build.bytes, system);
  }
  strictEqual(buildFor("darwin", "arm64"), llamaBuilds["darwin-arm64"]);
  strictEqual(buildFor("darwin", "x64"), undefined);
  strictEqual(buildFor("linux", "arm64"), undefined);
  strictEqual(buildFor("win32", "ia32"), undefined);
});

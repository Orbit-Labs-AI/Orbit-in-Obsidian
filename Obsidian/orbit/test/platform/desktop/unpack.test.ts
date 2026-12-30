import { deepStrictEqual, strictEqual, throws } from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { test } from "node:test";
import { unpack } from "../../../src/platform/desktop/unpack.ts";
import { bytes, tar, zip } from "../../kit/archive.ts";

test("a build in a tar.gz keeps the programs, the libraries with their links and the licence, flat, and skips macOS companion files", () => {
  const kept = unpack(gzipSync(tar([
    { name: "._llama-b1", data: bytes("mac") }, { name: "llama-b1/._llama-server", data: bytes("mac") },
    { name: "llama-b1/llama-server", data: bytes("server"), mode: 0o755 }, { name: "llama-b1/llama-embedding", data: bytes("cli"), mode: 0o755 },
    { name: "llama-b1/libllama.so.1.2.0", data: bytes("library") }, { name: "llama-b1/libllama.so.1", link: "libllama.so.1.2.0" }, { name: "llama-b1/libllama.so", link: "libllama.so.1" },
    { name: "llama-b1/LICENSE", data: bytes("MIT") }, { name: "llama-b1/llama-cli", data: bytes("other") }, { name: "llama-b1/sub/libx.so", data: bytes("nested") },
  ])));
  deepStrictEqual(kept.map(one => [one.name, one.link ?? null, one.mode]), [
    ["llama-server", null, 0o755], ["llama-embedding", null, 0o755], ["libllama.so.1.2.0", null, 0o644], ["libllama.so.1", "libllama.so.1.2.0", 0o644], ["libllama.so", "libllama.so.1", 0o644], ["LICENSE", null, 0o644],
  ]);
  strictEqual(new TextDecoder().decode(kept[0]!.data), "server");
});

test("a build in a zip keeps the same, stored or deflated, with the mode of its maker", () => {
  const kept = unpack(zip([
    { name: "._llama-server.exe", data: bytes("mac"), store: true },
    { name: "llama-server.exe", data: bytes("server"), store: true, mode: 0o755 },
    { name: "llama-server-impl.dll", data: bytes("impl") }, { name: "ggml-cpu-x64.dll", data: bytes("cpu".repeat(500)) },
    { name: "LICENSE-LLVM-OpenMP", data: bytes("LLVM") }, { name: "llama-cli.exe", data: bytes("other") }, { name: "folder/", data: new Uint8Array(), store: true },
  ]));
  deepStrictEqual(kept.map(one => [one.name, one.mode]), [["llama-server.exe", 0o755], ["llama-server-impl.dll", 0o644], ["ggml-cpu-x64.dll", 0o644], ["LICENSE-LLVM-OpenMP", 0o644]]);
  strictEqual(new TextDecoder().decode(kept[2]!.data), "cpu".repeat(500));
});

test("an archive with a name outside the release folder, a name that comes twice, or a link out of it is refused whole", () => {
  const one = (extra: readonly { name: string; data?: Uint8Array; link?: string }[]) => gzipSync(tar([{ name: "llama-b1/llama-server", data: bytes("server") }, ...extra]));
  for (const extra of [
    [{ name: "../evil", data: bytes("outside") }],
    [{ name: "/etc/passwd", data: bytes("absolute") }],
    [{ name: "llama-b1/lib..\\evil", data: bytes("backslash") }],
    [{ name: "llama-b1/libbad.so", link: "../../etc/passwd" }],
    [{ name: "llama-b1/libbad.so", link: "/etc/passwd" }],
    [{ name: "llama-b1/libloop.so", link: "libloop2.so" }, { name: "llama-b1/libloop2.so", link: "libloop.so" }],
    [{ name: "llama-b1/libmissing.so", link: "libnothere.so" }],
    [{ name: "llama-server", data: bytes("twice") }],
    [{ name: "another/file", data: bytes("other top") }],
    [{ name: "llama-b1/llama-cli", data: bytes("only inside folder") }, { name: "llama-b1/llama-server", data: bytes("again") }],
  ] as const) throws(() => unpack(one([...extra])), String(extra[0]!.name));
  throws(() => unpack(gzipSync(tar([{ name: "llama-b1/libbad.so", link: "../../etc/passwd" }, { name: "llama-b1/llama-server", data: bytes("server") }]))));
  const good = one([]);
  throws(() => unpack(good.subarray(0, good.length - 40)));
  throws(() => unpack(bytes("not an archive at all, but long enough to look like one to a careless reader".repeat(8))));
  const zipped = zip([{ name: "llama-server", data: bytes("server"), store: true }]);
  throws(() => unpack(zipped.subarray(0, zipped.length - 10)));
  throws(() => unpack(zip([{ name: "llama-server", data: bytes("server") }, { name: "llama-server", data: bytes("again") }])));
  throws(() => unpack(zip([{ name: "llama-server.exe", data: bytes("server") }, { name: "../evil.dll", data: bytes("out") }])));
  throws(() => unpack(zip([{ name: "llama-server.exe", data: bytes("server") }, { name: "sub/llama-server.exe", data: bytes("mixed") }])));
});

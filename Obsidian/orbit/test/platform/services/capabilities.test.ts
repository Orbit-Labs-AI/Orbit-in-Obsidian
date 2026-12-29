import assert from "node:assert/strict";
import { test } from "node:test";
import { Refusal } from "../../../src/kernel/index.ts";
import { requirePdf } from "../../../src/platform/services/printing.ts";
import { platformException } from "../../../src/contracts/platform.ts";
import { createBrowserSaveAs, createClipboard, detectImageMime, sanitizeSaveName } from "../../../src/platform/services/index.ts";
import { createFakeClipboard, createFakePrinting, createFakeSaveAs } from "../../kit/services/capabilities.ts";


test("a tablet has the phone's routes, while Windows runs Git but cannot promise a directory flush", () => {
  for (const device of ["tablet", "phone"] as const) {
    assert.equal(platformException("cli", device)?.kind, "no");
    assert.equal(platformException("banners", device)?.kind, "another way");
    assert.match(platformException("localEmbeddings", device)!.says.en, /words, names and pinyin/);
    assert.equal(platformException("link", device), undefined);
    assert.equal(platformException("themes", device), undefined);
    assert.match(platformException("git", device)!.says.en, /Obsidian Sync/);
    assert.match(platformException("git", device)!.says.zh, /共享文件夹/);
    assert.equal(platformException("vaultHistory", device)?.kind, "another way");
    assert.match(platformException("vaultHistory", device)!.says.zh, /电脑/);
    assert.equal(platformException("disk", device)?.kind, "another way");
  }
  for (const device of ["windows", "mac", "linux"] as const) {
    assert.equal(platformException("git", device), undefined);
    assert.equal(platformException("themes", device), undefined);
    assert.equal(platformException("vaultHistory", device), undefined);
    assert.equal(platformException("cli", device), undefined);
    assert.equal(platformException("banners", device), undefined);
    assert.equal(platformException("disk", device)?.kind, device === "windows" ? "another way" : undefined);
  }
});

test("clipboard keeps a text alternative but never claims to have copied a missing image", { tags: ["comment.copy"] }, async () => {
  assert.equal(detectImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(detectImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(detectImageMime(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), "image/gif");
  assert.equal(detectImageMime(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), "image/webp");

  assert.equal(createClipboard({}), undefined);

  const written: string[] = [];
  const clip = createClipboard({
    web: {
      async writeText(text) { written.push(text); },
    },
  });
  assert.ok(clip);
  await clip.write({ text: "plain", html: "<b>plain</b>" });
  await clip.write({ text: "whole comment" });
  await assert.rejects(clip.write({ text: "", picture: new Uint8Array([1]) }), { code: "off" });
  assert.deepEqual(written, ["plain", "whole comment"]);

  const fake = createFakeClipboard();
  await fake.service.write({ text: "hello", html: "<p>hello</p>", picture: new Uint8Array([1, 2, 3]) });
  assert.equal(fake.written.length, 1);
  assert.equal(fake.written[0]!.text, "hello");
  assert.equal(fake.written[0]!.html, "<p>hello</p>");
  assert.deepEqual([...fake.written[0]!.picture!], [1, 2, 3]);
});

test("saveAs sanitizes file names, supports cancel, and can be absent alone", async () => {
  assert.equal(sanitizeSaveName("  ../bad:name*?.pdf  "), "_bad_name__.pdf");
  assert.equal(sanitizeSaveName("   "), "export");
  assert.equal(createBrowserSaveAs({}), undefined);

  const chunks: Uint8Array[] = [];
  const browserSave = createBrowserSaveAs({
    async showSaveFilePicker(opts) {
      if (opts?.suggestedName === "cancel.pdf") throw new DOMException("cancelled", "AbortError");
      return {
        name: opts?.suggestedName ?? "file.bin",
        async createWritable() {
          return {
            async write(data) { chunks.push(new Uint8Array(data as ArrayBuffer)); },
            async close() {},
          };
        },
      };
    },
  });
  assert.ok(browserSave);
  assert.equal(await browserSave.save("cancel.pdf", new Uint8Array([1])), null);
  assert.equal(await browserSave.save("report.pdf", new Uint8Array([9, 8])), "report.pdf");
  assert.deepEqual([...chunks[0]!], [9, 8]);

  const fake = createFakeSaveAs();
  fake.setNextPath(null);
  assert.equal(await fake.service.save("x.pdf", new Uint8Array([1])), null);
  fake.setNextPath("/tmp/custom.pdf");
  assert.equal(await fake.service.save("x.pdf", new Uint8Array([7])), "/tmp/custom.pdf");
  assert.equal(fake.saved.length, 1);
});

test("printing returns PDF bytes and honors AbortSignal", { tags: ["export.pdf-engine"] }, async () => {
  const fake = createFakePrinting();
  const pdf = await fake.service.pdf("<h1>Title</h1>", { landscape: false }, new AbortController().signal);
  assert.match(new TextDecoder().decode(requirePdf(pdf)), /^%PDF-1.4/);
  for (const raw of ["", "/path/report.pdf", "<html>link</html>", "%PDF-1.7\ntruncated"]) {
    assert.throws(() => requirePdf(new TextEncoder().encode(raw)), { code: "failed" });
  }

  const stopped = new AbortController();
  stopped.abort();
  await assert.rejects(
    fake.service.pdf("<h1>Title</h1>", {}, stopped.signal),
    err => err instanceof Refusal && err.code === "stopped",
  );
});

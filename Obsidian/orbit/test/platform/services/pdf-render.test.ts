import assert from "node:assert/strict";
import { test } from "node:test";
import { Refusal } from "../../../src/kernel/index.ts";
import { createPdf, type PdfCanvas } from "../../../src/platform/services/pdf.ts";

const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4);
const dataUrl = "data:image/png;base64," + Buffer.from(png).toString("base64");

function fakeLibrary(options: { readonly sizes?: readonly (readonly [number, number])[]; readonly failPage?: number; readonly destroyError?: boolean } = {}) {
  const sizes = options.sizes ?? [[600, 800], [6000, 8000], [600, 800]];
  const calls = { documents: 0, destroys: 0, renders: [] as { page: number; w: number; h: number; whiteFirst: boolean; background?: string }[], cleanups: [] as number[], contexts: 0 };
  const lib = {
    getDocument() {
      calls.documents++;
      return {
        promise: Promise.resolve({
          numPages: sizes.length,
          async getPage(n: number) {
            const [w, h] = sizes[n - 1]!;
            return {
              async getTextContent() { return { items: [] }; },
              getViewport({ scale }: { readonly scale: number }) { return { width: w * scale, height: h * scale }; },
              render(params: { readonly canvasContext: unknown; readonly viewport: { readonly width: number; readonly height: number }; readonly background?: string }) {
                const ctx = params.canvasContext as { fills: string[] };
                const whiteFirst = ctx.fills[0] === "#ffffff";
                calls.renders.push({ page: n, w: params.viewport.width, h: params.viewport.height, whiteFirst, ...(params.background !== undefined ? { background: params.background } : {}) });
                return {
                  promise: options.failPage === n ? Promise.reject(new Error("render failed on page " + n)) : Promise.resolve(),
                  cancel() {},
                };
              },
              cleanup() { calls.cleanups.push(n); },
            };
          },
          destroy() {
            calls.destroys++;
            if (options.destroyError) throw new Error("destroy failed");
          },
        }),
      };
    },
  };
  const canvases: { w: number; h: number }[] = [];
  const makeCanvas = (w: number, h: number): PdfCanvas => {
    canvases.push({ w, h });
    const ctx = {
      fillStyle: "",
      fills: [] as string[],
      fillRect() { ctx.fills.push(ctx.fillStyle); },
    };
    return {
      get width() { return w; }, set width(_v: number) {},
      get height() { return h; }, set height(_v: number) {},
      getContext(kind: "2d") { calls.contexts++; return kind === "2d" ? ctx : null; },
      toDataURL(type: "image/png") { return type === "image/png" ? dataUrl : ""; },
    };
  };
  return { lib, calls, canvases, makeCanvas };
}

test("Pdf.render renders only asked pages in one document pass with a white background, bounded size and exact PNG bytes", async () => {
  const f = fakeLibrary();
  const pdf = createPdf(async () => f.lib as never, f.makeCanvas);
  const images = await pdf.render!(Uint8Array.of(1, 2, 3), [3, 1], new AbortController().signal);
  assert.equal(f.calls.documents, 1, "one PDF document session for the batch");
  assert.equal(f.calls.destroys, 1);
  assert.deepEqual(f.calls.renders.map(r => r.page), [3, 1]);
  assert.deepEqual(images.map(i => i.page), [3, 1]);
  assert.deepEqual(images.map(i => Array.from(i.image)), [Array.from(png), Array.from(png)]);
  assert.ok(f.calls.renders.every(r => r.whiteFirst), "page is painted onto a white ground so transparent background cannot turn black");
  assert.deepEqual(f.calls.cleanups.sort(), [1, 3]);
});

test("Pdf.render caps the longest side at 2000 pixels", async () => {
  const f = fakeLibrary({ sizes: [[6000, 8000]] });
  const pdf = createPdf(async () => f.lib as never, f.makeCanvas);
  await pdf.render!(Uint8Array.of(1), [1], new AbortController().signal);
  const r = f.calls.renders[0]!;
  assert.ok(Math.max(r.w, r.h) <= 2000 && Math.max(r.w, r.h) > 1990);
  assert.equal(Math.round(r.h / r.w), Math.round(8000 / 6000));
});

test("Pdf.render keeps the refusal codes of PDF loading and cleanup, refuses without a canvas host, and honours abort", async () => {
  const life = new AbortController();
  life.abort();
  const pre = fakeLibrary();
  const prePdf = createPdf(async () => pre.lib as never, pre.makeCanvas);
  await assert.rejects(prePdf.render!(Uint8Array.of(1), [1], life.signal), (e: unknown) => e instanceof Refusal && e.code === "stopped");
  assert.equal(pre.calls.documents, 0);

  const missing = createPdf(async () => { throw new Error("no pdf.js"); });
  await assert.rejects(missing.render!(Uint8Array.of(1), [1], new AbortController().signal), (e: unknown) => e instanceof Refusal && e.code === "no-reader");

  const noCanvas = createPdf(async () => fakeLibrary().lib as never);
  assert.equal(typeof document, "undefined");
  await assert.rejects(noCanvas.render!(Uint8Array.of(1), [1], new AbortController().signal), (e: unknown) => e instanceof Refusal && e.code === "no-reader");

  const failing = fakeLibrary({ failPage: 1 });
  const failPdf = createPdf(async () => failing.lib as never, failing.makeCanvas);
  await assert.rejects(failPdf.render!(Uint8Array.of(1), [1], new AbortController().signal), (e: unknown) => e instanceof Refusal && e.code === "damaged");
  assert.equal(failing.calls.destroys, 1, "document is destroyed even when a page fails");

  const dirty = fakeLibrary({ destroyError: true });
  const dirtyPdf = createPdf(async () => dirty.lib as never, dirty.makeCanvas);
  await assert.rejects(dirtyPdf.render!(Uint8Array.of(1), [1], new AbortController().signal), (e: unknown) => e instanceof Refusal && e.code === "damaged");
});

test("Pdf.render wires abort and a per-page render timeout to task.cancel()", async () => {
  let cancelled = 0;
  const lib = {
    getDocument() {
      return {
        promise: Promise.resolve({
          numPages: 1,
          async getPage() {
            return {
              async getTextContent() { return { items: [] }; },
              getViewport({ scale }: { readonly scale: number }) { return { width: 600 * scale, height: 800 * scale }; },
              render() {
                let reject!: (e: unknown) => void;
                const promise = new Promise<unknown>((_r, rej) => { reject = rej; });
                return {
                  promise,
                  cancel() { cancelled++; reject(new Error("cancelled by pdf.js")); },
                };
              },
              cleanup() {},
            };
          },
          destroy() {},
        }),
      };
    },
  };
  const canvas = {
    width: 10, height: 10,
    getContext: () => ({ fillStyle: "", fillRect() {} }),
    toDataURL: () => "data:image/png;base64,AAAA",
  };
  const pdf = createPdf(async () => lib as never, () => canvas, { renderTimeoutMs: 40 });
  const outer = new AbortController();
  const aborting = pdf.render!(Uint8Array.of(1), [1], outer.signal).then(() => "resolved", (e: unknown) => e);
  setTimeout(() => outer.abort(), 15);
  const r1 = await Promise.race([aborting, new Promise<string>(r => setTimeout(() => r("HUNG"), 800))]);
  assert.notEqual(r1, "HUNG", "render rejected after outer abort");
  assert.equal(r1 instanceof Refusal ? r1.code : "", "stopped", "outer abort keeps stopped refusal");
  assert.ok(cancelled >= 1, "renderTask.cancel() was called on outer abort");

  const timed = await Promise.race([pdf.render!(Uint8Array.of(1), [1], new AbortController().signal).then(() => "resolved", (e: unknown) => e), new Promise<string>(r => setTimeout(() => r("HUNG"), 800))]);
  assert.notEqual(timed, "HUNG", "stalled render timed out");
  assert.ok(cancelled >= 2, "renderTask.cancel() was called on timeout too");
});

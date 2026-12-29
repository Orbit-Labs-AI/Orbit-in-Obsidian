import assert from "node:assert/strict";
import { test } from "node:test";
import { Refusal } from "../../../src/kernel/index.ts";
import { createPdf, pdfPageLimit } from "../../../src/platform/services/pdf.ts";

const encoder = new TextEncoder();

function library() {
  return {
    getDocument: ({ data }: { readonly data: Uint8Array }) => ({
      promise: (async () => {
        const spec = JSON.parse(new TextDecoder().decode(data)) as { readonly locked?: boolean; readonly damaged?: boolean; readonly pages?: readonly (string | null)[] };
        if (spec.locked) { const error = new Error("locked"); error.name = "PasswordException"; throw error; }
        if (spec.damaged) { const error = new Error("bad"); error.name = "InvalidPDFException"; throw error; }
        const pages = spec.pages ?? [];
        return {
          numPages: pages.length,
          async getPage(page: number) {
            return {
              async getTextContent() {
                const line = pages[page - 1] ?? null;
                return { items: line === null ? [] : [{ str: line, hasEOL: true }] };
              },
            };
          },
          async destroy() {},
        };
      })(),
    }),
  };
}

async function read(pdf: ReturnType<typeof createPdf>, spec: unknown) {
  const out: { readonly page: number; readonly text: string }[] = [];
  for await (const page of pdf.read(encoder.encode(JSON.stringify(spec)), new AbortController().signal)) out.push(page);
  return out;
}

test("a host without a PDF reader does not report the file as damaged", { tags: ["search.files"] }, async () => {
  const pdf = createPdf(async () => undefined);
  await assert.rejects(read(pdf, { pages: ["quay"] }), (error: unknown) => error instanceof Refusal && error.code === "no-reader");
});

test("a locked, a damaged, a scanned and a 300-page PDF each say what they are", { tags: ["search.files"] }, async () => {
  const pdf = createPdf(async () => library());
  await assert.rejects(read(pdf, { locked: true }), (error: unknown) => error instanceof Refusal && error.code === "locked");
  await assert.rejects(read(pdf, { damaged: true }), (error: unknown) => error instanceof Refusal && error.code === "damaged");
  const scanned = await read(pdf, { pages: [null, null] });
  assert.deepEqual(scanned, [{ page: 1, text: "" }, { page: 2, text: "" }]);
  const pages = Array.from({ length: 300 }, (_, i) => `tide ${i + 1}`);
  const long = await read(pdf, { pages });
  assert.equal(long.length, 300);
  assert.deepEqual(long[298], { page: 299, text: "tide 299" });
  await assert.rejects(read(pdf, { pages: Array.from({ length: pdfPageLimit + 1 }, () => "x") }), (error: unknown) => error instanceof Refusal && error.code === "too-large");
});

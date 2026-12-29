import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "../../../src/platform/host/location.ts";
import { projection } from "../../../src/platform/host/storage.ts";

test("a phone that has only read or drafted keeps its device and drafts at the next start", { tags: ["store.device-id"] }, async () => {
  const registry = projection(), signal = new AbortController().signal;
  const open = (devices: string[]) => register(registry, { folder: "app-id" }, devices, signal);
  const first = await open(["a-colleague"]);
  await first.remember("this-phone");
  const next = await open(["a-colleague"]);
  assert.equal(next.image, first.image);
  assert.equal(next.offer, undefined);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { SearchFiles } from "../../../src/modules/search/files.ts";

const loadGate = () => import("../../../src/platform/services/ocr-gate.ts");
const later = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

class FakeDoc extends EventTarget { hidden = false; }
class FakeBattery extends EventTarget {
  charging: boolean;
  constructor(charging: boolean) { super(); this.charging = charging; }
}

test("OcrGate notifies onOpen once when every cause clears and exposes an abort signal while paused", async () => {
  const { OcrGate } = await loadGate();
  assert.equal(typeof OcrGate, "function");
  const gate = new OcrGate();
  assert.equal(gate.paused, false);
  let opens = 0;
  const stop = gate.onOpen(() => { opens++; });
  gate.pause("battery", true);
  assert.equal(gate.paused, true);
  assert.equal(gate.signal.aborted, true);
  gate.pause("window", true);
  gate.pause("battery", false);
  assert.equal(opens, 0);
  gate.pause("window", false);
  assert.equal(gate.paused, false);
  assert.equal(opens, 1);
  assert.equal(gate.signal.aborted, false);
  stop();
  gate.pause("battery", true);
  gate.pause("battery", false);
  assert.equal(opens, 1);
});

test("browserOcrGate follows battery charging and window visibility with event listeners, never polling", async () => {
  const { browserOcrGate } = await loadGate();
  assert.equal(typeof browserOcrGate, "function");
  const life = new AbortController();
  const doc = new FakeDoc(), battery = new FakeBattery(false);
  const gate = browserOcrGate(life.signal, { doc, battery: async () => battery });
  await later(10);
  assert.equal(gate.paused, true);
  battery.charging = true;
  battery.dispatchEvent(new Event("chargingchange"));
  assert.equal(gate.paused, false);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(gate.paused, true);
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(gate.paused, false);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(gate.paused, true);
  life.abort();
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(gate.paused, true);
});

test("a paused gate never blocks SearchFiles plain text reads behind a picture", async () => {
  const { OcrGate } = await loadGate();
  const gate = new OcrGate();
  gate.pause("battery", true);
  const rows = new Map<string, Uint8Array>([["P/a.png", Uint8Array.of(1)], ["T/plain.txt", new TextEncoder().encode("plain note words")]]);
  const vaultFiles = {
    get: (path: string) => rows.has(path) ? { path, bytes: rows.get(path)!.byteLength, changed: 1, folder: false } : undefined,
    bytes: async (path: string) => rows.get(path)!,
  };
  const files = new SearchFiles({
    vaultFiles, closed: () => false, mobile: false, signal: new AbortController().signal,
    ocr: { kind: "t", async supported() { return true; }, async recognize() { return new Promise<string>(() => {}); } },
    gate,
  });
  const pic = files.words({ path: "P/a.png", changed: 1, bytes: 1, created: 1 }, new AbortController().signal, true);
  const text = files.listExcerpts({ file: "T/plain.txt" }, new AbortController().signal);
  const picOutcome = await Promise.race([pic, later(250).then(() => "HUNG" as const)]);
  const textOutcome = await Promise.race([text, later(250).then(() => "HUNG" as const)]);
  assert.notEqual(picOutcome, "HUNG");
  assert.notEqual(textOutcome, "HUNG");
  assert.equal(textOutcome !== "HUNG" && typeof textOutcome !== "string" ? textOutcome.excerpts[0]?.text : "", "plain note words");
});

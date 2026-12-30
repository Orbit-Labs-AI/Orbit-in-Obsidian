import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ocr } from "../../../src/contracts/services.ts";
import { Refusal } from "../../../src/kernel/index.ts";
import { SearchFiles } from "../../../src/modules/search/files.ts";

const loadGate = () => import("../../../src/platform/services/ocr-gate.ts");

class FakeDoc extends EventTarget { hidden = false; }
class FakeBattery extends EventTarget {
  charging: boolean;
  constructor(charging: boolean) { super(); this.charging = charging; }
}

test("OCR stops its running work on battery or a sleeping window and resumes only when every cause clears", async () => {
  const { OcrGate } = await loadGate();
  assert.equal(typeof OcrGate, "function");
  const gate = new OcrGate();
  const life = new AbortController();
  const bytes = new Uint8Array([11]);
  const vaultFiles = { get: (path: string) => ({ path, bytes: 1, changed: 1, folder: false }), bytes: async () => bytes };
  const meta = { path: "P/battery.png", changed: 1, bytes: 1, created: 1 };
  const started: AbortSignal[] = [];
  let attempts = 0;
  const engine: Ocr = {
    kind: "gate-test",
    async supported() { return true; },
    recognize(_image, signal) {
      attempts++;
      started.push(signal);
      if (attempts > 1) return Promise.resolve("resumed quay words");
      return new Promise<string>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Refusal("stopped", { en: "stopped", zh: "stopped" })), { once: true });
      });
    },
  };
  const files = new SearchFiles({ vaultFiles, closed: () => false, mobile: false, signal: life.signal, ocr: engine, gate });
  const reading = files.words(meta, life.signal);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1);

  gate.pause("battery", true);
  assert.equal(started[0]!.aborted, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1);

  gate.pause("window", true);
  gate.pause("battery", false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1);

  gate.pause("window", false);
  assert.deepEqual(await reading, { text: "resumed quay words", parts: [{ from: 0, at: "page=1", page: 1 }] });
  assert.equal(attempts, 2);
  assert.equal((await files.words(meta, life.signal)).text, "resumed quay words");
  assert.equal(attempts, 2);
  life.abort();
});

test("browserOcrGate follows battery charging and window visibility with event listeners, never polling", async () => {
  const { browserOcrGate } = await loadGate();
  assert.equal(typeof browserOcrGate, "function");
  const life = new AbortController();
  const doc = new FakeDoc(), battery = new FakeBattery(false);
  const gate = browserOcrGate(life.signal, { doc, battery: async () => battery });
  await new Promise(resolve => setImmediate(resolve));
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

  battery.charging = false;
  doc.hidden = true;
  battery.dispatchEvent(new Event("chargingchange"));
  doc.dispatchEvent(new Event("visibilitychange"));
  battery.charging = true;
  battery.dispatchEvent(new Event("chargingchange"));
  assert.equal(gate.paused, true);

  life.abort();
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(gate.paused, true);
});

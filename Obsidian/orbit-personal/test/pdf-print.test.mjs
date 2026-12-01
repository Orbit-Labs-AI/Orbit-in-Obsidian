import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";

const TURNS = 200;
const never = () => new Promise(() => {});
const turn = () => new Promise(resolve => setImmediate(resolve));

function printJob({ math }) {
  const calls = { finishRenderMath: 0 };
  globalThis.window = { setTimeout: callback => { setImmediate(callback); return 0; }, clearTimeout() {} };
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  const require = requireWithObsidian(import.meta.url, { finishRenderMath: () => { calls.finishRenderMath++; return never(); } });
  const { PrintDocument } = require("../plugins/orbit-pdf/src/print-document.js");
  const job = new PrintDocument({ app: {} }, [], "Note");
  const formula = { tagName: "SPAN", className: "math math-inline is-loaded" };
  job.root = {
    querySelectorAll: selector => (math && /mjx-container|\bspan\.math\b(?!:)/.test(selector) ? [formula] : []),
    querySelector: selector => (math && /mjx-container|\bspan\.math\b(?!:)/.test(selector) ? formula : null),
  };
  return { job, calls };
}

async function finishes(promise) {
  let done = false;
  promise.then(() => { done = true; }, () => { done = true; });
  for (let index = 0; index < TURNS && !done; index++) await turn();
  return done;
}

describe("Orbit PDF's print window", () => {
  it("finishes a note without math although Obsidian's math stylesheet promise never settles", async () => {
    const { job, calls } = printJob({ math: false });
    assert.equal(await finishes(job.settle()), true);
    assert.equal(calls.finishRenderMath, 0);
  });

  it("waits a bounded time for the math stylesheet of a note with formulas", async () => {
    const { job, calls } = printJob({ math: true });
    assert.equal(await finishes(job.settle()), true);
    assert.equal(calls.finishRenderMath, 1);
  });
});

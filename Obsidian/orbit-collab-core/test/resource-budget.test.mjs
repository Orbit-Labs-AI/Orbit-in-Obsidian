import { before, describe, it } from "node:test";
import assert from "node:assert/strict";

import { COLLAB_PLUGIN_FOLDERS } from "./helpers/bundle-host.mjs";
import { assertWithinBudget, probeCounters, readBudget, resourceMetrics } from "./helpers/budgets.mjs";

const counters = new Map();

before(async () => {
  const measured = await Promise.all(COLLAB_PLUGIN_FOLDERS.map(async folder => [folder, await probeCounters(folder).catch(error => ({ probeError: String(error?.message ?? error).slice(0, 600) }))]));
  for (const [folder, result] of measured) counters.set(folder, result);
});

for (const folder of COLLAB_PLUGIN_FOLDERS) {
  describe(`${folder}: resource budget on the stub app`, () => {
    it("loads, reaches layout-ready and unloads on the stub app without an error", () => {
      const result = counters.get(folder);
      assert.equal(result.probeError, undefined, `${folder}: the budget probe failed: ${result.probeError}`);
      assert.equal(result.evaluationError, null, `${folder}/main.js failed to evaluate: ${result.evaluationError}`);
      assert.equal(result.onload?.state, "resolved", `${folder} onload did not settle: ${result.onload?.error ?? result.onload?.state}`);
      assert.deepEqual(result.layoutReady?.errors ?? [], [], `${folder} layout-ready callbacks failed on the stub app`);
      assert.equal(result.unloaded?.error ?? null, null, `${folder} onunload threw: ${result.unloaded?.error}`);
      assert.equal(result.loaded?.backgroundExhausted, false, `${folder} kept issuing IO after onload without settling`);
      assert.deepEqual(result.unhandledRejections ?? [], [], `${folder} left a promise rejection unhandled while it loaded, started or unloaded`);
    });

    it("leaves no more timers, listeners, observers or document nodes after onunload than its budget", context => {
      const budget = readBudget(folder);
      const result = counters.get(folder);
      if (result.unloaded?.intervalPeriodsMs?.length) context.diagnostic(`${folder} intervals left after unload, periods in ms: ${result.unloaded.intervalPeriodsMs.join(", ")}`);
      assertWithinBudget(context, folder, { resources: { afterUnload: resourceMetrics(result).afterUnload } }, { resources: { afterUnload: budget.resources?.afterUnload } }, budget.targets);
    });

    it("keeps no more intervals once loaded, and once the layout is ready, than its budget", context => {
      const budget = readBudget(folder);
      const result = counters.get(folder);
      context.diagnostic(`${folder} interval periods in ms: loaded ${result.loaded.intervalPeriodsMs.join(", ") || "none"}; layout ready ${result.layoutReady.intervalPeriodsMs.join(", ") || "none"}`);
      const { loaded, layoutReady } = resourceMetrics(result);
      assertWithinBudget(context, folder, { resources: { loaded, layoutReady } }, { resources: { loaded: budget.resources?.loaded, layoutReady: budget.resources?.layoutReady } }, budget.targets);
    });
  });
}

import { before, describe, it } from "node:test";
import assert from "node:assert/strict";

import { COLLAB_PLUGIN_FOLDERS } from "./helpers/bundle-host.mjs";
import {
  EVALUATION_RATIO_TOLERANCE,
  LOWER_COMMAND,
  assertWithinBudget,
  currentEngine,
  evaluationCeiling,
  fastestTiming,
  probeCounters,
  readBudget,
  startupMetrics,
} from "./helpers/budgets.mjs";

const counters = new Map();

before(async () => {
  const measured = await Promise.all(COLLAB_PLUGIN_FOLDERS.map(async folder => [folder, await probeCounters(folder)]));
  for (const [folder, result] of measured) counters.set(folder, result);
});

for (const folder of COLLAB_PLUGIN_FOLDERS) {
  describe(`${folder}: startup budget of the built plugin`, () => {
    it("the built bundle evaluates and its onload settles on the stub app", () => {
      const result = counters.get(folder);
      assert.equal(result.evaluationError, null, `${folder}/main.js failed to evaluate on the budget host: ${result.evaluationError}`);
      assert.equal(result.constructionError ?? null, null, `${folder} failed to construct: ${result.constructionError}`);
      assert.equal(result.onload?.state, "resolved", `${folder} onload did not settle: ${result.onload?.state} ${result.onload?.error ?? ""}`);
    });

    it("main.js and styles.css grow no larger than their byte budgets", context => {
      const budget = readBudget(folder);
      assertWithinBudget(context, folder, { startup: { bytes: startupMetrics(counters.get(folder)).bytes } }, { startup: { bytes: budget.startup?.bytes } }, budget.targets);
    });

    it("the bundle evaluates at load only the modules on its boot list", context => {
      const budget = readBudget(folder);
      const allowed = new Set(budget.startup?.bootModules ?? []);
      const booted = counters.get(folder).bootModules;
      const unlisted = booted.filter(module => !allowed.has(module));
      const deferred = [...allowed].filter(module => !booted.includes(module));
      if (deferred.length) context.diagnostic(`${folder} no longer evaluates at load: ${deferred.join(", ")}\nShorten its boot list with ${LOWER_COMMAND}`);
      assert.deepEqual(unlisted, [], `${folder} evaluates modules at load that its boot list does not name; require them where they are first used`);
    });

    it("onload awaits no more IO rounds, starts no more processes and sends no more requests than its budget", context => {
      const budget = readBudget(folder);
      const result = counters.get(folder);
      if (result.onload?.operations?.length) context.diagnostic(`${folder} onload IO: ${result.onload.operations.join("; ")}`);
      assertWithinBudget(context, folder, { startup: { onload: startupMetrics(result).onload } }, { startup: { onload: budget.startup?.onload } }, budget.targets);
    });

    it("compile plus evaluation, divided by a JSON.parse calibration in the same process, stays within its budget", async context => {
      const evaluation = readBudget(folder).startup?.evaluation;
      assert.ok(evaluation && typeof evaluation.ratio === "number", `${folder} has no evaluation budget`);
      const engine = currentEngine();
      if (engine.nodeMajor !== evaluation.nodeMajor || engine.arch !== evaluation.arch) {
        context.skip(`the ratio was measured on Node ${evaluation.nodeMajor} ${evaluation.arch}; this run uses Node ${engine.nodeMajor} ${engine.arch}`);
        return;
      }
      const ceiling = evaluationCeiling(evaluation);
      const { fastest, runs } = await fastestTiming(folder, { stopAtRatio: ceiling });
      assert.equal(fastest.evaluationError, null, `${folder}/main.js failed to evaluate: ${fastest.evaluationError}`);
      context.diagnostic(`${folder} evaluation ratio ${fastest.ratio.toFixed(2)} (fastest of ${runs.length}), budget ${evaluation.ratio}, tolerance ${EVALUATION_RATIO_TOLERANCE}`);
      assert.ok(fastest.ratio <= ceiling, `${folder} compile plus evaluation took ${fastest.ratio.toFixed(2)} calibration units in the fastest of ${runs.length} fresh runs; the budget is ${evaluation.ratio} with a tolerance of ${EVALUATION_RATIO_TOLERANCE}`);
    });
  });
}

import { before, describe, it } from "node:test";
import assert from "node:assert/strict";

import { COLLAB_PLUGIN_FOLDERS } from "./helpers/bundle-host.mjs";
import {
  LOWER_COMMAND,
  assertWithinBudget,
  lowerBootList,
  probeCounters,
  readBudget,
  startupMetrics,
} from "./helpers/budgets.mjs";
import { lowersRatchets } from "./helpers/ratchet.mjs";

const counters = new Map();

before(async () => {
  const measured = await Promise.all(COLLAB_PLUGIN_FOLDERS.map(async folder => [folder, await probeCounters(folder).catch(error => ({ probeError: String(error?.message ?? error).slice(0, 600) }))]));
  for (const [folder, result] of measured) counters.set(folder, result);
});

for (const folder of COLLAB_PLUGIN_FOLDERS) {
  describe(`${folder}: startup budget of the built plugin`, () => {
    it("the built bundle evaluates and its onload settles on the stub app", () => {
      const result = counters.get(folder);
      assert.equal(result.probeError, undefined, `${folder}: the budget probe failed: ${result.probeError}`);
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
      if (deferred.length && lowersRatchets()) {
        lowerBootList(folder, booted);
        context.diagnostic(`Lowered the boot list of test/budgets/${folder}.json: ${deferred.join(", ")}`);
      } else if (deferred.length) {
        context.diagnostic(`${folder} no longer evaluates at load: ${deferred.join(", ")}\nShorten its boot list with ${LOWER_COMMAND}`);
      }
      assert.deepEqual(unlisted, [], `${folder} evaluates modules at load that its boot list does not name; require them where they are first used`);
    });

    it("onload awaits no more IO rounds, starts no more processes and sends no more requests than its budget", context => {
      const budget = readBudget(folder);
      const result = counters.get(folder);
      if (result.onload?.operations?.length) context.diagnostic(`${folder} onload IO: ${result.onload.operations.join("; ")}`);
      assertWithinBudget(context, folder, { startup: { onload: startupMetrics(result).onload } }, { startup: { onload: budget.startup?.onload } }, budget.targets);
    });
  });
}

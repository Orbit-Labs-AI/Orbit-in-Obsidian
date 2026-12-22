import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { PLUGIN_FOLDER_NAMES } from "../plugins.mjs";
import {
  LOWER_COMMAND,
  assertWithinBudget,
  lowerBootList,
  counterSample,
  readBudget,
  startupMetrics,
} from "./helpers/budgets.mjs";
import { lowersRatchets } from "./helpers/ratchet.mjs";

for (const folder of PLUGIN_FOLDER_NAMES) {
  describe(`${folder}: startup budget of the built plugin`, () => {
    const counters = counterSample(folder);

    it("the built bundle evaluates and its onload settles on the stub app", async () => {
      const result = await counters();
      assert.equal(result.probeError, undefined, `${folder}: the budget probe failed: ${result.probeError}`);
      assert.equal(result.evaluationError, null, `${folder}/main.js failed to evaluate on the budget host: ${result.evaluationError}`);
      assert.equal(result.constructionError ?? null, null, `${folder} failed to construct: ${result.constructionError}`);
      assert.equal(result.onload?.state, "resolved", `${folder} onload did not settle: ${result.onload?.state} ${result.onload?.error ?? ""}`);
    });

    it("main.js and styles.css grow no larger than their byte budgets", async context => {
      const budget = readBudget(folder);
      assertWithinBudget(context, folder, { startup: { bytes: startupMetrics(await counters()).bytes } }, { startup: { bytes: budget.startup?.bytes } }, budget.targets);
    });

    it("the bundle evaluates at load only the modules on its boot list", async context => {
      const budget = readBudget(folder);
      const allowed = new Set(budget.startup?.bootModules ?? []);
      const booted = (await counters()).bootModules;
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

    it("onload awaits no more IO rounds, starts no more processes and sends no more requests than its budget", async context => {
      const budget = readBudget(folder);
      const result = await counters();
      if (result.onload?.operations?.length) context.diagnostic(`${folder} onload IO: ${result.onload.operations.join("; ")}`);
      assertWithinBudget(context, folder, { startup: { onload: startupMetrics(result).onload } }, { startup: { onload: budget.startup?.onload } }, budget.targets);
    });
  });
}

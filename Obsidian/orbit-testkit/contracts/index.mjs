import { describe, it } from "node:test";

export { pluginCases, storeCases } from "./lifecycle.mjs";
export { identityCases, notifyCases, syncCases } from "./providers.mjs";
export { capabilityCases, journalCases } from "./shared.mjs";

export function contract(name, cases, providers) {
  for (const [label, create] of Object.entries(providers)) {
    describe(name + " (" + label + ")", () => {
      for (const [title, check] of Object.entries(cases)) {
        it(title, async t => check(await create(t), t));
      }
    });
  }
}

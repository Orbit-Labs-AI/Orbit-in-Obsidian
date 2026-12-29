import { oldCounts } from "./old.ts";
import { metricsModule, oldCountWriter } from "../../contracts/metrics.ts";
import { implement } from "../../kernel/index.ts";
import { Sources } from "./sources.ts";

export default implement(metricsModule, context => {
  const sources = new Sources(context);
  return {
    operations: { importTeam: oldCountWriter.take, importSolo: oldCountWriter.take, listDefinitions: async () => ({ metrics: await sources.definitions() }) },
    gives: { "metrics.old": oldCounts },
  };
});
